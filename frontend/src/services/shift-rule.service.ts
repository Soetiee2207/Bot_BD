import { apiClient } from './api.client';
import type {
  DepartmentMealConfig,
  DepartmentShiftRule,
  ShiftRulesBundle,
  ShiftRuleSimulateResult,
} from '@/types/shift-rule.types';
import type { LeaveLedgerBucket, ShiftCategory } from '@/lib/shift-formula';

type ApiSuccess<T> = { data: T };

export const shiftRuleService = {
  async getBundle(department = 'BD'): Promise<ShiftRulesBundle> {
    const res = await apiClient.get<ApiSuccess<ShiftRulesBundle>>('/shift-rules', {
      params: { department },
    });
    return res.data.data;
  },

  async updateMealConfig(payload: {
    department?: string;
    displayName?: string;
    extraLunchPerDay: number;
    extraDinnerPerDay: number;
  }): Promise<DepartmentMealConfig> {
    const res = await apiClient.patch<ApiSuccess<DepartmentMealConfig>>(
      '/shift-rules/meal-config',
      payload,
    );
    return res.data.data;
  },

  async createRule(payload: {
    department?: string;
    shiftCode: string;
    category: ShiftCategory;
    countsAsWork: boolean;
    workDaysWeight: number;
    countsAsLunch: boolean;
    countsAsDinner: boolean;
    timesheetSymbol?: string | null;
    leaveLedgerBucket?: LeaveLedgerBucket | null;
    description?: string | null;
    sortOrder?: number;
    isActive?: boolean;
  }): Promise<DepartmentShiftRule> {
    const res = await apiClient.post<ApiSuccess<DepartmentShiftRule>>('/shift-rules', payload);
    return res.data.data;
  },

  async updateRule(
    id: string,
    payload: Partial<{
      shiftCode: string;
      category: ShiftCategory;
      countsAsWork: boolean;
      workDaysWeight: number;
      countsAsLunch: boolean;
      countsAsDinner: boolean;
      timesheetSymbol: string | null;
      leaveLedgerBucket: LeaveLedgerBucket | null;
      description: string | null;
      sortOrder: number;
      isActive: boolean;
    }>,
  ): Promise<DepartmentShiftRule> {
    const res = await apiClient.patch<ApiSuccess<DepartmentShiftRule>>(
      `/shift-rules/${encodeURIComponent(id)}`,
      payload,
    );
    return res.data.data;
  },

  async deleteRule(id: string): Promise<void> {
    await apiClient.delete(`/shift-rules/${encodeURIComponent(id)}`);
  },

  async resetDefaults(department = 'BD'): Promise<ShiftRulesBundle> {
    const res = await apiClient.post<ApiSuccess<ShiftRulesBundle>>(
      '/shift-rules/reset-defaults',
      { department },
    );
    return res.data.data;
  },

  async simulate(payload: {
    department?: string;
    shiftCode: string;
    employeeId?: string | null;
    otHours?: number;
    manualMealOverride?: { hasLunch: boolean; hasDinner: boolean } | null;
  }): Promise<ShiftRuleSimulateResult> {
    const res = await apiClient.post<ApiSuccess<ShiftRuleSimulateResult>>(
      '/shift-rules/simulate',
      payload,
    );
    return res.data.data;
  },
};
