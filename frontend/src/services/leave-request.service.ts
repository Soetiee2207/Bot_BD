import { apiClient } from './api.client';
import { downloadBlob, extractFileNameFromDisposition } from '@/lib/file-utils';
import type { LeaveSession, LeaveType } from '@/types/api.types';
import type {
  LeaveRequest,
  LeaveRequestDetail,
  LeaveRequestListParams,
  LeaveRequestListResponse,
} from '@/types/leave-request.types';

export interface CreateLeaveRequestPayload {
  employeeCode: string;
  leaveType: LeaveType;
  session: LeaveSession;
  startDate: string;
  endDate?: string;
  compHours?: number | null;
  reason?: string | null;
}

export interface UpdateLeaveRequestPayload {
  leaveType?: LeaveType;
  session?: LeaveSession;
  startDate?: string;
  endDate?: string;
  compHours?: number | null;
  reason?: string | null;
}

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

  async create(payload: CreateLeaveRequestPayload): Promise<LeaveRequest> {
    const response = await apiClient.post<{ data: LeaveRequest }>('/leave-requests', payload);
    return response.data.data;
  },

  async update(id: string, payload: UpdateLeaveRequestPayload): Promise<LeaveRequest> {
    const response = await apiClient.patch<{ data: LeaveRequest }>(
      `/leave-requests/${id}`,
      payload
    );
    return response.data.data;
  },

  async delete(id: string): Promise<void> {
    await apiClient.delete(`/leave-requests/${id}`);
  },

  async approve(id: string): Promise<LeaveRequestDetail> {
    const response = await apiClient.post<{ data: LeaveRequestDetail }>(
      `/leave-requests/${id}/approve`,
      {}
    );
    return response.data.data;
  },

  async batchApprove(ids: string[]): Promise<{
    approved: LeaveRequestDetail[];
    failed: Array<{ id: string; code: string; message: string }>;
    approvedCount: number;
    failedCount: number;
  }> {
    const response = await apiClient.post<{
      data: {
        approved: LeaveRequestDetail[];
        failed: Array<{ id: string; code: string; message: string }>;
        approvedCount: number;
        failedCount: number;
      };
    }>('/leave-requests/batch-approve', { ids });
    return response.data.data;
  },

  async reject(id: string, rejectionReason: string): Promise<LeaveRequest> {
    const response = await apiClient.post<{ data: LeaveRequest }>(
      `/leave-requests/${id}/reject`,
      { rejectionReason }
    );
    return response.data.data;
  },

  async cancel(id: string, reason?: string): Promise<LeaveRequest> {
    const response = await apiClient.post<{ data: LeaveRequest }>(
      `/leave-requests/${id}/cancel`,
      { reason }
    );
    return response.data.data;
  },

  async resetExport(ids: string[]): Promise<{ resetCount: number }> {
    const response = await apiClient.post<{ data: { resetCount: number } }>(
      '/leave-requests/reset-export',
      { ids }
    );
    return response.data.data;
  },

  async downloadApprovedExcel(params?: {
    leaveType?: LeaveType;
    department?: string;
    position?: string;
    employeeId?: string;
    from?: string;
    to?: string;
    onlyUnexported?: boolean;
    markExported?: boolean;
  }): Promise<{ exportedCount: number }> {
    const query: Record<string, string | undefined> = {
      leaveType: params?.leaveType,
      department: params?.department,
      position: params?.position,
      employeeId: params?.employeeId,
      from: params?.from,
      to: params?.to,
      onlyUnexported: params?.onlyUnexported !== undefined ? String(params.onlyUnexported) : undefined,
      markExported: params?.markExported !== undefined ? String(params.markExported) : undefined,
    };
    const response = await apiClient.get<Blob>('/leave-requests/export', {
      params: query,
      responseType: 'blob',
    });
    const rangePart =
      params?.from && params?.to
        ? `${params.from}_den_${params.to}`
        : params?.from
          ? `tu_${params.from}`
          : params?.to
            ? `den_${params.to}`
            : 'tat_ca';
    const fallbackName = `Don_Xin_Nghi_Da_Duyet_${rangePart}.xlsx`;
    const fileName = extractFileNameFromDisposition(
      response.headers['content-disposition'],
      fallbackName
    );
    downloadBlob(response.data, fileName);
    const countHeader = response.headers['x-exported-count'];
    const exportedCount = countHeader ? Number(countHeader) : 0;
    return { exportedCount: Number.isFinite(exportedCount) ? exportedCount : 0 };
  },
};
