export type GoogleSheetsSyncState = 'IDLE' | 'RUNNING' | 'SUCCEEDED' | 'FAILED';

export interface GoogleSheetsSyncSummary {
  employeeRows: number;
  leaveRequestRows: number;
  transactionRows: number;
}

export interface GoogleSheetsStatusSnapshot {
  enabled: boolean;
  configured: boolean;
  status: GoogleSheetsSyncState;
  lastSyncedAt: string | null;
  lastError: string | null;
  lastSummary: GoogleSheetsSyncSummary | null;
}
