import { apiClient } from './api.client';
import type {
  LeaveRequest,
  LeaveRequestDetail,
  LeaveRequestListParams,
  LeaveRequestListResponse,
} from '@/types/leave-request.types';

export const leaveRequestService = {
  async list(params: LeaveRequestListParams = {}): Promise<LeaveRequestListResponse> {
    const response = await apiClient.get<LeaveRequestListResponse>('/leave-requests', {
      params,
    });
    return response.data;
  },

  async listAll(
    params: Omit<LeaveRequestListParams, 'page' | 'limit'> = {}
  ): Promise<{ items: LeaveRequest[]; total: number }> {
    const limit = 200;
    const first = await leaveRequestService.list({ ...params, page: 1, limit });
    const all = [...first.data];
    const totalPages = Math.ceil(first.meta.total / limit);
    for (let page = 2; page <= totalPages; page += 1) {
      const next = await leaveRequestService.list({ ...params, page, limit });
      all.push(...next.data);
    }
    return { items: all, total: first.meta.total };
  },

  async getById(id: string): Promise<LeaveRequestDetail> {
    const response = await apiClient.get<{ data: LeaveRequestDetail }>(
      `/leave-requests/${id}`
    );
    return response.data.data;
  },

  async approve(id: string): Promise<LeaveRequestDetail> {
    const response = await apiClient.post<{ data: LeaveRequestDetail }>(
      `/leave-requests/${id}/approve`,
      {}
    );
    return response.data.data;
  },

  async reject(id: string, rejectionReason: string): Promise<LeaveRequest> {
    const response = await apiClient.post<{ data: LeaveRequest }>(
      `/leave-requests/${id}/reject`,
      { rejectionReason }
    );
    return response.data.data;
  },
};
