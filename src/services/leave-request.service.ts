import { inImmediateTransaction, type Db } from '../database/connection.js';
import { compareIsoDates, inclusiveDayCount, isoWeekKey, todayIn } from '../domain/calendar.js';
import type { LeaveRequest } from '../domain/entities.js';
import {
  WEEKLY_MAX_SESSIONS_PER_WEEK,
  durationUnits,
  sessionsOverlap,
  type LeaveStatus,
} from '../domain/leave.js';
import type { LeaveRequestRepository } from '../repositories/leave-request.repository.js';
import type { Clock } from '../shared/clock.js';
import { ConflictError, NotFoundError, ValidationError } from '../shared/errors.js';
import { newId } from '../shared/ids.js';
import { parseOrThrow } from '../validators/common.js';
import { leaveListQuerySchema, leaveRequestCreateSchema } from '../validators/leave.validators.js';
import { AUDIT_ACTIONS, type ActorContext, type AuditService } from './audit.service.js';
import type { EmployeeService } from './employee.service.js';

export type CreateOutcome =
  | 'WEEKLY_AUTO_APPROVED'
  | 'WEEKLY_AUTO_REJECTED'
  | 'PENDING_APPROVAL'
  | 'DUPLICATE_MESSAGE';

export interface CreateLeaveResult {
  request: LeaveRequest;
  outcome: CreateOutcome;
}

export interface LeaveRequestServiceOptions {
  maxRangeDays: number;
  businessTimezone: string;
}

/** SQLite reports partial-unique-index violations by column list, not index name. */
function isWeeklyUniqueViolation(err: unknown): boolean {
  return (
    err instanceof Error &&
    (err as { code?: unknown }).code === 'SQLITE_CONSTRAINT_UNIQUE' &&
    err.message.includes('leave_requests.employee_id, leave_requests.week_key')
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
    const used = this.requests.countApprovedWeekly(base.employeeId, weekKey);
    if (used < WEEKLY_MAX_SESSIONS_PER_WEEK) {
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
        // Defence in depth: the partial unique index caught a concurrent approval.
        if (!isWeeklyUniqueViolation(err)) throw err;
      }
    }
    const rejected: LeaveRequest = {
      ...base,
      status: 'REJECTED',
      decidedAt: now,
      rejectionReason: `Đã sử dụng hết ${WEEKLY_MAX_SESSIONS_PER_WEEK} buổi nghỉ tuần trong tuần ${weekKey}.`,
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
}
