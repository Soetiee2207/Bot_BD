import { inAsyncTransaction, type AsyncDb } from '../database/async-db.js';
import { formatIsoWeekRangeVn } from '../domain/calendar.js';
import type { LeaveRequest, LeaveTransaction } from '../domain/entities.js';
import {
  WEEKLY_MAX_UNITS_PER_WEEK,
  durationUnitsByYear,
  sessionsOverlap,
} from '../domain/leave.js';
import type { EmployeeRepository } from '../repositories/employee.repository.js';
import type { LeaveRequestRepository } from '../repositories/leave-request.repository.js';
import type { Clock } from '../shared/clock.js';
import { BusinessRuleError, ConflictError, ForbiddenError, NotFoundError } from '../shared/errors.js';
import { parseOrThrow } from '../validators/common.js';
import { leaveRejectSchema } from '../validators/leave.validators.js';
import { AUDIT_ACTIONS, type ActorContext, type AuditService } from './audit.service.js';
import type { HrmLockService } from './hrm-lock.service.js';
import type { LeaveBalanceService } from './leave-balance.service.js';
import type { OvertimeService } from './overtime.service.js';
import type { WorkScheduleService } from './work-schedule.service.js';
import {
  expandIsoDateRange,
  mapBotLeaveToHrmShiftCode,
  type LeaveRequestSyncItemPayload,
} from '../integrations/hrm-sync/hrm-sync.types.js';

export interface ApprovalResult {
  request: LeaveRequest;
  transactions: LeaveTransaction[];
}

/**
 * Approval and rejection of PENDING leave requests by authorized managers.
 *
 * Atomicity guarantee: status transition, annual-leave ledger deduction and
 * audit log all happen inside one `BEGIN IMMEDIATE` transaction. If any step
 * fails (e.g. insufficient balance, already decided, unique index on
 * `(leave_request_id, year)`), the whole transaction rolls back, so a request
 * can never be APPROVED without its deduction or deducted twice.
 */
export class LeaveApprovalService {
  private onHrmSyncHook:
    | ((items: LeaveRequestSyncItemPayload[]) => Promise<void> | void)
    | null = null;

  setOnHrmSyncHook(
    hook: ((items: LeaveRequestSyncItemPayload[]) => Promise<void> | void) | null,
  ): void {
    this.onHrmSyncHook = hook;
  }

  private async emitLeaveSync(req: LeaveRequest): Promise<void> {
    if (!this.onHrmSyncHook || !this.employees) return;
    const emp = await this.employees.findById(req.employeeId);
    if (!emp) return;
    const dates = expandIsoDateRange(req.startDate, req.endDate);
    const shiftCode = mapBotLeaveToHrmShiftCode(req.leaveType, req.session);
    const status = req.status === 'SUBMITTED' ? 'PENDING' : req.status;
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
        updatedAt: nowIso,
      })),
    );
  }

  constructor(
    private readonly db: AsyncDb,
    private readonly requests: LeaveRequestRepository,
    private readonly balances: LeaveBalanceService,
    private readonly audit: AuditService,
    private readonly clock: Clock,
    private readonly employees?: EmployeeRepository,
    private readonly workSchedules?: Pick<WorkScheduleService, 'scheduleLeaveSync'> &
      Partial<Pick<WorkScheduleService, 'clearOverridesForLeave'>>,
    private readonly overtime?: OvertimeService,
    private readonly hrmLocks?: HrmLockService,
  ) {}

  async approve(requestId: string, ctx: ActorContext): Promise<ApprovalResult> {
    const adminId = this.requireAdmin(ctx);

    const result = await inAsyncTransaction(this.db, async () => {
      const current = await this.requests.findById(requestId);
      if (!current) {
        throw new NotFoundError('Không tìm thấy đơn nghỉ.', 'LEAVE_REQUEST_NOT_FOUND');
      }
      this.assertDecidable(current);

      if (this.employees) {
        const emp = await this.employees.findById(current.employeeId);
        if (!emp || !emp.isActive) {
          throw new BusinessRuleError(
            'Nhân viên không tồn tại hoặc đã ngừng hoạt động.',
            'EMPLOYEE_INACTIVE',
          );
        }
        if (this.hrmLocks) {
          await this.hrmLocks.assertDateRangeUnlockedForLeave(
            emp.department,
            current.startDate,
            current.endDate,
            ctx,
            { explicitOnly: true },
          );
        }
      } else if (this.hrmLocks) {
        await this.hrmLocks.assertDateRangeUnlockedForLeave(
          'BD',
          current.startDate,
          current.endDate,
          ctx,
          { explicitOnly: true },
        );
      }

      // Check the 1-day (2-unit)/week limit BEFORE updating status so we return
      // a clean BusinessRuleError (422) rather than hitting the DB trigger.
      if (current.leaveType === 'WEEKLY' && current.weekKey) {
        const usedUnitsInWeek = await this.requests.sumApprovedWeeklyUnits(
          current.employeeId,
          current.weekKey,
        );
        if (usedUnitsInWeek + current.durationUnits > WEEKLY_MAX_UNITS_PER_WEEK) {
          throw new BusinessRuleError(
            `Nhân viên đã sử dụng hết hạn mức nghỉ tuần (${formatIsoWeekRangeVn(current.weekKey)}, tối đa 1 ngày / ${WEEKLY_MAX_UNITS_PER_WEEK} buổi mỗi tuần).`,
            'WEEKLY_LIMIT_EXCEEDED',
            { weekKey: current.weekKey },
          );
        }
      }

      // Guard against approving a request that conflicts with an already-APPROVED request
      const overlappingApproved = (
        await this.requests.findActiveOverlapping(current.employeeId, current.startDate, current.endDate)
      ).filter(
        (r) =>
          r.id !== current.id &&
          r.status === 'APPROVED' &&
          sessionsOverlap(r.session, current.session),
      );
      if (overlappingApproved.length > 0) {
        throw new ConflictError(
          'Đơn nghỉ bị trùng lịch với một đơn đã được duyệt khác.',
          'LEAVE_OVERLAP',
          { conflictingRequestIds: overlappingApproved.map((r) => r.id) },
        );
      }

      const now = this.clock.now().toISOString();
      const updated = await this.requests.transitionStatus({
        id: current.id,
        expectedStatus: current.status,
        newStatus: 'APPROVED',
        decidedBy: adminId,
        decidedAt: now,
        rejectionReason: null,
      });
      if (!updated) {
        throw new ConflictError('Đơn nghỉ đã được xử lý trước đó.', 'LEAVE_REQUEST_ALREADY_DECIDED');
      }

      const transactions: LeaveTransaction[] = [];

      // Confirmed rule #7: deduct annual leave ONLY when an ANNUAL request is APPROVED.
      // Note: trigger `trg_leave_transactions_deduct_requires_approved` requires the
      // request status to already be 'APPROVED' when the ledger row is inserted.
      if (current.leaveType === 'ANNUAL') {
        const perYear = durationUnitsByYear(current.startDate, current.endDate, current.session);
        for (const [year, units] of perYear) {
          const yearEndIso = `${year}-12-31`;
          const segmentEnd = current.endDate <= yearEndIso ? current.endDate : yearEndIso;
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
              {
                year,
                month: segmentMonth,
                availableDays: availableForMonth / 2,
                requestedDays: units / 2,
              },
            );
          }

          const tx = await this.balances.post(
            current.employeeId,
            year,
            'DEDUCT_ANNUAL',
            -units,
            `Trừ phép năm cho đơn ${current.id} (${current.startDate} -> ${current.endDate})`,
            ctx,
            current.id,
          );
          transactions.push(tx);
        }
      }

      if (current.leaveType === 'COMPENSATORY' && this.overtime) {
        await this.overtime.deductOnLeaveApproval(current, ctx);
      }

      const approved = (await this.requests.findById(current.id))!;
      await this.workSchedules?.clearOverridesForLeave?.(approved);
      await this.audit.record(
        ctx,
        AUDIT_ACTIONS.LEAVE_REQUEST_APPROVED,
        { type: 'leave_request', id: approved.id },
        {
          employeeId: approved.employeeId,
          leaveType: approved.leaveType,
          session: approved.session,
          startDate: approved.startDate,
          endDate: approved.endDate,
          durationUnits: approved.durationUnits,
          deductedTransactions: transactions.map((t) => ({
            id: t.id,
            year: t.year,
            amountUnits: t.amountUnits,
            balanceAfterUnits: t.balanceAfterUnits,
          })),
        },
      );

      return { request: approved, transactions };
    });

    await this.workSchedules?.scheduleLeaveSync(result.request);
    await this.emitLeaveSync(result.request);
    return result;
  }

  async reject(requestId: string, rawInput: unknown, ctx: ActorContext): Promise<LeaveRequest> {
    const adminId = this.requireAdmin(ctx);
    const input = parseOrThrow(leaveRejectSchema, rawInput);

    return inAsyncTransaction(this.db, async () => {
      const current = await this.requests.findById(requestId);
      if (!current) {
        throw new NotFoundError('Không tìm thấy đơn nghỉ.', 'LEAVE_REQUEST_NOT_FOUND');
      }
      this.assertDecidable(current);

      if (this.hrmLocks) {
        const emp = this.employees ? await this.employees.findById(current.employeeId) : null;
        await this.hrmLocks.assertDateRangeUnlockedForLeave(
          emp?.department,
          current.startDate,
          current.endDate,
          ctx,
          { explicitOnly: true },
        );
      }

      const now = this.clock.now().toISOString();
      const updated = await this.requests.transitionStatus({
        id: current.id,
        expectedStatus: current.status,
        newStatus: 'REJECTED',
        decidedBy: adminId,
        decidedAt: now,
        rejectionReason: input.rejectionReason,
      });
      if (!updated) {
        throw new ConflictError('Đơn nghỉ đã được xử lý trước đó.', 'LEAVE_REQUEST_ALREADY_DECIDED');
      }

      const rejected = (await this.requests.findById(current.id))!;
      await this.audit.record(
        ctx,
        AUDIT_ACTIONS.LEAVE_REQUEST_REJECTED,
        { type: 'leave_request', id: rejected.id },
        {
          employeeId: rejected.employeeId,
          leaveType: rejected.leaveType,
          startDate: rejected.startDate,
          endDate: rejected.endDate,
          rejectionReason: rejected.rejectionReason,
        },
      );
      return rejected;
    }).then(async (rejected) => {
      await this.emitLeaveSync(rejected);
      return rejected;
    });
  }

  private assertDecidable(request: LeaveRequest): void {
    if (request.status === 'APPROVED' || request.status === 'REJECTED' || request.status === 'CANCELLED') {
      throw new ConflictError(
        `Đơn nghỉ đã ở trạng thái kết thúc (${request.status}), không thể xử lý lại.`,
        'LEAVE_REQUEST_ALREADY_DECIDED',
        { currentStatus: request.status },
      );
    }
  }

  private requireAdmin(ctx: ActorContext): string {
    if (ctx.actorType !== 'ADMIN' || !ctx.adminId) {
      throw new ForbiddenError('Chỉ tài khoản quản lý Bảo Dưỡng mới được duyệt đơn.');
    }
    return ctx.adminId;
  }
}
