import type { Db } from '../database/connection.js';
import type { WorkScheduleTemplate, WorkScheduleWeek } from '../domain/entities.js';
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
  constructor(private readonly db: Db) {}

  insertTemplate(tpl: WorkScheduleTemplate): void {
    this.db
      .prepare(
        `INSERT INTO work_schedule_templates (
           id, department, name, original_file_name, sheet_name, file_path,
           parsed_grid_json, is_active, uploaded_by, created_at, updated_at
         ) VALUES (
           @id, @department, @name, @originalFileName, @sheetName, @filePath,
           @parsedGridJson, @isActive, @uploadedBy, @createdAt, @updatedAt
         )`,
      )
      .run({
        ...tpl,
        isActive: tpl.isActive ? 1 : 0,
      });
  }

  deactivateByDepartment(department: string, updatedAt: string): void {
    this.db
      .prepare(
        `UPDATE work_schedule_templates
         SET is_active = 0, updated_at = ?
         WHERE lower(trim(department)) = lower(trim(?)) AND is_active = 1`,
      )
      .run(updatedAt, department);
  }

  findActiveTemplateByDepartment(department: string): WorkScheduleTemplate | null {
    const row = this.db
      .prepare(
        `SELECT * FROM work_schedule_templates
         WHERE lower(trim(department)) = lower(trim(?)) AND is_active = 1
         ORDER BY created_at DESC, rowid DESC
         LIMIT 1`,
      )
      .get(department) as WorkScheduleTemplateRow | undefined;
    return row ? mapTemplate(row) : null;
  }

  findTemplateById(id: string): WorkScheduleTemplate | null {
    const row = this.db
      .prepare('SELECT * FROM work_schedule_templates WHERE id = ?')
      .get(id) as WorkScheduleTemplateRow | undefined;
    return row ? mapTemplate(row) : null;
  }

  listActiveTemplates(department?: string): WorkScheduleTemplate[] {
    if (department && department.trim().length > 0) {
      const rows = this.db
        .prepare(
          `SELECT * FROM work_schedule_templates
           WHERE is_active = 1 AND lower(trim(department)) = lower(trim(?))
           ORDER BY department ASC, created_at DESC`,
        )
        .all(department) as WorkScheduleTemplateRow[];
      return rows.map(mapTemplate);
    }
    const rows = this.db
      .prepare(
        `SELECT * FROM work_schedule_templates
         WHERE is_active = 1
         ORDER BY department ASC, created_at DESC`,
      )
      .all() as WorkScheduleTemplateRow[];
    return rows.map(mapTemplate);
  }

  upsertWeek(week: WorkScheduleWeek): void {
    const existing = this.findWeek(week.department, week.weekKey);
    if (existing) {
      this.db
        .prepare(
          `UPDATE work_schedule_weeks
           SET template_id = @templateId,
               week_start = @weekStart,
               week_end = @weekEnd,
               copy_file_path = @copyFilePath,
               last_synced_at = @lastSyncedAt,
               updated_at = @updatedAt
           WHERE id = @id`,
        )
        .run({
          id: existing.id,
          templateId: week.templateId,
          weekStart: week.weekStart,
          weekEnd: week.weekEnd,
          copyFilePath: week.copyFilePath,
          lastSyncedAt: week.lastSyncedAt,
          updatedAt: week.updatedAt,
        });
      return;
    }

    this.db
      .prepare(
        `INSERT INTO work_schedule_weeks (
           id, template_id, department, week_key, week_start, week_end,
           copy_file_path, last_synced_at, created_at, updated_at
         ) VALUES (
           @id, @templateId, @department, @weekKey, @weekStart, @weekEnd,
           @copyFilePath, @lastSyncedAt, @createdAt, @updatedAt
         )`,
      )
      .run(week);
  }

  findWeek(department: string, weekKey: string): WorkScheduleWeek | null {
    const row = this.db
      .prepare(
        `SELECT * FROM work_schedule_weeks
         WHERE lower(trim(department)) = lower(trim(?)) AND week_key = ?
         LIMIT 1`,
      )
      .get(department, weekKey) as WorkScheduleWeekRow | undefined;
    return row ? mapWeek(row) : null;
  }

  listWeeksByDepartment(department: string, limit = 52): WorkScheduleWeek[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM work_schedule_weeks
         WHERE lower(trim(department)) = lower(trim(?))
         ORDER BY week_start DESC
         LIMIT ?`,
      )
      .all(department, limit) as WorkScheduleWeekRow[];
    return rows.map(mapWeek);
  }

  deleteWeeksByDepartment(department: string): number {
    return this.db
      .prepare('DELETE FROM work_schedule_weeks WHERE lower(trim(department)) = lower(trim(?))')
      .run(department).changes;
  }

  replaceDepartmentPositions(department: string, names: string[], nowIso: string): void {
    const cleanDept = department.trim();
    this.db
      .prepare('DELETE FROM department_positions WHERE lower(trim(department)) = lower(trim(?))')
      .run(cleanDept);

    const insertStmt = this.db.prepare(
      `INSERT INTO department_positions (id, department, name, sort_order, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    );

    const seen = new Set<string>();
    let order = 0;
    for (const rawName of names) {
      const name = rawName.trim().replace(/\s+/g, ' ');
      if (!name) continue;
      const key = name.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      insertStmt.run(newId(), cleanDept, name, order, nowIso, nowIso);
      order += 1;
    }
  }

  ensureDepartmentPosition(department: string, rawName: string, nowIso: string): void {
    const cleanDept = department.trim();
    const name = rawName.trim().replace(/\s+/g, ' ');
    if (!cleanDept || !name) return;
    const existing = this.db
      .prepare(
        `SELECT 1 FROM department_positions
         WHERE lower(trim(department)) = lower(trim(?)) AND lower(trim(name)) = lower(trim(?))
         LIMIT 1`,
      )
      .get(cleanDept, name);
    if (existing) return;
    const maxOrder = (
      this.db
        .prepare(
          `SELECT COALESCE(MAX(sort_order), -1) AS m FROM department_positions
           WHERE lower(trim(department)) = lower(trim(?))`,
        )
        .get(cleanDept) as { m: number }
    ).m;
    this.db
      .prepare(
        `INSERT INTO department_positions (id, department, name, sort_order, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(newId(), cleanDept, name, maxOrder + 1, nowIso, nowIso);
  }

  listDepartmentPositions(department?: string): string[] {
    const rows =
      department && department.trim().length > 0
        ? (this.db
            .prepare(
              `SELECT name FROM department_positions
               WHERE lower(trim(department)) = lower(trim(?))
               ORDER BY sort_order ASC, name COLLATE NOCASE ASC`,
            )
            .all(department) as Array<{ name: string }>)
        : (this.db
            .prepare(
              `SELECT name FROM department_positions
               ORDER BY department ASC, sort_order ASC, name COLLATE NOCASE ASC`,
            )
            .all() as Array<{ name: string }>);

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
}
