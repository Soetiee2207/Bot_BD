export interface ApiErrorDetail {
  field: string;
  message: string;
}

export interface ApiErrorResponse {
  error: {
    code: string;
    message: string;
    details?: ApiErrorDetail[];
  };
}

export interface BackendHealthResponse {
  status: 'ok' | string;
  database: 'connected' | 'error' | string;
  schemaVersion: number;
  timestamp: string;
}

export type LeaveStatus = 'SUBMITTED' | 'PENDING' | 'APPROVED' | 'REJECTED';
export type LeaveType = 'WEEKLY' | 'ANNUAL' | 'UNPAID' | 'COMPENSATORY';
export type LeaveSession = 'MORNING' | 'AFTERNOON' | 'FULL_DAY';
