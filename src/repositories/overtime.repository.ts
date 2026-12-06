import type { Db } from '../database/connection.js';
import { COMP_HOURS_ENFORCEMENT_START_DATE } from '../domain/comp-hours-policy.js';
import type {
  CompHourTransaction,
  EmployeeCompHoursSummary,
  OvertimeRecord,
  OvertimeStatus,
} from '../domain/entities.js';

interface OvertimeRow {
  id: string;
  employee_id: string;
  work_date: string;
  start_time: string | null;
  end_time: string | null;
  hours: number;
  work_description: string;
  status: OvertimeStatus;
  decided_by: string | null;
  decided_at: string | null;
  rejection_reason: string | null;
  recorded_by_employee_id: string | null;
  source: 'ZALO' | 'ADMIN';
  source_message_id: string | null;
  zalo_group_id: string | null;
  zalo_bot_id: string | null;
  created_at: string;
}

interface CompHourTxRow {
  id: string;
  employee_id: string;
  delta_hours: number;
  reason: string;
  ref_overtime_id: string | null;
  ref_leave_request_id: string | null;
  created_by: string | null;
  created_at: string;
}

interface CompHoursViewRow {
  employee_id: string;
  available_hours: number;
  pending_hours: number;
}

function mapOvertime(r: OvertimeRow): OvertimeRecord {
  return {
    id: r.id,
    employeeId: r.employee_id,
    workDate: r.work_date,
    startTime: r.start_time ?? null,
    endTime: r.end_time ?? null,
    hours: r.hours,
    workDescription: r.work_description,
    status: r.status ?? 'APPROVED',
    decidedBy: r.decided_by ?? null,
    decidedAt: r.decided_at ?? null,
    rejectionReason: r.rejection_reason ?? null,
    recordedByEmployeeId: r.recorded_by_employee_id,
    source: r.source,
    sourceMessageId: r.source_message_id,
    zaloGroupId: r.zalo_group_id ?? null,
    zaloBotId: r.zalo_bot_id ?? null,
    createdAt: r.created_at,
  };
}

function mapTx(r: CompHourTxRow): CompHourTransaction {
  return {
    id: r.id,
    employeeId: r.employee_id,
    deltaHours: r.delta_hours,
    reason: r.reason,
    refOvertimeId: r.ref_overtime_id,
    refLeaveRequestId: r.ref_leave_request_id,
    createdBy: r.created_by,
    createdAt: r.created_at,
  };
}

function roundHours(val: number): number {
  return Math.round(val * 100) / 100;
}

/**
 * Same as `v_employee_comp_hours`, but PENDING compensatory requests dated before
 * the comp-hours enforcement start date are not held against the pool
 * (see `domain/comp-hours-policy.ts`).
 */
const COMP_HOURS_SELECT = `
  SELECT
    e.id AS employee_id,
    COALESCE((SELECT SUM(t.delta_hours) FROM comp_hour_transactions t WHERE t.employee_id = e.id), 0)
      AS available_hours,
    COALESCE((SELECT SUM(r.comp_hours) FROM leave_requests r
              WHERE r.employee_id = e.id
                AND r.is_deleted = 0
                AND r.leave_type = 'COMPENSATORY'
                AND r.status IN ('SUBMITTED', 'PENDING')
                AND r.comp_hours IS NOT NULL
                AND r.start_date >= @enforcementStart), 0)
      AS pending_hours
  FROM employees e
  WHERE e.is_deleted = 0`;

export class OvertimeRepository {
  constructor(private readonly db: Db) {}

  findById(id: string): OvertimeRecord | null {
    const row = this.db
      .prepare('SELECT * FROM overtime_records WHERE id = ? AND is_deleted = 0')
      .get(id) as OvertimeRow | undefined;
    return row ? mapOvertime(row) : null;
  }

  findBySourceMessageAndEmployee(
    source: 'ZALO' | 'ADMIN',
    sourceMessageId: string,
    employeeId: string,
  ): OvertimeRecord | null {
    const row = this.db
      .prepare(
        'SELECT * FROM overtime_records WHERE source = ? AND source_message_id = ? AND employee_id = ? AND is_deleted = 0',
      )
      .get(source, sourceMessageId, employeeId) as OvertimeRow | undefined;
    return row ? mapOvertime(row) : null;
  }

  updateRecord(params: {
    id: string;
    workDate: string;
    startTime: string | null;
    endTime: string | null;
    hours: number;
    workDescription: string;
  }): void {
    this.db
      .prepare(
        `UPDATE overtime_records
         SET work_date = @workDate,
             start_time = @startTime,
             end_time = @endTime,
             hours = @hours,
             work_description = @workDescription
         WHERE id = @id AND is_deleted = 0`,
      )
      .run(params);
  }

  transitionStatus(params: {
    id: string;
    expectedStatus: OvertimeStatus;
    newStatus: OvertimeStatus;
    decidedBy: string | null;
    decidedAt: string;
    rejectionReason: string | null;
  }): boolean {
    const res = this.db
      .prepare(
        `UPDATE overtime_records
         SET status = @newStatus,
             decided_by = @decidedBy,
             decided_at = @decidedAt,
             rejection_reason = @rejectionReason
         WHERE id = @id AND status = @expectedStatus AND is_deleted = 0`,
      )
      .run(params);
    return res.changes === 1;
  }

  softDeleteRecord(id: string): void {
    this.db.prepare('UPDATE overtime_records SET is_deleted = 1 WHERE id = ?').run(id);
  }

  insertRecord(rec: OvertimeRecord): void {
    this.db
      .prepare(
        `INSERT INTO overtime_records (
           id, employee_id, work_date, start_time, end_time, hours, work_description,
           status, decided_by, decided_at, rejection_reason,
           recorded_by_employee_id, source, source_message_id, zalo_group_id, zalo_bot_id, created_at
         ) VALUES (
           @id, @employeeId, @workDate, @startTime, @endTime, @hours, @workDescription,
           @status, @decidedBy, @decidedAt, @rejectionReason,
           @recordedByEmployeeId, @source, @sourceMessageId, @zaloGroupId, @zaloBotId, @createdAt
         )`,
      )
      .run(rec);
  }

  insertTransaction(tx: CompHourTransaction): void {
    this.db
      .prepare(
        `INSERT INTO comp_hour_transactions (
           id, employee_id, delta_hours, reason,
           ref_overtime_id, ref_leave_request_id, created_by, created_at
         ) VALUES (
           @id, @employeeId, @deltaHours, @reason,
           @refOvertimeId, @refLeaveRequestId, @createdBy, @createdAt
         )`,
      )
      .run(tx);
  }

  hasDeductionForLeaveRequest(leaveRequestId: string): boolean {
    const row = this.db
      .prepare(
        'SELECT COALESCE(SUM(delta_hours), 0) AS net FROM comp_hour_transactions WHERE ref_leave_request_id = ?',
      )
      .get(leaveRequestId) as { net: number };
    return row.net < -0.001;
  }

  netDeductedForLeaveRequest(leaveRequestId: string): number {
    const row = this.db
      .prepare(
        'SELECT COALESCE(-SUM(delta_hours), 0) AS deducted FROM comp_hour_transactions WHERE ref_leave_request_id = ?',
      )
      .get(leaveRequestId) as { deducted: number };
    return roundHours(Math.max(0, row.deducted));
  }

  getBalance(employeeId: string): EmployeeCompHoursSummary {
    const row = this.db
      .prepare(`${COMP_HOURS_SELECT} AND e.id = @employeeId`)
      .get({ employeeId, enforcementStart: COMP_HOURS_ENFORCEMENT_START_DATE }) as CompHoursViewRow | undefined;
    if (!row) {
      return { employeeId, availableHours: 0, pendingHours: 0, usableHours: 0 };
    }
    const availableHours = roundHours(row.available_hours);
    const pendingHours = roundHours(row.pending_hours);
    const usableHours = roundHours(Math.max(0, availableHours - pendingHours));
    return { employeeId, availableHours, pendingHours, usableHours };
  }

  getBalancesMap(employeeIds: string[]): Map<string, EmployeeCompHoursSummary> {
    const map = new Map<string, EmployeeCompHoursSummary>();
    if (employeeIds.length === 0) return map;

    const placeholders = employeeIds.map((_, i) => `@id${i}`).join(', ');
    const params: Record<string, string> = { enforcementStart: COMP_HOURS_ENFORCEMENT_START_DATE };
    employeeIds.forEach((id, i) => {
      params[`id${i}`] = id;
    });
    const rows = this.db
      .prepare(`${COMP_HOURS_SELECT} AND e.id IN (${placeholders})`)
      .all(params) as CompHoursViewRow[];

    for (const row of rows) {
      const availableHours = roundHours(row.available_hours);
      const pendingHours = roundHours(row.pending_hours);
      map.set(row.employee_id, {
        employeeId: row.employee_id,
        availableHours,
        pendingHours,
        usableHours: roundHours(Math.max(0, availableHours - pendingHours)),
      });
    }
    return map;
  }

  listRecords(filter: {
    employeeId?: string;
    status?: OvertimeStatus;
    from?: string;
    to?: string;
    limit: number;
    offset: number;
  }): { items: OvertimeRecord[]; total: number } {
    const where: string[] = ['is_deleted = 0'];
    const params: Record<string, unknown> = { limit: filter.limit, offset: filter.offset };

    if (filter.employeeId) {
      where.push('employee_id = @employeeId');
      params.employeeId = filter.employeeId;
    }
    if (filter.status) {
      where.push('status = @status');
      params.status = filter.status;
    }
    if (filter.from) {
      where.push('work_date >= @from');
      params.from = filter.from;
    }
    if (filter.to) {
      where.push('work_date <= @to');
      params.to = filter.to;
    }

    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const total = (
      this.db.prepare(`SELECT COUNT(*) AS c FROM overtime_records ${whereSql}`).get(params) as {
        c: number;
      }
    ).c;

    const rows = this.db
      .prepare(
        `SELECT * FROM overtime_records ${whereSql}
         ORDER BY work_date DESC, created_at DESC LIMIT @limit OFFSET @offset`,
      )
      .all(params) as OvertimeRow[];

    return { items: rows.map(mapOvertime), total };
  }

  listTransactions(employeeId: string, limit = 100): CompHourTransaction[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM comp_hour_transactions
         WHERE employee_id = ?
         ORDER BY created_at DESC, rowid DESC
         LIMIT ?`,
      )
      .all(employeeId, limit) as CompHourTxRow[];
    return rows.map(mapTx);
  }
}
