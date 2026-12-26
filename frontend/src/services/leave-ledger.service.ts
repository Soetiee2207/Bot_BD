import { apiClient } from './api.client';
import { downloadBlob } from '@/lib/file-utils';

export interface LeaveLedgerDayEntry {
  shiftCode: string;
  note: string | null;
  isManual: boolean;
}

export interface LeaveLedgerCounters {
  TN: number;
  L: number;
  BL: number;
  NT: number;
  BT: number;
  NB: number;
  OL: number;
  BH: number;
  TS: number;
  NO: number;
}

export interface LeaveLedgerRow {
  employeeId: string;
  employeeCode: string;
  fullName: string;
  department: string | null;
  position: string | null;
  isActive: boolean;
  contractDate: string | null;
  annualEntitlementDays: number;
  seniorityDays: number;
  carryOverDays: number;
  carryOverExpiryDate: string | null;
  totalEntitlementDays: number;
  notes: string | null;
  monthDays: Record<string, LeaveLedgerDayEntry>;
  monthSummary: LeaveLedgerCounters & { remainingEndOfMonth: number; isOverdrawn: boolean };
  ytdSummary: LeaveLedgerCounters & { remainingEndOfYear: number; isOverdrawn: boolean };
  monthlyBreakdown: Array<{ month: number; tn: number; cumulativeTn: number; remaining: number }>;
}

export interface LeaveLedgerResponse {
  year: number;
  month: number;
  daysInMonth: number;
  rows: LeaveLedgerRow[];
}

export const leaveLedgerService = {
  async getLedger(params: {
    year: number;
    month: number;
    department?: string;
    status?: 'ACTIVE' | 'INACTIVE' | 'ALL';
    search?: string;
  }): Promise<LeaveLedgerResponse> {
    const res = await apiClient.get<{ data: LeaveLedgerResponse }>('/leave-ledger', { params });
    return res.data.data;
  },

  async setCell(payload: {
    department?: string;
    employeeId: string;
    workDate: string;
    shiftCode: string;
    cellNote?: string | null;
  }): Promise<{ deleted?: boolean; shiftCode: string; cellNote: string | null }> {
    const res = await apiClient.put<{
      data: { deleted?: boolean; shiftCode: string; cellNote: string | null };
    }>('/leave-ledger/cell', payload);
    return res.data.data;
  },

  async updateConfig(
    employeeId: string,
    payload: {
      year: number;
      contractDate?: string | null;
      annualEntitlementDays?: number;
      seniorityDaysOverride?: number | null;
      carryOverDays?: number;
      carryOverExpiryDate?: string | null;
      notes?: string | null;
    }
  ): Promise<void> {
    await apiClient.put(`/leave-ledger/config/${employeeId}`, payload);
  },

  async downloadExcel(params: {
    year: number;
    month: number;
    department?: string;
  }): Promise<void> {
    const res = await apiClient.get<Blob>('/leave-ledger/export-excel', {
      params,
      responseType: 'blob',
    });
    const name = `BANG_PHEP_THANG_${String(params.month).padStart(2, '0')}_${params.year}.xlsx`;
    downloadBlob(res.data, name);
  },
};
