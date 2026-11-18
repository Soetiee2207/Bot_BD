import type {
  Employee,
  LeaveBalanceSummary,
  LeaveRequest,
  LeaveTransaction,
} from '../domain/entities.js';
import {
  LEAVE_SESSION_LABELS,
  LEAVE_STATUS_LABELS,
  LEAVE_TYPE_LABELS,
  unitsToDays,
} from '../domain/leave.js';

/**
 * Formats a leave-balance summary for API responses.
 * Note: `usedWeeklySessions` is intentionally kept in sessions (buổi) and is
 * NEVER converted to leave days (confirmed rule #8).
 */
export function presentBalanceSummary(s: LeaveBalanceSummary) {
  return {
    employeeId: s.employeeId,
    year: s.year,
    annualLimitDays: unitsToDays(s.annualLimitUnits),
    monthlyLimitDays: unitsToDays(s.monthlyLimitUnits),
    creditedDays: unitsToDays(s.creditedUnits),
    carriedOverDays: unitsToDays(s.carriedOverUnits),
    usedAnnualDays: unitsToDays(s.usedAnnualUnits),
    remainingAnnualDays: unitsToDays(s.remainingAnnualUnits),
    usedWeeklySessions: s.usedWeeklySessions,
    usedUnpaidDays: unitsToDays(s.usedUnpaidUnits),
    usedCompensatoryDays: unitsToDays(s.usedCompensatoryUnits),
  };
}

export function presentTransaction(t: LeaveTransaction) {
  return {
    id: t.id,
    employeeId: t.employeeId,
    year: t.year,
    leaveRequestId: t.leaveRequestId,
    transactionType: t.transactionType,
    amountDays: unitsToDays(t.amountUnits),
    balanceAfterDays: unitsToDays(t.balanceAfterUnits),
    notes: t.notes,
    createdBy: t.createdBy,
    createdAt: t.createdAt,
  };
}

export function presentEmployee(
  e: Employee,
  balances?: LeaveBalanceSummary[],
  transactions?: LeaveTransaction[],
) {
  return {
    id: e.id,
    employeeCode: e.employeeCode,
    fullName: e.fullName,
    phone: e.phone,
    zaloUserId: e.zaloUserId,
    isActive: e.isActive,
    createdAt: e.createdAt,
    updatedAt: e.updatedAt,
    ...(balances !== undefined ? { balances: balances.map(presentBalanceSummary) } : {}),
    ...(transactions !== undefined ? { transactions: transactions.map(presentTransaction) } : {}),
  };
}

export function presentLeaveRequest(r: LeaveRequest, employee?: Employee | null) {
  return {
    id: r.id,
    employeeId: r.employeeId,
    ...(employee
      ? {
          employee: {
            id: employee.id,
            employeeCode: employee.employeeCode,
            fullName: employee.fullName,
            phone: employee.phone,
          },
        }
      : {}),
    zaloGroupId: r.zaloGroupId,
    source: r.source,
    sourceMessageId: r.sourceMessageId,
    rawMessage: r.rawMessage,
    leaveType: r.leaveType,
    leaveTypeLabel: LEAVE_TYPE_LABELS[r.leaveType],
    session: r.session,
    sessionLabel: LEAVE_SESSION_LABELS[r.session],
    startDate: r.startDate,
    endDate: r.endDate,
    dayCount: r.dayCount,
    durationUnits: r.durationUnits,
    // Weekly leave is tracked in sessions (buổi), not converted to annual leave days.
    ...(r.leaveType === 'WEEKLY'
      ? { durationSessions: r.durationUnits }
      : { durationDays: unitsToDays(r.durationUnits) }),
    weekKey: r.weekKey,
    reason: r.reason,
    status: r.status,
    statusLabel: LEAVE_STATUS_LABELS[r.status],
    decidedBy: r.decidedBy,
    decidedAt: r.decidedAt,
    rejectionReason: r.rejectionReason,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
}
