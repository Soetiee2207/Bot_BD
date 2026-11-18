import { inImmediateTransaction, type Db } from '../database/connection.js';
import type { Employee } from '../domain/entities.js';
import type { EmployeeRepository } from '../repositories/employee.repository.js';
import type { Clock } from '../shared/clock.js';
import { BusinessRuleError, ConflictError, NotFoundError } from '../shared/errors.js';
import { newId } from '../shared/ids.js';
import { employeeCodeSchema, parseOrThrow } from '../validators/common.js';
import {
  employeeCreateSchema,
  employeeListQuerySchema,
  employeeUpdateSchema,
} from '../validators/employee.validators.js';
import { AUDIT_ACTIONS, type ActorContext, type AuditService } from './audit.service.js';
import type { LeaveBalanceService } from './leave-balance.service.js';

export class EmployeeService {
  constructor(
    private readonly db: Db,
    private readonly employees: EmployeeRepository,
    private readonly balances: LeaveBalanceService,
    private readonly audit: AuditService,
    private readonly clock: Clock,
  ) {}

  /** Creates an employee and (optionally) its leave balance for a year, atomically. */
  create(rawInput: unknown, ctx: ActorContext): Employee {
    const input = parseOrThrow(employeeCreateSchema, rawInput);
    return inImmediateTransaction(this.db, () => {
      this.assertUniqueCode(input.employeeCode, null);
      if (input.zaloUserId) this.assertUniqueZalo(input.zaloUserId, null);

      const now = this.clock.now().toISOString();
      const employee: Employee = {
        id: newId(),
        employeeCode: input.employeeCode,
        fullName: input.fullName,
        phone: input.phone ?? null,
        zaloUserId: input.zaloUserId ?? null,
        isActive: input.isActive ?? true,
        createdAt: now,
        updatedAt: now,
      };
      this.employees.insert(employee);
      this.audit.record(ctx, AUDIT_ACTIONS.EMPLOYEE_CREATED, { type: 'employee', id: employee.id }, {
        employeeCode: employee.employeeCode,
        fullName: employee.fullName,
      });
      if (input.leaveBalance) {
        this.balances.createYear(employee.id, input.leaveBalance, ctx);
      }
      return employee;
    });
  }

  update(id: string, rawInput: unknown, ctx: ActorContext): Employee {
    const input = parseOrThrow(employeeUpdateSchema, rawInput);
    return inImmediateTransaction(this.db, () => {
      const current = this.employees.findById(id);
      if (!current) throw new NotFoundError('Không tìm thấy nhân viên.', 'EMPLOYEE_NOT_FOUND');
      if (input.employeeCode !== undefined) this.assertUniqueCode(input.employeeCode, id);
      if (input.zaloUserId) this.assertUniqueZalo(input.zaloUserId, id);

      const updated: Employee = {
        ...current,
        employeeCode: input.employeeCode ?? current.employeeCode,
        fullName: input.fullName ?? current.fullName,
        phone: input.phone === undefined ? current.phone : input.phone,
        zaloUserId: input.zaloUserId === undefined ? current.zaloUserId : input.zaloUserId,
        isActive: input.isActive ?? current.isActive,
        updatedAt: this.clock.now().toISOString(),
      };
      this.employees.update(updated);
      const changes: Record<string, { from: unknown; to: unknown }> = {};
      for (const key of ['employeeCode', 'fullName', 'phone', 'zaloUserId', 'isActive'] as const) {
        if (current[key] !== updated[key]) changes[key] = { from: current[key], to: updated[key] };
      }
      this.audit.record(ctx, AUDIT_ACTIONS.EMPLOYEE_UPDATED, { type: 'employee', id }, { changes });
      return updated;
    });
  }

  getById(id: string): Employee {
    const e = this.employees.findById(id);
    if (!e) throw new NotFoundError('Không tìm thấy nhân viên.', 'EMPLOYEE_NOT_FOUND');
    return e;
  }

  findByCode(code: string): Employee | null {
    return this.employees.findByCode(code);
  }

  findByZaloUserId(zaloUserId: string): Employee | null {
    return this.employees.findByZaloUserId(zaloUserId);
  }

  search(rawQuery: unknown): { items: Employee[]; total: number; page: number; limit: number } {
    const q = parseOrThrow(employeeListQuerySchema, rawQuery);
    const { items, total } = this.employees.search({
      search: q.search || undefined,
      isActive: q.isActive,
      limit: q.limit,
      offset: (q.page - 1) * q.limit,
    });
    return { items, total, page: q.page, limit: q.limit };
  }

  /** Resolves an employee that is allowed to submit leave (exists and active). */
  requireActiveByCode(rawCode: unknown): Employee {
    const code = parseOrThrow(employeeCodeSchema, rawCode);
    const e = this.employees.findByCode(code);
    if (!e) throw new NotFoundError(`Không tìm thấy nhân viên có mã ${code}.`, 'EMPLOYEE_NOT_FOUND');
    if (!e.isActive) {
      throw new BusinessRuleError(`Nhân viên ${code} đang ở trạng thái không hoạt động.`, 'EMPLOYEE_INACTIVE');
    }
    return e;
  }

  private assertUniqueCode(code: string, selfId: string | null): void {
    const other = this.employees.findByCode(code);
    if (other && other.id !== selfId) {
      throw new ConflictError(`Mã nhân viên ${code} đã tồn tại.`, 'EMPLOYEE_CODE_EXISTS');
    }
  }

  private assertUniqueZalo(zaloUserId: string, selfId: string | null): void {
    const other = this.employees.findByZaloUserId(zaloUserId);
    if (other && other.id !== selfId) {
      throw new ConflictError('Zalo User ID đã được gán cho nhân viên khác.', 'ZALO_USER_ID_EXISTS');
    }
  }
}
