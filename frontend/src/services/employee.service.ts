import { apiClient } from './api.client';
import type {
  CreateEmployeePayload,
  Employee,
  EmployeeListParams,
  EmployeeListResponse,
  UpdateEmployeePayload,
} from '@/types/employee.types';

export const employeeService = {
  async list(params: EmployeeListParams = {}): Promise<EmployeeListResponse> {
    const response = await apiClient.get<EmployeeListResponse>('/employees', {
      params,
    });
    return response.data;
  },

  async listAll(params: Omit<EmployeeListParams, 'page' | 'limit'> = {}): Promise<Employee[]> {
    const limit = 200;
    const first = await employeeService.list({ ...params, page: 1, limit });
    const all = [...first.data];
    const totalPages = Math.ceil(first.meta.total / limit);
    for (let page = 2; page <= totalPages; page += 1) {
      const next = await employeeService.list({ ...params, page, limit });
      all.push(...next.data);
    }
    return all;
  },

  async getById(id: string): Promise<Employee> {
    const response = await apiClient.get<{ data: Employee }>(`/employees/${id}`);
    return response.data.data;
  },

  async create(payload: CreateEmployeePayload): Promise<Employee> {
    const response = await apiClient.post<{ data: Employee }>('/employees', payload);
    return response.data.data;
  },

  async update(id: string, payload: UpdateEmployeePayload): Promise<Employee> {
    const response = await apiClient.patch<{ data: Employee }>(`/employees/${id}`, payload);
    return response.data.data;
  },

  async delete(id: string): Promise<void> {
    await apiClient.delete(`/employees/${id}`);
  },
};
