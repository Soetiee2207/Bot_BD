export type WeeklyReportStatus = 'GENERATING' | 'COMPLETED' | 'FAILED';

export interface WeeklyReportItem {
  id: string;
  weekKey: string;
  weekStart: string;
  weekEnd: string;
  fileName: string;
  status: WeeklyReportStatus;
  fileSizeBytes: number;
  errorMessage: string | null;
  generatedAt: string | null;
  createdAt: string;
}
