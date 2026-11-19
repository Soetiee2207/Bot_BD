export type LeaveTransactionType =
  | 'OPENING_BALANCE'
  | 'CARRY_OVER'
  | 'ADJUSTMENT'
  | 'DEDUCT_ANNUAL';

export interface LeaveBalanceSummary {
  employeeId: string;
  year: number;
  annualLimitDays: number;
  monthlyLimitDays: number;
  creditedDays: number;
  carriedOverDays: number;
  usedAnnualDays: number;
  remainingAnnualDays: number;
  usedWeeklySessions: number;
  usedUnpaidDays: number;
  usedCompensatoryDays: number;
}

export interface LeaveTransaction {
  id: string;
  employeeId: string;
  year: number;
  leaveRequestId: string | null;
  transactionType: LeaveTransactionType;
  amountDays: number;
  balanceAfterDays: number;
  notes: string | null;
  createdBy: string | null;
  createdAt: string;
}

export interface CreateLeaveBalanceYearPayload {
  year: number;
  annualLimitDays: number;
  monthlyLimitDays: number;
  openingBalanceDays?: number;
  notes?: string;
}

export interface UpdateLeaveBalanceLimitsPayload {
  annualLimitDays?: number;
  monthlyLimitDays?: number;
}

export interface PostManualBalanceTransactionPayload {
  type: 'CARRY_OVER' | 'ADJUSTMENT';
  amountDays: number;
  notes: string;
}

export interface PostManualBalanceTransactionResult {
  transaction: LeaveTransaction;
  balance: LeaveBalanceSummary;
}
