import type { AsyncDb } from '../database/async-db.js';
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
    weekNumber: Number(r.week_number),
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
  constructor(private readonly db: AsyncDb) {}

  async findActiveTemplate(department = 'BD'): Promise<WeeklyMaintenanceTemplateRecord | null> {
    const row = await this.db.queryOne<TemplateRow>(
      `SELECT * FROM weekly_maintenance_templates
       WHERE lower(trim(department)) = lower(trim(?)) AND is_active = 1
       ORDER BY created_at DESC LIMIT 1`,
      [department],
    );
    return row ? mapTemplate(row) : null;
  }

  async deactivateTemplates(department: string, nowIso: string): Promise<void> {
    await this.db.execute(
      `UPDATE weekly_maintenance_templates
       SET is_active = 0, updated_at = ?
       WHERE lower(trim(department)) = lower(trim(?)) AND is_active = 1`,
      [nowIso, department],
    );
  }

  async insertTemplate(tpl: WeeklyMaintenanceTemplateRecord): Promise<void> {
    await this.db.execute(
      `INSERT INTO weekly_maintenance_templates (
         id, department, name, original_file_name, sheet_name, file_path,
         parsed_catalog_json, is_active, uploaded_by, created_at, updated_at
       ) VALUES (
         @id, @department, @name, @originalFileName, @sheetName, @filePath,
         @parsedCatalogJson, @isActive, @uploadedBy, @createdAt, @updatedAt
       )`,
      { ...tpl, isActive: tpl.isActive ? 1 : 0 },
    );
  }

  async findReportByStartDate(
    department: string,
    startDate: string,
  ): Promise<WeeklyMaintenanceReportRecord | null> {
    const row = await this.db.queryOne<ReportRow>(
      `SELECT * FROM weekly_maintenance_reports
       WHERE lower(trim(department)) = lower(trim(?)) AND start_date = ?
       LIMIT 1`,
      [department, startDate],
    );
    return row ? mapReport(row) : null;
  }

  async upsertReport(r: WeeklyMaintenanceReportRecord): Promise<void> {
    await this.db.execute(
      `INSERT INTO weekly_maintenance_reports (
         id, department, week_number, start_date, end_date, state_json,
         generated_by_mode, generated_model, generated_at, copy_file_path,
         updated_by, created_at, updated_at
       ) VALUES (
         @id, @department, @weekNumber, @startDate, @endDate, @stateJson,
         @generatedByMode, @generatedModel, @generatedAt, @copyFilePath,
         @updatedBy, @createdAt, @updatedAt
       )
       ON CONFLICT (department, start_date) DO UPDATE SET
         week_number = EXCLUDED.week_number,
         end_date = EXCLUDED.end_date,
         state_json = EXCLUDED.state_json,
         generated_by_mode = EXCLUDED.generated_by_mode,
         generated_model = EXCLUDED.generated_model,
         generated_at = EXCLUDED.generated_at,
         copy_file_path = COALESCE(EXCLUDED.copy_file_path, weekly_maintenance_reports.copy_file_path),
         updated_by = EXCLUDED.updated_by,
         updated_at = EXCLUDED.updated_at`,
      { ...r },
    );
  }

  async listDailyDoneEntriesInRange(
    startDate: string,
    endDate: string,
  ): Promise<DailyEntryForWeeklyAggregation[]> {
    const rows = await this.db.query<{
      report_date: string;
      team_key: string;
      content: string;
      completion_pct: string | null;
      adjustment_note: string | null;
    }>(
      `SELECT r.report_date, e.team_key, e.content, e.completion_pct, e.adjustment_note
       FROM daily_work_report_entries e
       JOIN daily_work_reports r ON r.id = e.report_id
       WHERE r.report_date >= ? AND r.report_date <= ? AND e.entry_type = 'DONE'
       ORDER BY r.report_date ASC, e.team_key ASC, e.sort_order ASC, e.created_at ASC`,
      [startDate, endDate],
    );
    return rows.map((row) => ({
      reportDate: row.report_date,
      teamKey: row.team_key,
      content: row.content,
      completionPct: row.completion_pct,
      adjustmentNote: row.adjustment_note,
    }));
  }
}
