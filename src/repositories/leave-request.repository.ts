import type { Db } from '../database/connection.js';
import type { LeaveRequest } from '../domain/entities.js';
import type { LeaveSession, LeaveSource, LeaveStatus, LeaveType } from '../domain/leave.js';

interface LeaveRequestRow {
  id: string;
  employee_id: string;
  zalo_group_id: string | null;
  source: LeaveSource;
  source_message_id: string | null;
  raw_message: string | null;
  leave_type: LeaveType;
  session: LeaveSession;
  start_date: string;
  end_date: string;
  day_count: number;
  duration_units: number;
  week_key: string | null;
  reason: string | null;
  status: LeaveStatus;
  decided_by: string | null;
  decided_at: string | null;
  rejection_reason: string | null;
  created_at: string;
  updated_at: string;
}

function map(r: LeaveRequestRow): LeaveRequest {
  return {
    id: r.id,
    employeeId: r.employee_id,
    zaloGroupId: r.zalo_group_id,
    source: r.source,
    sourceMessageId: r.source_message_id,
    rawMessage: r.raw_message,
    leaveType: r.leave_type,
    session: r.session,
    startDate: r.start_date,
    endDate: r.end_date,
    dayCount: r.day_count,
    durationUnits: r.duration_units,
    weekKey: r.week_key,
    reason: r.reason,
    status: r.status,
    decidedBy: r.decided_by,
    decidedAt: r.decided_at,
    rejectionReason: r.rejection_reason,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export interface LeaveRequestFilter {
  status?: LeaveStatus;
  leaveType?: LeaveType;
  employeeId?: string;
  /** Requests overlapping [from, to]. */
  from?: string;
  to?: string;
  limit: number;
  offset: number;
}

export class LeaveRequestRepository {
  constructor(private readonly db: Db) {}

  insert(r: LeaveRequest): void {
    this.db
      .prepare(
        `INSERT INTO leave_requests (
           id, employee_id, zalo_group_id, source, source_message_id, raw_message, leave_type, session,
           start_date, end_date, day_count, duration_units, week_key, reason, status,
           decided_by, decided_at, rejection_reason, created_at, updated_at)
         VALUES (
           @id, @employeeId, @zaloGroupId, @source, @sourceMessageId, @rawMessage, @leaveType, @session,
           @startDate, @endDate, @dayCount, @durationUnits, @weekKey, @reason, @status,
           @decidedBy, @decidedAt, @rejectionReason, @createdAt, @updatedAt)`,
      )
      .run(r);
  }

  findById(id: string): LeaveRequest | null {
    const row = this.db.prepare('SELECT * FROM leave_requests WHERE id = ?').get(id) as
      | LeaveRequestRow
      | undefined;
    return row ? map(row) : null;
  }

  findBySourceMessage(source: LeaveSource, sourceMessageId: string): LeaveRequest | null {
    const row = this.db
      .prepare('SELECT * FROM leave_requests WHERE source = ? AND source_message_id = ?')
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
         WHERE employee_id = ? AND status IN ('SUBMITTED', 'PENDING', 'APPROVED')
           AND start_date <= ? AND end_date >= ?`,
      )
      .all(employeeId, end, start) as LeaveRequestRow[];
    return rows.map(map);
  }

  countApprovedWeekly(employeeId: string, weekKey: string): number {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS c FROM leave_requests
         WHERE employee_id = ? AND leave_type = 'WEEKLY' AND status = 'APPROVED' AND week_key = ?`,
      )
      .get(employeeId, weekKey) as { c: number };
    return row.c;
  }

  sumApprovedWeeklyUnits(employeeId: string, weekKey: string): number {
    const row = this.db
      .prepare(
        `SELECT COALESCE(SUM(duration_units), 0) AS total FROM leave_requests
         WHERE employee_id = ? AND leave_type = 'WEEKLY' AND status = 'APPROVED' AND week_key = ?`,
      )
      .get(employeeId, weekKey) as { total: number };
    return row.total;
  }

  sumApprovedWeeklyUnitsExcluding(employeeId: string, weekKey: string, excludeId: string): number {
    const row = this.db
      .prepare(
        `SELECT COALESCE(SUM(duration_units), 0) AS total FROM leave_requests
         WHERE employee_id = ? AND leave_type = 'WEEKLY' AND status = 'APPROVED' AND week_key = ? AND id <> ?`,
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
         WHERE employee_id = ? AND status IN ('SUBMITTED', 'PENDING')`,
      )
      .get(employeeId) as { c: number };
    return row.c;
  }

  countApprovedWeeklyExcluding(employeeId: string, weekKey: string, excludeId: string): number {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS c FROM leave_requests
         WHERE employee_id = ? AND leave_type = 'WEEKLY' AND status = 'APPROVED' AND week_key = ? AND id <> ?`,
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
         WHERE employee_id = ? AND leave_type = ? AND start_date = ? AND end_date = ? AND session = ?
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
         WHERE employee_id = ? AND leave_type = ? AND start_date = ? AND end_date = ?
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
    const where: string[] = [];
    const params: Record<string, unknown> = { limit: f.limit, offset: f.offset };
    if (f.status) {
      where.push('status = @status');
      params.status = f.status;
    }
    if (f.leaveType) {
      where.push('leave_type = @leaveType');
      params.leaveType = f.leaveType;
    }
    if (f.employeeId) {
      where.push('employee_id = @employeeId');
      params.employeeId = f.employeeId;
    }
    if (f.from) {
      where.push('end_date >= @from');
      params.from = f.from;
    }
    if (f.to) {
      where.push('start_date <= @to');
      params.to = f.to;
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = (
      this.db.prepare(`SELECT COUNT(*) AS c FROM leave_requests ${whereSql}`).get(params) as { c: number }
    ).c;
    const rows = this.db
      .prepare(
        `SELECT * FROM leave_requests ${whereSql}
         ORDER BY created_at DESC, rowid DESC LIMIT @limit OFFSET @offset`,
      )
      .all(params) as LeaveRequestRow[];
    return { items: rows.map(map), total };
  }
}
