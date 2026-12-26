import type { LeaveBalanceSummary, LeaveTransaction } from './leave-balance.types';

export interface EmployeeZaloBotLink {
  botId: string | null;
  botCode: string | null;
  botName: string | null;
  zaloUserId: string;
  updatedAt: string;
}

export interface Employee {
  id: string;
  employeeCode: string;
  fullName: string;
  department: string | null;
  position: string | null;
  teamName: string | null;
  canRegisterZalo: boolean;
  phone: string | null;
  zaloUserId: string | null;
  zaloLinks?: EmployeeZaloBotLink[];
  isActive: boolean;
  includeInLunch?: boolean;
  includeInDinner?: boolean;
  compHoursAvailable?: number;
  compHoursPending?: number;
  createdAt: string;
  updatedAt: string;
  balances?: LeaveBalanceSummary[];
  transactions?: LeaveTransaction[];
}

export interface EmployeeListParams {
  search?: string;
  department?: string;
  position?: string;
  teamName?: string;
  canRegisterZalo?: 'true' | 'false';
  isActive?: 'true' | 'false';
  lite?: boolean;
  page?: number;
  limit?: number;
}

export interface EmployeePaginationMeta {
  total: number;
  page: number;
  limit: number;
}

export interface EmployeeListResponse {
  data: Employee[];
  meta: EmployeePaginationMeta;
}

export interface CreateEmployeePayload {
  employeeCode: string;
  fullName: string;
  department?: string | null;
  position?: string | null;
  teamName?: string | null;
  canRegisterZalo?: boolean;
  phone?: string | null;
  zaloUserId?: string | null;
  isActive?: boolean;
  includeInLunch?: boolean;
  includeInDinner?: boolean;
}

export interface UpdateEmployeePayload {
  employeeCode?: string;
  fullName?: string;
  department?: string | null;
  position?: string | null;
  teamName?: string | null;
  canRegisterZalo?: boolean;
  phone?: string | null;
  zaloUserId?: string | null;
  isActive?: boolean;
  includeInLunch?: boolean;
  includeInDinner?: boolean;
}
