import type { LeaveSession, LeaveType } from './api.types';

export interface TimesheetDayMeta {
  date: string;
  year: number;
  month: number;
  day: number;
  weekdayIndex: number;
  weekdayLabel: string;
  isSunday: boolean;
}

export interface TimesheetMonthGroup {
  year: number;
  month: number;
  label: string;
  startIndex: number;
  count: number;
}

export interface TimesheetPeriodRange {
  periodKey: string; // YYYY-MM
  year: number;
  month: number;
  prevYear: number;
  prevMonth: number;
  startDate: string; // YYYY-MM-DD (21st of previous month)
  endDate: string;   // YYYY-MM-DD (20th of current month)
  totalDays: number;
  sundayCount: number;
  standardWorkDays: number;
  headerRangeLabel: string;
  days: TimesheetDayMeta[];
  monthGroups: TimesheetMonthGroup[];
}

export interface TimesheetTemplateSummary {
  id: string;
  department: string;
  name: string;
  originalFileName: string;
  sheetName: string;
  employeeCount: number;
  uploadedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export type TimesheetMismatchStatus = 'MATCH' | 'UNDER' | 'OVER';

export interface TimesheetDayCell {
  date: string;
  value: string;
  sourceCode: string | null;
  workValue: number;
  leaveValue: number;
  holidayValue: number;
  isPastOrToday: boolean;
  isManualOverride: boolean;
  overrideNote: string | null;
  scheduleCode?: string | null;
  overtimeHours: number;
  overtimeEntries: Array<{
    id: string;
    startTime?: string | null;
    endTime?: string | null;
    hours: number;
    workDescription: string;
  }>;
  leaves: Array<{
    id: string;
    leaveType: LeaveType;
    leaveTypeLabel: string;
    session: LeaveSession;
    sessionLabel: string;
    compHours: number | null;
    symbol: string;
    reason: string | null;
  }>;
}

export interface TimesheetRowSummary {
  standardWorkDays: number;
  workedDays: number;
  paidLeaveDays: number;
  holidayDays: number;
  unpaidOffDays: number;
  ntDays: number;
  otherOffDays: number;
  actualWorkDays: number;
  variance: number;
  mismatchStatus: TimesheetMismatchStatus;
  overtimeHours: number;
  compLeaveHours: number;
  workDays: number;
  npDays: number;
  otherLeaveDays: number;
}

export interface TimesheetCompanySummary {
  totalEmployees: number;
  matchCount: number;
  mismatchCount: number;
  underCount: number;
  overCount: number;
  totalActualWorkDays: number;
  totalPaidLeaveDays: number;
  totalOvertimeHours: number;
  totalCompLeaveHours: number;
}

export interface TimesheetRow {
  rowNumber: number | null;
  stt: number;
  employeeId: string | null;
  fullName: string;
  position: string;
  teamName: string | null;
  employeeCode: string;
  hasManualOverride: boolean;
  cells: TimesheetDayCell[];
  summary: TimesheetRowSummary;
}

export interface TimesheetPeriodViewResponse {
  hasTemplate: boolean;
  department: string;
  today: string;
  period: TimesheetPeriodRange;
  template: TimesheetTemplateSummary | null;
  companySummary: TimesheetCompanySummary;
  rows: TimesheetRow[];
  lastSyncedAt: string | null;
  lock?: {
    isLocked: boolean;
    note: string | null;
    updatedAt: string | null;
    updatedBy: string | null;
  };
}

export interface BackupFileInfo {
  fileName: string;
  backupDate: string;
  sizeBytes: number;
  sha256: string | null;
  createdAt: string;
  mirroredToDriveSyncDir: boolean;
}

export interface BackupStatusDto {
  enabled: boolean;
  storageDir: string;
  dailyHour: number;
  dbRetentionDays: number;
  workReportFileRetentionDays: number;
  yearlyFileGraceDays: number;
  keepDriveOnCleanup?: boolean;
  googleDriveSyncDir: string | null;
  googleDriveApiEnabled: boolean;
  googleDriveFolderId?: string | null;
  googleDriveFolderUrl?: string | null;
  lastBackupAt: string | null;
  lastBackupFileName: string | null;
  lastBackupError: string | null;
  lastRetentionAt: string | null;
  backups: BackupFileInfo[];
}

export interface RetentionCleanupResult {
  deletedDailyReportFiles: number;
  deletedDailyPlanFiles: number;
  deletedYearlyScheduleFiles: number;
  deletedYearlyTimesheetFiles: number;
  deletedOldDbBackups: number;
  deletedDriveFiles: number;
}
