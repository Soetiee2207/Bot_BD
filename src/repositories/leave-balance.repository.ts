import type { Db } from '../database/connection.js';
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
  credited_units: number;
  carried_over_units: number;
  used_annual_units: number;
  remaining_annual_units: number;
  used_weekly_sessions: number;
  used_unpaid_units: number;
  used_compensatory_units: number;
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
  year: r.year,
  annualLimitUnits: r.annual_limit_units,
  monthlyLimitUnits: r.monthly_limit_units,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const mapSummary = (r: SummaryRow): LeaveBalanceSummary => ({
  employeeId: r.employee_id,
  year: r.year,
  annualLimitUnits: r.annual_limit_units,
  monthlyLimitUnits: r.monthly_limit_units,
  creditedUnits: r.credited_units,
  carriedOverUnits: r.carried_over_units,
  usedAnnualUnits: r.used_annual_units,
  remainingAnnualUnits: r.remaining_annual_units,
  usedWeeklySessions: r.used_weekly_sessions,
  usedUnpaidUnits: r.used_unpaid_units,
  usedCompensatoryUnits: r.used_compensatory_units,
});

const mapTx = (r: TransactionRow): LeaveTransaction => ({
  id: r.id,
  employeeId: r.employee_id,
  year: r.year,
  leaveRequestId: r.leave_request_id,
  transactionType: r.transaction_type,
  amountUnits: r.amount_units,
  balanceAfterUnits: r.balance_after_units,
  notes: r.notes,
  createdBy: r.created_by,
  createdAt: r.created_at,
});

export class LeaveBalanceRepository {
  constructor(private readonly db: Db) {}

  insertConfig(b: LeaveBalanceConfig): void {
    this.db
      .prepare(
        `INSERT INTO leave_balances (id, employee_id, year, annual_limit_units, monthly_limit_units, created_at, updated_at)
         VALUES (@id, @employeeId, @year, @annualLimitUnits, @monthlyLimitUnits, @createdAt, @updatedAt)`,
      )
      .run(b);
  }

  updateLimits(employeeId: string, year: number, annualLimitUnits: number, monthlyLimitUnits: number, updatedAt: string): void {
    this.db
      .prepare(
        `UPDATE leave_balances SET annual_limit_units = ?, monthly_limit_units = ?, updated_at = ?
         WHERE employee_id = ? AND year = ?`,
      )
      .run(annualLimitUnits, monthlyLimitUnits, updatedAt, employeeId, year);
  }

  findConfig(employeeId: string, year: number): LeaveBalanceConfig | null {
    const row = this.db
      .prepare('SELECT * FROM leave_balances WHERE employee_id = ? AND year = ?')
      .get(employeeId, year) as BalanceRow | undefined;
    return row ? mapBalance(row) : null;
  }

  findSummary(employeeId: string, year: number): LeaveBalanceSummary | null {
    const row = this.db
      .prepare('SELECT * FROM v_leave_balance_summary WHERE employee_id = ? AND year = ?')
      .get(employeeId, year) as SummaryRow | undefined;
    return row ? mapSummary(row) : null;
  }

  listSummaries(employeeId: string): LeaveBalanceSummary[] {
    const rows = this.db
      .prepare('SELECT * FROM v_leave_balance_summary WHERE employee_id = ? ORDER BY year DESC')
      .all(employeeId) as SummaryRow[];
    return rows.map(mapSummary);
  }

  /** Current ledger sum for (employee, year). Call inside the write transaction. */
  ledgerBalance(employeeId: string, year: number): number {
    const row = this.db
      .prepare(
        'SELECT COALESCE(SUM(amount_units), 0) AS s FROM leave_transactions WHERE employee_id = ? AND year = ?',
      )
      .get(employeeId, year) as { s: number };
    return row.s;
  }

  insertTransaction(t: LeaveTransaction): void {
    this.db
      .prepare(
        `INSERT INTO leave_transactions
           (id, employee_id, year, leave_request_id, transaction_type, amount_units, balance_after_units, notes, created_by, created_at)
         VALUES (@id, @employeeId, @year, @leaveRequestId, @transactionType, @amountUnits, @balanceAfterUnits, @notes, @createdBy, @createdAt)`,
      )
      .run(t);
  }

  listTransactions(employeeId: string, year?: number): LeaveTransaction[] {
    const rows = (
      year === undefined
        ? this.db
            .prepare('SELECT * FROM leave_transactions WHERE employee_id = ? ORDER BY created_at, rowid')
            .all(employeeId)
        : this.db
            .prepare(
              'SELECT * FROM leave_transactions WHERE employee_id = ? AND year = ? ORDER BY created_at, rowid',
            )
            .all(employeeId, year)
    ) as TransactionRow[];
    return rows.map(mapTx);
  }

  listTransactionsForRequest(leaveRequestId: string): LeaveTransaction[] {
    const rows = this.db
      .prepare('SELECT * FROM leave_transactions WHERE leave_request_id = ? ORDER BY created_at, rowid')
      .all(leaveRequestId) as TransactionRow[];
    return rows.map(mapTx);
  }
}
