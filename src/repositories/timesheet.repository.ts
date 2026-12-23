import type { Db } from '../database/connection.js';
import type {
  TimesheetCellOverride,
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
    year: row.year,
    month: row.month,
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
  constructor(private readonly db: Db) {}

  findActiveTemplateByDepartment(department: string): TimesheetTemplate | null {
    const row = this.db
      .prepare(
        `SELECT * FROM timesheet_templates
         WHERE lower(trim(department)) = lower(trim(?)) AND is_active = 1
         ORDER BY created_at DESC LIMIT 1`,
      )
      .get(department) as TemplateRow | undefined;
    return row ? mapTemplate(row) : null;
  }

  listActiveTemplates(department?: string): TimesheetTemplate[] {
    if (department) {
      const rows = this.db
        .prepare(
          `SELECT * FROM timesheet_templates
           WHERE lower(trim(department)) = lower(trim(?)) AND is_active = 1
           ORDER BY created_at DESC`,
        )
        .all(department) as TemplateRow[];
      return rows.map(mapTemplate);
    }
    const rows = this.db
      .prepare('SELECT * FROM timesheet_templates WHERE is_active = 1 ORDER BY department ASC, created_at DESC')
      .all() as TemplateRow[];
    return rows.map(mapTemplate);
  }

  deactivateByDepartment(department: string, nowIso: string): void {
    this.db
      .prepare(
        `UPDATE timesheet_templates
         SET is_active = 0, updated_at = ?
         WHERE lower(trim(department)) = lower(trim(?)) AND is_active = 1`,
      )
      .run(nowIso, department);
  }

  insertTemplate(tpl: TimesheetTemplate): void {
    this.db
      .prepare(
        `INSERT INTO timesheet_templates (
          id, department, name, original_file_name, sheet_name, file_path,
          parsed_layout_json, is_active, uploaded_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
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
      );
  }

  findPeriod(department: string, periodKey: string): TimesheetPeriodRecord | null {
    const row = this.db
      .prepare(
        `SELECT * FROM timesheet_periods
         WHERE lower(trim(department)) = lower(trim(?)) AND period_key = ?
         LIMIT 1`,
      )
      .get(department, periodKey) as PeriodRow | undefined;
    return row ? mapPeriod(row) : null;
  }

  upsertPeriod(rec: TimesheetPeriodRecord): void {
    this.db
      .prepare(
        `INSERT INTO timesheet_periods (
          id, template_id, department, period_key, year, month,
          start_date, end_date, copy_file_path, last_synced_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(department, period_key) DO UPDATE SET
          template_id = excluded.template_id,
          start_date = excluded.start_date,
          end_date = excluded.end_date,
          copy_file_path = excluded.copy_file_path,
          last_synced_at = excluded.last_synced_at,
          updated_at = excluded.updated_at`,
      )
      .run(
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
      );
  }

  listOverridesForRange(department: string, fromDate: string, toDate: string): TimesheetCellOverride[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM timesheet_cell_overrides
         WHERE lower(trim(department)) = lower(trim(?))
           AND work_date >= ? AND work_date <= ?
         ORDER BY work_date ASC`,
      )
      .all(department, fromDate, toDate) as OverrideRow[];
    return rows.map(mapOverride);
  }

  upsertCellOverride(override: TimesheetCellOverride): void {
    this.db
      .prepare(
        `INSERT INTO timesheet_cell_overrides (
          id, department, employee_id, work_date, override_value, source_code, note, updated_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(department, employee_id, work_date) DO UPDATE SET
          override_value = excluded.override_value,
          source_code = excluded.source_code,
          note = excluded.note,
          updated_by = excluded.updated_by,
          updated_at = excluded.updated_at`,
      )
      .run(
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
      );
  }

  deleteCellOverride(department: string, employeeId: string, workDate: string): boolean {
    const res = this.db
      .prepare(
        `DELETE FROM timesheet_cell_overrides
         WHERE lower(trim(department)) = lower(trim(?))
           AND employee_id = ? AND work_date = ?`,
      )
      .run(department, employeeId, workDate);
    return res.changes > 0;
  }
}
