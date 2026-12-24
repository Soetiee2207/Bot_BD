import type { Db } from '../database/connection.js';
import type { DailyEntryForWeeklyAggregation } from '../integrations/work-reports/weekly-maintenance.aggregator.js';

export interface WeeklyMaintenanceTemplateRecord {
  id: string;
  department: string;
  name: string;
  originalFileName: string;
  sheetName: string;
  filePath: string;
  parsedCatalogJson: string;
  isActive: boolean;
  uploadedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WeeklyMaintenanceReportRecord {
  id: string;
  department: string;
  weekNumber: number;
  startDate: string;
  endDate: string;
  stateJson: string;
  generatedByMode: 'MANUAL' | 'RULE_BASED' | 'AI_OPENROUTER';
  generatedModel: string | null;
  generatedAt: string | null;
  copyFilePath: string | null;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

interface TemplateRow {
  id: string;
  department: string;
  name: string;
  original_file_name: string;
  sheet_name: string;
  file_path: string;
  parsed_catalog_json: string;
  is_active: number;
  uploaded_by: string | null;
  created_at: string;
  updated_at: string;
}

interface ReportRow {
  id: string;
  department: string;
  week_number: number;
  start_date: string;
  end_date: string;
  state_json: string;
  generated_by_mode: 'MANUAL' | 'RULE_BASED' | 'AI_OPENROUTER';
  generated_model: string | null;
  generated_at: string | null;
  copy_file_path: string | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
}

function mapTemplate(r: TemplateRow): WeeklyMaintenanceTemplateRecord {
  return {
    id: r.id,
    department: r.department,
    name: r.name,
    originalFileName: r.original_file_name,
    sheetName: r.sheet_name,
    filePath: r.file_path,
    parsedCatalogJson: r.parsed_catalog_json,
    isActive: r.is_active === 1,
    uploadedBy: r.uploaded_by,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function mapReport(r: ReportRow): WeeklyMaintenanceReportRecord {
  return {
    id: r.id,
    department: r.department,
    weekNumber: r.week_number,
    startDate: r.start_date,
    endDate: r.end_date,
    stateJson: r.state_json,
    generatedByMode: r.generated_by_mode,
    generatedModel: r.generated_model,
    generatedAt: r.generated_at,
    copyFilePath: r.copy_file_path,
    updatedBy: r.updated_by,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export class WeeklyMaintenanceRepository {
  constructor(private readonly db: Db) {}

  findActiveTemplate(department = 'BD'): WeeklyMaintenanceTemplateRecord | null {
    const row = this.db
      .prepare(
        `SELECT * FROM weekly_maintenance_templates
         WHERE lower(trim(department)) = lower(trim(?)) AND is_active = 1
         ORDER BY created_at DESC LIMIT 1`,
      )
      .get(department) as TemplateRow | undefined;
    return row ? mapTemplate(row) : null;
  }

  deactivateTemplates(department: string, nowIso: string): void {
    this.db
      .prepare(
        `UPDATE weekly_maintenance_templates
         SET is_active = 0, updated_at = ?
         WHERE lower(trim(department)) = lower(trim(?)) AND is_active = 1`,
      )
      .run(nowIso, department);
  }

  insertTemplate(tpl: WeeklyMaintenanceTemplateRecord): void {
    this.db
      .prepare(
        `INSERT INTO weekly_maintenance_templates (
          id, department, name, original_file_name, sheet_name, file_path,
          parsed_catalog_json, is_active, uploaded_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        tpl.id,
        tpl.department,
        tpl.name,
        tpl.originalFileName,
        tpl.sheetName,
        tpl.filePath,
        tpl.parsedCatalogJson,
        tpl.isActive ? 1 : 0,
        tpl.uploadedBy,
        tpl.createdAt,
        tpl.updatedAt,
      );
  }

  findReportByStartDate(department: string, startDate: string): WeeklyMaintenanceReportRecord | null {
    const row = this.db
      .prepare(
        `SELECT * FROM weekly_maintenance_reports
         WHERE lower(trim(department)) = lower(trim(?)) AND start_date = ?
         LIMIT 1`,
      )
      .get(department, startDate) as ReportRow | undefined;
    return row ? mapReport(row) : null;
  }

  upsertReport(rec: WeeklyMaintenanceReportRecord): void {
    this.db
      .prepare(
        `INSERT INTO weekly_maintenance_reports (
          id, department, week_number, start_date, end_date, state_json,
          generated_by_mode, generated_model, generated_at, copy_file_path,
          updated_by, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(department, start_date) DO UPDATE SET
          week_number = excluded.week_number,
          end_date = excluded.end_date,
          state_json = excluded.state_json,
          generated_by_mode = excluded.generated_by_mode,
          generated_model = excluded.generated_model,
          generated_at = excluded.generated_at,
          copy_file_path = COALESCE(excluded.copy_file_path, weekly_maintenance_reports.copy_file_path),
          updated_by = excluded.updated_by,
          updated_at = excluded.updated_at`,
      )
      .run(
        rec.id,
        rec.department,
        rec.weekNumber,
        rec.startDate,
        rec.endDate,
        rec.stateJson,
        rec.generatedByMode,
        rec.generatedModel,
        rec.generatedAt,
        rec.copyFilePath,
        rec.updatedBy,
        rec.createdAt,
        rec.updatedAt,
      );
  }

  listDailyDoneEntriesInRange(startDate: string, endDate: string): DailyEntryForWeeklyAggregation[] {
    const rows = this.db
      .prepare(
        `SELECT r.report_date, e.team_key, e.content, e.completion_pct, e.adjustment_note
         FROM daily_work_report_entries e
         INNER JOIN daily_work_reports r ON r.id = e.report_id
         WHERE r.report_date >= ? AND r.report_date <= ?
           AND e.entry_type = 'DONE'
         ORDER BY r.report_date ASC, e.team_key ASC, e.sort_order ASC`,
      )
      .all(startDate, endDate) as Array<{
      report_date: string;
      team_key: string;
      content: string;
      completion_pct: string | null;
      adjustment_note: string | null;
    }>;

    return rows.map((r) => ({
      reportDate: r.report_date,
      teamKey: r.team_key,
      content: r.content,
      completionPct: r.completion_pct,
      adjustmentNote: r.adjustment_note,
    }));
  }
}
