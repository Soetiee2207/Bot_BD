import type { LeaveSession, LeaveSource, LeaveStatus, LeaveType } from './leave.js';

export interface Employee {
  id: string;
  employeeCode: string;
  fullName: string;
  department: string | null;
  phone: string | null;
  zaloUserId: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

/** Per-employee, per-year leave configuration. All amounts in units (0.5 day). */
export interface LeaveBalanceConfig {
  id: string;
  employeeId: string;
  year: number;
  annualLimitUnits: number;
  monthlyLimitUnits: number;
  createdAt: string;
  updatedAt: string;
}

/** Derived figures computed from the ledger and leave requests (never stored). */
export interface LeaveBalanceSummary {
  employeeId: string;
  year: number;
  annualLimitUnits: number;
  monthlyLimitUnits: number;
  /** Sum of OPENING_BALANCE + CARRY_OVER + ADJUSTMENT credits/debits. */
  creditedUnits: number;
  carriedOverUnits: number;
  usedAnnualUnits: number;
  remainingAnnualUnits: number;
  usedWeeklySessions: number;
  usedUnpaidUnits: number;
  usedCompensatoryUnits: number;
}

export const LEAVE_TRANSACTION_TYPES = [
  'OPENING_BALANCE',
  'CARRY_OVER',
  'ADJUSTMENT',
  'DEDUCT_ANNUAL',
] as const;
export type LeaveTransactionType = (typeof LEAVE_TRANSACTION_TYPES)[number];

export interface LeaveTransaction {
  id: string;
  employeeId: string;
  year: number;
  leaveRequestId: string | null;
  transactionType: LeaveTransactionType;
  amountUnits: number;
  balanceAfterUnits: number;
  notes: string | null;
  createdBy: string | null;
  createdAt: string;
}

export interface LeaveRequest {
  id: string;
  employeeId: string;
  zaloGroupId: string | null;
  source: LeaveSource;
  sourceMessageId: string | null;
  rawMessage: string | null;
  leaveType: LeaveType;
  session: LeaveSession;
  startDate: string;
  endDate: string;
  dayCount: number;
  durationUnits: number;
  weekKey: string | null;
  reason: string | null;
  status: LeaveStatus;
  decidedBy: string | null;
  decidedAt: string | null;
  rejectionReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdminUser {
  id: string;
  username: string;
  passwordHash: string;
  fullName: string;
  lastLoginAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Session {
  id: string; // sha256(token)
  adminId: string;
  csrfToken: string;
  expiresAt: string;
  ipAddress: string | null;
  userAgent: string | null;
  createdAt: string;
  lastSeenAt: string;
}

export type AuditActorType = 'ADMIN' | 'SYSTEM' | 'BOT';

export interface AuditLog {
  id: string;
  actorType: AuditActorType;
  adminId: string | null;
  action: string;
  targetType: string | null;
  targetId: string | null;
  details: unknown;
  ipAddress: string | null;
  createdAt: string;
}

export interface ZaloGroup {
  id: string;
  zaloGroupId: string;
  name: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export type ZaloInboxSource = 'WEBHOOK' | 'POLLING';
export type ZaloInboxStatus = 'RECEIVED' | 'PROCESSING' | 'PROCESSED' | 'FAILED' | 'DEAD_LETTER';

export interface ZaloInboxEvent {
  id: string;
  source: ZaloInboxSource;
  eventName: string;
  sourceMessageId: string | null;
  zaloChatId: string | null;
  zaloUserId: string | null;
  payloadJson: string;
  status: ZaloInboxStatus;
  attempts: number;
  maxAttempts: number;
  nextRetryAt: string | null;
  lastError: string | null;
  replySent: boolean;
  processedAt: string | null;
  createdAt: string;
  updatedAt: string;
}
