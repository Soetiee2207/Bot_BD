export interface SheetValueRange {
  range: string;
  values: Array<Array<string | number>>;
}

export interface GoogleSheetsClientPort {
  getSpreadsheetSheets(spreadsheetId: string): Promise<string[]>;
  addSheets(spreadsheetId: string, titles: string[]): Promise<void>;
  clearRanges(spreadsheetId: string, ranges: string[]): Promise<void>;
  batchUpdateValues(spreadsheetId: string, data: SheetValueRange[]): Promise<void>;
}

export class GoogleSheetsApiError extends Error {
  readonly statusCode: number | null;
  readonly retryable: boolean;

  constructor(
    message: string,
    opts: { statusCode?: number | null; retryable?: boolean; cause?: unknown } = {},
  ) {
    super(message, opts.cause !== undefined ? { cause: opts.cause } : undefined);
    this.name = 'GoogleSheetsApiError';
    this.statusCode = opts.statusCode ?? null;
    this.retryable = opts.retryable ?? false;
  }
}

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
