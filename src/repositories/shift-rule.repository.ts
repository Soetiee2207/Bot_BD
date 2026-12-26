import type { AsyncDb } from '../database/async-db.js';
import type { DepartmentMealConfig, DepartmentShiftRule } from '../domain/entities.js';
import type { ShiftCategory } from '../domain/shift-formula.js';

interface MealConfigRow {
  department: string;
  display_name: string;
  extra_lunch_per_day: number;
  extra_dinner_per_day: number;
  updated_by: string | null;
  updated_at: string;
}

interface ShiftRuleRow {
  id: string;
  department: string;
  shift_code: string;
  category: string;
  counts_as_work: number;
  work_days_weight: number;
  counts_as_lunch: number;
  counts_as_dinner: number;
  timesheet_symbol: string | null;
  leave_ledger_bucket: string | null;
  description: string | null;
  sort_order: number;
  is_active: number;
  created_at: string;
  updated_at: string;
}

function mapMealConfig(r: MealConfigRow): DepartmentMealConfig {
  return {
    department: r.department,
    displayName: r.display_name,
    extraLunchPerDay: Number(r.extra_lunch_per_day ?? 0),
    extraDinnerPerDay: Number(r.extra_dinner_per_day ?? 0),
    updatedBy: r.updated_by ?? null,
    updatedAt: r.updated_at,
  };
}

function mapRule(r: ShiftRuleRow): DepartmentShiftRule {
  return {
    id: r.id,
    department: r.department,
    shiftCode: r.shift_code,
    category: r.category as ShiftCategory,
    countsAsWork: Number(r.counts_as_work) === 1,
    workDaysWeight: Number(r.work_days_weight),
    countsAsLunch: Number(r.counts_as_lunch) === 1,
    countsAsDinner: Number(r.counts_as_dinner) === 1,
    timesheetSymbol: r.timesheet_symbol ?? null,
    leaveLedgerBucket: r.leave_ledger_bucket ?? null,
    description: r.description ?? null,
    sortOrder: Number(r.sort_order ?? 0),
    isActive: Number(r.is_active) === 1,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export class ShiftRuleRepository {
  constructor(private readonly db: AsyncDb) {}

  async findMealConfig(department: string): Promise<DepartmentMealConfig | null> {
    const row = await this.db.queryOne<MealConfigRow>(
      `SELECT * FROM department_meal_configs
       WHERE lower(trim(department)) = lower(trim(?))
       LIMIT 1`,
      [department],
    );
    return row ? mapMealConfig(row) : null;
  }

  async upsertMealConfig(cfg: DepartmentMealConfig): Promise<void> {
    await this.db.execute(
      `INSERT INTO department_meal_configs (
         department, display_name, extra_lunch_per_day, extra_dinner_per_day, updated_by, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (department) DO UPDATE SET
         display_name = EXCLUDED.display_name,
         extra_lunch_per_day = EXCLUDED.extra_lunch_per_day,
         extra_dinner_per_day = EXCLUDED.extra_dinner_per_day,
         updated_by = EXCLUDED.updated_by,
         updated_at = EXCLUDED.updated_at`,
      [
        cfg.department,
        cfg.displayName,
        cfg.extraLunchPerDay,
        cfg.extraDinnerPerDay,
        cfg.updatedBy,
        cfg.updatedAt,
      ],
    );
  }

  async listByDepartment(department: string): Promise<DepartmentShiftRule[]> {
    const rows = await this.db.query<ShiftRuleRow>(
      `SELECT * FROM department_shift_rules
       WHERE lower(trim(department)) = lower(trim(?))
       ORDER BY sort_order ASC, shift_code ASC`,
      [department],
    );
    return rows.map(mapRule);
  }

  async findById(id: string): Promise<DepartmentShiftRule | null> {
    const row = await this.db.queryOne<ShiftRuleRow>(
      'SELECT * FROM department_shift_rules WHERE id = ? LIMIT 1',
      [id],
    );
    return row ? mapRule(row) : null;
  }

  async findByDepartmentAndCode(
    department: string,
    shiftCode: string,
  ): Promise<DepartmentShiftRule | null> {
    const row = await this.db.queryOne<ShiftRuleRow>(
      `SELECT * FROM department_shift_rules
       WHERE lower(trim(department)) = lower(trim(?))
         AND lower(trim(shift_code)) = lower(trim(?))
       LIMIT 1`,
      [department, shiftCode],
    );
    return row ? mapRule(row) : null;
  }

  async insert(rule: DepartmentShiftRule): Promise<void> {
    await this.db.execute(
      `INSERT INTO department_shift_rules (
         id, department, shift_code, category, counts_as_work, work_days_weight,
         counts_as_lunch, counts_as_dinner, timesheet_symbol, leave_ledger_bucket,
         description, sort_order, is_active, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        rule.id,
        rule.department,
        rule.shiftCode,
        rule.category,
        rule.countsAsWork ? 1 : 0,
        rule.workDaysWeight,
        rule.countsAsLunch ? 1 : 0,
        rule.countsAsDinner ? 1 : 0,
        rule.timesheetSymbol,
        rule.leaveLedgerBucket,
        rule.description,
        rule.sortOrder,
        rule.isActive ? 1 : 0,
        rule.createdAt,
        rule.updatedAt,
      ],
    );
  }

  async update(rule: DepartmentShiftRule): Promise<void> {
    await this.db.execute(
      `UPDATE department_shift_rules SET
         shift_code = ?,
         category = ?,
         counts_as_work = ?,
         work_days_weight = ?,
         counts_as_lunch = ?,
         counts_as_dinner = ?,
         timesheet_symbol = ?,
         leave_ledger_bucket = ?,
         description = ?,
         sort_order = ?,
         is_active = ?,
         updated_at = ?
       WHERE id = ?`,
      [
        rule.shiftCode,
        rule.category,
        rule.countsAsWork ? 1 : 0,
        rule.workDaysWeight,
        rule.countsAsLunch ? 1 : 0,
        rule.countsAsDinner ? 1 : 0,
        rule.timesheetSymbol,
        rule.leaveLedgerBucket,
        rule.description,
        rule.sortOrder,
        rule.isActive ? 1 : 0,
        rule.updatedAt,
        rule.id,
      ],
    );
  }

  async deleteById(id: string): Promise<boolean> {
    const res = await this.db.execute('DELETE FROM department_shift_rules WHERE id = ?', [id]);
    return res.rowCount > 0;
  }

  async deleteAllByDepartment(department: string): Promise<void> {
    await this.db.execute(
      'DELETE FROM department_shift_rules WHERE lower(trim(department)) = lower(trim(?))',
      [department],
    );
  }

  async countExcludedEmployees(department: string): Promise<{
    excludedLunch: number;
    excludedDinner: number;
    totalActive: number;
  }> {
    const row = await this.db.queryOne<{
      excluded_lunch: number;
      excluded_dinner: number;
      total_active: number;
    }>(
      `SELECT
         COUNT(*) AS total_active,
         SUM(CASE WHEN COALESCE(include_in_lunch, 1) = 0 THEN 1 ELSE 0 END) AS excluded_lunch,
         SUM(CASE WHEN COALESCE(include_in_dinner, 1) = 0 THEN 1 ELSE 0 END) AS excluded_dinner
       FROM employees
       WHERE is_deleted = 0 AND is_active = 1
         AND lower(trim(COALESCE(department, 'BD'))) = lower(trim(?))`,
      [department],
    );
    return {
      totalActive: Number(row?.total_active ?? 0),
      excludedLunch: Number(row?.excluded_lunch ?? 0),
      excludedDinner: Number(row?.excluded_dinner ?? 0),
    };
  }
}
