import { apiClient } from './api.client';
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
    const url = URL.createObjectURL(response.data);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', fileName);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  },
};
