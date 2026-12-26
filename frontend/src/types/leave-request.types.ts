import type { LeaveSession, LeaveStatus, LeaveType } from './api.types';
import type { LeaveTransaction } from './leave-balance.types';

export type LeaveSource = 'ZALO' | 'ADMIN';

export interface LeaveRequestEmployeeSummary {
  id: string;
  employeeCode: string;
  fullName: string;
  department: string | null;
  position: string | null;
  phone: string | null;
}

export interface LeaveRequest {
  id: string;
  employeeId: string;
  employee?: LeaveRequestEmployeeSummary;
  zaloGroupId: string | null;
  zaloBotId: string | null;
  source: LeaveSource;
  sourceMessageId: string | null;
  rawMessage: string | null;
  leaveType: LeaveType;
  leaveTypeLabel: string;
  leaveTypeCode?: string;
  excelSymbol?: string;
  session: LeaveSession;
  sessionLabel: string;
  startDate: string;
  endDate: string;
  dayCount: number;
  durationUnits: number;
  compHours?: number | null;
  durationSessions?: number;
  durationDays?: number;
  weekKey: string | null;
  reason: string | null;
  status: LeaveStatus;
  statusLabel: string;
  decidedBy: string | null;
  decidedByName?: string | null;
  decidedAt: string | null;
  rejectionReason: string | null;
  cancelledBy?: string | null;
  cancelledByName?: string | null;
  cancelledAt?: string | null;
  cancelReason?: string | null;
  exportedAt?: string | null;
  exportedBy?: string | null;
  exportedByName?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface LeaveRequestDetail extends LeaveRequest {
  transactions: LeaveTransaction[];
}

export interface LeaveRequestListParams {
  status?: LeaveStatus;
  leaveType?: LeaveType;
  employeeId?: string;
  department?: string;
  position?: string;
  from?: string;
  to?: string;
  exportStatus?: 'all' | 'unexported' | 'exported';
  page?: number;
  limit?: number;
}

export interface LeaveRequestListResponse {
  data: LeaveRequest[];
  meta: {
    total: number;
    page: number;
    limit: number;
    counts?: {
      pending: number;
      approved: number;
      rejected: number;
      cancelled: number;
    };
  };
}
