import { apiClient } from './api.client';
import type { EmployeeCompHourDetail, OvertimeRecordItem } from '@/types/overtime.types';

export const overtimeService = {
  async list(params?: {
    employeeId?: string;
    from?: string;
    to?: string;
    page?: number;
    limit?: number;
  }): Promise<{ data: OvertimeRecordItem[]; meta: { total: number; page: number; limit: number } }> {
    const res = await apiClient.get<{
      data: OvertimeRecordItem[];
      meta: { total: number; page: number; limit: number };
    }>('/overtime', { params });
    return res.data;
  },

  async create(payload: {
    employeeCodes: string[];
    workDate: string;
    startTime: string;
    endTime: string;
    hours?: number;
    workDescription: string;
  }) {
    const res = await apiClient.post('/overtime', payload);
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
};
