import { inAsyncTransaction, type AsyncDb } from '../database/async-db.js';
import type { DepartmentMealConfig, DepartmentShiftRule } from '../domain/entities.js';
import {
  DEFAULT_BD_SHIFT_RULES,
  deriveTimesheetCellFromEvaluation,
  evaluateShift,
  normalizeShiftCode,
  type ShiftCategory,
  type ShiftEvaluationResult,
} from '../domain/shift-formula.js';
import type { EmployeeRepository } from '../repositories/employee.repository.js';
import type { ShiftRuleRepository } from '../repositories/shift-rule.repository.js';
import type { Clock } from '../shared/clock.js';
import { ConflictError, NotFoundError } from '../shared/errors.js';
import { newId } from '../shared/ids.js';
import { AUDIT_ACTIONS, type ActorContext, type AuditService } from './audit.service.js';

export interface ShiftRulesBundleResponse {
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

export class ShiftRuleService {
  private readonly cache = new Map<string, { config: DepartmentMealConfig; rules: DepartmentShiftRule[] }>();

  constructor(
    private readonly db: AsyncDb,
    private readonly repo: ShiftRuleRepository,
    private readonly employees: EmployeeRepository,
    private readonly audit: AuditService,
    private readonly clock: Clock,
  ) {}

  invalidateCache(department?: string): void {
    if (!department) {
      this.cache.clear();
      return;
    }
    this.cache.delete(department.trim().toUpperCase());
  }

  private defaultDisplayName(department: string): string {
    const up = department.trim().toUpperCase();
    if (up === 'BD') return 'Bộ phận Bảo dưỡng sân cỏ';
    return `Bộ phận ${department.trim()}`;
  }

  /**
   * Lazily seeds default HRM-unified meal config & shift rules if a department has none yet.
   * Safe to call repeatedly in tests, local SQLite, and Supabase PostgreSQL.
   */
  async ensureSeeded(department: string): Promise<{
    config: DepartmentMealConfig;
    rules: DepartmentShiftRule[];
  }> {
    const dept = (department || 'BD').trim().toUpperCase() || 'BD';
    const cached = this.cache.get(dept);
    if (cached && cached.rules.length > 0) {
      return cached;
    }

    const now = this.clock.now().toISOString();
    let config = await this.repo.findMealConfig(dept);
    if (!config) {
      config = {
        department: dept,
        displayName: this.defaultDisplayName(dept),
        extraLunchPerDay: 0,
        extraDinnerPerDay: 0,
        updatedBy: null,
        updatedAt: now,
      };
      await this.repo.upsertMealConfig(config);
    }

    let rules = await this.repo.listByDepartment(dept);
    if (rules.length === 0) {
      await inAsyncTransaction(this.db, async () => {
        for (const r of DEFAULT_BD_SHIFT_RULES) {
          const item: DepartmentShiftRule = {
            id: newId(),
            department: dept,
            shiftCode: r.shiftCode,
            category: r.category,
            countsAsWork: r.countsAsWork,
            workDaysWeight: r.workDaysWeight,
            countsAsLunch: r.countsAsLunch,
            countsAsDinner: r.countsAsDinner,
            timesheetSymbol: r.timesheetSymbol ?? null,
            leaveLedgerBucket: r.leaveLedgerBucket ?? null,
            description: r.description ?? null,
            sortOrder: r.sortOrder ?? 0,
            isActive: r.isActive ?? true,
            createdAt: now,
            updatedAt: now,
          };
          await this.repo.insert(item);
        }
      });
      rules = await this.repo.listByDepartment(dept);
    }

    const bundle = { config, rules };
    this.cache.set(dept, bundle);
    return bundle;
  }

  async getBundle(department: string): Promise<ShiftRulesBundleResponse> {
    const dept = (department || 'BD').trim().toUpperCase() || 'BD';
    const { config, rules } = await this.ensureSeeded(dept);
    const empStats = await this.repo.countExcludedEmployees(dept);

    const activeRules = rules.filter((r) => r.isActive);
    return {
      department: dept,
      config,
      rules,
      stats: {
        workRuleCount: activeRules.filter((r) => r.category === 'WORK' || r.category === 'BUSINESS_TRIP').length,
        offRuleCount: activeRules.filter((r) => r.category !== 'WORK' && r.category !== 'BUSINESS_TRIP').length,
        lunchEnabledCount: activeRules.filter((r) => r.countsAsLunch).length,
        dinnerEnabledCount: activeRules.filter((r) => r.countsAsDinner).length,
        totalActiveEmployees: empStats.totalActive,
        excludedLunchEmployees: empStats.excludedLunch,
        excludedDinnerEmployees: empStats.excludedDinner,
      },
    };
  }

  async updateMealConfig(
    input: {
      department: string;
      displayName?: string;
      extraLunchPerDay: number;
      extraDinnerPerDay: number;
    },
    ctx: ActorContext,
  ): Promise<DepartmentMealConfig> {
    const dept = (input.department || 'BD').trim().toUpperCase() || 'BD';
    const { config: current } = await this.ensureSeeded(dept);
    const now = this.clock.now().toISOString();
    const updated: DepartmentMealConfig = {
      department: dept,
      displayName: input.displayName?.trim() || current.displayName,
      extraLunchPerDay: Math.max(0, Math.round(input.extraLunchPerDay)),
      extraDinnerPerDay: Math.max(0, Math.round(input.extraDinnerPerDay)),
      updatedBy: ctx.adminId,
      updatedAt: now,
    };

    await inAsyncTransaction(this.db, async () => {
      await this.repo.upsertMealConfig(updated);
      await this.audit.record(
        ctx,
        AUDIT_ACTIONS.SHIFT_MEAL_CONFIG_UPDATED,
        { type: 'department_meal_config', id: dept },
        {
          before: {
            extraLunchPerDay: current.extraLunchPerDay,
            extraDinnerPerDay: current.extraDinnerPerDay,
          },
          after: {
            extraLunchPerDay: updated.extraLunchPerDay,
            extraDinnerPerDay: updated.extraDinnerPerDay,
          },
        },
      );
    });

    this.invalidateCache(dept);
    return updated;
  }

  async createRule(
    input: {
      department: string;
      shiftCode: string;
      category: ShiftCategory;
      countsAsWork: boolean;
      workDaysWeight: number;
      countsAsLunch: boolean;
      countsAsDinner: boolean;
      timesheetSymbol?: string | null;
      leaveLedgerBucket?: string | null;
      description?: string | null;
      sortOrder?: number;
      isActive?: boolean;
    },
    ctx: ActorContext,
  ): Promise<DepartmentShiftRule> {
    const dept = (input.department || 'BD').trim().toUpperCase() || 'BD';
    await this.ensureSeeded(dept);
    const code = normalizeShiftCode(input.shiftCode);
    const existing = await this.repo.findByDepartmentAndCode(dept, code);
    if (existing) {
      throw new ConflictError(`Mã ca "${code}" đã tồn tại trong bộ phận ${dept}.`, 'SHIFT_RULE_DUPLICATE');
    }

    const now = this.clock.now().toISOString();
    const rule: DepartmentShiftRule = {
      id: newId(),
      department: dept,
      shiftCode: code,
      category: input.category,
      countsAsWork: input.countsAsWork,
      workDaysWeight: Math.round(input.workDaysWeight * 10) / 10,
      countsAsLunch: input.countsAsLunch,
      countsAsDinner: input.countsAsDinner,
      timesheetSymbol: input.timesheetSymbol?.trim() || null,
      leaveLedgerBucket: input.leaveLedgerBucket?.trim() || null,
      description: input.description?.trim() || null,
      sortOrder: input.sortOrder ?? (input.category === 'WORK' ? 80 : 150),
      isActive: input.isActive ?? true,
      createdAt: now,
      updatedAt: now,
    };

    await inAsyncTransaction(this.db, async () => {
      await this.repo.insert(rule);
      await this.audit.record(
        ctx,
        AUDIT_ACTIONS.SHIFT_RULE_CREATED,
        { type: 'department_shift_rule', id: rule.id },
        { department: dept, shiftCode: rule.shiftCode, category: rule.category },
      );
    });

    this.invalidateCache(dept);
    return rule;
  }

  async updateRule(
    id: string,
    patch: {
      shiftCode?: string;
      category?: ShiftCategory;
      countsAsWork?: boolean;
      workDaysWeight?: number;
      countsAsLunch?: boolean;
      countsAsDinner?: boolean;
      timesheetSymbol?: string | null;
      leaveLedgerBucket?: string | null;
      description?: string | null;
      sortOrder?: number;
      isActive?: boolean;
    },
    ctx: ActorContext,
  ): Promise<DepartmentShiftRule> {
    const existing = await this.repo.findById(id);
    if (!existing) {
      throw new NotFoundError('Không tìm thấy quy tắc mã ca.');
    }

    const nextCode =
      patch.shiftCode !== undefined ? normalizeShiftCode(patch.shiftCode) : existing.shiftCode;
    if (nextCode.toLowerCase() !== existing.shiftCode.toLowerCase()) {
      const dup = await this.repo.findByDepartmentAndCode(existing.department, nextCode);
      if (dup && dup.id !== existing.id) {
        throw new ConflictError(`Mã ca "${nextCode}" đã tồn tại.`, 'SHIFT_RULE_DUPLICATE');
      }
    }

    const updated: DepartmentShiftRule = {
      ...existing,
      shiftCode: nextCode,
      category: patch.category ?? existing.category,
      countsAsWork: patch.countsAsWork ?? existing.countsAsWork,
      workDaysWeight:
        patch.workDaysWeight !== undefined
          ? Math.round(patch.workDaysWeight * 10) / 10
          : existing.workDaysWeight,
      countsAsLunch: patch.countsAsLunch ?? existing.countsAsLunch,
      countsAsDinner: patch.countsAsDinner ?? existing.countsAsDinner,
      timesheetSymbol:
        patch.timesheetSymbol !== undefined
          ? patch.timesheetSymbol?.trim() || null
          : existing.timesheetSymbol,
      leaveLedgerBucket:
        patch.leaveLedgerBucket !== undefined
          ? patch.leaveLedgerBucket?.trim() || null
          : existing.leaveLedgerBucket,
      description:
        patch.description !== undefined
          ? patch.description?.trim() || null
          : existing.description,
      sortOrder: patch.sortOrder ?? existing.sortOrder,
      isActive: patch.isActive ?? existing.isActive,
      updatedAt: this.clock.now().toISOString(),
    };

    await inAsyncTransaction(this.db, async () => {
      await this.repo.update(updated);
      await this.audit.record(
        ctx,
        AUDIT_ACTIONS.SHIFT_RULE_UPDATED,
        { type: 'department_shift_rule', id: updated.id },
        {
          department: updated.department,
          shiftCode: updated.shiftCode,
          before: {
            countsAsWork: existing.countsAsWork,
            workDaysWeight: existing.workDaysWeight,
            countsAsLunch: existing.countsAsLunch,
            countsAsDinner: existing.countsAsDinner,
            timesheetSymbol: existing.timesheetSymbol,
            leaveLedgerBucket: existing.leaveLedgerBucket,
          },
          after: {
            countsAsWork: updated.countsAsWork,
            workDaysWeight: updated.workDaysWeight,
            countsAsLunch: updated.countsAsLunch,
            countsAsDinner: updated.countsAsDinner,
            timesheetSymbol: updated.timesheetSymbol,
            leaveLedgerBucket: updated.leaveLedgerBucket,
          },
        },
      );
    });

    this.invalidateCache(existing.department);
    return updated;
  }

  async deleteRule(id: string, ctx: ActorContext): Promise<{ deleted: true }> {
    const existing = await this.repo.findById(id);
    if (!existing) {
      throw new NotFoundError('Không tìm thấy quy tắc mã ca.');
    }

    await inAsyncTransaction(this.db, async () => {
      await this.repo.deleteById(id);
      await this.audit.record(
        ctx,
        AUDIT_ACTIONS.SHIFT_RULE_DELETED,
        { type: 'department_shift_rule', id },
        { department: existing.department, shiftCode: existing.shiftCode },
      );
    });

    this.invalidateCache(existing.department);
    return { deleted: true };
  }

  async resetDefaults(department: string, ctx: ActorContext): Promise<ShiftRulesBundleResponse> {
    const dept = (department || 'BD').trim().toUpperCase() || 'BD';
    const now = this.clock.now().toISOString();

    await inAsyncTransaction(this.db, async () => {
      await this.repo.deleteAllByDepartment(dept);
      for (const r of DEFAULT_BD_SHIFT_RULES) {
        await this.repo.insert({
          id: newId(),
          department: dept,
          shiftCode: r.shiftCode,
          category: r.category,
          countsAsWork: r.countsAsWork,
          workDaysWeight: r.workDaysWeight,
          countsAsLunch: r.countsAsLunch,
          countsAsDinner: r.countsAsDinner,
          timesheetSymbol: r.timesheetSymbol ?? null,
          leaveLedgerBucket: r.leaveLedgerBucket ?? null,
          description: r.description ?? null,
          sortOrder: r.sortOrder ?? 0,
          isActive: r.isActive ?? true,
          createdAt: now,
          updatedAt: now,
        });
      }
      await this.audit.record(
        ctx,
        AUDIT_ACTIONS.SHIFT_RULES_RESET_DEFAULTS,
        { type: 'department_shift_rules', id: dept },
        { department: dept, ruleCount: DEFAULT_BD_SHIFT_RULES.length },
      );
    });

    this.invalidateCache(dept);
    return this.getBundle(dept);
  }

  async simulate(input: {
    department: string;
    shiftCode: string;
    employeeId?: string | null;
    otHours?: number;
    manualMealOverride?: { hasLunch: boolean; hasDinner: boolean } | null;
  }): Promise<{
    evaluation: ShiftEvaluationResult;
    timesheet: ReturnType<typeof deriveTimesheetCellFromEvaluation>;
    employee: { id: string; fullName: string; employeeCode: string; includeInLunch: boolean; includeInDinner: boolean } | null;
  }> {
    const dept = (input.department || 'BD').trim().toUpperCase() || 'BD';
    const { rules } = await this.ensureSeeded(dept);
    let employeeInfo: { id: string; fullName: string; employeeCode: string; includeInLunch: boolean; includeInDinner: boolean } | null = null;
    let includeInLunch = true;
    let includeInDinner = true;

    if (input.employeeId) {
      const emp = await this.employees.findById(input.employeeId);
      if (emp) {
        includeInLunch = emp.includeInLunch !== false;
        includeInDinner = emp.includeInDinner !== false;
        employeeInfo = {
          id: emp.id,
          fullName: emp.fullName,
          employeeCode: emp.employeeCode,
          includeInLunch,
          includeInDinner,
        };
      }
    }

    const evaluation = evaluateShift({
      department: dept,
      rawShiftCode: input.shiftCode,
      rules,
      includeInLunch,
      includeInDinner,
      manualMealOverride: input.manualMealOverride ?? null,
    });
    const timesheet = deriveTimesheetCellFromEvaluation(evaluation, input.otHours ?? 0);

    return { evaluation, timesheet, employee: employeeInfo };
  }
}
