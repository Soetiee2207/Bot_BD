import type {
  Employee,
  EmployeeCompHoursSummary,
  LeaveBalanceSummary,
  LeaveRequest,
  LeaveTransaction,
} from '../domain/entities.js';
import {
  LEAVE_SESSION_LABELS,
  LEAVE_STATUS_LABELS,
  LEAVE_TYPE_EXCEL_CODES,
  LEAVE_TYPE_LABELS,
  formatLeaveExcelSymbol,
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

export interface EmployeeZaloLinkInfo {
  botId: string | null;
  botCode: string | null;
  botName: string | null;
  zaloUserId: string;
  updatedAt: string;
}

export function presentEmployee(
  e: Employee,
  balances?: LeaveBalanceSummary[],
  transactions?: LeaveTransaction[],
  compHours?: EmployeeCompHoursSummary,
  zaloLinks?: EmployeeZaloLinkInfo[],
) {
  return {
    id: e.id,
    employeeCode: e.employeeCode,
    fullName: e.fullName,
    department: e.department,
    position: e.position,
    teamName: e.teamName,
    canRegisterZalo: e.canRegisterZalo,
    phone: e.phone,
    zaloUserId: e.zaloUserId,
    isActive: e.isActive,
    includeInLunch: e.includeInLunch !== false,
    includeInDinner: e.includeInDinner !== false,
    compHoursAvailable: compHours?.availableHours ?? 0,
    compHoursPending: compHours?.pendingHours ?? 0,
    createdAt: e.createdAt,
    updatedAt: e.updatedAt,
    ...(balances !== undefined ? { balances: balances.map(presentBalanceSummary) } : {}),
    ...(transactions !== undefined ? { transactions: transactions.map(presentTransaction) } : {}),
    ...(zaloLinks !== undefined ? { zaloLinks } : {}),
  };
}

export function presentLeaveRequest(
  r: LeaveRequest,
  employee?: Employee | null,
  adminNamesById?: Map<string, string>,
) {
  return {
    id: r.id,
    employeeId: r.employeeId,
    ...(employee
      ? {
          employee: {
            id: employee.id,
            employeeCode: employee.employeeCode,
            fullName: employee.fullName,
            department: employee.department,
            position: employee.position,
            phone: employee.phone,
          },
        }
      : {}),
    zaloGroupId: r.zaloGroupId,
    zaloBotId: r.zaloBotId,
    source: r.source,
    sourceMessageId: r.sourceMessageId,
    rawMessage: r.rawMessage,
    leaveType: r.leaveType,
    leaveTypeLabel: LEAVE_TYPE_LABELS[r.leaveType],
    leaveTypeCode: LEAVE_TYPE_EXCEL_CODES[r.leaveType],
    excelSymbol: formatLeaveExcelSymbol(r.leaveType, r.session, r.compHours),
    session: r.session,
    sessionLabel: LEAVE_SESSION_LABELS[r.session],
    startDate: r.startDate,
    endDate: r.endDate,
    dayCount: r.dayCount,
    durationUnits: r.durationUnits,
    compHours: r.compHours ?? null,
    // Weekly leave is tracked in sessions (buổi), not converted to annual leave days.
    ...(r.leaveType === 'WEEKLY'
      ? { durationSessions: r.durationUnits }
      : { durationDays: unitsToDays(r.durationUnits) }),
    weekKey: r.weekKey,
    reason: r.reason,
    status: r.status,
    statusLabel: LEAVE_STATUS_LABELS[r.status],
    decidedBy: r.decidedBy,
    decidedByName: r.decidedBy ? (adminNamesById?.get(r.decidedBy) ?? null) : null,
    decidedAt: r.decidedAt,
    rejectionReason: r.rejectionReason,
    cancelledBy: r.cancelledBy ?? null,
    cancelledByName: r.cancelledBy ? (adminNamesById?.get(r.cancelledBy) ?? null) : null,
    cancelledAt: r.cancelledAt ?? null,
    cancelReason: r.cancelReason ?? null,
    exportedAt: r.exportedAt ?? null,
    exportedBy: r.exportedBy ?? null,
    exportedByName: r.exportedBy ? (adminNamesById?.get(r.exportedBy) ?? null) : null,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
}
