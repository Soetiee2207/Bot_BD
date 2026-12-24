import { apiClient } from './api.client';
import { downloadBlob } from '@/lib/file-utils';
import type {
  WeeklyMaintenanceState,
  WeeklyMaintenanceTemplateSummary,
  WeeklyMaintenanceViewResponse,
} from '@/types/weekly-maintenance.types';

function extractFileNameFromDisposition(headerValue: unknown, fallback: string): string {
  if (typeof headerValue !== 'string') return fallback;
  const match = /filename="?([^";]+)"?/i.exec(headerValue);
  return match?.[1]?.trim() || fallback;
}

export const weeklyMaintenanceService = {
  async getView(params?: {
    department?: string;
    startDate?: string;
  }): Promise<WeeklyMaintenanceViewResponse> {
    const response = await apiClient.get<{ data: WeeklyMaintenanceViewResponse }>(
      '/weekly-maintenance/view',
      { params },
    );
    return response.data.data;
  },

  async uploadTemplate(payload: {
    department?: string;
    name?: string;
    fileName: string;
    contentBase64: string;
  }): Promise<WeeklyMaintenanceTemplateSummary> {
    const response = await apiClient.post<{ data: WeeklyMaintenanceTemplateSummary }>(
      '/weekly-maintenance/templates',
      payload,
      { timeout: 60000 },
    );
    return response.data.data;
  },

  async generate(payload: {
    department?: string;
    startDate?: string;
    mode?: 'AUTO' | 'AI' | 'RULE';
  }): Promise<{
    view: WeeklyMaintenanceViewResponse;
    mode: 'RULE_BASED' | 'AI_OPENROUTER';
    modelUsed: string | null;
    fallbackReason: string | null;
  }> {
    const response = await apiClient.post<{
      data: {
        view: WeeklyMaintenanceViewResponse;
        mode: 'RULE_BASED' | 'AI_OPENROUTER';
        modelUsed: string | null;
        fallbackReason: string | null;
      };
    }>('/weekly-maintenance/generate', payload, {
      timeout: 120000,
    });
    return response.data.data;
  },

  async saveState(payload: {
    department?: string;
    startDate?: string;
    state: WeeklyMaintenanceState;
  }): Promise<WeeklyMaintenanceViewResponse> {
    const response = await apiClient.put<{ data: WeeklyMaintenanceViewResponse }>(
      '/weekly-maintenance/state',
      payload,
    );
    return response.data.data;
  },

  async downloadExcel(params?: { department?: string; startDate?: string }): Promise<void> {
    const response = await apiClient.get<Blob>('/weekly-maintenance/export', {
      params,
      responseType: 'blob',
    });
    const fallbackName = `BC_Tuan_${params?.startDate ?? 'current'}.xlsx`;
    const fileName = extractFileNameFromDisposition(
      response.headers['content-disposition'],
      fallbackName,
    );
    downloadBlob(response.data, fileName);
  },
};
