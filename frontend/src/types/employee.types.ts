import type { LeaveBalanceSummary, LeaveTransaction } from './leave-balance.types';

export interface Employee {
  id: string;
  employeeCode: string;
  fullName: string;
  department: string | null;
  phone: string | null;
  zaloUserId: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  balances?: LeaveBalanceSummary[];
  transactions?: LeaveTransaction[];
}

export interface EmployeeListParams {
  search?: string;
  isActive?: 'true' | 'false';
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
  phone?: string | null;
  zaloUserId?: string | null;
  isActive?: boolean;
}

export interface UpdateEmployeePayload {
  employeeCode?: string;
  fullName?: string;
  department?: string | null;
  phone?: string | null;
  zaloUserId?: string | null;
  isActive?: boolean;
}
