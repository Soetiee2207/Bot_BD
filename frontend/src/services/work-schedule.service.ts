import { apiClient } from './api.client';
import { downloadBlob } from '@/lib/file-utils';
import type {
  WorkScheduleTemplateSummary,
  WorkScheduleWeekResponse,
} from '@/types/work-schedule.types';

function extractFileNameFromDisposition(headerValue: unknown, fallback: string): string {
  if (typeof headerValue !== 'string') return fallback;
  const match = /filename="?([^";]+)"?/i.exec(headerValue);
  return match?.[1]?.trim() || fallback;
}

export const workScheduleService = {
  async listTemplates(department?: string): Promise<WorkScheduleTemplateSummary[]> {
    const response = await apiClient.get<{ data: WorkScheduleTemplateSummary[] }>(
      '/work-schedules/templates',
      { params: department ? { department } : undefined }
    );
    return response.data.data;
  },

  async uploadTemplate(payload: {
    department?: string;
    name?: string;
    fileName: string;
    contentBase64: string;
  }): Promise<WorkScheduleTemplateSummary> {
    const response = await apiClient.post<{ data: WorkScheduleTemplateSummary }>(
      '/work-schedules/templates/upload',
      payload
    );
    return response.data.data;
  },

  async getWeek(params: {
    department?: string;
    weekKey?: string;
    date?: string;
  }): Promise<WorkScheduleWeekResponse> {
    const response = await apiClient.get<{ data: WorkScheduleWeekResponse }>(
      '/work-schedules/week',
      { params }
    );
    return response.data.data;
  },

  async syncWeek(payload: {
    department?: string;
    weekKey: string;
  }): Promise<{
    department: string;
    weekKey: string;
    fileName: string;
    lastSyncedAt: string;
  }> {
    const response = await apiClient.post<{
      data: { department: string; weekKey: string; fileName: string; lastSyncedAt: string };
    }>('/work-schedules/week/sync', payload);
    return response.data.data;
  },

  async downloadWeekExcel(params: {
    department?: string;
    weekKey: string;
  }): Promise<void> {
    const response = await apiClient.get<Blob>('/work-schedules/week/export', {
      params,
      responseType: 'blob',
    });
    const fallbackName = `Lich_Lam_Viec_${params.department ?? 'Dept'}_${params.weekKey}.xlsx`;
    const fileName = extractFileNameFromDisposition(
      response.headers['content-disposition'],
      fallbackName
    );
    downloadBlob(response.data, fileName);
  },

  async setCell(payload: {
    department?: string;
    employeeId: string;
    workDate: string;
    shiftCode: string;
    cellNote?: string | null;
    hasLunch?: boolean | null;
    hasDinner?: boolean | null;
    isManualMealOverride?: boolean;
    resetToTemplate?: boolean;
  }): Promise<{ deleted?: boolean; shiftCode: string; cellNote: string | null }> {
    const res = await apiClient.put<{
      data: { deleted?: boolean; shiftCode: string; cellNote: string | null };
    }>('/work-schedules/cell', payload);
    return res.data.data;
  },

  async batchCells(payload: {
    department?: string;
    items: Array<{ employeeId: string; workDate: string }>;
    shiftCode: string;
    cellNote?: string | null;
    resetToTemplate?: boolean;
  }): Promise<{ updatedCount: number }> {
    const res = await apiClient.post<{ data: { updatedCount: number } }>(
      '/work-schedules/batch-cells',
      payload
    );
    return res.data.data;
  },

  async rowFill(payload: {
    department?: string;
    employeeId: string;
    weekKey: string;
    mode: 'COPY_PREVIOUS_WEEK' | 'FILL_SHIFT_PATTERN' | 'CLEAR_ROW';
    workShiftCode?: string;
  }): Promise<{ affected: number }> {
    const res = await apiClient.post<{ data: { affected: number } }>(
      '/work-schedules/row-fill',
      payload
    );
    return res.data.data;
  },

  async bulkFill(payload: {
    department?: string;
    weekKey: string;
    mode: 'COPY_PREVIOUS_WEEK' | 'CLEAR_WEEK';
  }): Promise<{ affected: number }> {
    const res = await apiClient.post<{ data: { affected: number } }>(
      '/work-schedules/bulk-fill',
      payload
    );
    return res.data.data;
  },

  async setWeekLock(payload: {
    department?: string;
    weekKey: string;
    isLocked: boolean;
    reason?: string | null;
  }): Promise<{ isLocked: boolean; reason: string | null }> {
    const res = await apiClient.put<{ data: { isLocked: boolean; reason: string | null } }>(
      '/work-schedules/week-lock',
      payload
    );
    return res.data.data;
  },

  async listAuditLogs(params: {
    department?: string;
    weekKey?: string;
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
    }>('/work-schedules/audit-logs', { params });
    return res.data.data;
  },

  async importWeek(payload: {
    department?: string;
    weekKey?: string;
    fileName: string;
    contentBase64: string;
  }): Promise<{
    weekKey: string;
    updatedCells: number;
    matchedEmployees: number;
    unmatchedNames: string[];
  }> {
    const res = await apiClient.post<{
      data: {
        weekKey: string;
        updatedCells: number;
        matchedEmployees: number;
        unmatchedNames: string[];
      };
    }>('/work-schedules/import-week', payload);
    return res.data.data;
  },
};
