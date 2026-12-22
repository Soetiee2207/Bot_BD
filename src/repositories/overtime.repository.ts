import type { Db } from '../database/connection.js';
import { COMP_HOURS_ENFORCEMENT_START_DATE } from '../domain/comp-hours-policy.js';
import type {
  CompHourTransaction,
  EmployeeCompHoursSummary,
  OvertimeRecord,
  OvertimeStatus,
} from '../domain/entities.js';
import { normalizeSearchKey } from '../shared/text.js';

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
  exported_at: string | null;
  exported_by: string | null;
  created_at: string;
}

interface OvertimeJoinedRow extends OvertimeRow {
  emp_code: string | null;
  emp_full_name: string | null;
}

export type OvertimeSortBy = 'workDate' | 'hours' | 'createdAt' | 'employeeName';
export type OvertimeSortDir = 'asc' | 'desc';

export interface OvertimeRecordFilter {
  employeeId?: string;
  status?: OvertimeStatus | 'PROCESSED';
  department?: string;
  teamName?: string;
  position?: string;
  source?: 'ZALO' | 'ADMIN';
  search?: string;
  from?: string;
  to?: string;
  exportStatus?: 'all' | 'unexported' | 'exported';
  sortBy?: OvertimeSortBy;
  sortDir?: OvertimeSortDir;
  limit: number;
  offset: number;
}

export interface OvertimeSummaryStats {
  totalRecords: number;
  totalHours: number;
  approvedHours: number;
  pendingHours: number;
  employeeCount: number;
}

function buildWhereClause(
  filter: Omit<OvertimeRecordFilter, 'sortBy' | 'sortDir' | 'limit' | 'offset'>,
): {
  whereSql: string;
  params: Record<string, unknown>;
} {
  const where: string[] = ['o.is_deleted = 0'];
  const params: Record<string, unknown> = {};

  if (filter.employeeId) {
    where.push('o.employee_id = @employeeId');
    params.employeeId = filter.employeeId;
  }
  if (filter.status === 'PROCESSED') {
    where.push("o.status IN ('APPROVED', 'REJECTED')");
  } else if (filter.status) {
    where.push('o.status = @status');
    params.status = filter.status;
  }
  if (filter.department) {
    where.push("lower(trim(COALESCE(e.department, ''))) = @department");
    params.department = filter.department.trim().replace(/\s+/g, ' ').toLowerCase();
  }
  if (filter.teamName) {
    where.push("lower(trim(COALESCE(e.team_name, ''))) = @teamName");
    params.teamName = filter.teamName.trim().replace(/\s+/g, ' ').toLowerCase();
  }
  if (filter.position) {
    where.push("lower(trim(COALESCE(e.position, ''))) = @position");
    params.position = filter.position.trim().replace(/\s+/g, ' ').toLowerCase();
  }
  if (filter.source) {
    where.push('o.source = @source');
    params.source = filter.source;
  }
  if (filter.from) {
    where.push('o.work_date >= @from');
    params.from = filter.from;
  }
  if (filter.to) {
    where.push('o.work_date <= @to');
    params.to = filter.to;
  }
  if (filter.exportStatus === 'unexported') {
    where.push('o.exported_at IS NULL');
  } else if (filter.exportStatus === 'exported') {
    where.push('o.exported_at IS NOT NULL');
  }

  return {
    whereSql: `WHERE ${where.join(' AND ')}`,
    params,
  };
}

function buildOrderBySql(sortBy?: OvertimeSortBy, sortDir?: OvertimeSortDir): string {
  const dir = sortDir === 'asc' ? 'ASC' : 'DESC';
  switch (sortBy) {
    case 'hours':
      return `o.hours ${dir}, o.work_date DESC, o.created_at DESC`;
    case 'createdAt':
      return `o.created_at ${dir}, o.rowid ${dir}`;
    case 'employeeName':
      return `COALESCE(e.full_name, '') COLLATE NOCASE ${dir}, o.work_date DESC, o.created_at DESC`;
    case 'workDate':
    default:
      return `o.work_date ${dir}, o.created_at DESC`;
  }
}

function matchesSearchTokens(row: OvertimeJoinedRow, tokens: string[]): boolean {
  if (tokens.length === 0) return true;
  const haystack = normalizeSearchKey(
    `${row.emp_code ?? ''} ${row.emp_full_name ?? ''} ${row.work_description ?? ''}`,
  );
  return tokens.every((tok) => haystack.includes(tok));
}

function parseSearchTokens(search?: string): string[] {
  const normalized = normalizeSearchKey(search ?? '');
  return normalized ? normalized.split(' ').filter(Boolean) : [];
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
    exportedAt: r.exported_at ?? null,
    exportedBy: r.exported_by ?? null,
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
    resetExport?: boolean;
  }): void {
    this.db
      .prepare(
        `UPDATE overtime_records
         SET work_date = @workDate,
             start_time = @startTime,
             end_time = @endTime,
             hours = @hours,
             work_description = @workDescription,
             exported_at = CASE WHEN @resetExport = 1 THEN NULL ELSE exported_at END,
             exported_by = CASE WHEN @resetExport = 1 THEN NULL ELSE exported_by END
         WHERE id = @id AND is_deleted = 0`,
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
        `UPDATE overtime_records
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
        `UPDATE overtime_records
         SET exported_at = NULL, exported_by = NULL
         WHERE id IN (${placeholders}) AND is_deleted = 0`,
      )
      .run(...ids);
    return res.changes;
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

  hasCreditForOvertimeRecord(overtimeId: string): boolean {
    const row = this.db
      .prepare('SELECT 1 AS found FROM comp_hour_transactions WHERE ref_overtime_id = ? LIMIT 1')
      .get(overtimeId) as { found: number } | undefined;
    return Boolean(row);
  }

  countPending(department?: string): number {
    const { whereSql, params } = buildWhereClause({
      status: 'PENDING',
      department,
    });
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS c
         FROM overtime_records o
         LEFT JOIN employees e ON e.id = o.employee_id
         ${whereSql}`,
      )
      .get(params) as { c: number };
    return row.c;
  }

  getSummary(
    filter: Omit<OvertimeRecordFilter, 'sortBy' | 'sortDir' | 'limit' | 'offset'>,
  ): OvertimeSummaryStats {
    const { whereSql, params } = buildWhereClause(filter);
    const tokens = parseSearchTokens(filter.search);

    if (tokens.length === 0) {
      const row = this.db
        .prepare(
          `SELECT
             COUNT(*) AS total_records,
             COALESCE(SUM(o.hours), 0) AS total_hours,
             COALESCE(SUM(CASE WHEN o.status = 'APPROVED' THEN o.hours ELSE 0 END), 0) AS approved_hours,
             COALESCE(SUM(CASE WHEN o.status = 'PENDING' THEN o.hours ELSE 0 END), 0) AS pending_hours,
             COUNT(DISTINCT o.employee_id) AS employee_count
           FROM overtime_records o
           LEFT JOIN employees e ON e.id = o.employee_id
           ${whereSql}`,
        )
        .get(params) as {
        total_records: number;
        total_hours: number;
        approved_hours: number;
        pending_hours: number;
        employee_count: number;
      };
      return {
        totalRecords: row.total_records,
        totalHours: roundHours(row.total_hours),
        approvedHours: roundHours(row.approved_hours),
        pendingHours: roundHours(row.pending_hours),
        employeeCount: row.employee_count,
      };
    }

    const rows = this.db
      .prepare(
        `SELECT o.*, e.employee_code AS emp_code, e.full_name AS emp_full_name
         FROM overtime_records o
         LEFT JOIN employees e ON e.id = o.employee_id
         ${whereSql}`,
      )
      .all(params) as OvertimeJoinedRow[];

    const matched = rows.filter((r) => matchesSearchTokens(r, tokens));
    let totalHours = 0;
    let approvedHours = 0;
    let pendingHours = 0;
    const empIds = new Set<string>();
    for (const r of matched) {
      totalHours += r.hours;
      if (r.status === 'APPROVED') approvedHours += r.hours;
      if (r.status === 'PENDING') pendingHours += r.hours;
      empIds.add(r.employee_id);
    }
    return {
      totalRecords: matched.length,
      totalHours: roundHours(totalHours),
      approvedHours: roundHours(approvedHours),
      pendingHours: roundHours(pendingHours),
      employeeCount: empIds.size,
    };
  }

  listRecords(filter: OvertimeRecordFilter): { items: OvertimeRecord[]; total: number } {
    const { whereSql, params } = buildWhereClause(filter);
    const orderBySql = buildOrderBySql(filter.sortBy, filter.sortDir);
    const tokens = parseSearchTokens(filter.search);

    if (tokens.length > 0) {
      const rows = this.db
        .prepare(
          `SELECT o.*, e.employee_code AS emp_code, e.full_name AS emp_full_name
           FROM overtime_records o
           LEFT JOIN employees e ON e.id = o.employee_id
           ${whereSql}
           ORDER BY ${orderBySql}`,
        )
        .all(params) as OvertimeJoinedRow[];
      const matched = rows.filter((r) => matchesSearchTokens(r, tokens));
      const paged = matched.slice(filter.offset, filter.offset + filter.limit);
      return { items: paged.map(mapOvertime), total: matched.length };
    }

    const total = (
      this.db
        .prepare(
          `SELECT COUNT(*) AS c
           FROM overtime_records o
           LEFT JOIN employees e ON e.id = o.employee_id
           ${whereSql}`,
        )
        .get(params) as { c: number }
    ).c;

    const rows = this.db
      .prepare(
        `SELECT o.*
         FROM overtime_records o
         LEFT JOIN employees e ON e.id = o.employee_id
         ${whereSql}
         ORDER BY ${orderBySql}
         LIMIT @limit OFFSET @offset`,
      )
      .all({ ...params, limit: filter.limit, offset: filter.offset }) as OvertimeRow[];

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
