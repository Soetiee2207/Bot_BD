export type OvertimeStatus = 'PENDING' | 'APPROVED' | 'REJECTED';
export type OvertimeStatusFilter = OvertimeStatus | 'PROCESSED';
export type OvertimeSortBy = 'workDate' | 'hours' | 'createdAt' | 'employeeName';
export type OvertimeSortDir = 'asc' | 'desc';

export interface OvertimeRecordItem {
  id: string;
  employeeId: string;
  employee: {
    id: string;
    employeeCode: string;
    fullName: string;
    position?: string | null;
    teamName: string | null;
  } | null;
  workDate: string;
  startTime: string | null;
  endTime: string | null;
  hours: number;
  workDescription: string;
  status: OvertimeStatus;
  decidedBy: string | null;
  decidedByName?: string | null;
  decidedAt: string | null;
  rejectionReason: string | null;
  exportedAt?: string | null;
  exportedBy?: string | null;
  exportedByName?: string | null;
  recordedByEmployeeId?: string | null;
  source: 'ZALO' | 'ADMIN';
  createdAt: string;
}

export interface OvertimeListSummary {
  totalRecords: number;
  totalHours: number;
  approvedHours: number;
  pendingHours: number;
  employeeCount: number;
}

export interface OvertimeListParams {
  status?: OvertimeStatusFilter;
  employeeId?: string;
  teamName?: string;
  position?: string;
  source?: 'ZALO' | 'ADMIN';
  search?: string;
  from?: string;
  to?: string;
  exportStatus?: 'all' | 'unexported' | 'exported';
  sortBy?: OvertimeSortBy;
  sortDir?: OvertimeSortDir;
  page?: number;
  limit?: number;
}

export interface OvertimeListResponse {
  data: OvertimeRecordItem[];
  meta: {
    total: number;
    page: number;
    limit: number;
    summary: OvertimeListSummary;
    pendingTotal: number;
  };
}

export interface CompHourTransactionItem {
  id: string;
  employeeId: string;
  deltaHours: number;
  reason: string;
  refOvertimeId: string | null;
  refLeaveRequestId: string | null;
  createdBy: string | null;
  createdAt: string;
}

export interface EmployeeCompHourDetail {
  summary: {
    employeeId: string;
    availableHours: number;
    pendingHours: number;
    usableHours: number;
  };
  transactions: CompHourTransactionItem[];
}

export interface OvertimeBatchApproveResult {
  approved: Array<OvertimeRecordItem & { balance: EmployeeCompHourDetail['summary'] }>;
  failed: Array<{ id: string; code: string; message: string }>;
  approvedCount: number;
  failedCount: number;
}
