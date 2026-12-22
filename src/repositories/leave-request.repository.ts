import type { Db } from '../database/connection.js';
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
  exported_at: string | null;
  exported_by: string | null;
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
    dayCount: r.day_count,
    durationUnits: r.duration_units,
    compHours: r.comp_hours ?? null,
    weekKey: r.week_key,
    reason: r.reason,
    status: r.status,
    decidedBy: r.decided_by,
    decidedAt: r.decided_at,
    rejectionReason: r.rejection_reason,
    exportedAt: r.exported_at ?? null,
    exportedBy: r.exported_by ?? null,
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
  constructor(private readonly db: Db) {}

  insert(r: LeaveRequest): void {
    this.db
      .prepare(
        `INSERT INTO leave_requests (
           id, employee_id, zalo_group_id, zalo_bot_id, source, source_message_id, raw_message, leave_type, session,
           start_date, end_date, day_count, duration_units, comp_hours, week_key, reason, status,
           decided_by, decided_at, rejection_reason, created_at, updated_at)
         VALUES (
           @id, @employeeId, @zaloGroupId, @zaloBotId, @source, @sourceMessageId, @rawMessage, @leaveType, @session,
           @startDate, @endDate, @dayCount, @durationUnits, @compHours, @weekKey, @reason, @status,
           @decidedBy, @decidedAt, @rejectionReason, @createdAt, @updatedAt)`,
      )
      .run({ ...r, zaloBotId: r.zaloBotId ?? null, compHours: r.compHours ?? null });
  }

  findById(id: string): LeaveRequest | null {
    const row = this.db
      .prepare('SELECT * FROM leave_requests WHERE id = ? AND is_deleted = 0')
      .get(id) as LeaveRequestRow | undefined;
    return row ? map(row) : null;
  }

  findBySourceMessage(source: LeaveSource, sourceMessageId: string): LeaveRequest | null {
    const row = this.db
      .prepare('SELECT * FROM leave_requests WHERE source = ? AND source_message_id = ? AND is_deleted = 0')
      .get(source, sourceMessageId) as LeaveRequestRow | undefined;
    return row ? map(row) : null;
  }

  zaloGroupExists(id: string): boolean {
    return this.db.prepare('SELECT 1 FROM zalo_groups WHERE id = ?').get(id) !== undefined;
  }

  /** Active (non-rejected) requests of an employee overlapping [start, end]. */
  findActiveOverlapping(employeeId: string, start: string, end: string): LeaveRequest[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM leave_requests
         WHERE employee_id = ? AND is_deleted = 0 AND status IN ('SUBMITTED', 'PENDING', 'APPROVED')
           AND start_date <= ? AND end_date >= ?`,
      )
      .all(employeeId, end, start) as LeaveRequestRow[];
    return rows.map(map);
  }

  countApprovedWeekly(employeeId: string, weekKey: string): number {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS c FROM leave_requests
         WHERE employee_id = ? AND is_deleted = 0 AND leave_type = 'WEEKLY' AND status = 'APPROVED' AND week_key = ?`,
      )
      .get(employeeId, weekKey) as { c: number };
    return row.c;
  }

  sumApprovedWeeklyUnits(employeeId: string, weekKey: string): number {
    const row = this.db
      .prepare(
        `SELECT COALESCE(SUM(duration_units), 0) AS total FROM leave_requests
         WHERE employee_id = ? AND is_deleted = 0 AND leave_type = 'WEEKLY' AND status = 'APPROVED' AND week_key = ?`,
      )
      .get(employeeId, weekKey) as { total: number };
    return row.total;
  }

  sumApprovedWeeklyUnitsExcluding(employeeId: string, weekKey: string, excludeId: string): number {
    const row = this.db
      .prepare(
        `SELECT COALESCE(SUM(duration_units), 0) AS total FROM leave_requests
         WHERE employee_id = ? AND is_deleted = 0 AND leave_type = 'WEEKLY' AND status = 'APPROVED' AND week_key = ? AND id <> ?`,
      )
      .get(employeeId, weekKey, excludeId) as { total: number };
    return row.total;
  }

  sumPendingAnnualUnitsForYear(employeeId: string, year: number): number {
    const yearStart = `${year}-01-01`;
    const yearEnd = `${year}-12-31`;
    const row = this.db
      .prepare(
        `SELECT COALESCE(SUM(
           (CAST(julianday(MIN(end_date, ?)) - julianday(MAX(start_date, ?)) AS INTEGER) + 1)
           * (CASE session WHEN 'FULL_DAY' THEN 2 ELSE 1 END)
         ), 0) AS total
         FROM leave_requests
         WHERE employee_id = ?
           AND is_deleted = 0
           AND leave_type = 'ANNUAL'
           AND status IN ('SUBMITTED', 'PENDING')
           AND start_date <= ?
           AND end_date >= ?`,
      )
      .get(yearEnd, yearStart, employeeId, yearEnd, yearStart) as { total: number };
    return row.total;
  }

  countPendingForEmployee(employeeId: string): number {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS c FROM leave_requests
         WHERE employee_id = ? AND is_deleted = 0 AND status IN ('SUBMITTED', 'PENDING')`,
      )
      .get(employeeId) as { c: number };
    return row.c;
  }

  countApprovedWeeklyExcluding(employeeId: string, weekKey: string, excludeId: string): number {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS c FROM leave_requests
         WHERE employee_id = ? AND is_deleted = 0 AND leave_type = 'WEEKLY' AND status = 'APPROVED' AND week_key = ? AND id <> ?`,
      )
      .get(employeeId, weekKey, excludeId) as { c: number };
    return row.c;
  }

  findAmendCandidate(
    employeeId: string,
    leaveType: LeaveType,
    startDate: string,
    endDate: string,
    session: LeaveSession,
  ): LeaveRequest | null {
    const row = this.db
      .prepare(
        `SELECT * FROM leave_requests
         WHERE employee_id = ? AND is_deleted = 0 AND leave_type = ? AND start_date = ? AND end_date = ? AND session = ?
           AND status IN ('SUBMITTED', 'PENDING', 'APPROVED')
         ORDER BY CASE status WHEN 'PENDING' THEN 0 WHEN 'SUBMITTED' THEN 1 ELSE 2 END, created_at DESC
         LIMIT 1`,
      )
      .get(employeeId, leaveType, startDate, endDate, session) as LeaveRequestRow | undefined;
    return row ? map(row) : null;
  }

  findCancelCandidates(
    employeeId: string,
    leaveType: LeaveType,
    startDate: string,
    endDate: string,
    session: LeaveSession | null,
  ): LeaveRequest[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM leave_requests
         WHERE employee_id = ? AND is_deleted = 0 AND leave_type = ? AND start_date = ? AND end_date = ?
           AND status IN ('SUBMITTED', 'PENDING', 'APPROVED')
           ${session ? 'AND session = ?' : ''}
         ORDER BY CASE status WHEN 'PENDING' THEN 0 WHEN 'SUBMITTED' THEN 1 ELSE 2 END, created_at DESC`,
      )
      .all(
        ...(session
          ? [employeeId, leaveType, startDate, endDate, session]
          : [employeeId, leaveType, startDate, endDate]),
      ) as LeaveRequestRow[];
    return rows.map(map);
  }

  updateAdminFields(params: {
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
  }): void {
    this.db
      .prepare(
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
      )
      .run({
        ...params,
        resetExport: params.resetExport ? 1 : 0,
      });
  }

  markExported(ids: string[], exportedAt: string, exportedBy: string | null): number {
    if (ids.length === 0) return 0;
    const placeholders = ids.map(() => '?').join(', ');
    const res = this.db
      .prepare(
        `UPDATE leave_requests
         SET exported_at = ?, exported_by = ?
         WHERE id IN (${placeholders}) AND status = 'APPROVED' AND is_deleted = 0`,
      )
      .run(exportedAt, exportedBy, ...ids);
    return res.changes;
  }

  resetExported(ids: string[]): number {
    if (ids.length === 0) return 0;
    const placeholders = ids.map(() => '?').join(', ');
    const res = this.db
      .prepare(
        `UPDATE leave_requests
         SET exported_at = NULL, exported_by = NULL
         WHERE id IN (${placeholders}) AND is_deleted = 0`,
      )
      .run(...ids);
    return res.changes;
  }

  softDelete(id: string, updatedAt: string): void {
    this.db
      .prepare('UPDATE leave_requests SET is_deleted = 1, updated_at = ? WHERE id = ?')
      .run(updatedAt, id);
  }

  updateSchedule(params: {
    id: string;
    startDate: string;
    endDate: string;
    session: LeaveSession;
    dayCount: number;
    durationUnits: number;
    weekKey: string | null;
    updatedAt: string;
  }): void {
    this.db
      .prepare(
        `UPDATE leave_requests
         SET start_date = @startDate,
             end_date = @endDate,
             session = @session,
             day_count = @dayCount,
             duration_units = @durationUnits,
             week_key = @weekKey,
             updated_at = @updatedAt
         WHERE id = @id`,
      )
      .run(params);
  }

  /**
   * Conditional status transition. Returns true only if the row was still in
   * `expectedStatus` (optimistic guard against double processing).
   */
  transitionStatus(params: {
    id: string;
    expectedStatus: LeaveStatus;
    newStatus: LeaveStatus;
    decidedBy: string | null;
    decidedAt: string;
    rejectionReason: string | null;
  }): boolean {
    const res = this.db
      .prepare(
        `UPDATE leave_requests
         SET status = @newStatus, decided_by = @decidedBy, decided_at = @decidedAt,
             rejection_reason = @rejectionReason, updated_at = @decidedAt
         WHERE id = @id AND status = @expectedStatus`,
      )
      .run(params);
    return res.changes === 1;
  }

  list(f: LeaveRequestFilter): { items: LeaveRequest[]; total: number } {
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
    const total = (
      this.db
        .prepare(`SELECT COUNT(*) AS c FROM leave_requests lr ${joinSql} ${whereSql}`)
        .get(params) as { c: number }
    ).c;
    const rows = this.db
      .prepare(
        `SELECT lr.* FROM leave_requests lr ${joinSql} ${whereSql}
         ORDER BY lr.created_at DESC, lr.rowid DESC LIMIT @limit OFFSET @offset`,
      )
      .all(params) as LeaveRequestRow[];
    return { items: rows.map(map), total };
  }
}
