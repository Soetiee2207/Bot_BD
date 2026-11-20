import { inImmediateTransaction, type Db } from '../database/connection.js';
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
  constructor(
    private readonly db: Db,
    private readonly balances: LeaveBalanceRepository,
    private readonly employees: EmployeeRepository,
    private readonly audit: AuditService,
    private readonly clock: Clock,
  ) {}

  createYear(employeeId: string, rawInput: unknown, ctx: ActorContext): LeaveBalanceSummary {
    const input = parseOrThrow(leaveBalanceInitSchema, rawInput);
    return inImmediateTransaction(this.db, () => {
      this.requireEmployee(employeeId);
      if (this.balances.findConfig(employeeId, input.year)) {
        throw new ConflictError(
          `Nhân viên đã có cấu hình quỹ phép năm ${input.year}.`,
          'LEAVE_BALANCE_ALREADY_EXISTS',
        );
      }
      const now = this.clock.now().toISOString();
      const annualLimitUnits = daysToUnits(input.annualLimitDays);
      const monthlyLimitUnits = daysToUnits(input.monthlyLimitDays);
      this.balances.insertConfig({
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
        this.post(employeeId, input.year, 'OPENING_BALANCE', openingUnits, input.notes ?? 'Số dư đầu kỳ', ctx, null);
      }
      this.audit.record(ctx, AUDIT_ACTIONS.LEAVE_BALANCE_CREATED, { type: 'employee', id: employeeId }, {
        year: input.year,
        annualLimitDays: input.annualLimitDays,
        monthlyLimitDays: input.monthlyLimitDays,
        openingBalanceDays: input.openingBalanceDays ?? 0,
      });
      return this.requireSummary(employeeId, input.year);
    });
  }

  updateLimits(employeeId: string, yearRaw: unknown, rawInput: unknown, ctx: ActorContext): LeaveBalanceSummary {
    const year = parseOrThrow(yearSchema, yearRaw);
    const input = parseOrThrow(leaveBalanceUpdateSchema, rawInput);
    return inImmediateTransaction(this.db, () => {
      const cfg = this.balances.findConfig(employeeId, year);
      if (!cfg) throw new NotFoundError(`Chưa cấu hình quỹ phép năm ${year}.`, 'LEAVE_BALANCE_NOT_CONFIGURED');
      const annual = input.annualLimitDays !== undefined ? daysToUnits(input.annualLimitDays) : cfg.annualLimitUnits;
      const monthly =
        input.monthlyLimitDays !== undefined ? daysToUnits(input.monthlyLimitDays) : cfg.monthlyLimitUnits;
      this.balances.updateLimits(employeeId, year, annual, monthly, this.clock.now().toISOString());
      this.audit.record(ctx, AUDIT_ACTIONS.LEAVE_BALANCE_LIMITS_UPDATED, { type: 'employee', id: employeeId }, {
        year,
        before: { annualLimitUnits: cfg.annualLimitUnits, monthlyLimitUnits: cfg.monthlyLimitUnits },
        after: { annualLimitUnits: annual, monthlyLimitUnits: monthly },
      });
      return this.requireSummary(employeeId, year);
    });
  }

  /** Manual CARRY_OVER / ADJUSTMENT posted by HR. */
  postManualTransaction(
    employeeId: string,
    yearRaw: unknown,
    rawInput: unknown,
    ctx: ActorContext,
  ): { transaction: LeaveTransaction; summary: LeaveBalanceSummary } {
    const year = parseOrThrow(yearSchema, yearRaw);
    const input = parseOrThrow(leaveBalanceTransactionSchema, rawInput);
    const units = daysToUnits(input.amountDays);
    if (input.type === 'CARRY_OVER' && units <= 0) {
      throw new BusinessRuleError('Phép tồn cộng dồn phải là số dương.', 'INVALID_CARRY_OVER');
    }
    return inImmediateTransaction(this.db, () => {
      this.requireEmployee(employeeId);
      const tx = this.post(employeeId, year, input.type, units, input.notes, ctx, null);
      this.audit.record(ctx, AUDIT_ACTIONS.LEAVE_BALANCE_TRANSACTION_POSTED, { type: 'employee', id: employeeId }, {
        transactionId: tx.id,
        year,
        type: input.type,
        amountUnits: units,
        balanceAfterUnits: tx.balanceAfterUnits,
      });
      return { transaction: tx, summary: this.requireSummary(employeeId, year) };
    });
  }

  /**
   * Appends one ledger entry. MUST be called inside a write transaction so the
   * read of the running balance and the insert are atomic.
   */
  post(
    employeeId: string,
    year: number,
    type: LeaveTransactionType,
    amountUnits: number,
    notes: string | null,
    ctx: ActorContext,
    leaveRequestId: string | null,
  ): LeaveTransaction {
    if (!this.db.inTransaction) {
      throw new Error('LeaveBalanceService.post must run inside a transaction');
    }
    if (!this.balances.findConfig(employeeId, year)) {
      throw new BusinessRuleError(
        `Chưa cấu hình quỹ phép năm ${year} cho nhân viên.`,
        'LEAVE_BALANCE_NOT_CONFIGURED',
        { year },
      );
    }
    const current = this.balances.ledgerBalance(employeeId, year);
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
    this.balances.insertTransaction(tx);
    return tx;
  }

  getSummary(employeeId: string, year: number): LeaveBalanceSummary | null {
    return this.balances.findSummary(employeeId, year);
  }

  getAvailableUnitsForMonth(employeeId: string, year: number, month: number): number | null {
    const summary = this.balances.findSummary(employeeId, year);
    if (!summary) return null;
    return calculateAccruedAvailableUnits(summary, month);
  }

  listSummaries(employeeId: string): LeaveBalanceSummary[] {
    return this.balances.listSummaries(employeeId);
  }

  listTransactions(employeeId: string, year?: number): LeaveTransaction[] {
    return this.balances.listTransactions(employeeId, year);
  }

  private requireSummary(employeeId: string, year: number): LeaveBalanceSummary {
    const s = this.balances.findSummary(employeeId, year);
    if (!s) throw new NotFoundError(`Chưa cấu hình quỹ phép năm ${year}.`, 'LEAVE_BALANCE_NOT_CONFIGURED');
    return s;
  }

  private requireEmployee(employeeId: string): void {
    if (!this.employees.findById(employeeId)) {
      throw new NotFoundError('Không tìm thấy nhân viên.', 'EMPLOYEE_NOT_FOUND');
    }
  }
}
