import { apiClient } from './api.client';
import { downloadBlob, extractFileNameFromDisposition } from '@/lib/file-utils';
import type {
  EmployeeCompHourDetail,
  OvertimeBatchApproveResult,
  OvertimeListParams,
  OvertimeListResponse,
  OvertimeRecordItem,
} from '@/types/overtime.types';

export const overtimeService = {
  async list(params?: OvertimeListParams): Promise<OvertimeListResponse> {
    const res = await apiClient.get<OvertimeListResponse>('/overtime', { params });
    return res.data;
  },

  async create(payload: {
    employeeCodes: string[];
    workDate: string;
    startTime: string;
    endTime: string;
    hours?: number;
    workDescription: string;
  }): Promise<{
    succeeded: Array<{
      employeeId: string;
      employeeCode: string;
      fullName: string;
      record: OvertimeRecordItem;
      balance: EmployeeCompHourDetail['summary'];
    }>;
    failed: Array<{ employeeCode: string; reason: string }>;
  }> {
    const res = await apiClient.post<{
      data: {
        succeeded: Array<{
          employeeId: string;
          employeeCode: string;
          fullName: string;
          record: OvertimeRecordItem;
          balance: EmployeeCompHourDetail['summary'];
        }>;
        failed: Array<{ employeeCode: string; reason: string }>;
      };
    }>('/overtime', payload);
    return res.data.data;
  },

  async approve(
    id: string,
  ): Promise<OvertimeRecordItem & { balance: EmployeeCompHourDetail['summary'] }> {
    const res = await apiClient.post<{
      data: OvertimeRecordItem & { balance: EmployeeCompHourDetail['summary'] };
    }>(`/overtime/${id}/approve`);
    return res.data.data;
  },

  async reject(id: string, rejectionReason: string): Promise<OvertimeRecordItem> {
    const res = await apiClient.post<{ data: OvertimeRecordItem }>(`/overtime/${id}/reject`, {
      rejectionReason,
    });
    return res.data.data;
  },

  async batchApprove(ids: string[]): Promise<OvertimeBatchApproveResult> {
    const res = await apiClient.post<{ data: OvertimeBatchApproveResult }>(
      '/overtime/batch-approve',
      { ids },
    );
    return res.data.data;
  },

  async update(
    id: string,
    payload: {
      workDate?: string;
      startTime?: string | null;
      endTime?: string | null;
      hours?: number;
      workDescription?: string;
    },
  ): Promise<OvertimeRecordItem> {
    const res = await apiClient.patch<{ data: OvertimeRecordItem }>(`/overtime/${id}`, payload);
    return res.data.data;
  },

  async delete(id: string): Promise<void> {
    await apiClient.delete(`/overtime/${id}`);
  },

  async getEmployeeDetail(employeeId: string): Promise<EmployeeCompHourDetail> {
    const res = await apiClient.get<{ data: EmployeeCompHourDetail }>(
      `/employees/${employeeId}/comp-hours`,
    );
    return res.data.data;
  },

  async adjustEmployee(
    employeeId: string,
    payload: { deltaHours: number; reason: string },
  ): Promise<{ transaction: unknown; summary: EmployeeCompHourDetail['summary'] }> {
    const res = await apiClient.post<{
      data: { transaction: unknown; summary: EmployeeCompHourDetail['summary'] };
    }>(`/employees/${employeeId}/comp-hours/adjust`, payload);
    return res.data.data;
  },

  async resetExport(ids: string[]): Promise<{ resetCount: number }> {
    const res = await apiClient.post<{ data: { resetCount: number } }>(
      '/overtime/reset-export',
      { ids },
    );
    return res.data.data;
  },

  async downloadExcel(params?: {
    employeeId?: string;
    teamName?: string;
    position?: string;
    source?: 'ZALO' | 'ADMIN';
    search?: string;
    from?: string;
    to?: string;
    onlyUnexported?: boolean;
    markExported?: boolean;
  }): Promise<{ exportedCount: number }> {
    const query: Record<string, string | undefined> = {
      employeeId: params?.employeeId,
      teamName: params?.teamName,
      position: params?.position,
      source: params?.source,
      search: params?.search,
      from: params?.from,
      to: params?.to,
      onlyUnexported: params?.onlyUnexported !== undefined ? String(params.onlyUnexported) : undefined,
      markExported: params?.markExported !== undefined ? String(params.markExported) : undefined,
    };
    const response = await apiClient.get<Blob>('/overtime/export', {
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
            : 'all';
    const fallbackName = `Bang_Tang_Ca_BD_${rangePart}.xlsx`;
    const fileName = extractFileNameFromDisposition(
      response.headers['content-disposition'],
      fallbackName,
    );
    downloadBlob(response.data, fileName);
    const countHeader = response.headers['x-exported-count'];
    const exportedCount = countHeader ? Number(countHeader) : 0;
    return { exportedCount: Number.isFinite(exportedCount) ? exportedCount : 0 };
  },
};
