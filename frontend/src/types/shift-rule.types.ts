import type { LeaveLedgerBucket, ShiftCategory, ShiftEvaluationResult } from '@/lib/shift-formula';

export interface DepartmentMealConfig {
  department: string;
  displayName: string;
  extraLunchPerDay: number;
  extraDinnerPerDay: number;
  updatedBy: string | null;
  updatedAt: string;
}

export interface DepartmentShiftRule {
  id: string;
  department: string;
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
  createdAt: string;
  updatedAt: string;
}

export interface ShiftRulesBundle {
  department: string;
  config: DepartmentMealConfig;
  rules: DepartmentShiftRule[];
  stats: {
    workRuleCount: number;
    offRuleCount: number;
    lunchEnabledCount: number;
    dinnerEnabledCount: number;
    totalActiveEmployees: number;
    excludedLunchEmployees: number;
    excludedDinnerEmployees: number;
  };
}

export interface ShiftRuleSimulateResult {
  evaluation: ShiftEvaluationResult;
  timesheet: {
    symbol: string;
    sourceCode: string;
    workValue: number;
    leaveValue: number;
    holidayValue: number;
  };
  employee: {
    id: string;
    fullName: string;
    employeeCode: string;
    includeInLunch: boolean;
    includeInDinner: boolean;
  } | null;
}
