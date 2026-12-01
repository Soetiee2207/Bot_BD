import { apiClient } from './api.client';
import type {
  AdminUserRecord,
  CreateAdminUserPayload,
  UpdateAdminUserPayload,
} from '@/types/admin-user.types';

export const adminUserService = {
  async list(): Promise<AdminUserRecord[]> {
    const res = await apiClient.get<{ data: AdminUserRecord[] }>('/admin-users');
    return res.data.data;
  },

  async create(payload: CreateAdminUserPayload): Promise<AdminUserRecord> {
    const res = await apiClient.post<{ data: AdminUserRecord }>('/admin-users', payload);
    return res.data.data;
  },

  async update(id: string, payload: UpdateAdminUserPayload): Promise<AdminUserRecord> {
    const res = await apiClient.patch<{ data: AdminUserRecord }>(`/admin-users/${id}`, payload);
    return res.data.data;
  },

  async resetPassword(id: string, newPassword: string): Promise<void> {
    await apiClient.post(`/admin-users/${id}/reset-password`, { newPassword });
  },

  async delete(id: string): Promise<void> {
    await apiClient.delete(`/admin-users/${id}`);
  },

  async listDepartments(): Promise<string[]> {
    const res = await apiClient.get<{ data: string[] }>('/departments');
    return res.data.data;
  },

  async listPositions(department?: string): Promise<string[]> {
    const res = await apiClient.get<{ data: string[] }>('/positions', {
      params: department ? { department } : undefined,
    });
    return res.data.data;
  },
};
