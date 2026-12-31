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

export type LeaveStatus = 'SUBMITTED' | 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
export type LeaveType =
  | 'WEEKLY'
  | 'ANNUAL'
  | 'UNPAID'
  | 'COMPENSATORY'
  | 'HOLIDAY_COMP'
  | 'WEEKLY_COMP'
  | 'INSURANCE'
  | 'MATERNITY'
  | 'BUSINESS_TRIP'
  | 'HOLIDAY'
  | 'REGIME';
export type LeaveSession = 'MORNING' | 'AFTERNOON' | 'FULL_DAY';
