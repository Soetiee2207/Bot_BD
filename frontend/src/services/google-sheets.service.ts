import { apiClient } from './api.client';
import type { GoogleSheetsStatusSnapshot } from '@/types/google-sheets.types';

export const googleSheetsService = {
  async getStatus(): Promise<GoogleSheetsStatusSnapshot> {
    const response = await apiClient.get<{ data: GoogleSheetsStatusSnapshot }>(
      '/reports/google-sheets/status'
    );
    return response.data.data;
  },

  async syncNow(): Promise<GoogleSheetsStatusSnapshot> {
    const response = await apiClient.post<{ data: GoogleSheetsStatusSnapshot }>(
      '/reports/google-sheets/sync',
      {}
    );
    return response.data.data;
  },
};
