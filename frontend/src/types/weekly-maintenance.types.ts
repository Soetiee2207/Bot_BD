export interface MaintenanceWeekDay {
  date: string;
  day: number;
  month: number;
  year: number;
  weekdayLabel: string; // T5..T4
}

export interface MaintenanceWeekRange {
  startDate: string;
  endDate: string;
  weekNumber: number;
  weekOfMonth: number;
  month: number;
  year: number;
  sheetName: string;
  days: MaintenanceWeekDay[];
}

export interface WeeklyMaintenanceCatalogItem {
  rowId: string;
  rowNumber: number;
  category: 'ROUTINE' | 'FIVE_S';
  sectionName: string;
  stt: string;
  taskName: string;
  defaultAssignee: string;
  resultWhenDone: string;
}

export interface ParsedWeeklyMaintenanceTemplate {
  sheetName: string;
  extraSection: {
    headerRow: number;
    startRow: number;
    endRow: number;
    defaultAssignee: string;
    defaultItems: Array<{ stt: string; taskName: string; assignee: string }>;
  };
  routineItems: WeeklyMaintenanceCatalogItem[];
  fiveSItems: WeeklyMaintenanceCatalogItem[];
  machineIssuesSection: {
    headerRow: number;
    startRow: number;
    endRow: number;
  };
  trainingSection: {
    headerRow: number;
    startRow: number;
    endRow: number;
  };
}

export interface WeeklyMaintenanceMarkState {
  days: Array<0 | 1>;
  note: string;
  assignee?: string;
  expectedCompletion?: string;
}

export interface WeeklyMaintenanceExtraTask {
  id: string;
  taskName: string;
  days: Array<0 | 1>;
  assignee: string;
  note: string;
  expectedCompletion?: string;
}

export interface WeeklyMaintenanceNoteRow {
  id: string;
  content: string;
  assignee?: string;
  note?: string;
}

export interface WeeklyMaintenanceUnmappedEntry {
  reportDate: string;
  teamKey: string;
  content: string;
  completionPct: string | null;
  reason?: string;
}

export interface WeeklyMaintenanceState {
  extraTasks: WeeklyMaintenanceExtraTask[];
  routineMarks: Record<string, WeeklyMaintenanceMarkState>;
  fiveSMarks: Record<string, WeeklyMaintenanceMarkState>;
  machineIssues: WeeklyMaintenanceNoteRow[];
  trainings: WeeklyMaintenanceNoteRow[];
  unmappedEntries: WeeklyMaintenanceUnmappedEntry[];
}

export interface DailyEntryForWeeklyAggregation {
  reportDate: string;
  teamKey: string;
  content: string;
  completionPct: string | null;
  adjustmentNote: string | null;
}

export interface WeeklyMaintenanceTemplateSummary {
  id: string;
  department: string;
  name: string;
  originalFileName: string;
  sheetName: string;
  routineCount: number;
  fiveSCount: number;
  uploadedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WeeklyMaintenanceViewResponse {
  department: string;
  weekRange: MaintenanceWeekRange;
  hasTemplate: boolean;
  template: WeeklyMaintenanceTemplateSummary | null;
  catalog: ParsedWeeklyMaintenanceTemplate;
  state: WeeklyMaintenanceState;
  dailyEntries: DailyEntryForWeeklyAggregation[];
  generatedByMode: 'MANUAL' | 'RULE_BASED' | 'AI_OPENROUTER';
  generatedModel: string | null;
  generatedAt: string | null;
  aiConfig: {
    enabled: boolean;
    model: string;
    fallbackModels: string[];
  };
}
