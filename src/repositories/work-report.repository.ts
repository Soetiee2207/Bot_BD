import type { Db } from '../database/connection.js';
import type {
  DailyWorkPlanItem,
  DailyWorkReport,
  DailyWorkReportEntry,
  WorkReportEntryType,
  WorkReportTeamKey,
  WorkReportTemplate,
  WorkReportTemplateKind,
} from '../domain/entities.js';

interface TemplateRow {
  id: string;
  template_kind: WorkReportTemplateKind;
  name: string;
  original_file_name: string;
  file_path: string;
  is_active: number;
  uploaded_by: string | null;
  created_at: string;
  updated_at: string;
}

interface ReportRow {
  id: string;
  report_date: string;
  report_template_id: string | null;
  report_copy_path: string | null;
  plan_template_id: string | null;
  plan_copy_path: string | null;
  created_at: string;
  updated_at: string;
}

interface EntryRow {
  id: string;
  report_id: string;
  team_key: WorkReportTeamKey;
  entry_type: WorkReportEntryType;
  sort_order: number;
  content: string;
  adjustment_note: string | null;
  completion_pct: string | null;
  submitted_by_employee_id: string | null;
  source_message_id: string | null;
  created_at: string;
  updated_at: string;
}

interface PlanItemRow {
  id: string;
  report_id: string;
  plan_date: string;
  team_key: WorkReportTeamKey;
  employee_id: string | null;
  employee_display_name: string;
  shift_time: string | null;
  task_1: string | null;
  task_1_pct: string | null;
  task_2: string | null;
  task_2_pct: string | null;
  task_3: string | null;
  task_3_pct: string | null;
  note: string | null;
  submitted_by_employee_id: string | null;
  source_message_id: string | null;
  created_at: string;
  updated_at: string;
}

function mapTemplate(r: TemplateRow): WorkReportTemplate {
  return {
    id: r.id,
    templateKind: r.template_kind,
    name: r.name,
    originalFileName: r.original_file_name,
    filePath: r.file_path,
    isActive: r.is_active === 1,
    uploadedBy: r.uploaded_by,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function mapReport(r: ReportRow): DailyWorkReport {
  return {
    id: r.id,
    reportDate: r.report_date,
    reportTemplateId: r.report_template_id,
    reportCopyPath: r.report_copy_path,
    planTemplateId: r.plan_template_id,
    planCopyPath: r.plan_copy_path,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function mapEntry(r: EntryRow): DailyWorkReportEntry {
  return {
    id: r.id,
    reportId: r.report_id,
    teamKey: r.team_key,
    entryType: r.entry_type,
    sortOrder: r.sort_order,
    content: r.content,
    adjustmentNote: r.adjustment_note,
    completionPct: r.completion_pct,
    submittedByEmployeeId: r.submitted_by_employee_id,
    sourceMessageId: r.source_message_id,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function mapPlanItem(r: PlanItemRow): DailyWorkPlanItem {
  return {
    id: r.id,
    reportId: r.report_id,
    planDate: r.plan_date,
    teamKey: r.team_key,
    employeeId: r.employee_id,
    employeeDisplayName: r.employee_display_name,
    shiftTime: r.shift_time,
    task1: r.task_1,
    task1Pct: r.task_1_pct,
    task2: r.task_2,
    task2Pct: r.task_2_pct,
    task3: r.task_3,
    task3Pct: r.task_3_pct,
    note: r.note,
    submittedByEmployeeId: r.submitted_by_employee_id,
    sourceMessageId: r.source_message_id,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export interface WorkReportDeadlineAlertRow {
  id: string;
  alert_date: string;
  deadline_time: string;
  incomplete_teams_json: string;
  sent_group_count: number;
  sent_at: string;
}

export class WorkReportRepository {
  constructor(private readonly db: Db) {}

  findActiveTemplate(kind: WorkReportTemplateKind): WorkReportTemplate | null {
    const row = this.db
      .prepare(
        'SELECT * FROM work_report_templates WHERE template_kind = ? AND is_active = 1 ORDER BY created_at DESC LIMIT 1',
      )
      .get(kind) as TemplateRow | undefined;
    return row ? mapTemplate(row) : null;
  }

  findTemplateById(id: string): WorkReportTemplate | null {
    const row = this.db
      .prepare('SELECT * FROM work_report_templates WHERE id = ?')
      .get(id) as TemplateRow | undefined;
    return row ? mapTemplate(row) : null;
  }

  listTemplates(): WorkReportTemplate[] {
    const rows = this.db
      .prepare('SELECT * FROM work_report_templates ORDER BY template_kind ASC, is_active DESC, created_at DESC')
      .all() as TemplateRow[];
    return rows.map(mapTemplate);
  }

  deactivateTemplatesByKind(kind: WorkReportTemplateKind, updatedAt: string): void {
    this.db
      .prepare('UPDATE work_report_templates SET is_active = 0, updated_at = ? WHERE template_kind = ? AND is_active = 1')
      .run(updatedAt, kind);
  }

  insertTemplate(t: WorkReportTemplate): void {
    this.db
      .prepare(
        `INSERT INTO work_report_templates (
           id, template_kind, name, original_file_name, file_path, is_active, uploaded_by, created_at, updated_at
         ) VALUES (
           @id, @templateKind, @name, @originalFileName, @filePath, @isActive, @uploadedBy, @createdAt, @updatedAt
         )`,
      )
      .run({ ...t, isActive: t.isActive ? 1 : 0 });
  }

  deleteTemplate(id: string): void {
    this.db.prepare('DELETE FROM work_report_templates WHERE id = ?').run(id);
  }

  findReportByDate(reportDate: string): DailyWorkReport | null {
    const row = this.db
      .prepare('SELECT * FROM daily_work_reports WHERE report_date = ?')
      .get(reportDate) as ReportRow | undefined;
    return row ? mapReport(row) : null;
  }

  findReportById(id: string): DailyWorkReport | null {
    const row = this.db
      .prepare('SELECT * FROM daily_work_reports WHERE id = ?')
      .get(id) as ReportRow | undefined;
    return row ? mapReport(row) : null;
  }

  insertReport(r: DailyWorkReport): void {
    this.db
      .prepare(
        `INSERT INTO daily_work_reports (
           id, report_date, report_template_id, report_copy_path, plan_template_id, plan_copy_path, created_at, updated_at
         ) VALUES (
           @id, @reportDate, @reportTemplateId, @reportCopyPath, @planTemplateId, @planCopyPath, @createdAt, @updatedAt
         )`,
      )
      .run(r);
  }

  updateReportCopyPaths(params: {
    id: string;
    reportTemplateId?: string | null;
    reportCopyPath?: string | null;
    planTemplateId?: string | null;
    planCopyPath?: string | null;
    updatedAt: string;
  }): void {
    this.db
      .prepare(
        `UPDATE daily_work_reports
         SET report_template_id = COALESCE(@reportTemplateId, report_template_id),
             report_copy_path = COALESCE(@reportCopyPath, report_copy_path),
             plan_template_id = COALESCE(@planTemplateId, plan_template_id),
             plan_copy_path = COALESCE(@planCopyPath, plan_copy_path),
             updated_at = @updatedAt
         WHERE id = @id`,
      )
      .run({
        id: params.id,
        reportTemplateId: params.reportTemplateId ?? null,
        reportCopyPath: params.reportCopyPath ?? null,
        planTemplateId: params.planTemplateId ?? null,
        planCopyPath: params.planCopyPath ?? null,
        updatedAt: params.updatedAt,
      });
  }

  listEntries(reportId: string): DailyWorkReportEntry[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM daily_work_report_entries
         WHERE report_id = ?
         ORDER BY team_key ASC, entry_type ASC, sort_order ASC, created_at ASC`,
      )
      .all(reportId) as EntryRow[];
    return rows.map(mapEntry);
  }

  findEntryById(id: string): DailyWorkReportEntry | null {
    const row = this.db
      .prepare('SELECT * FROM daily_work_report_entries WHERE id = ?')
      .get(id) as EntryRow | undefined;
    return row ? mapEntry(row) : null;
  }

  insertEntry(e: DailyWorkReportEntry): void {
    this.db
      .prepare(
        `INSERT INTO daily_work_report_entries (
           id, report_id, team_key, entry_type, sort_order, content, adjustment_note, completion_pct,
           submitted_by_employee_id, source_message_id, created_at, updated_at
         ) VALUES (
           @id, @reportId, @teamKey, @entryType, @sortOrder, @content, @adjustmentNote, @completionPct,
           @submittedByEmployeeId, @sourceMessageId, @createdAt, @updatedAt
         )`,
      )
      .run(e);
  }

  updateEntry(params: {
    id: string;
    teamKey: WorkReportTeamKey;
    entryType: WorkReportEntryType;
    content: string;
    adjustmentNote: string | null;
    completionPct: string | null;
    updatedAt: string;
  }): void {
    this.db
      .prepare(
        `UPDATE daily_work_report_entries
         SET team_key = @teamKey,
             entry_type = @entryType,
             content = @content,
             adjustment_note = @adjustmentNote,
             completion_pct = @completionPct,
             updated_at = @updatedAt
         WHERE id = @id`,
      )
      .run(params);
  }

  deleteEntriesByReportTeamAndSource(
    reportId: string,
    teamKey: WorkReportTeamKey,
    sourceMessageId: string,
  ): number {
    return this.db
      .prepare(
        'DELETE FROM daily_work_report_entries WHERE report_id = ? AND team_key = ? AND source_message_id = ?',
      )
      .run(reportId, teamKey, sourceMessageId).changes;
  }

  deleteEntriesByReportAndTeam(reportId: string, teamKey: WorkReportTeamKey): number {
    return this.db
      .prepare('DELETE FROM daily_work_report_entries WHERE report_id = ? AND team_key = ?')
      .run(reportId, teamKey).changes;
  }

  deleteEntry(id: string): void {
    this.db.prepare('DELETE FROM daily_work_report_entries WHERE id = ?').run(id);
  }

  listPlanItems(reportId: string): DailyWorkPlanItem[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM daily_work_plan_items
         WHERE report_id = ?
         ORDER BY team_key ASC, created_at ASC`,
      )
      .all(reportId) as PlanItemRow[];
    return rows.map(mapPlanItem);
  }

  findPlanItemById(id: string): DailyWorkPlanItem | null {
    const row = this.db
      .prepare('SELECT * FROM daily_work_plan_items WHERE id = ?')
      .get(id) as PlanItemRow | undefined;
    return row ? mapPlanItem(row) : null;
  }

  insertPlanItem(p: DailyWorkPlanItem): void {
    this.db
      .prepare(
        `INSERT INTO daily_work_plan_items (
           id, report_id, plan_date, team_key, employee_id, employee_display_name, shift_time,
           task_1, task_1_pct, task_2, task_2_pct, task_3, task_3_pct, note,
           submitted_by_employee_id, source_message_id, created_at, updated_at
         ) VALUES (
           @id, @reportId, @planDate, @teamKey, @employeeId, @employeeDisplayName, @shiftTime,
           @task1, @task1Pct, @task2, @task2Pct, @task3, @task3Pct, @note,
           @submittedByEmployeeId, @sourceMessageId, @createdAt, @updatedAt
         )`,
      )
      .run(p);
  }

  updatePlanItem(params: {
    id: string;
    teamKey: WorkReportTeamKey;
    employeeDisplayName: string;
    shiftTime: string | null;
    task1: string | null;
    task1Pct: string | null;
    task2: string | null;
    task2Pct: string | null;
    task3: string | null;
    task3Pct: string | null;
    note: string | null;
    updatedAt: string;
  }): void {
    this.db
      .prepare(
        `UPDATE daily_work_plan_items
         SET team_key = @teamKey,
             employee_display_name = @employeeDisplayName,
             shift_time = @shiftTime,
             task_1 = @task1,
             task_1_pct = @task1Pct,
             task_2 = @task2,
             task_2_pct = @task2Pct,
             task_3 = @task3,
             task_3_pct = @task3Pct,
             note = @note,
             updated_at = @updatedAt
         WHERE id = @id`,
      )
      .run(params);
  }

  deletePlanItemsByReportAndEmployeeName(reportId: string, displayName: string): number {
    return this.db
      .prepare(
        'DELETE FROM daily_work_plan_items WHERE report_id = ? AND lower(trim(employee_display_name)) = lower(trim(?))',
      )
      .run(reportId, displayName).changes;
  }

  deleteGeneralPlanItemsByReportAndTeam(reportId: string, teamKey: WorkReportTeamKey): number {
    return this.db
      .prepare(
        'DELETE FROM daily_work_plan_items WHERE report_id = ? AND team_key = ? AND employee_id IS NULL',
      )
      .run(reportId, teamKey).changes;
  }

  deletePlanItem(id: string): void {
    this.db.prepare('DELETE FROM daily_work_plan_items WHERE id = ?').run(id);
  }

  getSetting(key: string): string | null {
    const row = this.db
      .prepare('SELECT value FROM app_settings WHERE key = ?')
      .get(key) as { value: string } | undefined;
    return row ? row.value : null;
  }

  setSetting(key: string, value: string, updatedBy: string | null, updatedAt: string): void {
    this.db
      .prepare(
        `INSERT INTO app_settings (key, value, updated_by, updated_at)
         VALUES (@key, @value, @updatedBy, @updatedAt)
         ON CONFLICT(key) DO UPDATE SET
           value = excluded.value,
           updated_by = excluded.updated_by,
           updated_at = excluded.updated_at`,
      )
      .run({ key, value, updatedBy, updatedAt });
  }

  findDeadlineAlert(alertDate: string, deadlineTime: string): WorkReportDeadlineAlertRow | null {
    const row = this.db
      .prepare(
        'SELECT * FROM work_report_deadline_alerts WHERE alert_date = ? AND deadline_time = ?',
      )
      .get(alertDate, deadlineTime) as WorkReportDeadlineAlertRow | undefined;
    return row ?? null;
  }

  listDeadlineAlertsForDate(alertDate: string): WorkReportDeadlineAlertRow[] {
    return this.db
      .prepare('SELECT * FROM work_report_deadline_alerts WHERE alert_date = ? ORDER BY sent_at DESC')
      .all(alertDate) as WorkReportDeadlineAlertRow[];
  }

  upsertDeadlineAlert(params: {
    id: string;
    alertDate: string;
    deadlineTime: string;
    incompleteTeamsJson: string;
    sentGroupCount: number;
    sentAt: string;
  }): void {
    this.db
      .prepare(
        `INSERT INTO work_report_deadline_alerts (
           id, alert_date, deadline_time, incomplete_teams_json, sent_group_count, sent_at
         ) VALUES (
           @id, @alertDate, @deadlineTime, @incompleteTeamsJson, @sentGroupCount, @sentAt
         )
         ON CONFLICT(alert_date, deadline_time) DO UPDATE SET
           incomplete_teams_json = excluded.incomplete_teams_json,
           sent_group_count = excluded.sent_group_count,
           sent_at = excluded.sent_at`,
      )
      .run(params);
  }
}
