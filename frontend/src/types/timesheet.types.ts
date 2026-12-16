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
  endDate: string;   // YYYY-MM-DD (21st of current month)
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

export interface TimesheetDayCell {
  date: string;
  value: string;
  isPastOrToday: boolean;
  isManualOverride: boolean;
  overrideNote: string | null;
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
  workDays: number;
  npDays: number;
  ntDays: number;
  otherLeaveDays: number;
  overtimeHours: number;
  compLeaveHours: number;
}

export interface TimesheetRow {
  rowNumber: number | null;
  stt: number;
  employeeId: string | null;
  fullName: string;
  position: string;
  teamName: string | null;
  employeeCode: string;
  cells: TimesheetDayCell[];
  summary: TimesheetRowSummary;
}

export interface TimesheetPeriodViewResponse {
  hasTemplate: boolean;
  department: string;
  today: string;
  period: TimesheetPeriodRange;
  template: TimesheetTemplateSummary | null;
  rows: TimesheetRow[];
  lastSyncedAt: string | null;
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
