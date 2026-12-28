import type { AsyncDb } from '../database/async-db.js';
import type {
  OvertimePeriodLock,
  TimesheetPeriodLock,
  WorkScheduleWeekLock,
} from '../domain/entities.js';

interface WeekLockRow {
  id: string;
  department: string;
  week_key: string;
  is_locked: number;
  status?: 'LOCKED' | 'UNLOCKED' | null;
  reason: string | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
}

interface OvertimePeriodLockRow {
  id: string;
  department: string;
  year: number;
  month: number;
  is_locked: number;
  note: string | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
}

interface TimesheetPeriodLockRow {
  id: string;
  department: string;
  period_key: string;
  is_locked: number;
  note: string | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
}

function mapWeekLock(r: WeekLockRow): WorkScheduleWeekLock {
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

function mapOvertimeLock(r: OvertimePeriodLockRow): OvertimePeriodLock {
  return {
    id: r.id,
    department: r.department,
    year: Number(r.year),
    month: Number(r.month),
    isLocked: Number(r.is_locked) === 1,
    note: r.note ?? null,
    updatedBy: r.updated_by ?? null,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function mapTimesheetLock(r: TimesheetPeriodLockRow): TimesheetPeriodLock {
  return {
    id: r.id,
    department: r.department,
    periodKey: r.period_key,
    isLocked: Number(r.is_locked) === 1,
    note: r.note ?? null,
    updatedBy: r.updated_by ?? null,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export class HrmLockRepository {
  constructor(private readonly db: AsyncDb) {}

  async findWeekLock(department: string, weekKey: string): Promise<WorkScheduleWeekLock | null> {
    const row = await this.db.queryOne<WeekLockRow>(
      `SELECT * FROM work_schedule_week_locks
       WHERE lower(trim(department)) = lower(trim(?)) AND week_key = ?
       LIMIT 1`,
      [department, weekKey],
    );
    return row ? mapWeekLock(row) : null;
  }

  async listWeekLocks(department: string): Promise<WorkScheduleWeekLock[]> {
    const rows = await this.db.query<WeekLockRow>(
      `SELECT * FROM work_schedule_week_locks
       WHERE lower(trim(department)) = lower(trim(?))
       ORDER BY week_key DESC`,
      [department],
    );
    return rows.map(mapWeekLock);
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

  async deleteWeekLock(department: string, weekKey: string): Promise<boolean> {
    const res = await this.db.execute(
      `DELETE FROM work_schedule_week_locks
       WHERE lower(trim(department)) = lower(trim(?)) AND week_key = ?`,
      [department, weekKey],
    );
    return res.rowCount > 0;
  }

  async findTimesheetPeriodLock(
    department: string,
    periodKey: string,
  ): Promise<TimesheetPeriodLock | null> {
    const row = await this.db.queryOne<TimesheetPeriodLockRow>(
      `SELECT * FROM timesheet_period_locks
       WHERE lower(trim(department)) = lower(trim(?)) AND period_key = ?
       LIMIT 1`,
      [department, periodKey],
    );
    return row ? mapTimesheetLock(row) : null;
  }

  async findOvertimePeriodLock(
    department: string,
    year: number,
    month: number,
  ): Promise<OvertimePeriodLock | null> {
    const row = await this.db.queryOne<OvertimePeriodLockRow>(
      `SELECT * FROM overtime_period_locks
       WHERE lower(trim(department)) = lower(trim(?)) AND year = ? AND month = ?
       LIMIT 1`,
      [department, year, month],
    );
    return row ? mapOvertimeLock(row) : null;
  }

  async listOvertimePeriodLocks(department: string, year?: number): Promise<OvertimePeriodLock[]> {
    const rows =
      year !== undefined
        ? await this.db.query<OvertimePeriodLockRow>(
            `SELECT * FROM overtime_period_locks
             WHERE lower(trim(department)) = lower(trim(?)) AND year = ?
             ORDER BY year DESC, month DESC`,
            [department, year],
          )
        : await this.db.query<OvertimePeriodLockRow>(
            `SELECT * FROM overtime_period_locks
             WHERE lower(trim(department)) = lower(trim(?))
             ORDER BY year DESC, month DESC`,
            [department],
          );
    return rows.map(mapOvertimeLock);
  }

  async upsertOvertimePeriodLock(lock: OvertimePeriodLock): Promise<void> {
    await this.db.execute(
      `INSERT INTO overtime_period_locks (
         id, department, year, month, is_locked, note, updated_by, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (department, year, month) DO UPDATE SET
         is_locked = EXCLUDED.is_locked,
         note = EXCLUDED.note,
         updated_by = EXCLUDED.updated_by,
         updated_at = EXCLUDED.updated_at`,
      [
        lock.id,
        lock.department,
        lock.year,
        lock.month,
        lock.isLocked ? 1 : 0,
        lock.note,
        lock.updatedBy,
        lock.createdAt,
        lock.updatedAt,
      ],
    );
  }
}
