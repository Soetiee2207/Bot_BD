import type { AsyncDb } from '../database/async-db.js';
import type { LeaveRequest } from '../domain/entities.js';
import type { LeaveSession, LeaveSource, LeaveStatus, LeaveType } from '../domain/leave.js';

interface LeaveRequestRow {
  id: string;
  employee_id: string;
  zalo_group_id: string | null;
  zalo_bot_id: string | null;
  source: LeaveSource;
  source_message_id: string | null;
  raw_message: string | null;
  leave_type: LeaveType;
  session: LeaveSession;
  start_date: string;
  end_date: string;
  day_count: number;
  duration_units: number;
  comp_hours: number | null;
  week_key: string | null;
  reason: string | null;
  status: LeaveStatus;
  decided_by: string | null;
  decided_at: string | null;
  rejection_reason: string | null;
  cancelled_by: string | null;
  cancelled_at: string | null;
  cancel_reason: string | null;
  exported_at: string | null;
  exported_by: string | null;
  external_sync_id?: string | null;
  created_at: string;
  updated_at: string;
}

function map(r: LeaveRequestRow): LeaveRequest {
  return {
    id: r.id,
    employeeId: r.employee_id,
    zaloGroupId: r.zalo_group_id,
    zaloBotId: r.zalo_bot_id ?? null,
    source: r.source,
    sourceMessageId: r.source_message_id,
    rawMessage: r.raw_message,
    leaveType: r.leave_type,
    session: r.session,
    startDate: r.start_date,
    endDate: r.end_date,
    dayCount: Number(r.day_count),
    durationUnits: Number(r.duration_units),
    compHours: r.comp_hours === null || r.comp_hours === undefined ? null : Number(r.comp_hours),
    weekKey: r.week_key,
    reason: r.reason,
    status: r.status,
    decidedBy: r.decided_by,
    decidedAt: r.decided_at,
    rejectionReason: r.rejection_reason,
    cancelledBy: r.cancelled_by ?? null,
    cancelledAt: r.cancelled_at ?? null,
    cancelReason: r.cancel_reason ?? null,
    exportedAt: r.exported_at ?? null,
    exportedBy: r.exported_by ?? null,
    externalSyncId: r.external_sync_id ?? null,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export interface LeaveRequestFilter {
  status?: LeaveStatus;
  leaveType?: LeaveType;
  employeeId?: string;
  department?: string;
  position?: string;
  /** Requests overlapping [from, to]. */
  from?: string;
  to?: string;
  exportStatus?: 'all' | 'unexported' | 'exported';
  limit: number;
  offset: number;
}

export class LeaveRequestRepository {
  constructor(private readonly db: AsyncDb) {}

  async insert(r: LeaveRequest): Promise<void> {
    await this.db.execute(
      `INSERT INTO leave_requests (
         id, employee_id, zalo_group_id, zalo_bot_id, source, source_message_id, raw_message, leave_type, session,
         start_date, end_date, day_count, duration_units, comp_hours, week_key, reason, status,
         decided_by, decided_at, rejection_reason, external_sync_id, created_at, updated_at)
       VALUES (
         @id, @employeeId, @zaloGroupId, @zaloBotId, @source, @sourceMessageId, @rawMessage, @leaveType, @session,
         @startDate, @endDate, @dayCount, @durationUnits, @compHours, @weekKey, @reason, @status,
         @decidedBy, @decidedAt, @rejectionReason, @externalSyncId, @createdAt, @updatedAt)`,
      {
        ...r,
        zaloBotId: r.zaloBotId ?? null,
        compHours: r.compHours ?? null,
        externalSyncId: r.externalSyncId ?? null,
      },
    );
  }

  async findByExternalSyncId(externalSyncId: string): Promise<LeaveRequest | null> {
    const row = await this.db.queryOne<LeaveRequestRow>(
      'SELECT * FROM leave_requests WHERE external_sync_id = ? AND is_deleted = 0 LIMIT 1',
      [externalSyncId],
    );
    return row ? map(row) : null;
  }

  async findById(id: string): Promise<LeaveRequest | null> {
    const row = await this.db.queryOne<LeaveRequestRow>(
      'SELECT * FROM leave_requests WHERE id = ? AND is_deleted = 0',
      [id],
    );
    return row ? map(row) : null;
  }

  async findBySourceMessage(
    source: LeaveSource,
    sourceMessageId: string,
  ): Promise<LeaveRequest | null> {
    const row = await this.db.queryOne<LeaveRequestRow>(
      'SELECT * FROM leave_requests WHERE source = ? AND source_message_id = ? AND is_deleted = 0',
      [source, sourceMessageId],
    );
    return row ? map(row) : null;
  }

  async zaloGroupExists(id: string): Promise<boolean> {
    const row = await this.db.queryOne('SELECT 1 FROM zalo_groups WHERE id = ?', [id]);
    return row !== null;
  }

  /** Active (non-rejected) requests of an employee overlapping [start, end]. */
  async findActiveOverlapping(
    employeeId: string,
    start: string,
    end: string,
  ): Promise<LeaveRequest[]> {
    const rows = await this.db.query<LeaveRequestRow>(
      `SELECT * FROM leave_requests
       WHERE employee_id = ? AND is_deleted = 0 AND status IN ('SUBMITTED', 'PENDING', 'APPROVED')
         AND start_date <= ? AND end_date >= ?`,
      [employeeId, end, start],
    );
    return rows.map(map);
  }

  async countApprovedWeekly(employeeId: string, weekKey: string): Promise<number> {
    const row = await this.db.queryOne<{ c: string }>(
      `SELECT COUNT(*)::text AS c FROM leave_requests
       WHERE employee_id = ? AND is_deleted = 0 AND leave_type = 'WEEKLY' AND status = 'APPROVED' AND week_key = ?`,
      [employeeId, weekKey],
    );
    return Number(row?.c ?? 0);
  }

  async sumApprovedWeeklyUnits(employeeId: string, weekKey: string): Promise<number> {
    const row = await this.db.queryOne<{ total: string }>(
      `SELECT COALESCE(SUM(duration_units), 0)::text AS total FROM leave_requests
       WHERE employee_id = ? AND is_deleted = 0 AND leave_type = 'WEEKLY' AND status = 'APPROVED' AND week_key = ?`,
      [employeeId, weekKey],
    );
    return Number(row?.total ?? 0);
  }

  async sumApprovedWeeklyUnitsExcluding(
    employeeId: string,
    weekKey: string,
    excludeId: string,
  ): Promise<number> {
    const row = await this.db.queryOne<{ total: string }>(
      `SELECT COALESCE(SUM(duration_units), 0)::text AS total FROM leave_requests
       WHERE employee_id = ? AND is_deleted = 0 AND leave_type = 'WEEKLY' AND status = 'APPROVED' AND week_key = ? AND id <> ?`,
      [employeeId, weekKey, excludeId],
    );
    return Number(row?.total ?? 0);
  }

  async sumPendingAnnualUnitsForYear(employeeId: string, year: number): Promise<number> {
    const yearStart = `${year}-01-01`;
    const yearEnd = `${year}-12-31`;
    const overlapDaysExpr =
      this.db.dialect === 'postgres'
        ? '((LEAST(end_date::date, ?::date) - GREATEST(start_date::date, ?::date)) + 1)'
        : '(CAST(julianday(MIN(end_date, ?)) - julianday(MAX(start_date, ?)) AS INTEGER) + 1)';
    const row = await this.db.queryOne<{ total: string | number }>(
      `SELECT COALESCE(SUM(
         ${overlapDaysExpr}
         * (CASE session WHEN 'FULL_DAY' THEN 2 ELSE 1 END)
       ), 0)::text AS total
       FROM leave_requests
       WHERE employee_id = ?
         AND is_deleted = 0
         AND leave_type = 'ANNUAL'
         AND status IN ('SUBMITTED', 'PENDING')
         AND start_date <= ?
         AND end_date >= ?`,
      [yearEnd, yearStart, employeeId, yearEnd, yearStart],
    );
    return Number(row?.total ?? 0);
  }

  async countPendingForEmployee(employeeId: string): Promise<number> {
    const row = await this.db.queryOne<{ c: string }>(
      `SELECT COUNT(*)::text AS c FROM leave_requests
       WHERE employee_id = ? AND is_deleted = 0 AND status IN ('SUBMITTED', 'PENDING')`,
      [employeeId],
    );
    return Number(row?.c ?? 0);
  }

  async countApprovedWeeklyExcluding(
    employeeId: string,
    weekKey: string,
    excludeId: string,
  ): Promise<number> {
    const row = await this.db.queryOne<{ c: string }>(
      `SELECT COUNT(*)::text AS c FROM leave_requests
       WHERE employee_id = ? AND is_deleted = 0 AND leave_type = 'WEEKLY' AND status = 'APPROVED' AND week_key = ? AND id <> ?`,
      [employeeId, weekKey, excludeId],
    );
    return Number(row?.c ?? 0);
  }

  async findAmendCandidate(
    employeeId: string,
    leaveType: LeaveType,
    startDate: string,
    endDate: string,
    session: LeaveSession,
  ): Promise<LeaveRequest | null> {
    const row = await this.db.queryOne<LeaveRequestRow>(
      `SELECT * FROM leave_requests
       WHERE employee_id = ? AND is_deleted = 0 AND leave_type = ? AND start_date = ? AND end_date = ? AND session = ?
         AND status IN ('SUBMITTED', 'PENDING', 'APPROVED')
       ORDER BY CASE status WHEN 'PENDING' THEN 0 WHEN 'SUBMITTED' THEN 1 ELSE 2 END, created_at DESC
       LIMIT 1`,
      [employeeId, leaveType, startDate, endDate, session],
    );
    return row ? map(row) : null;
  }

  async findCancelCandidates(
    employeeId: string,
    leaveType: LeaveType,
    startDate: string,
    endDate: string,
    session: LeaveSession | null,
  ): Promise<LeaveRequest[]> {
    const rows = await this.db.query<LeaveRequestRow>(
      `SELECT * FROM leave_requests
       WHERE employee_id = ? AND is_deleted = 0 AND leave_type = ? AND start_date = ? AND end_date = ?
         AND status IN ('SUBMITTED', 'PENDING', 'APPROVED')
         ${session ? 'AND session = ?' : ''}
       ORDER BY CASE status WHEN 'PENDING' THEN 0 WHEN 'SUBMITTED' THEN 1 ELSE 2 END, created_at DESC`,
      session
        ? [employeeId, leaveType, startDate, endDate, session]
        : [employeeId, leaveType, startDate, endDate],
    );
    return rows.map(map);
  }

  async updateAdminFields(params: {
    id: string;
    leaveType: LeaveType;
    session: LeaveSession;
    startDate: string;
    endDate: string;
    dayCount: number;
    durationUnits: number;
    compHours: number | null;
    weekKey: string | null;
    reason: string | null;
    resetExport?: boolean;
    updatedAt: string;
  }): Promise<void> {
    await this.db.execute(
      `UPDATE leave_requests
       SET leave_type = @leaveType,
           session = @session,
           start_date = @startDate,
           end_date = @endDate,
           day_count = @dayCount,
           duration_units = @durationUnits,
           comp_hours = @compHours,
           week_key = @weekKey,
           reason = @reason,
           exported_at = CASE WHEN @resetExport = 1 THEN NULL ELSE exported_at END,
           exported_by = CASE WHEN @resetExport = 1 THEN NULL ELSE exported_by END,
           updated_at = @updatedAt
       WHERE id = @id`,
      { ...params, resetExport: params.resetExport ? 1 : 0 },
    );
  }

  async markExported(ids: string[], exportedAt: string, exportedBy: string | null): Promise<number> {
    if (ids.length === 0) return 0;
    const placeholders = ids.map(() => '?').join(', ');
    const res = await this.db.execute(
      `UPDATE leave_requests
       SET exported_at = ?, exported_by = ?
       WHERE id IN (${placeholders}) AND status = 'APPROVED' AND is_deleted = 0`,
      [exportedAt, exportedBy, ...ids],
    );
    return res.rowCount;
  }

  async resetExported(ids: string[]): Promise<number> {
    if (ids.length === 0) return 0;
    const placeholders = ids.map(() => '?').join(', ');
    const res = await this.db.execute(
      `UPDATE leave_requests
       SET exported_at = NULL, exported_by = NULL
       WHERE id IN (${placeholders}) AND is_deleted = 0`,
      [...ids],
    );
    return res.rowCount;
  }

  async softDelete(id: string, updatedAt: string): Promise<void> {
    await this.db.execute('UPDATE leave_requests SET is_deleted = 1, updated_at = ? WHERE id = ?', [
      updatedAt,
      id,
    ]);
  }

  async updateSchedule(params: {
    id: string;
    startDate: string;
    endDate: string;
    session: LeaveSession;
    dayCount: number;
    durationUnits: number;
    weekKey: string | null;
    updatedAt: string;
  }): Promise<void> {
    await this.db.execute(
      `UPDATE leave_requests
       SET start_date = @startDate,
           end_date = @endDate,
           session = @session,
           day_count = @dayCount,
           duration_units = @durationUnits,
           week_key = @weekKey,
           updated_at = @updatedAt
       WHERE id = @id`,
      { ...params },
    );
  }

  /**
   * Conditional status transition. Returns true only if the row was still in
   * `expectedStatus` (optimistic guard against double processing).
   */
  async transitionStatus(params: {
    id: string;
    expectedStatus: LeaveStatus;
    newStatus: LeaveStatus;
    decidedBy: string | null;
    decidedAt: string;
    rejectionReason: string | null;
    cancelledBy?: string | null;
    cancelledAt?: string | null;
    cancelReason?: string | null;
  }): Promise<boolean> {
    const res = await this.db.execute(
      `UPDATE leave_requests
       SET status = @newStatus,
           decided_by = @decidedBy,
           decided_at = @decidedAt,
           rejection_reason = @rejectionReason,
           cancelled_by = COALESCE(@cancelledBy, cancelled_by),
           cancelled_at = COALESCE(@cancelledAt, cancelled_at),
           cancel_reason = COALESCE(@cancelReason, cancel_reason),
           updated_at = @decidedAt
       WHERE id = @id AND status = @expectedStatus`,
      {
        ...params,
        cancelledBy: params.cancelledBy ?? null,
        cancelledAt: params.cancelledAt ?? null,
        cancelReason: params.cancelReason ?? null,
      },
    );
    return res.rowCount === 1;
  }

  async countByStatus(f: Omit<LeaveRequestFilter, 'status' | 'limit' | 'offset' | 'exportStatus'>): Promise<{
    pending: number;
    approved: number;
    rejected: number;
    cancelled: number;
  }> {
    const where: string[] = ['lr.is_deleted = 0'];
    const params: Record<string, unknown> = {};
    if (f.leaveType) {
      where.push('lr.leave_type = @leaveType');
      params.leaveType = f.leaveType;
    }
    if (f.employeeId) {
      where.push('lr.employee_id = @employeeId');
      params.employeeId = f.employeeId;
    }
    if (f.department) {
      where.push("lower(trim(COALESCE(e.department, ''))) = @department");
      params.department = f.department.trim().replace(/\s+/g, ' ').toLowerCase();
    }
    if (f.position) {
      where.push("lower(trim(COALESCE(e.position, ''))) = @position");
      params.position = f.position.trim().replace(/\s+/g, ' ').toLowerCase();
    }
    if (f.from) {
      where.push('lr.end_date >= @from');
      params.from = f.from;
    }
    if (f.to) {
      where.push('lr.start_date <= @to');
      params.to = f.to;
    }
    const joinSql = f.department || f.position ? 'JOIN employees e ON e.id = lr.employee_id' : '';
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const rows = await this.db.query<{ status: string; c: string }>(
      `SELECT lr.status, COUNT(*)::text AS c FROM leave_requests lr ${joinSql} ${whereSql} GROUP BY lr.status`,
      params,
    );
    const counts = { pending: 0, approved: 0, rejected: 0, cancelled: 0 };
    for (const row of rows) {
      const n = Number(row.c ?? 0);
      if (row.status === 'PENDING' || row.status === 'SUBMITTED') counts.pending += n;
      else if (row.status === 'APPROVED') counts.approved += n;
      else if (row.status === 'REJECTED') counts.rejected += n;
      else if (row.status === 'CANCELLED') counts.cancelled += n;
    }
    return counts;
  }

  async list(f: LeaveRequestFilter): Promise<{ items: LeaveRequest[]; total: number }> {
    const where: string[] = ['lr.is_deleted = 0'];
    const params: Record<string, unknown> = { limit: f.limit, offset: f.offset };
    if (f.status) {
      where.push('lr.status = @status');
      params.status = f.status;
    }
    if (f.leaveType) {
      where.push('lr.leave_type = @leaveType');
      params.leaveType = f.leaveType;
    }
    if (f.employeeId) {
      where.push('lr.employee_id = @employeeId');
      params.employeeId = f.employeeId;
    }
    if (f.department) {
      where.push("lower(trim(COALESCE(e.department, ''))) = @department");
      params.department = f.department.trim().replace(/\s+/g, ' ').toLowerCase();
    }
    if (f.position) {
      where.push("lower(trim(COALESCE(e.position, ''))) = @position");
      params.position = f.position.trim().replace(/\s+/g, ' ').toLowerCase();
    }
    if (f.from) {
      where.push('lr.end_date >= @from');
      params.from = f.from;
    }
    if (f.to) {
      where.push('lr.start_date <= @to');
      params.to = f.to;
    }
    if (f.exportStatus === 'unexported') {
      where.push('lr.exported_at IS NULL');
    } else if (f.exportStatus === 'exported') {
      where.push('lr.exported_at IS NOT NULL');
    }
    const joinSql = f.department || f.position ? 'JOIN employees e ON e.id = lr.employee_id' : '';
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const countRow = await this.db.queryOne<{ c: string }>(
      `SELECT COUNT(*)::text AS c FROM leave_requests lr ${joinSql} ${whereSql}`,
      params,
    );
    const total = Number(countRow?.c ?? 0);
    const rows = await this.db.query<LeaveRequestRow>(
      `SELECT lr.* FROM leave_requests lr ${joinSql} ${whereSql}
       ORDER BY lr.created_at DESC, lr.id DESC LIMIT @limit OFFSET @offset`,
      params,
    );
    return { items: rows.map(map), total };
  }
}
