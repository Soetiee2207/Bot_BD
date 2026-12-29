import type { AsyncDb } from '../database/async-db.js';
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
  external_sync_id?: string | null;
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
  available_hours: number | string;
  pending_hours: number | string;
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
      return `o.created_at ${dir}, o.id ${dir}`;
    case 'employeeName':
      return `lower(COALESCE(e.full_name, '')) ${dir}, o.work_date DESC, o.created_at DESC`;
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

function mapOvertime(r: OvertimeRow): OvertimeRecord {
  return {
    id: r.id,
    employeeId: r.employee_id,
    workDate: r.work_date,
    startTime: r.start_time ?? null,
    endTime: r.end_time ?? null,
    hours: Number(r.hours),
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
    externalSyncId: r.external_sync_id ?? null,
    createdAt: r.created_at,
  };
}

function mapTx(r: CompHourTxRow): CompHourTransaction {
  return {
    id: r.id,
    employeeId: r.employee_id,
    deltaHours: Number(r.delta_hours),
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
  constructor(private readonly db: AsyncDb) {}

  async findById(id: string): Promise<OvertimeRecord | null> {
    const row = await this.db.queryOne<OvertimeRow>(
      'SELECT * FROM overtime_records WHERE id = ? AND is_deleted = 0',
      [id],
    );
    return row ? mapOvertime(row) : null;
  }

  async findByExternalSyncId(externalSyncId: string): Promise<OvertimeRecord | null> {
    const row = await this.db.queryOne<OvertimeRow>(
      'SELECT * FROM overtime_records WHERE external_sync_id = ? AND is_deleted = 0 LIMIT 1',
      [externalSyncId],
    );
    return row ? mapOvertime(row) : null;
  }

  async setExternalSyncId(id: string, externalSyncId: string): Promise<void> {
    await this.db.execute(
      'UPDATE overtime_records SET external_sync_id = ? WHERE id = ?',
      [externalSyncId, id],
    );
  }

  async sumCompHourTransactionsByReasonTag(employeeId: string, tag: string): Promise<number> {
    const row = await this.db.queryOne<{ total: string }>(
      'SELECT COALESCE(SUM(delta_hours), 0)::text AS total FROM comp_hour_transactions WHERE employee_id = ? AND reason LIKE ?',
      [employeeId, `%${tag}%`],
    );
    return roundHours(Number(row?.total ?? 0));
  }

  async sumCreditsForOvertimeRecord(overtimeId: string): Promise<number> {
    const row = await this.db.queryOne<{ total: string }>(
      'SELECT COALESCE(SUM(delta_hours), 0)::text AS total FROM comp_hour_transactions WHERE ref_overtime_id = ?',
      [overtimeId],
    );
    return roundHours(Number(row?.total ?? 0));
  }

  async findBySourceMessageAndEmployee(
    source: 'ZALO' | 'ADMIN',
    sourceMessageId: string,
    employeeId: string,
  ): Promise<OvertimeRecord | null> {
    const row = await this.db.queryOne<OvertimeRow>(
      'SELECT * FROM overtime_records WHERE source = ? AND source_message_id = ? AND employee_id = ? AND is_deleted = 0',
      [source, sourceMessageId, employeeId],
    );
    return row ? mapOvertime(row) : null;
  }

  async updateRecord(params: {
    id: string;
    workDate: string;
    startTime: string | null;
    endTime: string | null;
    hours: number;
    workDescription: string;
    resetExport?: boolean;
  }): Promise<void> {
    await this.db.execute(
      `UPDATE overtime_records
       SET work_date = @workDate,
           start_time = @startTime,
           end_time = @endTime,
           hours = @hours,
           work_description = @workDescription,
           exported_at = CASE WHEN @resetExport = 1 THEN NULL ELSE exported_at END,
           exported_by = CASE WHEN @resetExport = 1 THEN NULL ELSE exported_by END
       WHERE id = @id AND is_deleted = 0`,
      { ...params, resetExport: params.resetExport ? 1 : 0 },
    );
  }

  async markExported(ids: string[], exportedAt: string, exportedBy: string | null): Promise<number> {
    if (ids.length === 0) return 0;
    const placeholders = ids.map(() => '?').join(', ');
    const res = await this.db.execute(
      `UPDATE overtime_records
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
      `UPDATE overtime_records
       SET exported_at = NULL, exported_by = NULL
       WHERE id IN (${placeholders}) AND is_deleted = 0`,
      [...ids],
    );
    return res.rowCount;
  }

  async transitionStatus(params: {
    id: string;
    expectedStatus: OvertimeStatus;
    newStatus: OvertimeStatus;
    decidedBy: string | null;
    decidedAt: string;
    rejectionReason: string | null;
  }): Promise<boolean> {
    const res = await this.db.execute(
      `UPDATE overtime_records
       SET status = @newStatus,
           decided_by = @decidedBy,
           decided_at = @decidedAt,
           rejection_reason = @rejectionReason
       WHERE id = @id AND status = @expectedStatus AND is_deleted = 0`,
      { ...params },
    );
    return res.rowCount === 1;
  }

  async softDeleteRecord(id: string): Promise<void> {
    await this.db.execute('UPDATE overtime_records SET is_deleted = 1 WHERE id = ?', [id]);
  }

  async insertRecord(rec: OvertimeRecord): Promise<void> {
    await this.db.execute(
      `INSERT INTO overtime_records (
         id, employee_id, work_date, start_time, end_time, hours, work_description,
         status, decided_by, decided_at, rejection_reason,
         recorded_by_employee_id, source, source_message_id, zalo_group_id, zalo_bot_id, external_sync_id, created_at
       ) VALUES (
         @id, @employeeId, @workDate, @startTime, @endTime, @hours, @workDescription,
         @status, @decidedBy, @decidedAt, @rejectionReason,
         @recordedByEmployeeId, @source, @sourceMessageId, @zaloGroupId, @zaloBotId, @externalSyncId, @createdAt
       )`,
      { ...rec, externalSyncId: rec.externalSyncId ?? null },
    );
  }

  async insertTransaction(tx: CompHourTransaction): Promise<void> {
    await this.db.execute(
      `INSERT INTO comp_hour_transactions (
         id, employee_id, delta_hours, reason,
         ref_overtime_id, ref_leave_request_id, created_by, created_at
       ) VALUES (
         @id, @employeeId, @deltaHours, @reason,
         @refOvertimeId, @refLeaveRequestId, @createdBy, @createdAt
       )`,
      { ...tx },
    );
  }

  async hasDeductionForLeaveRequest(leaveRequestId: string): Promise<boolean> {
    const row = await this.db.queryOne<{ net: string }>(
      'SELECT COALESCE(SUM(delta_hours), 0)::text AS net FROM comp_hour_transactions WHERE ref_leave_request_id = ?',
      [leaveRequestId],
    );
    return Number(row?.net ?? 0) < -0.001;
  }

  async netDeductedForLeaveRequest(leaveRequestId: string): Promise<number> {
    const row = await this.db.queryOne<{ deducted: string }>(
      'SELECT COALESCE(-SUM(delta_hours), 0)::text AS deducted FROM comp_hour_transactions WHERE ref_leave_request_id = ?',
      [leaveRequestId],
    );
    return roundHours(Math.max(0, Number(row?.deducted ?? 0)));
  }

  async getBalance(employeeId: string): Promise<EmployeeCompHoursSummary> {
    const row = await this.db.queryOne<CompHoursViewRow>(
      `${COMP_HOURS_SELECT} AND e.id = @employeeId`,
      { employeeId, enforcementStart: COMP_HOURS_ENFORCEMENT_START_DATE },
    );
    if (!row) {
      return { employeeId, availableHours: 0, pendingHours: 0, usableHours: 0 };
    }
    const availableHours = roundHours(Number(row.available_hours));
    const pendingHours = roundHours(Number(row.pending_hours));
    return {
      employeeId,
      availableHours,
      pendingHours,
      usableHours: roundHours(Math.max(0, availableHours - pendingHours)),
    };
  }

  async getBalancesMap(employeeIds: string[]): Promise<Map<string, EmployeeCompHoursSummary>> {
    const map = new Map<string, EmployeeCompHoursSummary>();
    if (employeeIds.length === 0) return map;

    const placeholders = employeeIds.map((_, i) => `@id${i}`).join(', ');
    const params: Record<string, string> = { enforcementStart: COMP_HOURS_ENFORCEMENT_START_DATE };
    employeeIds.forEach((id, i) => {
      params[`id${i}`] = id;
    });
    const rows = await this.db.query<CompHoursViewRow>(
      `${COMP_HOURS_SELECT} AND e.id IN (${placeholders})`,
      params,
    );

    for (const row of rows) {
      const availableHours = roundHours(Number(row.available_hours));
      const pendingHours = roundHours(Number(row.pending_hours));
      map.set(row.employee_id, {
        employeeId: row.employee_id,
        availableHours,
        pendingHours,
        usableHours: roundHours(Math.max(0, availableHours - pendingHours)),
      });
    }
    return map;
  }

  async hasCreditForOvertimeRecord(overtimeId: string): Promise<boolean> {
    const row = await this.db.queryOne(
      'SELECT 1 AS found FROM comp_hour_transactions WHERE ref_overtime_id = ? LIMIT 1',
      [overtimeId],
    );
    return row !== null;
  }

  async countPending(department?: string): Promise<number> {
    const { whereSql, params } = buildWhereClause({ status: 'PENDING', department });
    const row = await this.db.queryOne<{ c: string }>(
      `SELECT COUNT(*)::text AS c
       FROM overtime_records o
       LEFT JOIN employees e ON e.id = o.employee_id
       ${whereSql}`,
      params,
    );
    return Number(row?.c ?? 0);
  }

  async getSummary(
    filter: Omit<OvertimeRecordFilter, 'sortBy' | 'sortDir' | 'limit' | 'offset'>,
  ): Promise<OvertimeSummaryStats> {
    const { whereSql, params } = buildWhereClause(filter);
    const tokens = parseSearchTokens(filter.search);

    if (tokens.length === 0) {
      const row = await this.db.queryOne<{
        total_records: string;
        total_hours: string;
        approved_hours: string;
        pending_hours: string;
        employee_count: string;
      }>(
        `SELECT
           COUNT(*)::text AS total_records,
           COALESCE(SUM(o.hours), 0)::text AS total_hours,
           COALESCE(SUM(CASE WHEN o.status = 'APPROVED' THEN o.hours ELSE 0 END), 0)::text AS approved_hours,
           COALESCE(SUM(CASE WHEN o.status = 'PENDING' THEN o.hours ELSE 0 END), 0)::text AS pending_hours,
           COUNT(DISTINCT o.employee_id)::text AS employee_count
         FROM overtime_records o
         LEFT JOIN employees e ON e.id = o.employee_id
         ${whereSql}`,
        params,
      );
      return {
        totalRecords: Number(row?.total_records ?? 0),
        totalHours: roundHours(Number(row?.total_hours ?? 0)),
        approvedHours: roundHours(Number(row?.approved_hours ?? 0)),
        pendingHours: roundHours(Number(row?.pending_hours ?? 0)),
        employeeCount: Number(row?.employee_count ?? 0),
      };
    }

    const rows = await this.db.query<OvertimeJoinedRow>(
      `SELECT o.*, e.employee_code AS emp_code, e.full_name AS emp_full_name
       FROM overtime_records o
       LEFT JOIN employees e ON e.id = o.employee_id
       ${whereSql}`,
      params,
    );

    const matched = rows.filter((r) => matchesSearchTokens(r, tokens));
    let totalHours = 0;
    let approvedHours = 0;
    let pendingHours = 0;
    const empIds = new Set<string>();
    for (const r of matched) {
      const h = Number(r.hours);
      totalHours += h;
      if (r.status === 'APPROVED') approvedHours += h;
      if (r.status === 'PENDING') pendingHours += h;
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

  async listRecords(
    filter: OvertimeRecordFilter,
  ): Promise<{ items: OvertimeRecord[]; total: number }> {
    const { whereSql, params } = buildWhereClause(filter);
    const orderBySql = buildOrderBySql(filter.sortBy, filter.sortDir);
    const tokens = parseSearchTokens(filter.search);

    if (tokens.length > 0) {
      const rows = await this.db.query<OvertimeJoinedRow>(
        `SELECT o.*, e.employee_code AS emp_code, e.full_name AS emp_full_name
         FROM overtime_records o
         LEFT JOIN employees e ON e.id = o.employee_id
         ${whereSql}
         ORDER BY ${orderBySql}`,
        params,
      );
      const matched = rows.filter((r) => matchesSearchTokens(r, tokens));
      const paged = matched.slice(filter.offset, filter.offset + filter.limit);
      return { items: paged.map(mapOvertime), total: matched.length };
    }

    const countRow = await this.db.queryOne<{ c: string }>(
      `SELECT COUNT(*)::text AS c
       FROM overtime_records o
       LEFT JOIN employees e ON e.id = o.employee_id
       ${whereSql}`,
      params,
    );
    const total = Number(countRow?.c ?? 0);

    const rows = await this.db.query<OvertimeRow>(
      `SELECT o.*
       FROM overtime_records o
       LEFT JOIN employees e ON e.id = o.employee_id
       ${whereSql}
       ORDER BY ${orderBySql}
       LIMIT @limit OFFSET @offset`,
      { ...params, limit: filter.limit, offset: filter.offset },
    );

    return { items: rows.map(mapOvertime), total };
  }

  async listTransactions(employeeId: string, limit = 100): Promise<CompHourTransaction[]> {
    const rows = await this.db.query<CompHourTxRow>(
      `SELECT * FROM comp_hour_transactions
       WHERE employee_id = ?
       ORDER BY created_at DESC, id DESC
       LIMIT ?`,
      [employeeId, limit],
    );
    return rows.map(mapTx);
  }
}
