import type { AsyncDb } from '../database/async-db.js';
import type {
  TimesheetCellOverride,
  TimesheetPeriodLock,
  TimesheetPeriodRecord,
  TimesheetTemplate,
} from '../domain/entities.js';

interface TemplateRow {
  id: string;
  department: string;
  name: string;
  original_file_name: string;
  sheet_name: string;
  file_path: string;
  parsed_layout_json: string;
  is_active: number;
  uploaded_by: string | null;
  created_at: string;
  updated_at: string;
}

interface PeriodRow {
  id: string;
  template_id: string;
  department: string;
  period_key: string;
  year: number;
  month: number;
  start_date: string;
  end_date: string;
  copy_file_path: string;
  last_synced_at: string;
  created_at: string;
  updated_at: string;
}

interface OverrideRow {
  id: string;
  department: string;
  employee_id: string;
  work_date: string;
  override_value: string;
  source_code: string | null;
  note: string | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
}

function mapTemplate(row: TemplateRow): TimesheetTemplate {
  return {
    id: row.id,
    department: row.department,
    name: row.name,
    originalFileName: row.original_file_name,
    sheetName: row.sheet_name,
    filePath: row.file_path,
    parsedLayoutJson: row.parsed_layout_json,
    isActive: row.is_active === 1,
    uploadedBy: row.uploaded_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapPeriod(row: PeriodRow): TimesheetPeriodRecord {
  return {
    id: row.id,
    templateId: row.template_id,
    department: row.department,
    periodKey: row.period_key,
    year: Number(row.year),
    month: Number(row.month),
    startDate: row.start_date,
    endDate: row.end_date,
    copyFilePath: row.copy_file_path,
    lastSyncedAt: row.last_synced_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapOverride(row: OverrideRow): TimesheetCellOverride {
  return {
    id: row.id,
    department: row.department,
    employeeId: row.employee_id,
    workDate: row.work_date,
    overrideValue: row.override_value,
    sourceCode: row.source_code ?? null,
    note: row.note,
    updatedBy: row.updated_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class TimesheetRepository {
  constructor(private readonly db: AsyncDb) {}

  async findActiveTemplateByDepartment(department: string): Promise<TimesheetTemplate | null> {
    const row = await this.db.queryOne<TemplateRow>(
      `SELECT * FROM timesheet_templates
       WHERE lower(trim(department)) = lower(trim(?)) AND is_active = 1
       ORDER BY created_at DESC LIMIT 1`,
      [department],
    );
    return row ? mapTemplate(row) : null;
  }

  async listActiveTemplates(department?: string): Promise<TimesheetTemplate[]> {
    const rows = department
      ? await this.db.query<TemplateRow>(
          `SELECT * FROM timesheet_templates
           WHERE lower(trim(department)) = lower(trim(?)) AND is_active = 1
           ORDER BY created_at DESC`,
          [department],
        )
      : await this.db.query<TemplateRow>(
          'SELECT * FROM timesheet_templates WHERE is_active = 1 ORDER BY department ASC, created_at DESC',
        );
    return rows.map(mapTemplate);
  }

  async deactivateByDepartment(department: string, nowIso: string): Promise<void> {
    await this.db.execute(
      `UPDATE timesheet_templates
       SET is_active = 0, updated_at = ?
       WHERE lower(trim(department)) = lower(trim(?)) AND is_active = 1`,
      [nowIso, department],
    );
  }

  async insertTemplate(tpl: TimesheetTemplate): Promise<void> {
    await this.db.execute(
      `INSERT INTO timesheet_templates (
        id, department, name, original_file_name, sheet_name, file_path,
        parsed_layout_json, is_active, uploaded_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        tpl.id,
        tpl.department,
        tpl.name,
        tpl.originalFileName,
        tpl.sheetName,
        tpl.filePath,
        tpl.parsedLayoutJson,
        tpl.isActive ? 1 : 0,
        tpl.uploadedBy,
        tpl.createdAt,
        tpl.updatedAt,
      ],
    );
  }

  async findPeriod(department: string, periodKey: string): Promise<TimesheetPeriodRecord | null> {
    const row = await this.db.queryOne<PeriodRow>(
      `SELECT * FROM timesheet_periods
       WHERE lower(trim(department)) = lower(trim(?)) AND period_key = ?
       LIMIT 1`,
      [department, periodKey],
    );
    return row ? mapPeriod(row) : null;
  }

  async upsertPeriod(rec: TimesheetPeriodRecord): Promise<void> {
    await this.db.execute(
      `INSERT INTO timesheet_periods (
        id, template_id, department, period_key, year, month,
        start_date, end_date, copy_file_path, last_synced_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(department, period_key) DO UPDATE SET
        template_id = EXCLUDED.template_id,
        start_date = EXCLUDED.start_date,
        end_date = EXCLUDED.end_date,
        copy_file_path = EXCLUDED.copy_file_path,
        last_synced_at = EXCLUDED.last_synced_at,
        updated_at = EXCLUDED.updated_at`,
      [
        rec.id,
        rec.templateId,
        rec.department,
        rec.periodKey,
        rec.year,
        rec.month,
        rec.startDate,
        rec.endDate,
        rec.copyFilePath,
        rec.lastSyncedAt,
        rec.createdAt,
        rec.updatedAt,
      ],
    );
  }

  async listOverridesForRange(
    department: string,
    fromDate: string,
    toDate: string,
  ): Promise<TimesheetCellOverride[]> {
    const rows = await this.db.query<OverrideRow>(
      `SELECT * FROM timesheet_cell_overrides
       WHERE lower(trim(department)) = lower(trim(?))
         AND work_date >= ? AND work_date <= ?
       ORDER BY work_date ASC`,
      [department, fromDate, toDate],
    );
    return rows.map(mapOverride);
  }

  async upsertCellOverride(override: TimesheetCellOverride): Promise<void> {
    await this.db.execute(
      `INSERT INTO timesheet_cell_overrides (
        id, department, employee_id, work_date, override_value, source_code, note, updated_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(department, employee_id, work_date) DO UPDATE SET
        override_value = EXCLUDED.override_value,
        source_code = EXCLUDED.source_code,
        note = EXCLUDED.note,
        updated_by = EXCLUDED.updated_by,
        updated_at = EXCLUDED.updated_at`,
      [
        override.id,
        override.department,
        override.employeeId,
        override.workDate,
        override.overrideValue,
        override.sourceCode,
        override.note,
        override.updatedBy,
        override.createdAt,
        override.updatedAt,
      ],
    );
  }

  async deleteCellOverride(
    department: string,
    employeeId: string,
    workDate: string,
  ): Promise<boolean> {
    const res = await this.db.execute(
      `DELETE FROM timesheet_cell_overrides
       WHERE lower(trim(department)) = lower(trim(?))
         AND employee_id = ? AND work_date = ?`,
      [department, employeeId, workDate],
    );
    return res.rowCount > 0;
  }

  async findPeriodLock(department: string, periodKey: string): Promise<TimesheetPeriodLock | null> {
    const row = await this.db.queryOne<{
      id: string;
      department: string;
      period_key: string;
      is_locked: number;
      note: string | null;
      updated_by: string | null;
      created_at: string;
      updated_at: string;
    }>(
      `SELECT * FROM timesheet_period_locks
       WHERE lower(trim(department)) = lower(trim(?)) AND period_key = ?
       LIMIT 1`,
      [department, periodKey],
    );
    if (!row) return null;
    return {
      id: row.id,
      department: row.department,
      periodKey: row.period_key,
      isLocked: Number(row.is_locked) === 1,
      note: row.note ?? null,
      updatedBy: row.updated_by ?? null,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  async upsertPeriodLock(lock: TimesheetPeriodLock): Promise<void> {
    await this.db.execute(
      `INSERT INTO timesheet_period_locks (
        id, department, period_key, is_locked, note, updated_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(department, period_key) DO UPDATE SET
        is_locked = EXCLUDED.is_locked,
        note = EXCLUDED.note,
        updated_by = EXCLUDED.updated_by,
        updated_at = EXCLUDED.updated_at`,
      [
        lock.id,
        lock.department,
        lock.periodKey,
        lock.isLocked ? 1 : 0,
        lock.note,
        lock.updatedBy,
        lock.createdAt,
        lock.updatedAt,
      ],
    );
  }
}
