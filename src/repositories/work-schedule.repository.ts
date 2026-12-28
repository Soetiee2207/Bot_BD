import type { AsyncDb } from '../database/async-db.js';
import type {
  WorkScheduleCellOverride,
  WorkScheduleTemplate,
  WorkScheduleWeek,
  WorkScheduleWeekLock,
} from '../domain/entities.js';
import { newId } from '../shared/ids.js';

interface WorkScheduleTemplateRow {
  id: string;
  department: string;
  name: string;
  original_file_name: string;
  sheet_name: string;
  file_path: string;
  parsed_grid_json: string;
  is_active: number;
  uploaded_by: string | null;
  created_at: string;
  updated_at: string;
}

interface WorkScheduleWeekRow {
  id: string;
  template_id: string;
  department: string;
  week_key: string;
  week_start: string;
  week_end: string;
  copy_file_path: string;
  last_synced_at: string;
  created_at: string;
  updated_at: string;
}

function mapTemplate(r: WorkScheduleTemplateRow): WorkScheduleTemplate {
  return {
    id: r.id,
    department: r.department,
    name: r.name,
    originalFileName: r.original_file_name,
    sheetName: r.sheet_name,
    filePath: r.file_path,
    parsedGridJson: r.parsed_grid_json,
    isActive: r.is_active === 1,
    uploadedBy: r.uploaded_by,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function mapWeek(r: WorkScheduleWeekRow): WorkScheduleWeek {
  return {
    id: r.id,
    templateId: r.template_id,
    department: r.department,
    weekKey: r.week_key,
    weekStart: r.week_start,
    weekEnd: r.week_end,
    copyFilePath: r.copy_file_path,
    lastSyncedAt: r.last_synced_at,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export class WorkScheduleRepository {
  constructor(private readonly db: AsyncDb) {}

  async insertTemplate(tpl: WorkScheduleTemplate): Promise<void> {
    await this.db.execute(
      `INSERT INTO work_schedule_templates (
         id, department, name, original_file_name, sheet_name, file_path,
         parsed_grid_json, is_active, uploaded_by, created_at, updated_at
       ) VALUES (
         @id, @department, @name, @originalFileName, @sheetName, @filePath,
         @parsedGridJson, @isActive, @uploadedBy, @createdAt, @updatedAt
       )`,
      { ...tpl, isActive: tpl.isActive ? 1 : 0 },
    );
  }

  async deactivateByDepartment(department: string, updatedAt: string): Promise<void> {
    await this.db.execute(
      `UPDATE work_schedule_templates
       SET is_active = 0, updated_at = ?
       WHERE lower(trim(department)) = lower(trim(?)) AND is_active = 1`,
      [updatedAt, department],
    );
  }

  async findActiveTemplateByDepartment(department: string): Promise<WorkScheduleTemplate | null> {
    const row = await this.db.queryOne<WorkScheduleTemplateRow>(
      `SELECT * FROM work_schedule_templates
       WHERE lower(trim(department)) = lower(trim(?)) AND is_active = 1
       ORDER BY created_at DESC, id DESC
       LIMIT 1`,
      [department],
    );
    return row ? mapTemplate(row) : null;
  }

  async findTemplateById(id: string): Promise<WorkScheduleTemplate | null> {
    const row = await this.db.queryOne<WorkScheduleTemplateRow>(
      'SELECT * FROM work_schedule_templates WHERE id = ?',
      [id],
    );
    return row ? mapTemplate(row) : null;
  }

  async listActiveTemplates(department?: string): Promise<WorkScheduleTemplate[]> {
    const rows =
      department && department.trim().length > 0
        ? await this.db.query<WorkScheduleTemplateRow>(
            `SELECT * FROM work_schedule_templates
             WHERE is_active = 1 AND lower(trim(department)) = lower(trim(?))
             ORDER BY department ASC, created_at DESC`,
            [department],
          )
        : await this.db.query<WorkScheduleTemplateRow>(
            `SELECT * FROM work_schedule_templates
             WHERE is_active = 1
             ORDER BY department ASC, created_at DESC`,
          );
    return rows.map(mapTemplate);
  }

  async upsertWeek(week: WorkScheduleWeek): Promise<void> {
    await this.db.execute(
      `INSERT INTO work_schedule_weeks (
         id, template_id, department, week_key, week_start, week_end,
         copy_file_path, last_synced_at, created_at, updated_at
       ) VALUES (
         @id, @templateId, @department, @weekKey, @weekStart, @weekEnd,
         @copyFilePath, @lastSyncedAt, @createdAt, @updatedAt
       )
       ON CONFLICT (department, week_key) DO UPDATE SET
         template_id = EXCLUDED.template_id,
         week_start = EXCLUDED.week_start,
         week_end = EXCLUDED.week_end,
         copy_file_path = EXCLUDED.copy_file_path,
         last_synced_at = EXCLUDED.last_synced_at,
         updated_at = EXCLUDED.updated_at`,
      { ...week },
    );
  }

  async findWeek(department: string, weekKey: string): Promise<WorkScheduleWeek | null> {
    const row = await this.db.queryOne<WorkScheduleWeekRow>(
      `SELECT * FROM work_schedule_weeks
       WHERE lower(trim(department)) = lower(trim(?)) AND week_key = ?
       LIMIT 1`,
      [department, weekKey],
    );
    return row ? mapWeek(row) : null;
  }

  async listWeeksByDepartment(department: string, limit = 52): Promise<WorkScheduleWeek[]> {
    const rows = await this.db.query<WorkScheduleWeekRow>(
      `SELECT * FROM work_schedule_weeks
       WHERE lower(trim(department)) = lower(trim(?))
       ORDER BY week_start DESC
       LIMIT ?`,
      [department, limit],
    );
    return rows.map(mapWeek);
  }

  async deleteWeeksByDepartment(department: string): Promise<number> {
    const res = await this.db.execute(
      'DELETE FROM work_schedule_weeks WHERE lower(trim(department)) = lower(trim(?))',
      [department],
    );
    return res.rowCount;
  }

  async replaceDepartmentPositions(
    department: string,
    names: string[],
    nowIso: string,
  ): Promise<void> {
    const cleanDept = department.trim();
    await this.db.transaction(async () => {
      await this.db.execute(
        'DELETE FROM department_positions WHERE lower(trim(department)) = lower(trim(?))',
        [cleanDept],
      );

      const seen = new Set<string>();
      let order = 0;
      for (const rawName of names) {
        const name = rawName.trim().replace(/\s+/g, ' ');
        if (!name) continue;
        const key = name.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        await this.db.execute(
          `INSERT INTO department_positions (id, department, name, sort_order, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [newId(), cleanDept, name, order, nowIso, nowIso],
        );
        order += 1;
      }
    });
  }

  async ensureDepartmentPosition(
    department: string,
    rawName: string,
    nowIso: string,
  ): Promise<void> {
    const cleanDept = department.trim();
    const name = rawName.trim().replace(/\s+/g, ' ');
    if (!cleanDept || !name) return;
    const existing = await this.db.queryOne(
      `SELECT 1 FROM department_positions
       WHERE lower(trim(department)) = lower(trim(?)) AND lower(trim(name::text)) = lower(trim(?))
       LIMIT 1`,
      [cleanDept, name],
    );
    if (existing) return;
    const maxRow = await this.db.queryOne<{ m: number }>(
      `SELECT COALESCE(MAX(sort_order), -1) AS m FROM department_positions
       WHERE lower(trim(department)) = lower(trim(?))`,
      [cleanDept],
    );
    await this.db.execute(
      `INSERT INTO department_positions (id, department, name, sort_order, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [newId(), cleanDept, name, Number(maxRow?.m ?? -1) + 1, nowIso, nowIso],
    );
  }

  async listDepartmentPositions(department?: string): Promise<string[]> {
    const rows =
      department && department.trim().length > 0
        ? await this.db.query<{ name: string }>(
            `SELECT name FROM department_positions
             WHERE lower(trim(department)) = lower(trim(?))
             ORDER BY sort_order ASC, lower(name::text) ASC`,
            [department],
          )
        : await this.db.query<{ name: string }>(
            `SELECT name FROM department_positions
             ORDER BY department ASC, sort_order ASC, lower(name::text) ASC`,
          );

    const seen = new Set<string>();
    const result: string[] = [];
    for (const r of rows) {
      const key = r.name.trim().toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        result.push(r.name);
      }
    }
    return result;
  }

  // ---- Direct Cell Overrides ----
  async listCellOverridesForRange(
    department: string,
    startDate: string,
    endDate: string,
  ): Promise<WorkScheduleCellOverride[]> {
    const rows = await this.db.query<{
      id: string;
      department: string;
      employee_id: string;
      work_date: string;
      shift_code: string;
      cell_note: string | null;
      has_lunch?: number | null;
      has_dinner?: number | null;
      is_manual_meal_override?: number;
      updated_by: string | null;
      created_at: string;
      updated_at: string;
    }>(
      `SELECT * FROM work_schedule_cell_overrides
       WHERE lower(trim(department)) = lower(trim(?))
         AND work_date >= ? AND work_date <= ?
       ORDER BY work_date ASC`,
      [department, startDate, endDate],
    );
    return rows.map((r) => ({
      id: r.id,
      department: r.department,
      employeeId: r.employee_id,
      workDate: r.work_date,
      shiftCode: r.shift_code,
      cellNote: r.cell_note ?? null,
      hasLunch: r.has_lunch === null || r.has_lunch === undefined ? null : Number(r.has_lunch) === 1,
      hasDinner: r.has_dinner === null || r.has_dinner === undefined ? null : Number(r.has_dinner) === 1,
      isManualMealOverride: Number(r.is_manual_meal_override ?? 0) === 1,
      updatedBy: r.updated_by ?? null,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));
  }

  async listCellOverridesForEmployeeRange(
    employeeId: string,
    startDate: string,
    endDate: string,
  ): Promise<WorkScheduleCellOverride[]> {
    const rows = await this.db.query<{
      id: string;
      department: string;
      employee_id: string;
      work_date: string;
      shift_code: string;
      cell_note: string | null;
      updated_by: string | null;
      created_at: string;
      updated_at: string;
    }>(
      `SELECT * FROM work_schedule_cell_overrides
       WHERE employee_id = ? AND work_date >= ? AND work_date <= ?
       ORDER BY work_date ASC`,
      [employeeId, startDate, endDate],
    );
    return rows.map((r) => ({
      id: r.id,
      department: r.department,
      employeeId: r.employee_id,
      workDate: r.work_date,
      shiftCode: r.shift_code,
      cellNote: r.cell_note ?? null,
      updatedBy: r.updated_by ?? null,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));
  }

  async upsertCellOverride(o: WorkScheduleCellOverride): Promise<void> {
    await this.db.execute(
      `INSERT INTO work_schedule_cell_overrides (
         id, department, employee_id, work_date, shift_code, cell_note,
         has_lunch, has_dinner, is_manual_meal_override, updated_by, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (department, employee_id, work_date) DO UPDATE SET
         shift_code = EXCLUDED.shift_code,
         cell_note = EXCLUDED.cell_note,
         has_lunch = EXCLUDED.has_lunch,
         has_dinner = EXCLUDED.has_dinner,
         is_manual_meal_override = EXCLUDED.is_manual_meal_override,
         updated_by = EXCLUDED.updated_by,
         updated_at = EXCLUDED.updated_at`,
      [
        o.id,
        o.department,
        o.employeeId,
        o.workDate,
        o.shiftCode,
        o.cellNote,
        o.hasLunch === null || o.hasLunch === undefined ? null : o.hasLunch ? 1 : 0,
        o.hasDinner === null || o.hasDinner === undefined ? null : o.hasDinner ? 1 : 0,
        o.isManualMealOverride ? 1 : 0,
        o.updatedBy,
        o.createdAt,
        o.updatedAt,
      ],
    );
  }

  async deleteCellOverride(
    department: string,
    employeeId: string,
    workDate: string,
  ): Promise<boolean> {
    const res = await this.db.execute(
      `DELETE FROM work_schedule_cell_overrides
       WHERE lower(trim(department)) = lower(trim(?))
         AND employee_id = ? AND work_date = ?`,
      [department, employeeId, workDate],
    );
    return res.rowCount > 0;
  }

  async deleteCellOverridesForRange(
    department: string,
    startDate: string,
    endDate: string,
    employeeId?: string,
  ): Promise<number> {
    if (employeeId) {
      const res = await this.db.execute(
        `DELETE FROM work_schedule_cell_overrides
         WHERE lower(trim(department)) = lower(trim(?))
           AND employee_id = ?
           AND work_date >= ? AND work_date <= ?`,
        [department, employeeId, startDate, endDate],
      );
      return res.rowCount;
    }
    const res = await this.db.execute(
      `DELETE FROM work_schedule_cell_overrides
       WHERE lower(trim(department)) = lower(trim(?))
         AND work_date >= ? AND work_date <= ?`,
      [department, startDate, endDate],
    );
    return res.rowCount;
  }

  // ---- Week Locks ----
  async findWeekLock(department: string, weekKey: string): Promise<WorkScheduleWeekLock | null> {
    const r = await this.db.queryOne<{
      id: string;
      department: string;
      week_key: string;
      is_locked: number;
      status?: 'LOCKED' | 'UNLOCKED' | null;
      reason: string | null;
      updated_by: string | null;
      created_at: string;
      updated_at: string;
    }>(
      `SELECT * FROM work_schedule_week_locks
       WHERE lower(trim(department)) = lower(trim(?)) AND week_key = ?
       LIMIT 1`,
      [department, weekKey],
    );
    if (!r) return null;
    const isLocked = r.status ? r.status === 'LOCKED' : Number(r.is_locked) === 1;
    return {
      id: r.id,
      department: r.department,
      weekKey: r.week_key,
      isLocked,
      status: r.status ?? (isLocked ? 'LOCKED' : 'UNLOCKED'),
      reason: r.reason ?? null,
      updatedBy: r.updated_by ?? null,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  }

  async upsertWeekLock(lock: WorkScheduleWeekLock): Promise<void> {
    const status = lock.status ?? (lock.isLocked ? 'LOCKED' : 'UNLOCKED');
    const isLocked = status === 'LOCKED' ? 1 : 0;
    await this.db.execute(
      `INSERT INTO work_schedule_week_locks (
         id, department, week_key, is_locked, status, reason, updated_by, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (department, week_key) DO UPDATE SET
         is_locked = EXCLUDED.is_locked,
         status = EXCLUDED.status,
         reason = EXCLUDED.reason,
         updated_by = EXCLUDED.updated_by,
         updated_at = EXCLUDED.updated_at`,
      [
        lock.id,
        lock.department,
        lock.weekKey,
        isLocked,
        status,
        lock.reason,
        lock.updatedBy,
        lock.createdAt,
        lock.updatedAt,
      ],
    );
  }
}
