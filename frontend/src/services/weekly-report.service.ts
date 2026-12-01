import { apiClient } from './api.client';
import { downloadBlob } from '@/lib/file-utils';
import type { WeeklyReportItem } from '@/types/weekly-report.types';

export const weeklyReportService = {
  async list(): Promise<WeeklyReportItem[]> {
    const response = await apiClient.get<{ data: WeeklyReportItem[] }>('/reports/weekly');
    return response.data.data;
  },

  async download(id: string, fileName: string): Promise<void> {
    const response = await apiClient.get<Blob>(`/reports/weekly/${id}/download`, {
      responseType: 'blob',
    });
    downloadBlob(response.data, fileName);
  },
};
