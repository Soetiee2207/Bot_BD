import type { LeaveSession, LeaveSource, LeaveStatus, LeaveType } from './leave.js';

export interface Employee {
  id: string;
  employeeCode: string;
  fullName: string;
  department: string | null;
  position: string | null;
  teamName: string | null;
  canRegisterZalo: boolean;
  phone: string | null;
  zaloUserId: string | null;
  isActive: boolean;
  includeInLunch?: boolean;
  includeInDinner?: boolean;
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
  zaloBotId: string | null;
  source: LeaveSource;
  sourceMessageId: string | null;
  rawMessage: string | null;
  leaveType: LeaveType;
  session: LeaveSession;
  startDate: string;
  endDate: string;
  dayCount: number;
  durationUnits: number;
  compHours: number | null;
  weekKey: string | null;
  reason: string | null;
  status: LeaveStatus;
  decidedBy: string | null;
  decidedAt: string | null;
  rejectionReason: string | null;
  cancelledBy?: string | null;
  cancelledAt?: string | null;
  cancelReason?: string | null;
  exportedAt?: string | null;
  exportedBy?: string | null;
  externalSyncId?: string | null;
  createdAt: string;
  updatedAt: string;
}

export const ADMIN_ROLES = ['SUPER_ADMIN', 'DEPARTMENT_MANAGER'] as const;
export type AdminRole = (typeof ADMIN_ROLES)[number];

export interface AdminUser {
  id: string;
  username: string;
  passwordHash: string;
  fullName: string;
  role: AdminRole;
  department: string | null;
  isActive: boolean;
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

export type ZaloBotMode = 'disabled' | 'polling' | 'webhook';
export type ZaloBotScope = 'LEAVE' | 'WORK_REPORT' | 'BOTH';

export interface ZaloBot {
  id: string;
  code: string;
  name: string;
  department: string;
  botName: string | null;
  mode: ZaloBotMode;
  botScope: ZaloBotScope;
  isActive: boolean;
  isDefault: boolean;
  botTokenEnc: string;
  webhookSecretEnc: string | null;
  autoRegisterGroups: boolean;
  restrictToDepartment: boolean;
  senderTitle: string;
  footerText: string;
  createdAt: string;
  updatedAt: string;
}

export interface BotMessageTemplate {
  id: string;
  botId: string;
  templateKey: string;
  content: string;
  updatedAt: string;
}

export type ZaloGroupType = 'LEAVE' | 'WORK_REPORT' | 'BOTH';

export interface ZaloGroup {
  id: string;
  zaloGroupId: string;
  name: string;
  botId: string | null;
  groupType: ZaloGroupType;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export type ZaloInboxSource = 'WEBHOOK' | 'POLLING';
export type ZaloInboxStatus = 'RECEIVED' | 'PROCESSING' | 'PROCESSED' | 'FAILED' | 'DEAD_LETTER';

export interface ZaloInboxEvent {
  id: string;
  botId: string | null;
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

export interface WorkScheduleTemplate {
  id: string;
  department: string;
  name: string;
  originalFileName: string;
  sheetName: string;
  filePath: string;
  parsedGridJson: string;
  isActive: boolean;
  uploadedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WorkScheduleWeek {
  id: string;
  templateId: string;
  department: string;
  weekKey: string;
  weekStart: string;
  weekEnd: string;
  copyFilePath: string;
  lastSyncedAt: string;
  createdAt: string;
  updatedAt: string;
}

export type OvertimeStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

export interface OvertimeRecord {
  id: string;
  employeeId: string;
  workDate: string;
  startTime: string | null;
  endTime: string | null;
  hours: number;
  workDescription: string;
  status: OvertimeStatus;
  decidedBy: string | null;
  decidedAt: string | null;
  rejectionReason: string | null;
  recordedByEmployeeId: string | null;
  source: 'ZALO' | 'ADMIN';
  sourceMessageId: string | null;
  zaloGroupId: string | null;
  zaloBotId: string | null;
  exportedAt?: string | null;
  exportedBy?: string | null;
  externalSyncId?: string | null;
  createdAt: string;
}

export interface CompHourTransaction {
  id: string;
  employeeId: string;
  deltaHours: number;
  reason: string;
  refOvertimeId: string | null;
  refLeaveRequestId: string | null;
  createdBy: string | null;
  createdAt: string;
}

export interface EmployeeCompHoursSummary {
  employeeId: string;
  availableHours: number;
  pendingHours: number;
  usableHours: number;
}

export const WORK_REPORT_TEAM_KEYS = [
  'TO_MAY',
  'TO_CANH_QUAN',
  'TO_BVTV',
  'TO_PHUN_TUOI',
] as const;
export type WorkReportTeamKey = (typeof WORK_REPORT_TEAM_KEYS)[number];

export const WORK_REPORT_TEAM_LABELS: Record<WorkReportTeamKey, string> = {
  TO_MAY: 'Tổ Máy',
  TO_CANH_QUAN: 'Tổ Cảnh quan',
  TO_BVTV: 'Tổ Phun tưới – Nhóm Bảo vệ thực vật',
  TO_PHUN_TUOI: 'Tổ Phun tưới – Nhóm Tưới nước',
};

export const WORK_REPORT_TEAM_SECTION_PREFIXES: Record<WorkReportTeamKey, string> = {
  TO_MAY: '1.',
  TO_CANH_QUAN: '2.',
  TO_BVTV: '3A.',
  TO_PHUN_TUOI: '3B.',
};

export type WorkReportTemplateKind = 'DAILY_REPORT' | 'DAILY_PLAN';
export type WorkReportEntryType = 'DONE' | 'NEXT_PLAN';

export interface WorkReportTemplate {
  id: string;
  templateKind: WorkReportTemplateKind;
  name: string;
  originalFileName: string;
  filePath: string;
  isActive: boolean;
  uploadedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DailyWorkReport {
  id: string;
  reportDate: string;
  reportTemplateId: string | null;
  reportCopyPath: string | null;
  planTemplateId: string | null;
  planCopyPath: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DailyWorkReportEntry {
  id: string;
  reportId: string;
  teamKey: WorkReportTeamKey;
  entryType: WorkReportEntryType;
  sortOrder: number;
  content: string;
  adjustmentNote: string | null;
  completionPct: string | null;
  submittedByEmployeeId: string | null;
  sourceMessageId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DailyWorkPlanItem {
  id: string;
  reportId: string;
  planDate: string;
  teamKey: WorkReportTeamKey;
  employeeId: string | null;
  employeeDisplayName: string;
  shiftTime: string | null;
  task1: string | null;
  task1Pct: string | null;
  task2: string | null;
  task2Pct: string | null;
  task3: string | null;
  task3Pct: string | null;
  note: string | null;
  submittedByEmployeeId: string | null;
  sourceMessageId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TimesheetTemplate {
  id: string;
  department: string;
  name: string;
  originalFileName: string;
  sheetName: string;
  filePath: string;
  parsedLayoutJson: string;
  isActive: boolean;
  uploadedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TimesheetPeriodRecord {
  id: string;
  templateId: string;
  department: string;
  periodKey: string; // YYYY-MM (representing 21/(M-1) -> 20/M)
  year: number;
  month: number;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  copyFilePath: string;
  lastSyncedAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface TimesheetCellOverride {
  id: string;
  department: string;
  employeeId: string;
  workDate: string; // YYYY-MM-DD
  overrideValue: string;
  sourceCode: string | null;
  note: string | null;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WorkScheduleCellOverride {
  id: string;
  department: string;
  employeeId: string;
  workDate: string; // YYYY-MM-DD
  shiftCode: string;
  cellNote: string | null;
  hasLunch?: boolean | null;
  hasDinner?: boolean | null;
  isManualMealOverride?: boolean;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DepartmentMealConfig {
  department: string;
  displayName: string;
  extraLunchPerDay: number;
  extraDinnerPerDay: number;
  updatedBy: string | null;
  updatedAt: string;
}

export interface DepartmentShiftRule {
  id: string;
  department: string;
  shiftCode: string;
  category:
    | 'WORK'
    | 'WEEKLY_OFF'
    | 'ANNUAL_LEAVE'
    | 'COMP_OFF'
    | 'HOLIDAY'
    | 'UNPAID_LEAVE'
    | 'SICK_LEAVE'
    | 'BUSINESS_TRIP';
  countsAsWork: boolean;
  workDaysWeight: number;
  countsAsLunch: boolean;
  countsAsDinner: boolean;
  timesheetSymbol: string | null;
  leaveLedgerBucket: string | null;
  description: string | null;
  sortOrder: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface WorkScheduleWeekLock {
  id: string;
  department: string;
  weekKey: string;
  isLocked: boolean;
  status?: 'LOCKED' | 'UNLOCKED' | null;
  reason: string | null;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface OvertimePeriodLock {
  id: string;
  department: string;
  year: number;
  month: number;
  isLocked: boolean;
  note: string | null;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export const SYNC_TOPICS = [
  'LOCKS',
  'WORK_SCHEDULE',
  'TIMESHEET',
  'OVERTIME',
  'LEAVE_REQUEST',
  'LEAVE_CONFIG',
  'SHIFT_RULES',
  'EMPLOYEES',
] as const;
export type SyncTopic = (typeof SYNC_TOPICS)[number];

export type SyncOrigin = 'BOT_BAODUONG' | 'HRM_SYSTEM';
export type SyncOutboxStatus = 'PENDING' | 'PROCESSING' | 'SENT' | 'FAILED' | 'DEAD_LETTER';

export interface SyncOutboxEvent {
  id: string;
  eventId: string;
  topic: SyncTopic;
  payloadJson: string;
  status: SyncOutboxStatus;
  attempts: number;
  nextRetryAt: string | null;
  lastError: string | null;
  createdAt: string;
  processedAt: string | null;
}

export interface SyncInboxEvent {
  eventId: string;
  origin: SyncOrigin;
  topic: SyncTopic;
  receivedAt: string;
}

export interface TimesheetPeriodLock {
  id: string;
  department: string;
  periodKey: string;
  isLocked: boolean;
  note: string | null;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface LeaveLedgerConfig {
  id: string;
  employeeId: string;
  year: number;
  contractDate: string | null;
  annualEntitlementDays: number;
  seniorityDaysOverride: number | null;
  carryOverDays: number;
  carryOverExpiryDate: string | null;
  notes: string | null;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
}
