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
};
