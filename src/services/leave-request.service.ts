import { inAsyncTransaction, type AsyncDb } from '../database/async-db.js';
import {
  compareIsoDates,
  formatIsoWeekRangeVn,
  inclusiveDayCount,
  isoWeekKey,
  todayIn,
} from '../domain/calendar.js';
import { isCompHoursEnforced } from '../domain/comp-hours-policy.js';
import { buildApprovedLeaveExcelBuffer } from '../integrations/leave/leave-requests.excel.js';
import type { Employee, LeaveRequest } from '../domain/entities.js';
import {
  LEAVE_TYPE_LABELS,
  TYPES_REQUIRING_REASON,
  WEEKLY_MAX_UNITS_PER_WEEK,
  durationUnits,
  durationUnitsByYear,
  formatCompHoursNumber,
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
import {
  leaveExportQuerySchema,
  leaveListQuerySchema,
  leaveRequestAdminUpdateSchema,
  leaveRequestCreateSchema,
} from '../validators/leave.validators.js';
import { AUDIT_ACTIONS, type ActorContext, type AuditService } from './audit.service.js';
import type { EmployeeService } from './employee.service.js';
import type { HrmLockService } from './hrm-lock.service.js';
import type { LeaveBalanceService } from './leave-balance.service.js';
import type { OvertimeService } from './overtime.service.js';
import type { WorkScheduleService } from './work-schedule.service.js';
import {
  expandIsoDateRange,
  mapBotLeaveToHrmShiftCode,
  type LeaveRequestSyncItemPayload,
} from '../integrations/hrm-sync/hrm-sync.types.js';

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
  private onHrmSyncHook:
    | ((items: LeaveRequestSyncItemPayload[]) => Promise<void> | void)
    | null = null;
  private onExportedHook: (() => void) | null = null;

  setOnHrmSyncHook(
    hook: ((items: LeaveRequestSyncItemPayload[]) => Promise<void> | void) | null,
  ): void {
    this.onHrmSyncHook = hook;
  }

  setOnExportedHook(hook: (() => void) | null): void {
    this.onExportedHook = hook;
  }

  private async emitLeaveSync(
    req: LeaveRequest,
    options?: { deleted?: boolean; overrideDates?: string[] },
  ): Promise<void> {
    if (!this.onHrmSyncHook) return;
    const emp = (await this.employees.findByIds([req.employeeId])).get(req.employeeId);
    if (!emp) return;
    const dates = options?.overrideDates ?? expandIsoDateRange(req.startDate, req.endDate);
    const shiftCode = mapBotLeaveToHrmShiftCode(req.leaveType, req.session);
    const status =
      req.status === 'SUBMITTED' ? 'PENDING' : req.status;
    const nowIso = this.clock.now().toISOString();
    const perDayCompHours =
      req.leaveType === 'COMPENSATORY' && req.compHours !== null
        ? Math.round((req.compHours / Math.max(1, dates.length)) * 100) / 100
        : null;
    await this.onHrmSyncHook(
      dates.map((workDate) => ({
        externalSyncId: req.externalSyncId ?? `bot-lr:${req.id}:${workDate}`,
        employeeCode: emp.employeeCode,
        fullName: emp.fullName,
        workDate,
        requestedShiftCode: shiftCode,
        leaveType: req.leaveType,
        session: req.session,
        compOffHours: perDayCompHours,
        reason: req.reason,
        status,
        reviewNote: req.rejectionReason ?? req.cancelReason ?? null,
        deleted: options?.deleted,
        updatedAt: nowIso,
      })),
    );
  }

  constructor(
    private readonly db: AsyncDb,
    private readonly requests: LeaveRequestRepository,
    private readonly employees: EmployeeService,
    private readonly audit: AuditService,
    private readonly clock: Clock,
    private readonly options: LeaveRequestServiceOptions,
    private readonly balances?: LeaveBalanceService,
    private readonly workSchedules?: Pick<WorkScheduleService, 'scheduleLeaveSync'> &
      Partial<Pick<WorkScheduleService, 'clearOverridesForLeave'>>,
    private readonly overtime?: OvertimeService,
    private readonly hrmLocks?: HrmLockService,
  ) {}

  async create(rawInput: unknown, ctx: ActorContext): Promise<CreateLeaveResult> {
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

    const result = await inAsyncTransaction(this.db, async () => {
      // 1. Idempotency on inbound message id.
      if (input.sourceMessageId) {
        const existing = await this.requests.findBySourceMessage(input.source, input.sourceMessageId);
        if (existing) return { request: existing, outcome: 'DUPLICATE_MESSAGE' as const };
      }

      // 2. Employee must exist and be active.
      const employee = await this.employees.requireActiveByCode(input.employeeCode);

      if (this.hrmLocks) {
        await this.hrmLocks.assertDateRangeUnlockedForLeave(
          employee.department,
          startDate,
          endDate,
          ctx,
          { explicitOnly: true },
        );
      }

      if (input.zaloGroupId && !(await this.requests.zaloGroupExists(input.zaloGroupId))) {
        throw new ValidationError('Nhóm Zalo không tồn tại trong hệ thống.', [
          { field: 'zaloGroupId', message: 'Không tìm thấy nhóm Zalo.' },
        ]);
      }

      // 3. Overlap with the employee's active requests (session-aware).
      const conflicts = (
        await this.requests.findActiveOverlapping(employee.id, startDate, endDate)
      ).filter((r) => sessionsOverlap(r.session, input.session));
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
      const compHours =
        input.leaveType === 'COMPENSATORY' && input.compHours !== undefined && input.compHours !== null
          ? Math.round(input.compHours * 100) / 100
          : null;
      const today = todayIn(this.options.businessTimezone, this.clock.now());
      const isPastDated = compareIsoDates(startDate, today) < 0;

      if (
        input.leaveType === 'COMPENSATORY' &&
        compHours !== null &&
        this.overtime &&
        isCompHoursEnforced(startDate)
      ) {
        const balance = await this.overtime.getBalance(employee.id);
        if (compHours <= 0 || balance.usableHours <= 0 || compHours > balance.usableHours + 0.001) {
          throw new BusinessRuleError(
            `${employee.employeeCode} không đủ giờ nghỉ bù (còn ${formatCompHoursNumber(balance.usableHours)}h khả dụng, yêu cầu ${formatCompHoursNumber(compHours)}h).`,
            'INSUFFICIENT_COMP_HOURS',
            {
              employeeCode: employee.employeeCode,
              availableHours: balance.availableHours,
              usableHours: balance.usableHours,
              requestedHours: compHours,
            },
          );
        }
      }

      const base: LeaveRequest = {
        id: newId(),
        employeeId: employee.id,
        zaloGroupId: input.zaloGroupId ?? null,
        zaloBotId: input.zaloBotId ?? null,
        source: input.source,
        sourceMessageId: input.sourceMessageId ?? null,
        rawMessage: input.rawMessage ?? null,
        leaveType: input.leaveType,
        session: input.session,
        startDate,
        endDate,
        dayCount,
        durationUnits: durationUnits(startDate, endDate, input.session),
        compHours,
        weekKey: isWeekly ? isoWeekKey(startDate) : null,
        reason: input.reason?.trim() || null,
        status: 'PENDING',
        decidedBy: null,
        decidedAt: null,
        rejectionReason: null,
        createdAt: now,
        updatedAt: now,
      };

      // 4a. Weekly leave via Zalo: never auto-approve (requires manager approval -> PENDING),
      //     but still auto-reject early if weekly limit is already exhausted.
      if (isWeekly && !isPastDated) {
        if (input.source === 'ZALO') {
          const usedUnits = await this.requests.sumApprovedWeeklyUnits(
            base.employeeId,
            base.weekKey as string,
          );
          if (usedUnits + base.durationUnits > WEEKLY_MAX_UNITS_PER_WEEK) {
            return this.autoRejectWeekly(base, ctx, now);
          }
        } else {
          return this.autoDecideWeekly(base, ctx, now);
        }
      }

      // 4b. Everything else -> PENDING for manager approval.
      await this.requests.insert(base);
      await this.audit.record(ctx, AUDIT_ACTIONS.LEAVE_REQUEST_CREATED, { type: 'leave_request', id: base.id }, {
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

    if (result.outcome === 'WEEKLY_AUTO_APPROVED') {
      await this.workSchedules?.scheduleLeaveSync(result.request);
    }
    if (result.outcome !== 'DUPLICATE_MESSAGE') {
      await this.emitLeaveSync(result.request);
    }
    return result;
  }

  private async autoDecideWeekly(base: LeaveRequest, ctx: ActorContext, now: string): Promise<CreateLeaveResult> {
    const weekKey = base.weekKey as string;
    const usedUnits = await this.requests.sumApprovedWeeklyUnits(base.employeeId, weekKey);
    if (usedUnits + base.durationUnits <= WEEKLY_MAX_UNITS_PER_WEEK) {
      const approved: LeaveRequest = { ...base, status: 'APPROVED', decidedAt: now };
      try {
        await this.requests.insert(approved);
        await this.workSchedules?.clearOverridesForLeave?.(approved);
        await this.audit.record(ctx, AUDIT_ACTIONS.LEAVE_WEEKLY_AUTO_APPROVED, { type: 'leave_request', id: approved.id }, {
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
    return this.autoRejectWeekly(base, ctx, now);
  }

  private async autoRejectWeekly(base: LeaveRequest, ctx: ActorContext, now: string): Promise<CreateLeaveResult> {
    const weekKey = base.weekKey as string;
    const rejected: LeaveRequest = {
      ...base,
      status: 'REJECTED',
      decidedAt: now,
      rejectionReason: `Đã sử dụng hết hạn mức nghỉ tuần (${formatIsoWeekRangeVn(weekKey)}, tối đa 1 ngày / ${WEEKLY_MAX_UNITS_PER_WEEK} buổi mỗi tuần).`,
    };
    await this.requests.insert(rejected);
    await this.audit.record(ctx, AUDIT_ACTIONS.LEAVE_WEEKLY_AUTO_REJECTED, { type: 'leave_request', id: rejected.id }, {
      employeeId: rejected.employeeId,
      weekKey,
      date: rejected.startDate,
      session: rejected.session,
    });
    return { request: rejected, outcome: 'WEEKLY_AUTO_REJECTED' };
  }

  async getById(id: string): Promise<LeaveRequest> {
    const r = await this.requests.findById(id);
    if (!r) throw new NotFoundError('Không tìm thấy đơn nghỉ.', 'LEAVE_REQUEST_NOT_FOUND');
    return r;
  }

  async list(rawQuery: unknown): Promise<{
    items: LeaveRequest[];
    total: number;
    page: number;
    limit: number;
    counts: { pending: number; approved: number; rejected: number; cancelled: number };
  }> {
    const q = parseOrThrow(leaveListQuerySchema, rawQuery);
    const filterBase = {
      leaveType: q.leaveType,
      employeeId: q.employeeId,
      department: q.department || undefined,
      position: q.position || undefined,
      from: q.from,
      to: q.to,
    };
    const [{ items, total }, counts] = await Promise.all([
      this.requests.list({
        ...filterBase,
        status: q.status as LeaveStatus | undefined,
        exportStatus: q.exportStatus,
        limit: q.limit,
        offset: (q.page - 1) * q.limit,
      }),
      this.requests.countByStatus(filterBase),
    ]);
    return { items, total, page: q.page, limit: q.limit, counts };
  }

  async exportApprovedExcel(
    rawQuery: unknown,
    options?: {
      departmentScope?: string | null;
      adminNamesById?: Map<string, string>;
      actorId?: string | null;
    },
  ): Promise<{ buffer: Buffer; fileName: string; rowCount: number }> {
    const q = parseOrThrow(leaveExportQuerySchema, rawQuery ?? {});
    if (q.from && q.to && q.from > q.to) {
      throw new ValidationError('Ngày bắt đầu không được lớn hơn ngày kết thúc.');
    }

    const onlyUnexported = q.onlyUnexported === 'true';
    const shouldMarkExported = q.markExported !== 'false';

    const effectiveDepartment = options?.departmentScope?.trim() || q.department || undefined;
    const { items } = await this.requests.list({
      status: 'APPROVED',
      leaveType: q.leaveType,
      employeeId: q.employeeId,
      department: effectiveDepartment,
      position: q.position || undefined,
      from: q.from,
      to: q.to,
      exportStatus: onlyUnexported ? 'unexported' : 'all',
      limit: 5000,
      offset: 0,
    });

    if (onlyUnexported && items.length === 0) {
      throw new ValidationError(
        'Không có dữ liệu đã duyệt nào chưa xuất Excel trong bộ lọc hiện tại.',
        undefined,
        'NO_UNEXPORTED_RECORDS',
      );
    }

    const empMap = await this.employees.findByIds(items.map((r) => r.employeeId));
    const enriched: Array<{ req: LeaveRequest; employee: Employee | null }> = items.map((req) => ({
      req,
      employee: empMap.get(req.employeeId) ?? null,
    }));
    enriched.sort((a, b) => {
        const byStart = a.req.startDate.localeCompare(b.req.startDate);
        if (byStart !== 0) return byStart;
        const teamA = a.employee?.teamName ?? '';
        const teamB = b.employee?.teamName ?? '';
        const byTeam = teamA.localeCompare(teamB, 'vi');
        if (byTeam !== 0) return byTeam;
        const nameA = a.employee?.fullName ?? a.req.employeeId;
        const nameB = b.employee?.fullName ?? b.req.employeeId;
        return nameA.localeCompare(nameB, 'vi');
      });

    const distinctDepts = Array.from(
      new Set(
        enriched
          .map(({ employee }) => employee?.department?.trim())
          .filter((d): d is string => Boolean(d)),
      ),
    );
    const departmentLabel =
      effectiveDepartment || (distinctDepts.length === 1 ? distinctDepts[0] : 'Toàn công ty');

    const todayIso = todayIn(this.options.businessTimezone, this.clock.now());
    const adminNames = options?.adminNamesById ?? new Map<string, string>();
    const buffer = await buildApprovedLeaveExcelBuffer({
      departmentLabel,
      fromDate: q.from,
      toDate: q.to,
      leaveTypeFilter: q.leaveType,
      generatedDateIso: todayIso,
      timezone: this.options.businessTimezone,
      rows: enriched.map(({ req, employee }) => ({
        employeeCode: employee?.employeeCode ?? '—',
        fullName: employee?.fullName ?? req.employeeId,
        position: employee?.position ?? '',
        teamName: employee?.teamName ?? '',
        leaveType: req.leaveType,
        startDate: req.startDate,
        endDate: req.endDate,
        session: req.session,
        dayCount: req.dayCount,
        durationUnits: req.durationUnits,
        compHours: req.compHours,
        reason: req.reason,
        decidedByName: req.decidedBy ? (adminNames.get(req.decidedBy) ?? req.decidedBy) : 'Tự động',
        decidedAt: req.decidedAt,
      })),
    });

    if (shouldMarkExported && enriched.length > 0) {
      const idsToMark = enriched
        .filter(({ req }) => !req.exportedAt)
        .map(({ req }) => req.id);
      if (idsToMark.length > 0) {
        const nowIso = this.clock.now().toISOString();
        await inAsyncTransaction(this.db, async () => {
          const marked = await this.requests.markExported(idsToMark, nowIso, options?.actorId ?? null);
          if (marked > 0 && this.onExportedHook) {
            const hook = this.onExportedHook;
            this.db.afterCommit(() => hook());
          }
        });
      }
    }

    const rangePart =
      q.from && q.to
        ? `${q.from}_den_${q.to}`
        : q.from
          ? `tu_${q.from}`
          : q.to
            ? `den_${q.to}`
            : todayIso;

    return {
      buffer,
      fileName: `Don_Xin_Nghi_Da_Duyet_${rangePart}.xlsx`,
      rowCount: enriched.length,
    };
  }

  async resetExportStatus(ids: string[], ctx: ActorContext): Promise<number> {
    const uniqueIds = Array.from(new Set(ids));
    if (uniqueIds.length === 0) return 0;
    return inAsyncTransaction(this.db, async () => {
      const resetCount = await this.requests.resetExported(uniqueIds);
      if (resetCount > 0) {
        await this.audit.record(
          ctx,
          AUDIT_ACTIONS.LEAVE_REQUEST_EXPORT_RESET,
          { type: 'leave_request', id: uniqueIds.length === 1 ? uniqueIds[0]! : 'batch' },
          { ids: uniqueIds, resetCount },
        );
      }
      return resetCount;
    });
  }

  async getWeeklyUsedUnits(employeeId: string, weekKey: string): Promise<number> {
    return this.requests.sumApprovedWeeklyUnits(employeeId, weekKey);
  }

  async getPendingAnnualUnitsForYear(employeeId: string, year: number): Promise<number> {
    return this.requests.sumPendingAnnualUnitsForYear(employeeId, year);
  }

  async countPendingForEmployee(employeeId: string): Promise<number> {
    return this.requests.countPendingForEmployee(employeeId);
  }

  /**
   * Amends dates/session of an existing leave request (e.g. via Zalo /dc).
   * - PENDING / SUBMITTED requests can be amended directly.
   * - APPROVED WEEKLY requests (which do not touch annual ledger) can be amended to
   *   today/future dates if the new week's weekly limit and overlap checks pass.
   * - APPROVED ANNUAL / UNPAID / COMPENSATORY requests cannot be amended here
   *   because they are already approved / posted to the ledger.
   */
  async amendSchedule(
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
  ): Promise<AmendScheduleResult> {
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

    const result = await inAsyncTransaction(this.db, async () => {
      const employee = await this.employees.requireActiveByCode(params.employeeCode);
      const target = await this.requests.findAmendCandidate(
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

      if (this.hrmLocks) {
        await this.hrmLocks.assertDateRangeUnlockedForLeave(
          employee.department,
          target.startDate,
          target.endDate,
          ctx,
          { explicitOnly: true },
        );
        await this.hrmLocks.assertDateRangeUnlockedForLeave(
          employee.department,
          params.newStartDate,
          params.newEndDate,
          ctx,
          { explicitOnly: true },
        );
      }

      if (target.status === 'APPROVED' && target.leaveType !== 'WEEKLY') {
        throw new BusinessRuleError(
          'Đơn nghỉ này đã được duyệt. Vui lòng liên hệ quản lý Bảo Dưỡng để điều chỉnh hoặc hủy đơn.',
          'APPROVED_REQUEST_CANNOT_AMEND',
        );
      }

      const today = todayIn(this.options.businessTimezone, this.clock.now());
      if (target.status === 'APPROVED' && compareIsoDates(params.newStartDate, today) < 0) {
        throw new BusinessRuleError(
          'Không thể tự đính chính đơn nghỉ tuần đã duyệt sang ngày trong quá khứ. Vui lòng liên hệ quản lý Bảo Dưỡng.',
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

      const conflicts = (
        await this.requests.findActiveOverlapping(employee.id, params.newStartDate, params.newEndDate)
      ).filter((r) => r.id !== target.id && sessionsOverlap(r.session, params.newSession));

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
        (await this.requests.sumApprovedWeeklyUnitsExcluding(employee.id, newWeekKey, target.id)) +
          newUnits >
          WEEKLY_MAX_UNITS_PER_WEEK
      ) {
        throw new ConflictError(
          `Tuần ${newWeekKey} không đủ hạn mức nghỉ tuần còn lại (tối đa 1 ngày / ${WEEKLY_MAX_UNITS_PER_WEEK} buổi mỗi tuần).`,
          'WEEKLY_LIMIT_EXCEEDED',
        );
      }

      const updatedAt = this.clock.now().toISOString();

      await this.requests.updateSchedule({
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

      if (target.status === 'APPROVED') {
        await this.workSchedules?.clearOverridesForLeave?.(target);
        await this.workSchedules?.clearOverridesForLeave?.(updated);
      }

      await this.audit.record(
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

    if (result.previous.status === 'APPROVED' || result.updated.status === 'APPROVED') {
      await this.workSchedules?.scheduleLeaveSync(result.previous);
      await this.workSchedules?.scheduleLeaveSync(result.updated);
    }
    const oldDates = expandIsoDateRange(result.previous.startDate, result.previous.endDate);
    const newDates = new Set(expandIsoDateRange(result.updated.startDate, result.updated.endDate));
    const removedDates = oldDates.filter((d) => !newDates.has(d));
    if (removedDates.length > 0) {
      await this.emitLeaveSync(result.previous, { deleted: true, overrideDates: removedDates });
    }
    await this.emitLeaveSync(result.updated);
    return result;
  }

  /**
   * Cancels an active leave request (e.g. via Zalo `huy` command) and immediately
   * accepts the cancellation:
   * - Transitions status to REJECTED so the slot & weekly quota are freed.
   * - If an APPROVED ANNUAL request is cancelled, posts positive ADJUSTMENT
   *   transactions to restore the employee's annual leave balance.
   */
  async cancelRequest(
    params: {
      employeeCode: string;
      leaveType: LeaveType;
      startDate: string;
      endDate: string;
      session: LeaveSession | null;
    },
    ctx: ActorContext,
  ): Promise<CancelRequestResult> {
    const result = await inAsyncTransaction(this.db, async () => {
      const employee = await this.employees.requireActiveByCode(params.employeeCode);
      const candidates = await this.requests.findCancelCandidates(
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
      if (this.hrmLocks) {
        await this.hrmLocks.assertDateRangeUnlockedForLeave(
          employee.department,
          target.startDate,
          target.endDate,
          ctx,
          { explicitOnly: true },
        );
      }
      const now = this.clock.now().toISOString();
      const transitioned = await this.requests.transitionStatus({
        id: target.id,
        expectedStatus: target.status,
        newStatus: 'CANCELLED',
        decidedBy: target.decidedBy ?? ctx.adminId,
        decidedAt: target.decidedAt ?? now,
        rejectionReason: null,
        cancelledBy: ctx.adminId,
        cancelledAt: now,
        cancelReason: 'Nhân viên tự hủy đơn qua Zalo',
      });

      if (!transitioned) {
        throw new ConflictError('Đơn nghỉ đã được cập nhật trước đó.', 'LEAVE_REQUEST_ALREADY_DECIDED');
      }

      if (target.status === 'APPROVED') {
        await this.workSchedules?.clearOverridesForLeave?.(target);
      }

      if (target.status === 'APPROVED' && target.leaveType === 'ANNUAL' && this.balances) {
        const perYear = durationUnitsByYear(target.startDate, target.endDate, target.session);
        for (const [year, units] of perYear) {
          await this.balances.post(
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

      if (target.status === 'APPROVED' && target.leaveType === 'COMPENSATORY' && this.overtime) {
        await this.overtime.refundOnLeaveCancel(target, ctx);
      }

      const cancelled = await this.requests.findById(target.id);
      if (!cancelled || cancelled.status !== 'CANCELLED') {
        throw new ConflictError('Không thể xác nhận trạng thái đã hủy của đơn nghỉ.', 'LEAVE_CANCEL_FAILED');
      }

      await this.audit.record(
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

    if (result.previous.status === 'APPROVED') {
      await this.workSchedules?.scheduleLeaveSync(result.previous);
    }
    await this.emitLeaveSync(result.cancelled);
    return result;
  }

  async updateByAdmin(id: string, rawInput: unknown, ctx: ActorContext): Promise<LeaveRequest> {
    const input = parseOrThrow(leaveRequestAdminUpdateSchema, rawInput);
    const result = await inAsyncTransaction(this.db, async () => {
      const current = await this.requests.findById(id);
      if (!current) {
        throw new NotFoundError('Không tìm thấy đơn nghỉ.', 'LEAVE_REQUEST_NOT_FOUND');
      }

      const nextLeaveType = input.leaveType ?? current.leaveType;
      const nextSession = input.session ?? current.session;
      const nextStartDate = input.startDate ?? current.startDate;
      const nextEndDate = input.endDate ?? (input.startDate && input.endDate === undefined && current.startDate === current.endDate ? input.startDate : current.endDate);
      const nextReason = input.reason === undefined ? current.reason : input.reason?.trim() || null;

      if (nextEndDate < nextStartDate) {
        throw new ValidationError('Ngày kết thúc phải sau hoặc bằng ngày bắt đầu.');
      }
      const nextDayCount = inclusiveDayCount(nextStartDate, nextEndDate);
      if (nextDayCount > this.options.maxRangeDays) {
        throw new ValidationError(
          `Khoảng ngày nghỉ vượt quá giới hạn kỹ thuật ${this.options.maxRangeDays} ngày.`,
        );
      }
      if (nextLeaveType === 'WEEKLY' && nextStartDate !== nextEndDate) {
        throw new ValidationError('Nghỉ tuần chỉ được đăng ký cho một ngày duy nhất.');
      }
      if (TYPES_REQUIRING_REASON.includes(nextLeaveType) && !(nextReason && nextReason.trim().length > 0)) {
        throw new ValidationError('Lý do nghỉ là bắt buộc với loại nghỉ này.');
      }

      const nextCompHours =
        nextLeaveType === 'COMPENSATORY'
          ? input.compHours !== undefined && input.compHours !== null
            ? Math.round(input.compHours * 100) / 100
            : current.compHours ?? (nextSession === 'FULL_DAY' ? 8 : 4)
          : null;

      const nextUnits = durationUnits(nextStartDate, nextEndDate, nextSession);
      const nextWeekKey = nextLeaveType === 'WEEKLY' ? isoWeekKey(nextStartDate) : null;

      if (this.hrmLocks) {
        const emp = (await this.employees.findByIds([current.employeeId])).get(current.employeeId);
        await this.hrmLocks.assertDateRangeUnlockedForLeave(
          emp?.department,
          current.startDate,
          current.endDate,
          ctx,
          { explicitOnly: true },
        );
        await this.hrmLocks.assertDateRangeUnlockedForLeave(
          emp?.department,
          nextStartDate,
          nextEndDate,
          ctx,
          { explicitOnly: true },
        );
      }

      if (current.status !== 'REJECTED' && current.status !== 'CANCELLED') {
        const conflicts = (
          await this.requests.findActiveOverlapping(current.employeeId, nextStartDate, nextEndDate)
        ).filter((r) => r.id !== id && sessionsOverlap(r.session, nextSession));
        if (conflicts.length > 0) {
          throw new ConflictError('Ngày nghỉ bị trùng lịch với một đơn nghỉ khác.', 'LEAVE_OVERLAP');
        }
      }

      if (current.status === 'APPROVED') {
        if (nextLeaveType === 'WEEKLY' && nextWeekKey) {
          const used = await this.requests.sumApprovedWeeklyUnitsExcluding(
            current.employeeId,
            nextWeekKey,
            id,
          );
          if (used + nextUnits > WEEKLY_MAX_UNITS_PER_WEEK) {
            throw new ConflictError(
              `Tuần ${nextWeekKey} không đủ hạn mức nghỉ tuần còn lại (tối đa 1 ngày / ${WEEKLY_MAX_UNITS_PER_WEEK} buổi mỗi tuần).`,
              'WEEKLY_LIMIT_EXCEEDED',
            );
          }
        }

        // Refund old annual leave if changed away or dates changed
        if (current.leaveType === 'ANNUAL' && this.balances) {
          const oldPerYear = durationUnitsByYear(current.startDate, current.endDate, current.session);
          for (const [year, units] of oldPerYear) {
            await this.balances.post(
              current.employeeId,
              year,
              'ADJUSTMENT',
              units,
              `Hoàn phép năm do sửa đơn ${id} (${current.startDate} -> ${current.endDate})`,
              ctx,
              id,
            );
          }
        }

        // Debit new annual leave if ANNUAL
        if (nextLeaveType === 'ANNUAL' && this.balances) {
          const newPerYear = durationUnitsByYear(nextStartDate, nextEndDate, nextSession);
          for (const [year, units] of newPerYear) {
            const yearEndIso = `${year}-12-31`;
            const segmentEnd = nextEndDate <= yearEndIso ? nextEndDate : yearEndIso;
            const segmentMonth = Number(segmentEnd.slice(5, 7));
            const availableForMonth = await this.balances.getAvailableUnitsForMonth(
              current.employeeId,
              year,
              segmentMonth,
            );
            if (availableForMonth !== null && availableForMonth < units) {
              throw new BusinessRuleError(
                `Số dư phép năm không đủ (tích lũy đến tháng ${segmentMonth}/${year} còn ${availableForMonth / 2} ngày, cần ${units / 2} ngày).`,
                'INSUFFICIENT_ANNUAL_BALANCE',
              );
            }
            await this.balances.post(
              current.employeeId,
              year,
              'ADJUSTMENT',
              -units,
              `Trừ phép năm do sửa đơn ${id} (${nextStartDate} -> ${nextEndDate})`,
              ctx,
              id,
            );
          }
        }

        if ((current.leaveType === 'COMPENSATORY' || nextLeaveType === 'COMPENSATORY') && this.overtime) {
          const draftUpdated: LeaveRequest = {
            ...current,
            leaveType: nextLeaveType,
            session: nextSession,
            startDate: nextStartDate,
            endDate: nextEndDate,
            dayCount: nextDayCount,
            durationUnits: nextUnits,
            compHours: nextCompHours,
            weekKey: nextWeekKey,
            reason: nextReason,
          };
          await this.overtime.recalculateForLeaveUpdate(current, draftUpdated, ctx);
        }
      } else if (
        (current.status === 'PENDING' || current.status === 'SUBMITTED') &&
        nextLeaveType === 'COMPENSATORY' &&
        nextCompHours !== null &&
        this.overtime &&
        isCompHoursEnforced(nextStartDate)
      ) {
        const balance = await this.overtime.getBalance(current.employeeId);
        const currentHeld =
          current.leaveType === 'COMPENSATORY' &&
          current.compHours &&
          isCompHoursEnforced(current.startDate)
            ? current.compHours
            : 0;
        if (nextCompHours > balance.usableHours + currentHeld + 0.001) {
          throw new BusinessRuleError(
            `Không đủ giờ nghỉ bù khả dụng (còn ${formatCompHoursNumber(balance.usableHours + currentHeld)}h, yêu cầu ${formatCompHoursNumber(nextCompHours)}h).`,
            'INSUFFICIENT_COMP_HOURS',
          );
        }
      }

      const now = this.clock.now().toISOString();
      await this.requests.updateAdminFields({
        id,
        leaveType: nextLeaveType,
        session: nextSession,
        startDate: nextStartDate,
        endDate: nextEndDate,
        dayCount: nextDayCount,
        durationUnits: nextUnits,
        compHours: nextCompHours,
        weekKey: nextWeekKey,
        reason: nextReason,
        resetExport: current.status === 'APPROVED',
        updatedAt: now,
      });

      const updated = (await this.requests.findById(id))!;
      if (current.status === 'APPROVED' || updated.status === 'APPROVED') {
        await this.workSchedules?.clearOverridesForLeave?.(current);
        await this.workSchedules?.clearOverridesForLeave?.(updated);
      }
      await this.audit.record(
        ctx,
        AUDIT_ACTIONS.LEAVE_REQUEST_UPDATED,
        { type: 'leave_request', id },
        {
          employeeId: current.employeeId,
          from: {
            leaveType: current.leaveType,
            session: current.session,
            startDate: current.startDate,
            endDate: current.endDate,
            compHours: current.compHours,
          },
          to: {
            leaveType: updated.leaveType,
            session: updated.session,
            startDate: updated.startDate,
            endDate: updated.endDate,
            compHours: updated.compHours,
          },
        },
      );
      return { previous: current, updated };
    });

    if (result.previous.status === 'APPROVED' || result.updated.status === 'APPROVED') {
      await this.workSchedules?.scheduleLeaveSync(result.previous);
      await this.workSchedules?.scheduleLeaveSync(result.updated);
    }
    const oldDates = expandIsoDateRange(result.previous.startDate, result.previous.endDate);
    const newDates = new Set(expandIsoDateRange(result.updated.startDate, result.updated.endDate));
    const removedDates = oldDates.filter((d) => !newDates.has(d));
    if (removedDates.length > 0) {
      await this.emitLeaveSync(result.previous, { deleted: true, overrideDates: removedDates });
    }
    await this.emitLeaveSync(result.updated);
    return result.updated;
  }

  async cancelByAdmin(id: string, reason: string | null | undefined, ctx: ActorContext): Promise<LeaveRequest> {
    const result = await inAsyncTransaction(this.db, async () => {
      const current = await this.requests.findById(id);
      if (!current) {
        throw new NotFoundError('Không tìm thấy đơn nghỉ.', 'LEAVE_REQUEST_NOT_FOUND');
      }
      if (current.status === 'CANCELLED') {
        throw new ConflictError('Đơn nghỉ đã được hủy trước đó.', 'LEAVE_REQUEST_ALREADY_DECIDED');
      }
      if (current.status === 'REJECTED') {
        throw new ConflictError('Đơn nghỉ đã bị từ chối, không thể hủy.', 'LEAVE_REQUEST_ALREADY_DECIDED');
      }

      if (this.hrmLocks) {
        const emp = (await this.employees.findByIds([current.employeeId])).get(current.employeeId);
        await this.hrmLocks.assertDateRangeUnlockedForLeave(
          emp?.department,
          current.startDate,
          current.endDate,
          ctx,
          { explicitOnly: true },
        );
      }

      const now = this.clock.now().toISOString();
      const finalReason = reason?.trim() || 'Quản trị viên hủy đơn';
      const transitioned = await this.requests.transitionStatus({
        id: current.id,
        expectedStatus: current.status,
        newStatus: 'CANCELLED',
        decidedBy: current.decidedBy ?? ctx.adminId,
        decidedAt: current.decidedAt ?? now,
        rejectionReason: null,
        cancelledBy: ctx.adminId,
        cancelledAt: now,
        cancelReason: finalReason,
      });
      if (!transitioned) {
        throw new ConflictError('Đơn nghỉ đã được cập nhật trước đó.', 'LEAVE_REQUEST_ALREADY_DECIDED');
      }

      if (current.status === 'APPROVED') {
        await this.workSchedules?.clearOverridesForLeave?.(current);
        if (current.leaveType === 'ANNUAL' && this.balances) {
          const perYear = durationUnitsByYear(current.startDate, current.endDate, current.session);
          for (const [year, units] of perYear) {
            await this.balances.post(
              current.employeeId,
              year,
              'ADJUSTMENT',
              units,
              `Hoàn phép năm do hủy đơn ${id} (${current.startDate} -> ${current.endDate})`,
              ctx,
              id,
            );
          }
        }
        if (current.leaveType === 'COMPENSATORY' && this.overtime) {
          await this.overtime.refundOnLeaveCancel(current, ctx);
        }
      }

      const cancelled = (await this.requests.findById(id))!;
      await this.audit.record(
        ctx,
        AUDIT_ACTIONS.LEAVE_REQUEST_CANCELLED,
        { type: 'leave_request', id },
        {
          employeeId: current.employeeId,
          leaveType: current.leaveType,
          previousStatus: current.status,
          startDate: current.startDate,
          endDate: current.endDate,
          cancelReason: finalReason,
        },
      );
      return { previous: current, cancelled };
    });

    if (result.previous.status === 'APPROVED') {
      await this.workSchedules?.scheduleLeaveSync(result.previous);
    }
    await this.emitLeaveSync(result.cancelled);
    return result.cancelled;
  }

  async deleteByAdmin(id: string, ctx: ActorContext): Promise<LeaveRequest> {
    const previous = await inAsyncTransaction(this.db, async () => {
      const current = await this.requests.findById(id);
      if (!current) {
        throw new NotFoundError('Không tìm thấy đơn nghỉ.', 'LEAVE_REQUEST_NOT_FOUND');
      }

      if (this.hrmLocks) {
        const emp = (await this.employees.findByIds([current.employeeId])).get(current.employeeId);
        await this.hrmLocks.assertDateRangeUnlockedForLeave(
          emp?.department,
          current.startDate,
          current.endDate,
          ctx,
          { explicitOnly: true },
        );
      }

      if (current.status === 'APPROVED') {
        await this.workSchedules?.clearOverridesForLeave?.(current);
        if (current.leaveType === 'ANNUAL' && this.balances) {
          const perYear = durationUnitsByYear(current.startDate, current.endDate, current.session);
          for (const [year, units] of perYear) {
            await this.balances.post(
              current.employeeId,
              year,
              'ADJUSTMENT',
              units,
              `Hoàn phép năm do quản trị xóa đơn ${id} (${current.startDate} -> ${current.endDate})`,
              ctx,
              id,
            );
          }
        }
        if (current.leaveType === 'COMPENSATORY' && this.overtime) {
          await this.overtime.refundOnLeaveCancel(current, ctx);
        }
      }

      const now = this.clock.now().toISOString();
      await this.requests.softDelete(id, now);

      await this.audit.record(
        ctx,
        AUDIT_ACTIONS.LEAVE_REQUEST_DELETED,
        { type: 'leave_request', id },
        {
          employeeId: current.employeeId,
          leaveType: current.leaveType,
          status: current.status,
          startDate: current.startDate,
          endDate: current.endDate,
        },
      );

      return current;
    });

    if (previous.status === 'APPROVED') {
      await this.workSchedules?.scheduleLeaveSync(previous);
    }
    await this.emitLeaveSync(previous, { deleted: true });
    return previous;
  }
}
