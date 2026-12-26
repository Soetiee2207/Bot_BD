import type { AsyncDb } from '../database/async-db.js';
import type {
  LeaveBalanceConfig,
  LeaveBalanceSummary,
  LeaveTransaction,
  LeaveTransactionType,
} from '../domain/entities.js';

interface BalanceRow {
  id: string;
  employee_id: string;
  year: number;
  annual_limit_units: number;
  monthly_limit_units: number;
  created_at: string;
  updated_at: string;
}

interface SummaryRow {
  employee_id: string;
  year: number;
  annual_limit_units: number;
  monthly_limit_units: number;
  credited_units: number | string;
  carried_over_units: number | string;
  used_annual_units: number | string;
  remaining_annual_units: number | string;
  used_weekly_sessions: number | string;
  used_unpaid_units: number | string;
  used_compensatory_units: number | string;
}

interface TransactionRow {
  id: string;
  employee_id: string;
  year: number;
  leave_request_id: string | null;
  transaction_type: LeaveTransactionType;
  amount_units: number;
  balance_after_units: number;
  notes: string | null;
  created_by: string | null;
  created_at: string;
}

const mapBalance = (r: BalanceRow): LeaveBalanceConfig => ({
  id: r.id,
  employeeId: r.employee_id,
  year: Number(r.year),
  annualLimitUnits: Number(r.annual_limit_units),
  monthlyLimitUnits: Number(r.monthly_limit_units),
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const mapSummary = (r: SummaryRow): LeaveBalanceSummary => ({
  employeeId: r.employee_id,
  year: Number(r.year),
  annualLimitUnits: Number(r.annual_limit_units),
  monthlyLimitUnits: Number(r.monthly_limit_units),
  creditedUnits: Number(r.credited_units),
  carriedOverUnits: Number(r.carried_over_units),
  usedAnnualUnits: Number(r.used_annual_units),
  remainingAnnualUnits: Number(r.remaining_annual_units),
  usedWeeklySessions: Number(r.used_weekly_sessions),
  usedUnpaidUnits: Number(r.used_unpaid_units),
  usedCompensatoryUnits: Number(r.used_compensatory_units),
});

const mapTx = (r: TransactionRow): LeaveTransaction => ({
  id: r.id,
  employeeId: r.employee_id,
  year: Number(r.year),
  leaveRequestId: r.leave_request_id,
  transactionType: r.transaction_type,
  amountUnits: Number(r.amount_units),
  balanceAfterUnits: Number(r.balance_after_units),
  notes: r.notes,
  createdBy: r.created_by,
  createdAt: r.created_at,
});

export class LeaveBalanceRepository {
  constructor(private readonly db: AsyncDb) {}

  async insertConfig(b: LeaveBalanceConfig): Promise<void> {
    await this.db.execute(
      `INSERT INTO leave_balances (id, employee_id, year, annual_limit_units, monthly_limit_units, created_at, updated_at)
       VALUES (@id, @employeeId, @year, @annualLimitUnits, @monthlyLimitUnits, @createdAt, @updatedAt)`,
      { ...b },
    );
  }

  async updateLimits(
    employeeId: string,
    year: number,
    annualLimitUnits: number,
    monthlyLimitUnits: number,
    updatedAt: string,
  ): Promise<void> {
    await this.db.execute(
      `UPDATE leave_balances SET annual_limit_units = ?, monthly_limit_units = ?, updated_at = ?
       WHERE employee_id = ? AND year = ?`,
      [annualLimitUnits, monthlyLimitUnits, updatedAt, employeeId, year],
    );
  }

  async findConfig(employeeId: string, year: number): Promise<LeaveBalanceConfig | null> {
    const row = await this.db.queryOne<BalanceRow>(
      'SELECT * FROM leave_balances WHERE employee_id = ? AND year = ?',
      [employeeId, year],
    );
    return row ? mapBalance(row) : null;
  }

  async findSummary(employeeId: string, year: number): Promise<LeaveBalanceSummary | null> {
    const row = await this.db.queryOne<SummaryRow>(
      'SELECT * FROM v_leave_balance_summary WHERE employee_id = ? AND year = ?',
      [employeeId, year],
    );
    return row ? mapSummary(row) : null;
  }

  async listSummaries(employeeId: string): Promise<LeaveBalanceSummary[]> {
    const rows = await this.db.query<SummaryRow>(
      'SELECT * FROM v_leave_balance_summary WHERE employee_id = ? ORDER BY year DESC',
      [employeeId],
    );
    return rows.map(mapSummary);
  }

  /** Batch fetch summaries for many employees in a single query (eliminates N+1). */
  async listSummariesByEmployeeIds(
    employeeIds: readonly string[],
  ): Promise<Map<string, LeaveBalanceSummary[]>> {
    const result = new Map<string, LeaveBalanceSummary[]>();
    const unique = Array.from(new Set(employeeIds.filter(Boolean)));
    if (unique.length === 0) return result;
    const placeholders = unique.map(() => '?').join(', ');
    const rows = await this.db.query<SummaryRow>(
      `SELECT * FROM v_leave_balance_summary
       WHERE employee_id IN (${placeholders})
       ORDER BY year DESC`,
      unique,
    );
    for (const r of rows) {
      const list = result.get(r.employee_id) ?? [];
      list.push(mapSummary(r));
      result.set(r.employee_id, list);
    }
    return result;
  }

  /** Current ledger sum for (employee, year). Call inside the write transaction. */
  async ledgerBalance(employeeId: string, year: number): Promise<number> {
    const row = await this.db.queryOne<{ s: string }>(
      'SELECT COALESCE(SUM(amount_units), 0)::text AS s FROM leave_transactions WHERE employee_id = ? AND year = ?',
      [employeeId, year],
    );
    return Number(row?.s ?? 0);
  }

  async insertTransaction(t: LeaveTransaction): Promise<void> {
    await this.db.execute(
      `INSERT INTO leave_transactions
         (id, employee_id, year, leave_request_id, transaction_type, amount_units, balance_after_units, notes, created_by, created_at)
       VALUES (@id, @employeeId, @year, @leaveRequestId, @transactionType, @amountUnits, @balanceAfterUnits, @notes, @createdBy, @createdAt)`,
      { ...t },
    );
  }

  async listTransactions(employeeId: string, year?: number): Promise<LeaveTransaction[]> {
    const rows =
      year === undefined
        ? await this.db.query<TransactionRow>(
            'SELECT * FROM leave_transactions WHERE employee_id = ? ORDER BY created_at, id',
            [employeeId],
          )
        : await this.db.query<TransactionRow>(
            'SELECT * FROM leave_transactions WHERE employee_id = ? AND year = ? ORDER BY created_at, id',
            [employeeId, year],
          );
    return rows.map(mapTx);
  }

  async listTransactionsForRequest(leaveRequestId: string): Promise<LeaveTransaction[]> {
    const rows = await this.db.query<TransactionRow>(
      'SELECT * FROM leave_transactions WHERE leave_request_id = ? ORDER BY created_at, id',
      [leaveRequestId],
    );
    return rows.map(mapTx);
  }
}
