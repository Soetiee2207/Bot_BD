export type WorkReportTeamKey = 'TO_MAY' | 'TO_CANH_QUAN' | 'TO_BVTV' | 'TO_PHUN_TUOI';
export type WorkReportTemplateKind = 'DAILY_REPORT' | 'DAILY_PLAN';
export type WorkReportEntryType = 'DONE' | 'NEXT_PLAN';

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

export interface TeamHeadcountSummary {
  teamKey: WorkReportTeamKey;
  teamLabel: string;
  totalEmployees: number;
  morningPresent: number;
  afternoonPresent: number;
  leaveNamesText: string;
}

export interface DailyWorkApprovedLeave {
  id?: string;
  isScheduleDefault?: boolean;
  employeeId: string;
  employeeCode: string;
  fullName: string;
  teamName: string | null;
  leaveType: string;
  session: string;
  compHours: number | null;
}

export interface DailyPlanTemplateRowDef {
  employeeId: string | null;
  employeeCode: string | null;
  employeeDisplayName: string;
}

export interface DailyPlanLayoutBlock {
  teamKey: WorkReportTeamKey;
  teamDisplayName: string;
  shiftTime: string;
  teamBgHex: string;
  teamTextDark: boolean;
  timeBgHex: string;
  task1Header: string;
  task2Header: string;
  task3Header: string;
  noteHeader: string;
  rows: DailyPlanTemplateRowDef[];
}

export interface DailyPlanLayout {
  responsiblePerson: string;
  weatherText: string;
  rainText: string;
  blocks: DailyPlanLayoutBlock[];
}

export interface WorkReportDeadlineSettings {
  enabled: boolean;
  deadlineTime: string; // HH:mm
}

export interface TeamSubmissionStatus {
  teamKey: WorkReportTeamKey;
  teamLabel: string;
  hasReport: boolean;
  reportSubmittedAt: string | null;
  reportLateSeconds: number;
  hasPlan: boolean;
  planSubmittedAt: string | null;
  planLateSeconds: number;
  isComplete: boolean;
}

export interface WorkReportDeadlineAlertInfo {
  alertDate: string;
  deadlineTime: string;
  sentGroupCount: number;
  sentAt: string;
}

export interface DailyWorkViewResponse {
  date: string;
  nextDate: string;
  report: DailyWorkReport | null;
  entries: DailyWorkReportEntry[];
  planItems: DailyWorkPlanItem[];
  headcounts: TeamHeadcountSummary[];
  nextDateHeadcounts?: TeamHeadcountSummary[];
  approvedLeaves: DailyWorkApprovedLeave[];
  nextDayPlan?: {
    date: string;
    report: DailyWorkReport | null;
    planItems: DailyWorkPlanItem[];
    approvedLeaves: DailyWorkApprovedLeave[];
    layout?: DailyPlanLayout;
  };
  templates: WorkReportTemplate[];
  deadlineSettings?: WorkReportDeadlineSettings;
  teamStatuses?: TeamSubmissionStatus[];
  deadlineAlert?: WorkReportDeadlineAlertInfo | null;
}
