import type { AsyncDb } from '../database/async-db.js';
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
    sortOrder: Number(r.sort_order),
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
  constructor(private readonly db: AsyncDb) {}

  async findActiveTemplate(kind: WorkReportTemplateKind): Promise<WorkReportTemplate | null> {
    const row = await this.db.queryOne<TemplateRow>(
      'SELECT * FROM work_report_templates WHERE template_kind = ? AND is_active = 1 ORDER BY created_at DESC LIMIT 1',
      [kind],
    );
    return row ? mapTemplate(row) : null;
  }

  async findTemplateById(id: string): Promise<WorkReportTemplate | null> {
    const row = await this.db.queryOne<TemplateRow>(
      'SELECT * FROM work_report_templates WHERE id = ?',
      [id],
    );
    return row ? mapTemplate(row) : null;
  }

  async listTemplates(): Promise<WorkReportTemplate[]> {
    const rows = await this.db.query<TemplateRow>(
      'SELECT * FROM work_report_templates ORDER BY template_kind ASC, is_active DESC, created_at DESC',
    );
    return rows.map(mapTemplate);
  }

  async deactivateTemplatesByKind(kind: WorkReportTemplateKind, updatedAt: string): Promise<void> {
    await this.db.execute(
      'UPDATE work_report_templates SET is_active = 0, updated_at = ? WHERE template_kind = ? AND is_active = 1',
      [updatedAt, kind],
    );
  }

  async insertTemplate(t: WorkReportTemplate): Promise<void> {
    await this.db.execute(
      `INSERT INTO work_report_templates (
         id, template_kind, name, original_file_name, file_path, is_active, uploaded_by, created_at, updated_at
       ) VALUES (
         @id, @templateKind, @name, @originalFileName, @filePath, @isActive, @uploadedBy, @createdAt, @updatedAt
       )`,
      { ...t, isActive: t.isActive ? 1 : 0 },
    );
  }

  async deleteTemplate(id: string): Promise<void> {
    await this.db.execute('DELETE FROM work_report_templates WHERE id = ?', [id]);
  }

  async findReportByDate(reportDate: string): Promise<DailyWorkReport | null> {
    const row = await this.db.queryOne<ReportRow>(
      'SELECT * FROM daily_work_reports WHERE report_date = ?',
      [reportDate],
    );
    return row ? mapReport(row) : null;
  }

  async findReportById(id: string): Promise<DailyWorkReport | null> {
    const row = await this.db.queryOne<ReportRow>(
      'SELECT * FROM daily_work_reports WHERE id = ?',
      [id],
    );
    return row ? mapReport(row) : null;
  }

  async insertReport(r: DailyWorkReport): Promise<void> {
    await this.db.execute(
      `INSERT INTO daily_work_reports (
         id, report_date, report_template_id, report_copy_path, plan_template_id, plan_copy_path, created_at, updated_at
       ) VALUES (
         @id, @reportDate, @reportTemplateId, @reportCopyPath, @planTemplateId, @planCopyPath, @createdAt, @updatedAt
       )`,
      { ...r },
    );
  }

  async updateReportCopyPaths(params: {
    id: string;
    reportTemplateId?: string | null;
    reportCopyPath?: string | null;
    planTemplateId?: string | null;
    planCopyPath?: string | null;
    updatedAt: string;
  }): Promise<void> {
    await this.db.execute(
      `UPDATE daily_work_reports
       SET report_template_id = COALESCE(@reportTemplateId, report_template_id),
           report_copy_path = COALESCE(@reportCopyPath, report_copy_path),
           plan_template_id = COALESCE(@planTemplateId, plan_template_id),
           plan_copy_path = COALESCE(@planCopyPath, plan_copy_path),
           updated_at = @updatedAt
       WHERE id = @id`,
      {
        id: params.id,
        reportTemplateId: params.reportTemplateId ?? null,
        reportCopyPath: params.reportCopyPath ?? null,
        planTemplateId: params.planTemplateId ?? null,
        planCopyPath: params.planCopyPath ?? null,
        updatedAt: params.updatedAt,
      },
    );
  }

  async listEntries(reportId: string): Promise<DailyWorkReportEntry[]> {
    const rows = await this.db.query<EntryRow>(
      `SELECT * FROM daily_work_report_entries
       WHERE report_id = ?
       ORDER BY team_key ASC, entry_type ASC, sort_order ASC, created_at ASC`,
      [reportId],
    );
    return rows.map(mapEntry);
  }

  async findEntryById(id: string): Promise<DailyWorkReportEntry | null> {
    const row = await this.db.queryOne<EntryRow>(
      'SELECT * FROM daily_work_report_entries WHERE id = ?',
      [id],
    );
    return row ? mapEntry(row) : null;
  }

  async insertEntry(e: DailyWorkReportEntry): Promise<void> {
    await this.db.execute(
      `INSERT INTO daily_work_report_entries (
         id, report_id, team_key, entry_type, sort_order, content, adjustment_note, completion_pct,
         submitted_by_employee_id, source_message_id, created_at, updated_at
       ) VALUES (
         @id, @reportId, @teamKey, @entryType, @sortOrder, @content, @adjustmentNote, @completionPct,
         @submittedByEmployeeId, @sourceMessageId, @createdAt, @updatedAt
       )`,
      { ...e },
    );
  }

  async updateEntry(params: {
    id: string;
    teamKey: WorkReportTeamKey;
    entryType: WorkReportEntryType;
    content: string;
    adjustmentNote: string | null;
    completionPct: string | null;
    updatedAt: string;
  }): Promise<void> {
    await this.db.execute(
      `UPDATE daily_work_report_entries
       SET team_key = @teamKey,
           entry_type = @entryType,
           content = @content,
           adjustment_note = @adjustmentNote,
           completion_pct = @completionPct,
           updated_at = @updatedAt
       WHERE id = @id`,
      { ...params },
    );
  }

  async deleteEntriesByReportTeamAndSource(
    reportId: string,
    teamKey: WorkReportTeamKey,
    sourceMessageId: string,
  ): Promise<number> {
    const res = await this.db.execute(
      'DELETE FROM daily_work_report_entries WHERE report_id = ? AND team_key = ? AND source_message_id = ?',
      [reportId, teamKey, sourceMessageId],
    );
    return res.rowCount;
  }

  async deleteEntriesByReportAndTeam(
    reportId: string,
    teamKey: WorkReportTeamKey,
  ): Promise<number> {
    const res = await this.db.execute(
      'DELETE FROM daily_work_report_entries WHERE report_id = ? AND team_key = ?',
      [reportId, teamKey],
    );
    return res.rowCount;
  }

  async deleteEntry(id: string): Promise<void> {
    await this.db.execute('DELETE FROM daily_work_report_entries WHERE id = ?', [id]);
  }

  async listPlanItems(reportId: string): Promise<DailyWorkPlanItem[]> {
    const rows = await this.db.query<PlanItemRow>(
      `SELECT * FROM daily_work_plan_items
       WHERE report_id = ?
       ORDER BY team_key ASC, created_at ASC`,
      [reportId],
    );
    return rows.map(mapPlanItem);
  }

  async findPlanItemById(id: string): Promise<DailyWorkPlanItem | null> {
    const row = await this.db.queryOne<PlanItemRow>(
      'SELECT * FROM daily_work_plan_items WHERE id = ?',
      [id],
    );
    return row ? mapPlanItem(row) : null;
  }

  async insertPlanItem(p: DailyWorkPlanItem): Promise<void> {
    await this.db.execute(
      `INSERT INTO daily_work_plan_items (
         id, report_id, plan_date, team_key, employee_id, employee_display_name, shift_time,
         task_1, task_1_pct, task_2, task_2_pct, task_3, task_3_pct, note,
         submitted_by_employee_id, source_message_id, created_at, updated_at
       ) VALUES (
         @id, @reportId, @planDate, @teamKey, @employeeId, @employeeDisplayName, @shiftTime,
         @task1, @task1Pct, @task2, @task2Pct, @task3, @task3Pct, @note,
         @submittedByEmployeeId, @sourceMessageId, @createdAt, @updatedAt
       )`,
      { ...p },
    );
  }

  async updatePlanItem(params: {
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
  }): Promise<void> {
    await this.db.execute(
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
      { ...params },
    );
  }

  async deletePlanItemsByReportAndEmployeeName(
    reportId: string,
    displayName: string,
  ): Promise<number> {
    const res = await this.db.execute(
      'DELETE FROM daily_work_plan_items WHERE report_id = ? AND lower(trim(employee_display_name)) = lower(trim(?))',
      [reportId, displayName],
    );
    return res.rowCount;
  }

  async deleteGeneralPlanItemsByReportAndTeam(
    reportId: string,
    teamKey: WorkReportTeamKey,
  ): Promise<number> {
    const res = await this.db.execute(
      'DELETE FROM daily_work_plan_items WHERE report_id = ? AND team_key = ? AND employee_id IS NULL',
      [reportId, teamKey],
    );
    return res.rowCount;
  }

  async deletePlanItem(id: string): Promise<void> {
    await this.db.execute('DELETE FROM daily_work_plan_items WHERE id = ?', [id]);
  }

  async getSetting(key: string): Promise<string | null> {
    const row = await this.db.queryOne<{ value: string }>(
      'SELECT value FROM app_settings WHERE key = ?',
      [key],
    );
    return row ? row.value : null;
  }

  async setSetting(
    key: string,
    value: string,
    updatedBy: string | null,
    updatedAt: string,
  ): Promise<void> {
    await this.db.execute(
      `INSERT INTO app_settings (key, value, updated_by, updated_at)
       VALUES (@key, @value, @updatedBy, @updatedAt)
       ON CONFLICT(key) DO UPDATE SET
         value = EXCLUDED.value,
         updated_by = EXCLUDED.updated_by,
         updated_at = EXCLUDED.updated_at`,
      { key, value, updatedBy, updatedAt },
    );
  }

  async findDeadlineAlert(
    alertDate: string,
    deadlineTime: string,
  ): Promise<WorkReportDeadlineAlertRow | null> {
    return this.db.queryOne<WorkReportDeadlineAlertRow>(
      'SELECT * FROM work_report_deadline_alerts WHERE alert_date = ? AND deadline_time = ?',
      [alertDate, deadlineTime],
    );
  }

  async listDeadlineAlertsForDate(alertDate: string): Promise<WorkReportDeadlineAlertRow[]> {
    return this.db.query<WorkReportDeadlineAlertRow>(
      'SELECT * FROM work_report_deadline_alerts WHERE alert_date = ? ORDER BY sent_at DESC',
      [alertDate],
    );
  }

  async upsertDeadlineAlert(params: {
    id: string;
    alertDate: string;
    deadlineTime: string;
    incompleteTeamsJson: string;
    sentGroupCount: number;
    sentAt: string;
  }): Promise<void> {
    await this.db.execute(
      `INSERT INTO work_report_deadline_alerts (
         id, alert_date, deadline_time, incomplete_teams_json, sent_group_count, sent_at
       ) VALUES (
         @id, @alertDate, @deadlineTime, @incompleteTeamsJson, @sentGroupCount, @sentAt
       )
       ON CONFLICT(alert_date, deadline_time) DO UPDATE SET
         incomplete_teams_json = EXCLUDED.incomplete_teams_json,
         sent_group_count = EXCLUDED.sent_group_count,
         sent_at = EXCLUDED.sent_at`,
      { ...params },
    );
  }
}
