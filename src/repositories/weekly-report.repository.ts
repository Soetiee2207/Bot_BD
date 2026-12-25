import type { AsyncDb } from '../database/async-db.js';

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
    fileSizeBytes: Number(r.file_size_bytes),
    errorMessage: r.error_message,
    generatedAt: r.generated_at,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export class WeeklyReportRepository {
  constructor(private readonly db: AsyncDb) {}

  async findById(id: string): Promise<WeeklyReportRecord | null> {
    const row = await this.db.queryOne<WeeklyReportRow>(
      'SELECT * FROM weekly_reports WHERE id = ?',
      [id],
    );
    return row ? map(row) : null;
  }

  async findByWeekKey(weekKey: string): Promise<WeeklyReportRecord | null> {
    const row = await this.db.queryOne<WeeklyReportRow>(
      'SELECT * FROM weekly_reports WHERE week_key = ?',
      [weekKey],
    );
    return row ? map(row) : null;
  }

  async listAll(): Promise<WeeklyReportRecord[]> {
    const rows = await this.db.query<WeeklyReportRow>(
      'SELECT * FROM weekly_reports ORDER BY week_key DESC, created_at DESC',
    );
    return rows.map(map);
  }

  async upsertGenerating(params: {
    id: string;
    weekKey: string;
    weekStart: string;
    weekEnd: string;
    fileName: string;
    storagePath: string;
    nowIso: string;
  }): Promise<WeeklyReportRecord> {
    const existing = await this.findByWeekKey(params.weekKey);
    if (existing) {
      await this.db.execute(
        `UPDATE weekly_reports
         SET status = 'GENERATING',
             file_name = @fileName,
             storage_path = @storagePath,
             error_message = NULL,
             updated_at = @nowIso
         WHERE id = @id`,
        {
          id: existing.id,
          fileName: params.fileName,
          storagePath: params.storagePath,
          nowIso: params.nowIso,
        },
      );
      return (await this.findById(existing.id))!;
    }

    await this.db.execute(
      `INSERT INTO weekly_reports (
         id, week_key, week_start, week_end, file_name, storage_path,
         status, file_size_bytes, error_message, generated_at, created_at, updated_at
       ) VALUES (
         @id, @weekKey, @weekStart, @weekEnd, @fileName, @storagePath,
         'GENERATING', 0, NULL, NULL, @nowIso, @nowIso
       )`,
      params,
    );
    return (await this.findById(params.id))!;
  }

  async markCompleted(
    id: string,
    fileSizeBytes: number,
    nowIso: string,
  ): Promise<WeeklyReportRecord> {
    await this.db.execute(
      `UPDATE weekly_reports
       SET status = 'COMPLETED',
           file_size_bytes = ?,
           error_message = NULL,
           generated_at = ?,
           updated_at = ?
       WHERE id = ?`,
      [fileSizeBytes, nowIso, nowIso, id],
    );
    return (await this.findById(id))!;
  }

  async markFailed(
    id: string,
    errorMessage: string,
    nowIso: string,
  ): Promise<WeeklyReportRecord> {
    await this.db.execute(
      `UPDATE weekly_reports
       SET status = 'FAILED',
           error_message = ?,
           updated_at = ?
       WHERE id = ?`,
      [errorMessage, nowIso, id],
    );
    return (await this.findById(id))!;
  }

  async findExpiredBefore(cutoffIso: string): Promise<WeeklyReportRecord[]> {
    const rows = await this.db.query<WeeklyReportRow>(
      'SELECT * FROM weekly_reports WHERE created_at < ?',
      [cutoffIso],
    );
    return rows.map(map);
  }

  async deleteById(id: string): Promise<void> {
    await this.db.execute('DELETE FROM weekly_reports WHERE id = ?', [id]);
  }
}
