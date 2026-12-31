import { inAsyncTransaction, type AsyncDb } from '../database/async-db.js';
import type { LeaveBalanceSummary, LeaveTransaction, LeaveTransactionType } from '../domain/entities.js';
import { calculateAccruedAvailableUnits, daysToUnits } from '../domain/leave.js';
import type { LeaveBalanceRepository } from '../repositories/leave-balance.repository.js';
import type { EmployeeRepository } from '../repositories/employee.repository.js';
import type { Clock } from '../shared/clock.js';
import { BusinessRuleError, ConflictError, NotFoundError } from '../shared/errors.js';
import { newId } from '../shared/ids.js';
import {
  leaveBalanceInitSchema,
  leaveBalanceTransactionSchema,
  leaveBalanceUpdateSchema,
} from '../validators/employee.validators.js';
import { parseOrThrow, yearSchema } from '../validators/common.js';
import { AUDIT_ACTIONS, type ActorContext, type AuditService } from './audit.service.js';

/**
 * Annual-leave ledger. The remaining balance is always the SUM of
 * leave_transactions for (employee, year); nothing else stores it.
 * Monthly allocation / carry-over formulas are NOT automated because HR has
 * not confirmed them – carry-over is posted explicitly (CARRY_OVER).
 */
export class LeaveBalanceService {
  private onLimitsChangedHook:
    | ((params: { employeeId: string; year: number; annualLimitDays: number }) => Promise<void> | void)
    | null = null;

  setOnLimitsChangedHook(
    hook:
      | ((params: { employeeId: string; year: number; annualLimitDays: number }) => Promise<void> | void)
      | null,
  ): void {
    this.onLimitsChangedHook = hook;
  }

  constructor(
    private readonly db: AsyncDb,
    private readonly balances: LeaveBalanceRepository,
    private readonly employees: EmployeeRepository,
    private readonly audit: AuditService,
    private readonly clock: Clock,
  ) {}

  async createYear(employeeId: string, rawInput: unknown, ctx: ActorContext): Promise<LeaveBalanceSummary> {
    const input = parseOrThrow(leaveBalanceInitSchema, rawInput);
    return inAsyncTransaction(this.db, async () => {
      await this.requireEmployee(employeeId);
      if (await this.balances.findConfig(employeeId, input.year)) {
        throw new ConflictError(
          `Nhân viên đã có cấu hình quỹ phép năm ${input.year}.`,
          'LEAVE_BALANCE_ALREADY_EXISTS',
        );
      }
      const now = this.clock.now().toISOString();
      const annualLimitUnits = daysToUnits(input.annualLimitDays);
      const monthlyLimitUnits = daysToUnits(input.monthlyLimitDays);
      await this.balances.insertConfig({
        id: newId(),
        employeeId,
        year: input.year,
        annualLimitUnits,
        monthlyLimitUnits,
        createdAt: now,
        updatedAt: now,
      });
      const openingUnits = input.openingBalanceDays ? daysToUnits(input.openingBalanceDays) : 0;
      if (openingUnits > 0) {
        await this.post(employeeId, input.year, 'OPENING_BALANCE', openingUnits, input.notes ?? 'Số dư đầu kỳ', ctx, null);
      }
      await this.audit.record(ctx, AUDIT_ACTIONS.LEAVE_BALANCE_CREATED, { type: 'employee', id: employeeId }, {
        year: input.year,
        annualLimitDays: input.annualLimitDays,
        monthlyLimitDays: input.monthlyLimitDays,
        openingBalanceDays: input.openingBalanceDays ?? 0,
      });
      return this.requireSummary(employeeId, input.year);
    });
  }

  async updateLimits(employeeId: string, yearRaw: unknown, rawInput: unknown, ctx: ActorContext): Promise<LeaveBalanceSummary> {
    const year = parseOrThrow(yearSchema, yearRaw);
    const input = parseOrThrow(leaveBalanceUpdateSchema, rawInput);
    return inAsyncTransaction(this.db, async () => {
      const cfg = await this.balances.findConfig(employeeId, year);
      if (!cfg) throw new NotFoundError(`Chưa cấu hình quỹ phép năm ${year}.`, 'LEAVE_BALANCE_NOT_CONFIGURED');
      const annual = input.annualLimitDays !== undefined ? daysToUnits(input.annualLimitDays) : cfg.annualLimitUnits;
      const monthly =
        input.monthlyLimitDays !== undefined ? daysToUnits(input.monthlyLimitDays) : cfg.monthlyLimitUnits;
      await this.balances.updateLimits(employeeId, year, annual, monthly, this.clock.now().toISOString());
      await this.audit.record(ctx, AUDIT_ACTIONS.LEAVE_BALANCE_LIMITS_UPDATED, { type: 'employee', id: employeeId }, {
        year,
        before: { annualLimitUnits: cfg.annualLimitUnits, monthlyLimitUnits: cfg.monthlyLimitUnits },
        after: { annualLimitUnits: annual, monthlyLimitUnits: monthly },
      });
      return this.requireSummary(employeeId, year);
    }).then(async (summary) => {
      if (input.annualLimitDays !== undefined && this.onLimitsChangedHook) {
        await this.onLimitsChangedHook({
          employeeId,
          year,
          annualLimitDays: input.annualLimitDays,
        });
      }
      return summary;
    });
  }

  /** Manual CARRY_OVER / ADJUSTMENT posted by HR. */
  async postManualTransaction(
    employeeId: string,
    yearRaw: unknown,
    rawInput: unknown,
    ctx: ActorContext,
  ): Promise<{ transaction: LeaveTransaction; summary: LeaveBalanceSummary }> {
    const year = parseOrThrow(yearSchema, yearRaw);
    const input = parseOrThrow(leaveBalanceTransactionSchema, rawInput);
    const units = daysToUnits(input.amountDays);
    if (input.type === 'CARRY_OVER' && units <= 0) {
      throw new BusinessRuleError('Phép tồn cộng dồn phải là số dương.', 'INVALID_CARRY_OVER');
    }
    return inAsyncTransaction(this.db, async () => {
      await this.requireEmployee(employeeId);
      const tx = await this.post(employeeId, year, input.type, units, input.notes, ctx, null);
      await this.audit.record(ctx, AUDIT_ACTIONS.LEAVE_BALANCE_TRANSACTION_POSTED, { type: 'employee', id: employeeId }, {
        transactionId: tx.id,
        year,
        type: input.type,
        amountUnits: units,
        balanceAfterUnits: tx.balanceAfterUnits,
      });
      return { transaction: tx, summary: await this.requireSummary(employeeId, year) };
    });
  }

  /**
   * Appends one ledger entry. MUST be called inside a write transaction so the
   * read of the running balance and the insert are atomic.
   */
  async post(
    employeeId: string,
    year: number,
    type: LeaveTransactionType,
    amountUnits: number,
    notes: string | null,
    ctx: ActorContext,
    leaveRequestId: string | null,
  ): Promise<LeaveTransaction> {
    if (!this.db.inTransaction) {
      throw new Error('LeaveBalanceService.post must run inside a transaction');
    }
    if (!(await this.balances.findConfig(employeeId, year))) {
      throw new BusinessRuleError(
        `Chưa cấu hình quỹ phép năm ${year} cho nhân viên.`,
        'LEAVE_BALANCE_NOT_CONFIGURED',
        { year },
      );
    }
    const current = await this.balances.ledgerBalance(employeeId, year);
    const after = current + amountUnits;
    if (after < 0) {
      throw new BusinessRuleError('Số dư phép năm không đủ.', 'INSUFFICIENT_ANNUAL_BALANCE', {
        year,
        availableDays: current / 2,
        requestedDays: -amountUnits / 2,
      });
    }
    const tx: LeaveTransaction = {
      id: newId(),
      employeeId,
      year,
      leaveRequestId,
      transactionType: type,
      amountUnits,
      balanceAfterUnits: after,
      notes,
      createdBy: ctx.adminId,
      createdAt: this.clock.now().toISOString(),
    };
    await this.balances.insertTransaction(tx);
    return tx;
  }

  async getSummary(employeeId: string, year: number): Promise<LeaveBalanceSummary | null> {
    return this.balances.findSummary(employeeId, year);
  }

  async getAvailableUnitsForMonth(employeeId: string, year: number, month: number): Promise<number | null> {
    const summary = await this.balances.findSummary(employeeId, year);
    if (!summary) return null;
    return calculateAccruedAvailableUnits(summary, month);
  }

  async listSummaries(employeeId: string): Promise<LeaveBalanceSummary[]> {
    return this.balances.listSummaries(employeeId);
  }

  async listSummariesByEmployeeIds(
    employeeIds: readonly string[],
  ): Promise<Map<string, LeaveBalanceSummary[]>> {
    return this.balances.listSummariesByEmployeeIds(employeeIds);
  }

  async listTransactions(employeeId: string, year?: number): Promise<LeaveTransaction[]> {
    return this.balances.listTransactions(employeeId, year);
  }

  private async requireSummary(employeeId: string, year: number): Promise<LeaveBalanceSummary> {
    const s = await this.balances.findSummary(employeeId, year);
    if (!s) throw new NotFoundError(`Chưa cấu hình quỹ phép năm ${year}.`, 'LEAVE_BALANCE_NOT_CONFIGURED');
    return s;
  }

  private async requireEmployee(employeeId: string): Promise<void> {
    if (!(await this.employees.findById(employeeId))) {
      throw new NotFoundError('Không tìm thấy nhân viên.', 'EMPLOYEE_NOT_FOUND');
    }
  }
}
