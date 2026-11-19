import type { Db } from '../database/connection.js';

export type WeeklyReportStatus = 'GENERATING' | 'COMPLETED' | 'FAILED';

export interface WeeklyReportRecord {
  id: string;
  weekKey: string;
  weekStart: string;
  weekEnd: string;
  fileName: string;
  storagePath: string;
  status: WeeklyReportStatus;
  fileSizeBytes: number;
  errorMessage: string | null;
  generatedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

interface WeeklyReportRow {
  id: string;
  week_key: string;
  week_start: string;
  week_end: string;
  file_name: string;
  storage_path: string;
  status: WeeklyReportStatus;
  file_size_bytes: number;
  error_message: string | null;
  generated_at: string | null;
  created_at: string;
  updated_at: string;
}

function map(r: WeeklyReportRow): WeeklyReportRecord {
  return {
    id: r.id,
    weekKey: r.week_key,
    weekStart: r.week_start,
    weekEnd: r.week_end,
    fileName: r.file_name,
    storagePath: r.storage_path,
    status: r.status,
    fileSizeBytes: r.file_size_bytes,
    errorMessage: r.error_message,
    generatedAt: r.generated_at,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export class WeeklyReportRepository {
  constructor(private readonly db: Db) {}

  findById(id: string): WeeklyReportRecord | null {
    const row = this.db.prepare('SELECT * FROM weekly_reports WHERE id = ?').get(id) as
      | WeeklyReportRow
      | undefined;
    return row ? map(row) : null;
  }

  findByWeekKey(weekKey: string): WeeklyReportRecord | null {
    const row = this.db.prepare('SELECT * FROM weekly_reports WHERE week_key = ?').get(weekKey) as
      | WeeklyReportRow
      | undefined;
    return row ? map(row) : null;
  }

  listAll(): WeeklyReportRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM weekly_reports ORDER BY week_key DESC, created_at DESC')
      .all() as WeeklyReportRow[];
    return rows.map(map);
  }

  upsertGenerating(params: {
    id: string;
    weekKey: string;
    weekStart: string;
    weekEnd: string;
    fileName: string;
    storagePath: string;
    nowIso: string;
  }): WeeklyReportRecord {
    const existing = this.findByWeekKey(params.weekKey);
    if (existing) {
      this.db
        .prepare(
          `UPDATE weekly_reports
           SET status = 'GENERATING',
               file_name = @fileName,
               storage_path = @storagePath,
               error_message = NULL,
               updated_at = @nowIso
           WHERE id = @id`,
        )
        .run({
          id: existing.id,
          fileName: params.fileName,
          storagePath: params.storagePath,
          nowIso: params.nowIso,
        });
      return this.findById(existing.id)!;
    }

    this.db
      .prepare(
        `INSERT INTO weekly_reports (
           id, week_key, week_start, week_end, file_name, storage_path,
           status, file_size_bytes, error_message, generated_at, created_at, updated_at
         ) VALUES (
           @id, @weekKey, @weekStart, @weekEnd, @fileName, @storagePath,
           'GENERATING', 0, NULL, NULL, @nowIso, @nowIso
         )`,
      )
      .run(params);
    return this.findById(params.id)!;
  }

  markCompleted(id: string, fileSizeBytes: number, nowIso: string): WeeklyReportRecord {
    this.db
      .prepare(
        `UPDATE weekly_reports
         SET status = 'COMPLETED',
             file_size_bytes = ?,
             error_message = NULL,
             generated_at = ?,
             updated_at = ?
         WHERE id = ?`,
      )
      .run(fileSizeBytes, nowIso, nowIso, id);
    return this.findById(id)!;
  }

  markFailed(id: string, errorMessage: string, nowIso: string): WeeklyReportRecord {
    this.db
      .prepare(
        `UPDATE weekly_reports
         SET status = 'FAILED',
             error_message = ?,
             updated_at = ?
         WHERE id = ?`,
      )
      .run(errorMessage, nowIso, id);
    return this.findById(id)!;
  }

  findExpiredBefore(cutoffIso: string): WeeklyReportRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM weekly_reports WHERE created_at < ?')
      .all(cutoffIso) as WeeklyReportRow[];
    return rows.map(map);
  }

  deleteById(id: string): void {
    this.db.prepare('DELETE FROM weekly_reports WHERE id = ?').run(id);
  }
}
