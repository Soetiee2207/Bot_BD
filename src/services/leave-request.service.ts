import { inImmediateTransaction, type Db } from '../database/connection.js';
import { compareIsoDates, inclusiveDayCount, isoWeekKey, todayIn } from '../domain/calendar.js';
import type { LeaveRequest } from '../domain/entities.js';
import {
  LEAVE_TYPE_LABELS,
  WEEKLY_MAX_UNITS_PER_WEEK,
  durationUnits,
  durationUnitsByYear,
  sessionsOverlap,
  type LeaveSession,
  type LeaveStatus,
  type LeaveType,
} from '../domain/leave.js';
import type { LeaveRequestRepository } from '../repositories/leave-request.repository.js';
import type { Clock } from '../shared/clock.js';
import {
  BusinessRuleError,
  ConflictError,
  NotFoundError,
  ValidationError,
} from '../shared/errors.js';
import { newId } from '../shared/ids.js';
import { parseOrThrow } from '../validators/common.js';
import { leaveListQuerySchema, leaveRequestCreateSchema } from '../validators/leave.validators.js';
import { AUDIT_ACTIONS, type ActorContext, type AuditService } from './audit.service.js';
import type { EmployeeService } from './employee.service.js';
import type { LeaveBalanceService } from './leave-balance.service.js';

export type CreateOutcome =
  | 'WEEKLY_AUTO_APPROVED'
  | 'WEEKLY_AUTO_REJECTED'
  | 'PENDING_APPROVAL'
  | 'DUPLICATE_MESSAGE';

export interface CreateLeaveResult {
  request: LeaveRequest;
  outcome: CreateOutcome;
}

export interface AmendScheduleResult {
  previous: LeaveRequest;
  updated: LeaveRequest;
}

export interface CancelRequestResult {
  previous: LeaveRequest;
  cancelled: LeaveRequest;
}

export interface LeaveRequestServiceOptions {
  maxRangeDays: number;
  businessTimezone: string;
}

/** SQLite reports partial-unique-index violations by column list, not index name. */
function isWeeklyUniqueViolation(err: unknown): boolean {
  return (
    err instanceof Error &&
    ((err as { code?: unknown }).code === 'SQLITE_CONSTRAINT_UNIQUE' &&
      err.message.includes('leave_requests.employee_id, leave_requests.week_key') ||
      ((err as { code?: unknown }).code === 'SQLITE_CONSTRAINT_TRIGGER' &&
        err.message.includes('WEEKLY_LIMIT_EXCEEDED')))
  );
}

/**
 * Leave request intake. Every create runs inside one IMMEDIATE transaction so
 * idempotency, overlap and weekly-limit checks cannot race with each other,
 * even across processes sharing the same SQLite file.
 */
export class LeaveRequestService {
  constructor(
    private readonly db: Db,
    private readonly requests: LeaveRequestRepository,
    private readonly employees: EmployeeService,
    private readonly audit: AuditService,
    private readonly clock: Clock,
    private readonly options: LeaveRequestServiceOptions,
    private readonly balances?: LeaveBalanceService,
  ) {}

  create(rawInput: unknown, ctx: ActorContext): CreateLeaveResult {
    const input = parseOrThrow(leaveRequestCreateSchema, rawInput);
    const startDate = input.startDate;
    const endDate = input.endDate ?? input.startDate;
    const dayCount = inclusiveDayCount(startDate, endDate);
    if (dayCount > this.options.maxRangeDays) {
      throw new ValidationError(
        `Khoảng ngày nghỉ vượt quá giới hạn kỹ thuật ${this.options.maxRangeDays} ngày.`,
        [{ field: 'endDate', message: 'Khoảng ngày quá dài.' }],
        'LEAVE_RANGE_TOO_LONG',
      );
    }

    return inImmediateTransaction(this.db, () => {
      // 1. Idempotency on inbound message id.
      if (input.sourceMessageId) {
        const existing = this.requests.findBySourceMessage(input.source, input.sourceMessageId);
        if (existing) return { request: existing, outcome: 'DUPLICATE_MESSAGE' as const };
      }

      // 2. Employee must exist and be active.
      const employee = this.employees.requireActiveByCode(input.employeeCode);

      if (input.zaloGroupId && !this.requests.zaloGroupExists(input.zaloGroupId)) {
        throw new ValidationError('Nhóm Zalo không tồn tại trong hệ thống.', [
          { field: 'zaloGroupId', message: 'Không tìm thấy nhóm Zalo.' },
        ]);
      }

      // 3. Overlap with the employee's active requests (session-aware).
      const conflicts = this.requests
        .findActiveOverlapping(employee.id, startDate, endDate)
        .filter((r) => sessionsOverlap(r.session, input.session));
      if (conflicts.length > 0) {
        throw new ConflictError('Đơn nghỉ bị trùng lịch với đơn đã gửi trước đó.', 'LEAVE_OVERLAP', {
          conflictingRequests: conflicts.map((c) => ({
            id: c.id,
            leaveType: c.leaveType,
            session: c.session,
            startDate: c.startDate,
            endDate: c.endDate,
            status: c.status,
          })),
        });
      }

      const now = this.clock.now().toISOString();
      const isWeekly = input.leaveType === 'WEEKLY';
      const today = todayIn(this.options.businessTimezone, this.clock.now());
      const isPastDated = compareIsoDates(startDate, today) < 0;

      const base: LeaveRequest = {
        id: newId(),
        employeeId: employee.id,
        zaloGroupId: input.zaloGroupId ?? null,
        source: input.source,
        sourceMessageId: input.sourceMessageId ?? null,
        rawMessage: input.rawMessage ?? null,
        leaveType: input.leaveType,
        session: input.session,
        startDate,
        endDate,
        dayCount,
        durationUnits: durationUnits(startDate, endDate, input.session),
        weekKey: isWeekly ? isoWeekKey(startDate) : null,
        reason: input.reason?.trim() || null,
        status: 'PENDING',
        decidedBy: null,
        decidedAt: null,
        rejectionReason: null,
        createdAt: now,
        updatedAt: now,
      };

      // 4a. Weekly leave for today/future: auto-decide against the 1-session/week limit.
      //     Past-dated requests (any type) wait for HCNS (confirmed rule #6).
      if (isWeekly && !isPastDated) {
        return this.autoDecideWeekly(base, ctx, now);
      }

      // 4b. Everything else → PENDING for HCNS.
      this.requests.insert(base);
      this.audit.record(ctx, AUDIT_ACTIONS.LEAVE_REQUEST_CREATED, { type: 'leave_request', id: base.id }, {
        employeeId: employee.id,
        leaveType: base.leaveType,
        session: base.session,
        startDate,
        endDate,
        durationUnits: base.durationUnits,
        pastDated: isPastDated,
      });
      return { request: base, outcome: 'PENDING_APPROVAL' as const };
    });
  }

  private autoDecideWeekly(base: LeaveRequest, ctx: ActorContext, now: string): CreateLeaveResult {
    const weekKey = base.weekKey as string;
    const usedUnits = this.requests.sumApprovedWeeklyUnits(base.employeeId, weekKey);
    if (usedUnits + base.durationUnits <= WEEKLY_MAX_UNITS_PER_WEEK) {
      const approved: LeaveRequest = { ...base, status: 'APPROVED', decidedAt: now };
      try {
        this.requests.insert(approved);
        this.audit.record(ctx, AUDIT_ACTIONS.LEAVE_WEEKLY_AUTO_APPROVED, { type: 'leave_request', id: approved.id }, {
          employeeId: approved.employeeId,
          weekKey,
          date: approved.startDate,
          session: approved.session,
        });
        return { request: approved, outcome: 'WEEKLY_AUTO_APPROVED' };
      } catch (err) {
        // Defence in depth: DB trigger caught a concurrent approval exceeding 1 day/week.
        if (!isWeeklyUniqueViolation(err)) throw err;
      }
    }
    const rejected: LeaveRequest = {
      ...base,
      status: 'REJECTED',
      decidedAt: now,
      rejectionReason: `Đã sử dụng hết hạn mức nghỉ tuần trong tuần ${weekKey} (tối đa 1 ngày / ${WEEKLY_MAX_UNITS_PER_WEEK} buổi mỗi tuần).`,
    };
    this.requests.insert(rejected);
    this.audit.record(ctx, AUDIT_ACTIONS.LEAVE_WEEKLY_AUTO_REJECTED, { type: 'leave_request', id: rejected.id }, {
      employeeId: rejected.employeeId,
      weekKey,
      date: rejected.startDate,
      session: rejected.session,
    });
    return { request: rejected, outcome: 'WEEKLY_AUTO_REJECTED' };
  }

  getById(id: string): LeaveRequest {
    const r = this.requests.findById(id);
    if (!r) throw new NotFoundError('Không tìm thấy đơn nghỉ.', 'LEAVE_REQUEST_NOT_FOUND');
    return r;
  }

  list(rawQuery: unknown): { items: LeaveRequest[]; total: number; page: number; limit: number } {
    const q = parseOrThrow(leaveListQuerySchema, rawQuery);
    const { items, total } = this.requests.list({
      status: q.status as LeaveStatus | undefined,
      leaveType: q.leaveType,
      employeeId: q.employeeId,
      from: q.from,
      to: q.to,
      limit: q.limit,
      offset: (q.page - 1) * q.limit,
    });
    return { items, total, page: q.page, limit: q.limit };
  }

  getWeeklyUsedUnits(employeeId: string, weekKey: string): number {
    return this.requests.sumApprovedWeeklyUnits(employeeId, weekKey);
  }

  getPendingAnnualUnitsForYear(employeeId: string, year: number): number {
    return this.requests.sumPendingAnnualUnitsForYear(employeeId, year);
  }

  countPendingForEmployee(employeeId: string): number {
    return this.requests.countPendingForEmployee(employeeId);
  }

  /**
   * Amends dates/session of an existing leave request (e.g. via Zalo /dc).
   * - PENDING / SUBMITTED requests can be amended directly.
   * - APPROVED WEEKLY requests (which do not touch annual ledger) can be amended to
   *   today/future dates if the new week's weekly limit and overlap checks pass.
   * - APPROVED ANNUAL / UNPAID / COMPENSATORY requests cannot be amended here
   *   because they are already decided by HCNS / posted to the ledger.
   */
  amendSchedule(
    params: {
      employeeCode: string;
      leaveType: LeaveType;
      oldStartDate: string;
      oldEndDate: string;
      oldSession: LeaveSession;
      newStartDate: string;
      newEndDate: string;
      newSession: LeaveSession;
    },
    ctx: ActorContext,
  ): AmendScheduleResult {
    const newDayCount = inclusiveDayCount(params.newStartDate, params.newEndDate);
    if (newDayCount > this.options.maxRangeDays) {
      throw new ValidationError(
        `Khoảng ngày nghỉ mới vượt quá giới hạn kỹ thuật ${this.options.maxRangeDays} ngày.`,
        [{ field: 'endDate', message: 'Khoảng ngày quá dài.' }],
        'LEAVE_RANGE_TOO_LONG',
      );
    }

    if (params.leaveType === 'WEEKLY') {
      if (params.newStartDate !== params.newEndDate) {
        throw new ValidationError('Nghỉ tuần chỉ được đăng ký cho một ngày duy nhất.');
      }
    }

    return inImmediateTransaction(this.db, () => {
      const employee = this.employees.requireActiveByCode(params.employeeCode);
      const target = this.requests.findAmendCandidate(
        employee.id,
        params.leaveType,
        params.oldStartDate,
        params.oldEndDate,
        params.oldSession,
      );

      if (!target) {
        throw new NotFoundError(
          `Không tìm thấy đơn ${LEAVE_TYPE_LABELS[params.leaveType]} khớp ngày cũ để đính chính.`,
          'LEAVE_REQUEST_NOT_FOUND',
        );
      }

      if (target.status === 'APPROVED' && target.leaveType !== 'WEEKLY') {
        throw new BusinessRuleError(
          'Đơn nghỉ này đã được HCNS duyệt. Vui lòng liên hệ HCNS để điều chỉnh hoặc hủy đơn.',
          'APPROVED_REQUEST_CANNOT_AMEND',
        );
      }

      const today = todayIn(this.options.businessTimezone, this.clock.now());
      if (target.status === 'APPROVED' && compareIsoDates(params.newStartDate, today) < 0) {
        throw new BusinessRuleError(
          'Không thể tự đính chính đơn nghỉ tuần đã duyệt sang ngày trong quá khứ. Vui lòng liên hệ HCNS.',
          'PAST_DATE_AMEND_NOT_ALLOWED',
        );
      }

      if (
        target.startDate === params.newStartDate &&
        target.endDate === params.newEndDate &&
        target.session === params.newSession
      ) {
        throw new ValidationError('Ngày nghỉ mới trùng với ngày nghỉ hiện tại của đơn.');
      }

      const conflicts = this.requests
        .findActiveOverlapping(employee.id, params.newStartDate, params.newEndDate)
        .filter((r) => r.id !== target.id && sessionsOverlap(r.session, params.newSession));

      if (conflicts.length > 0) {
        throw new ConflictError(
          'Ngày nghỉ mới bị trùng lịch với một đơn nghỉ khác đã gửi.',
          'LEAVE_OVERLAP',
        );
      }

      const newUnits = durationUnits(params.newStartDate, params.newEndDate, params.newSession);
      const newWeekKey = target.leaveType === 'WEEKLY' ? isoWeekKey(params.newStartDate) : null;
      if (
        target.leaveType === 'WEEKLY' &&
        target.status === 'APPROVED' &&
        newWeekKey &&
        this.requests.sumApprovedWeeklyUnitsExcluding(employee.id, newWeekKey, target.id) +
          newUnits >
          WEEKLY_MAX_UNITS_PER_WEEK
      ) {
        throw new ConflictError(
          `Tuần ${newWeekKey} không đủ hạn mức nghỉ tuần còn lại (tối đa 1 ngày / ${WEEKLY_MAX_UNITS_PER_WEEK} buổi mỗi tuần).`,
          'WEEKLY_LIMIT_EXCEEDED',
        );
      }

      const updatedAt = this.clock.now().toISOString();

      this.requests.updateSchedule({
        id: target.id,
        startDate: params.newStartDate,
        endDate: params.newEndDate,
        session: params.newSession,
        dayCount: newDayCount,
        durationUnits: newUnits,
        weekKey: newWeekKey,
        updatedAt,
      });

      const updated: LeaveRequest = {
        ...target,
        startDate: params.newStartDate,
        endDate: params.newEndDate,
        session: params.newSession,
        dayCount: newDayCount,
        durationUnits: newUnits,
        weekKey: newWeekKey,
        updatedAt,
      };

      this.audit.record(
        ctx,
        AUDIT_ACTIONS.LEAVE_REQUEST_AMENDED,
        { type: 'leave_request', id: target.id },
        {
          employeeId: employee.id,
          leaveType: target.leaveType,
          from: {
            startDate: target.startDate,
            endDate: target.endDate,
            session: target.session,
          },
          to: {
            startDate: updated.startDate,
            endDate: updated.endDate,
            session: updated.session,
          },
        },
      );

      return { previous: target, updated };
    });
  }

  /**
   * Cancels an active leave request (e.g. via Zalo `huy` command) and immediately
   * accepts the cancellation:
   * - Transitions status to REJECTED so the slot & weekly quota are freed.
   * - If an APPROVED ANNUAL request is cancelled, posts positive ADJUSTMENT
   *   transactions to restore the employee's annual leave balance.
   */
  cancelRequest(
    params: {
      employeeCode: string;
      leaveType: LeaveType;
      startDate: string;
      endDate: string;
      session: LeaveSession | null;
    },
    ctx: ActorContext,
  ): CancelRequestResult {
    return inImmediateTransaction(this.db, () => {
      const employee = this.employees.requireActiveByCode(params.employeeCode);
      const candidates = this.requests.findCancelCandidates(
        employee.id,
        params.leaveType,
        params.startDate,
        params.endDate,
        params.session,
      );

      if (candidates.length === 0) {
        throw new NotFoundError(
          `Không tìm thấy đơn ${LEAVE_TYPE_LABELS[params.leaveType]} đang hoạt động vào ngày đã chọn để hủy.`,
          'LEAVE_REQUEST_NOT_FOUND',
        );
      }

      if (candidates.length > 1) {
        throw new ValidationError(
          'Có nhiều hơn 1 đơn nghỉ vào ngày này, vui lòng ghi rõ buổi (0,5 sáng hoặc 0,5 chiều) để hủy đúng đơn.',
        );
      }

      const target = candidates[0]!;
      const now = this.clock.now().toISOString();
      const transitioned = this.requests.transitionStatus({
        id: target.id,
        expectedStatus: target.status,
        newStatus: 'REJECTED',
        decidedBy: ctx.adminId,
        decidedAt: now,
        rejectionReason: 'Nhân viên tự hủy đơn qua Zalo',
      });

      if (!transitioned) {
        throw new ConflictError('Đơn nghỉ đã được cập nhật trước đó.', 'LEAVE_REQUEST_ALREADY_DECIDED');
      }

      if (target.status === 'APPROVED' && target.leaveType === 'ANNUAL' && this.balances) {
        const perYear = durationUnitsByYear(target.startDate, target.endDate, target.session);
        for (const [year, units] of perYear) {
          this.balances.post(
            target.employeeId,
            year,
            'ADJUSTMENT',
            units,
            `Hoàn phép năm do nhân viên hủy đơn ${target.id} (${target.startDate} -> ${target.endDate})`,
            ctx,
            target.id,
          );
        }
      }

      const cancelled = this.requests.findById(target.id)!;

      this.audit.record(
        ctx,
        AUDIT_ACTIONS.LEAVE_REQUEST_CANCELLED,
        { type: 'leave_request', id: target.id },
        {
          employeeId: employee.id,
          leaveType: target.leaveType,
          previousStatus: target.status,
          startDate: target.startDate,
          endDate: target.endDate,
          session: target.session,
          durationUnits: target.durationUnits,
        },
      );

      return { previous: target, cancelled };
    });
  }
}
