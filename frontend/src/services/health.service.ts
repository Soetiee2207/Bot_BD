import { apiClient } from './api.client';
import type { BackendHealthResponse } from '../types/api.types';

export const healthService = {
  /**
   * Check Backend & Database Health status
   * Calls GET /api/health
   */
  async checkHealth(): Promise<BackendHealthResponse> {
    const response = await apiClient.get<BackendHealthResponse>('/health');
    return response.data;
  },
};
