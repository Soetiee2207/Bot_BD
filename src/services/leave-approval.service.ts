import { inImmediateTransaction, type Db } from '../database/connection.js';
import type { LeaveRequest, LeaveTransaction } from '../domain/entities.js';
import {
  WEEKLY_MAX_SESSIONS_PER_WEEK,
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
import type { LeaveBalanceService } from './leave-balance.service.js';

export interface ApprovalResult {
  request: LeaveRequest;
  transactions: LeaveTransaction[];
}

/**
 * Approval and rejection of PENDING leave requests by the HCNS manager.
 *
 * Atomicity guarantee: status transition, annual-leave ledger deduction and
 * audit log all happen inside one `BEGIN IMMEDIATE` transaction. If any step
 * fails (e.g. insufficient balance, already decided, unique index on
 * `(leave_request_id, year)`), the whole transaction rolls back, so a request
 * can never be APPROVED without its deduction or deducted twice.
 */
export class LeaveApprovalService {
  constructor(
    private readonly db: Db,
    private readonly requests: LeaveRequestRepository,
    private readonly balances: LeaveBalanceService,
    private readonly audit: AuditService,
    private readonly clock: Clock,
    private readonly employees?: EmployeeRepository,
  ) {}

  approve(requestId: string, ctx: ActorContext): ApprovalResult {
    const adminId = this.requireAdmin(ctx);

    return inImmediateTransaction(this.db, () => {
      const current = this.requests.findById(requestId);
      if (!current) {
        throw new NotFoundError('Không tìm thấy đơn nghỉ.', 'LEAVE_REQUEST_NOT_FOUND');
      }
      this.assertDecidable(current);

      if (this.employees) {
        const emp = this.employees.findById(current.employeeId);
        if (!emp || !emp.isActive) {
          throw new BusinessRuleError(
            'Nhân viên không tồn tại hoặc đã ngừng hoạt động.',
            'EMPLOYEE_INACTIVE',
          );
        }
      }

      // Confirmed rule #1: if a past-dated WEEKLY request was queued as PENDING,
      // approving it must check the 1-session/week limit BEFORE updating status
      // so we return a clean BusinessRuleError (422) rather than hitting the
      // partial unique index uq_leave_requests_weekly_approved with a raw SQLite error.
      if (current.leaveType === 'WEEKLY' && current.weekKey) {
        const approvedInWeek = this.requests.countApprovedWeekly(
          current.employeeId,
          current.weekKey,
        );
        if (approvedInWeek >= WEEKLY_MAX_SESSIONS_PER_WEEK) {
          throw new BusinessRuleError(
            `Nhân viên đã sử dụng đủ ${WEEKLY_MAX_SESSIONS_PER_WEEK} buổi nghỉ tuần trong tuần ${current.weekKey}.`,
            'WEEKLY_LIMIT_EXCEEDED',
            { weekKey: current.weekKey },
          );
        }
      }

      // Guard against approving a request that conflicts with an already-APPROVED request
      const overlappingApproved = this.requests
        .findActiveOverlapping(current.employeeId, current.startDate, current.endDate)
        .filter(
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
      const updated = this.requests.transitionStatus({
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
          const tx = this.balances.post(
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

      const approved = this.requests.findById(current.id)!;
      this.audit.record(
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
  }

  reject(requestId: string, rawInput: unknown, ctx: ActorContext): LeaveRequest {
    const adminId = this.requireAdmin(ctx);
    const input = parseOrThrow(leaveRejectSchema, rawInput);

    return inImmediateTransaction(this.db, () => {
      const current = this.requests.findById(requestId);
      if (!current) {
        throw new NotFoundError('Không tìm thấy đơn nghỉ.', 'LEAVE_REQUEST_NOT_FOUND');
      }
      this.assertDecidable(current);

      const now = this.clock.now().toISOString();
      const updated = this.requests.transitionStatus({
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

      const rejected = this.requests.findById(current.id)!;
      this.audit.record(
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
    });
  }

  private assertDecidable(request: LeaveRequest): void {
    if (request.status === 'APPROVED' || request.status === 'REJECTED') {
      throw new ConflictError(
        `Đơn nghỉ đã ở trạng thái kết thúc (${request.status}), không thể xử lý lại.`,
        'LEAVE_REQUEST_ALREADY_DECIDED',
        { currentStatus: request.status },
      );
    }
  }

  private requireAdmin(ctx: ActorContext): string {
    if (ctx.actorType !== 'ADMIN' || !ctx.adminId) {
      throw new ForbiddenError('Chỉ tài khoản quản lý HCNS mới được duyệt đơn.');
    }
    return ctx.adminId;
  }
}
