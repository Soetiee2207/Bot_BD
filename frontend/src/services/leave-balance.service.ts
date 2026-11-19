import { apiClient } from './api.client';
import type {
  CreateLeaveBalanceYearPayload,
  LeaveBalanceSummary,
  PostManualBalanceTransactionPayload,
  PostManualBalanceTransactionResult,
  UpdateLeaveBalanceLimitsPayload,
} from '@/types/leave-balance.types';

export const leaveBalanceService = {
  async createYear(
    employeeId: string,
    payload: CreateLeaveBalanceYearPayload
  ): Promise<LeaveBalanceSummary> {
    const response = await apiClient.post<{ data: LeaveBalanceSummary }>(
      `/employees/${employeeId}/balances`,
      payload
    );
    return response.data.data;
  },

  async updateLimits(
    employeeId: string,
    year: number,
    payload: UpdateLeaveBalanceLimitsPayload
  ): Promise<LeaveBalanceSummary> {
    const response = await apiClient.patch<{ data: LeaveBalanceSummary }>(
      `/employees/${employeeId}/balances/${year}`,
      payload
    );
    return response.data.data;
  },

  async postManualTransaction(
    employeeId: string,
    year: number,
    payload: PostManualBalanceTransactionPayload
  ): Promise<PostManualBalanceTransactionResult> {
    const response = await apiClient.post<{ data: PostManualBalanceTransactionResult }>(
      `/employees/${employeeId}/balances/${year}/transactions`,
      payload
    );
    return response.data.data;
  },
};
