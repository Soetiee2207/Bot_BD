import { apiClient } from './api.client';
import { downloadBlob } from '@/lib/file-utils';
import type {
  TimesheetPeriodViewResponse,
  TimesheetTemplateSummary,
} from '@/types/timesheet.types';

function extractFileNameFromDisposition(headerValue: unknown, fallback: string): string {
  if (typeof headerValue !== 'string') return fallback;
  const match = /filename="?([^";]+)"?/i.exec(headerValue);
  return match?.[1]?.trim() || fallback;
}

export const timesheetService = {
  async getView(params: {
    department?: string;
    periodKey?: string;
    year?: number;
    month?: number;
    fillFutureWorkdays?: boolean;
  }): Promise<TimesheetPeriodViewResponse> {
    const response = await apiClient.get<{ data: TimesheetPeriodViewResponse }>(
      '/timesheets/view',
      { params }
    );
    return response.data.data;
  },

  async uploadTemplate(payload: {
    department?: string;
    name?: string;
    fileName: string;
    contentBase64: string;
  }): Promise<TimesheetTemplateSummary> {
    const response = await apiClient.post<{ data: TimesheetTemplateSummary }>(
      '/timesheets/templates',
      payload
    );
    return response.data.data;
  },

  async syncPeriod(payload: {
    department?: string;
    periodKey?: string;
    year?: number;
    month?: number;
    fillFutureWorkdays?: boolean;
  }): Promise<{
    department: string;
    periodKey: string;
    fileName: string;
    lastSyncedAt: string;
  }> {
    const response = await apiClient.post<{
      data: { department: string; periodKey: string; fileName: string; lastSyncedAt: string };
    }>('/timesheets/sync', payload);
    return response.data.data;
  },

  async setCellOverride(payload: {
    department?: string;
    employeeId: string;
    workDate: string;
    overrideValue: string;
    sourceCode?: string | null;
    note?: string | null;
  }): Promise<void> {
    await apiClient.put('/timesheets/cells', payload);
  },

  async clearCellOverride(params: {
    department?: string;
    employeeId: string;
    workDate: string;
  }): Promise<void> {
    await apiClient.delete('/timesheets/cells', { params });
  },

  async batchCells(payload: {
    department?: string;
    items: Array<{ employeeId: string; workDate: string }>;
    overrideValue?: string;
    sourceCode?: string | null;
    note?: string | null;
    resetToSchedule?: boolean;
  }): Promise<{ updatedCount: number }> {
    const res = await apiClient.post<{ data: { updatedCount: number } }>(
      '/timesheets/batch-cells',
      payload
    );
    return res.data.data;
  },

  async setLock(payload: {
    department?: string;
    periodKey: string;
    isLocked: boolean;
    note?: string | null;
  }): Promise<{ isLocked: boolean; note: string | null }> {
    const res = await apiClient.put<{ data: { isLocked: boolean; note: string | null } }>(
      '/timesheets/lock',
      payload
    );
    return res.data.data;
  },

  async listAuditLogs(params: {
    department?: string;
    limit?: number;
  }): Promise<Array<{
    id: string;
    action: string;
    adminName: string;
    targetId: string | null;
    details: Record<string, unknown> | null;
    createdAt: string;
  }>> {
    const res = await apiClient.get<{
      data: Array<{
        id: string;
        action: string;
        adminName: string;
        targetId: string | null;
        details: Record<string, unknown> | null;
        createdAt: string;
      }>;
    }>('/timesheets/audit-logs', { params });
    return res.data.data;
  },

  async downloadExcel(params: {
    department?: string;
    periodKey?: string;
    year?: number;
    month?: number;
    fillFutureWorkdays?: boolean;
  }): Promise<void> {
    const response = await apiClient.get<Blob>('/timesheets/export', {
      params,
      responseType: 'blob',
    });
    const fallbackName = `Bang_Cham_Cong_${params.department ?? 'BD'}_${params.periodKey ?? 'current'}.xlsx`;
    const fileName = extractFileNameFromDisposition(
      response.headers['content-disposition'],
      fallbackName
    );
    downloadBlob(response.data, fileName);
  },
};
