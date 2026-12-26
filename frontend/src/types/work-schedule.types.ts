import type { LeaveSession, LeaveType } from './api.types';

export interface WorkScheduleTemplateSummary {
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

export interface WorkScheduleWeekRange {
  weekKey: string;
  isoWeekNumber: number;
  year: number;
  weekStart: string;
  weekEnd: string;
  dates: string[];
}

export interface WorkScheduleDayCellLeave {
  id: string;
  leaveType: LeaveType;
  leaveTypeLabel: string;
  session: LeaveSession;
  sessionLabel: string;
  symbol: string;
  reason: string | null;
}

export interface WorkScheduleDayCell {
  date: string;
  defaultValue: string;
  defaultBgColor: string | null;
  defaultTextColor: string | null;
  defaultBold: boolean;
  effectiveValue: string;
  isOverridden: boolean;
  isManualOverride?: boolean;
  cellNote?: string | null;
  isWeeklySwapped?: boolean;
  isWeekendRotated?: boolean;
  swappedBgColor?: string | null;
  overtimeHours?: number;
  overtimeEntries?: Array<{
    id: string;
    startTime?: string | null;
    endTime?: string | null;
    hours: number;
    workDescription: string;
  }>;
  leaves: WorkScheduleDayCellLeave[];
}

export interface WorkScheduleRow {
  rowNumber: number;
  stt: string;
  employeeId?: string | null;
  fullName: string;
  employeeCode: string;
  position: string;
  note: string;
  totalNb: number;
  totalNp: number;
  isDynamicEmployee?: boolean;
  cells: WorkScheduleDayCell[];
}

export interface WorkScheduleLegendItem {
  description: string;
  code: string;
  bgColor: string | null;
}

export interface WorkScheduleLegend {
  items: WorkScheduleLegendItem[];
  notes: string[];
}

export interface WorkScheduleWeekResponse {
  hasTemplate: boolean;
  department: string;
  weekRange: WorkScheduleWeekRange;
  template: WorkScheduleTemplateSummary | null;
  header: {
    companyName: string;
    scheduleTitle: string;
    hasTotalNb: boolean;
    hasTotalNp: boolean;
    hasNote: boolean;
  } | null;
  rows: WorkScheduleRow[];
  positions?: string[];
  legend: WorkScheduleLegend | null;
  lastSyncedAt: string | null;
  weekLock?: {
    isLocked: boolean;
    reason: string | null;
    updatedAt: string | null;
    updatedBy: string | null;
  };
}
