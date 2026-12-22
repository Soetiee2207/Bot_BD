import { inImmediateTransaction, type Db } from '../database/connection.js';
import { todayIn, yearOf } from '../domain/calendar.js';
import {
  normAscii,
  resolveEmployeeName,
  type EmployeeResolveResult,
  type ResolveEmployeeOptions,
} from '../domain/employee-name-resolver.js';
import type { Employee } from '../domain/entities.js';
import {
  DEFAULT_ANNUAL_LIMIT_DAYS,
  DEFAULT_MONTHLY_LIMIT_DAYS,
  DEFAULT_OPENING_BALANCE_DAYS,
} from '../domain/leave.js';
import type { EmployeeRepository } from '../repositories/employee.repository.js';
import type { Clock } from '../shared/clock.js';
import { BusinessRuleError, ConflictError, ForbiddenError, NotFoundError } from '../shared/errors.js';
import { newId } from '../shared/ids.js';
import { employeeCodeSchema, parseOrThrow, zaloUserIdSchema } from '../validators/common.js';
import {
  employeeCreateSchema,
  employeeListQuerySchema,
  employeeUpdateSchema,
} from '../validators/employee.validators.js';
import { AUDIT_ACTIONS, type ActorContext, type AuditService } from './audit.service.js';
import type { LeaveBalanceService } from './leave-balance.service.js';

export interface ZaloRegistrationResult {
  employee: Employee;
  alreadyLinked: boolean;
}

export interface EmployeeChangedEvent {
  action: 'CREATE' | 'UPDATE' | 'DELETE';
  employee: Employee;
  previous?: Employee;
}

function normalizePersonName(name: string): string {
  return name.normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('vi-VN');
}

export class EmployeeService {
  private onEmployeeChangedHook: ((event: EmployeeChangedEvent) => void) | null = null;

  constructor(
    private readonly db: Db,
    private readonly employees: EmployeeRepository,
    private readonly balances: LeaveBalanceService,
    private readonly audit: AuditService,
    private readonly clock: Clock,
  ) {}

  setOnEmployeeChangedHook(hook: (event: EmployeeChangedEvent) => void): void {
    this.onEmployeeChangedHook = hook;
  }

  private emitEmployeeChanged(event: EmployeeChangedEvent): void {
    try {
      this.onEmployeeChangedHook?.(event);
    } catch {
      // Best-effort sync hook must never fail the committed employee mutation
    }
  }

  /** Creates an employee and (optionally) its leave balance for a year, atomically. */
  create(rawInput: unknown, ctx: ActorContext): Employee {
    const input = parseOrThrow(employeeCreateSchema, rawInput);
    const employee = inImmediateTransaction(this.db, () => {
      this.assertUniqueCode(input.employeeCode, null);
      if (input.zaloUserId) this.assertUniqueZalo(input.zaloUserId, null);

      const now = this.clock.now().toISOString();
      const department = input.department && input.department.length > 0 ? input.department : null;
      const position = input.position && input.position.length > 0 ? input.position : null;
      const teamName = input.teamName && input.teamName.length > 0 ? input.teamName : null;
      const employee: Employee = {
        id: newId(),
        employeeCode: input.employeeCode,
        fullName: input.fullName,
        department,
        position,
        teamName,
        canRegisterZalo: input.canRegisterZalo ?? false,
        phone: input.phone ?? null,
        zaloUserId: input.zaloUserId ?? null,
        isActive: input.isActive ?? true,
        createdAt: now,
        updatedAt: now,
      };
      this.employees.insert(employee);
      if (employee.zaloUserId) {
        const defaultBotId = this.employees.findDefaultBotId();
        this.employees.upsertZaloBotLink({
          id: newId(),
          employeeId: employee.id,
          botId: defaultBotId,
          zaloUserId: employee.zaloUserId,
          now,
        });
      }
      this.audit.record(ctx, AUDIT_ACTIONS.EMPLOYEE_CREATED, { type: 'employee', id: employee.id }, {
        employeeCode: employee.employeeCode,
        fullName: employee.fullName,
        department: employee.department,
        position: employee.position,
      });
      if (input.leaveBalance) {
        this.balances.createYear(employee.id, input.leaveBalance, ctx);
      } else {
        const currentYear = yearOf(todayIn('Asia/Ho_Chi_Minh', this.clock.now()));
        this.balances.createYear(
          employee.id,
          {
            year: currentYear,
            annualLimitDays: DEFAULT_ANNUAL_LIMIT_DAYS,
            monthlyLimitDays: DEFAULT_MONTHLY_LIMIT_DAYS,
            openingBalanceDays: DEFAULT_OPENING_BALANCE_DAYS,
            notes: 'Quỹ phép mặc định 15 ngày/năm (2 ngày/tháng)',
          },
          ctx,
        );
      }
      return employee;
    });
    this.emitEmployeeChanged({ action: 'CREATE', employee });
    return employee;
  }

  update(id: string, rawInput: unknown, ctx: ActorContext): Employee {
    const input = parseOrThrow(employeeUpdateSchema, rawInput);
    const { previous, updated } = inImmediateTransaction(this.db, () => {
      const current = this.employees.findById(id);
      if (!current) throw new NotFoundError('Không tìm thấy nhân viên.', 'EMPLOYEE_NOT_FOUND');
      if (input.employeeCode !== undefined) this.assertUniqueCode(input.employeeCode, id);
      if (input.zaloUserId) this.assertUniqueZalo(input.zaloUserId, id);

      const nextDepartment =
        input.department === undefined
          ? current.department
          : input.department && input.department.length > 0
            ? input.department
            : null;
      const nextPosition =
        input.position === undefined
          ? current.position
          : input.position && input.position.length > 0
            ? input.position
            : null;
      const nextTeamName =
        input.teamName === undefined
          ? current.teamName
          : input.teamName && input.teamName.length > 0
            ? input.teamName
            : null;

      const updated: Employee = {
        ...current,
        employeeCode: input.employeeCode ?? current.employeeCode,
        fullName: input.fullName ?? current.fullName,
        department: nextDepartment,
        position: nextPosition,
        teamName: nextTeamName,
        canRegisterZalo: input.canRegisterZalo ?? current.canRegisterZalo,
        phone: input.phone === undefined ? current.phone : input.phone,
        zaloUserId: input.zaloUserId === undefined ? current.zaloUserId : input.zaloUserId,
        isActive: input.isActive ?? current.isActive,
        updatedAt: this.clock.now().toISOString(),
      };
      this.employees.update(updated);
      if (input.zaloUserId !== undefined) {
        if (updated.zaloUserId) {
          const defaultBotId = this.employees.findDefaultBotId();
          this.employees.upsertZaloBotLink({
            id: newId(),
            employeeId: updated.id,
            botId: defaultBotId,
            zaloUserId: updated.zaloUserId,
            now: updated.updatedAt,
          });
        } else {
          this.employees.deleteZaloLinksByEmployee(updated.id);
        }
      }
      const changes: Record<string, { from: unknown; to: unknown }> = {};
      for (const key of [
        'employeeCode',
        'fullName',
        'department',
        'position',
        'teamName',
        'canRegisterZalo',
        'phone',
        'zaloUserId',
        'isActive',
      ] as const) {
        if (current[key] !== updated[key]) changes[key] = { from: current[key], to: updated[key] };
      }
      this.audit.record(ctx, AUDIT_ACTIONS.EMPLOYEE_UPDATED, { type: 'employee', id }, { changes });
      return { previous: current, updated };
    });
    this.emitEmployeeChanged({ action: 'UPDATE', employee: updated, previous });
    return updated;
  }

  getById(id: string): Employee {
    const e = this.employees.findById(id);
    if (!e) throw new NotFoundError('Không tìm thấy nhân viên.', 'EMPLOYEE_NOT_FOUND');
    return e;
  }

  delete(id: string, ctx: ActorContext): Employee {
    const deleted = inImmediateTransaction(this.db, () => {
      const current = this.employees.findById(id);
      if (!current) throw new NotFoundError('Không tìm thấy nhân viên.', 'EMPLOYEE_NOT_FOUND');
      const now = this.clock.now().toISOString();
      const deletedCode = `${current.employeeCode}__del_${id.slice(0, 8)}`;
      this.employees.softDelete(id, deletedCode, now);
      this.audit.record(
        ctx,
        AUDIT_ACTIONS.EMPLOYEE_DELETED,
        { type: 'employee', id },
        { employeeCode: current.employeeCode, fullName: current.fullName },
      );
      return current;
    });
    this.emitEmployeeChanged({ action: 'DELETE', employee: deleted, previous: deleted });
    return deleted;
  }

  findByCode(code: string): Employee | null {
    return this.employees.findByCode(code);
  }

  findByZaloUserId(zaloUserId: string, botId?: string | null): Employee | null {
    return this.employees.findByZaloUserId(zaloUserId, botId);
  }

  getZaloUserIdForBot(employeeId: string, botId?: string | null): string | null {
    return this.employees.getZaloUserIdForBot(employeeId, botId);
  }

  listZaloLinksByEmployee(employeeId: string) {
    return this.employees.listZaloLinksByEmployee(employeeId);
  }

  listAll(activeOnly = true): Employee[] {
    return this.employees.listAll(activeOnly);
  }

  /**
   * Resolves an employee reference (employeeCode or Vietnamese full/short/fuzzy name).
   * Searches active employees first; falls back to inactive employees only for clean matches
   * so inactive staff never collide with active names.
   */
  resolveEmployeeByRef(ref: string, opts: ResolveEmployeeOptions = {}): EmployeeResolveResult {
    const allEmployees = this.employees.listAll(false);
    if (opts.activeOnly === false) {
      return resolveEmployeeName(ref, allEmployees, opts);
    }

    const activeResult = resolveEmployeeName(ref, allEmployees, { ...opts, activeOnly: true });
    if (activeResult.status === 'MATCHED' || activeResult.status === 'AMBIGUOUS') {
      return activeResult;
    }

    const inactivePool = allEmployees.filter((e) => !e.isActive);
    if (inactivePool.length > 0) {
      const inactiveResult = resolveEmployeeName(ref, inactivePool, {
        ...opts,
        activeOnly: false,
      });
      if (
        inactiveResult.status === 'MATCHED' &&
        (inactiveResult.matchType === 'CODE' || inactiveResult.matchType === 'EXACT_ACCENT')
      ) {
        return inactiveResult;
      }
    }

    return activeResult;
  }

  search(rawQuery: unknown): { items: Employee[]; total: number; page: number; limit: number } {
    const q = parseOrThrow(employeeListQuerySchema, rawQuery);
    const { items, total } = this.employees.search({
      search: q.search || undefined,
      department: q.department || undefined,
      position: q.position || undefined,
      teamName: q.teamName || undefined,
      canRegisterZalo: q.canRegisterZalo,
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

  /**
   * Self-registers a Zalo user ID against an active employee record (scoped per Bot).
   * Supports both `dk [Mã NV] [Họ và Tên]` (explicit code + name) and `dk [Họ và Tên]` (name-only via resolver).
   */
  registerZaloUser(
    params: {
      employeeCode?: unknown;
      fullName: string;
      zaloUserId: unknown;
      botId?: string | null;
      isDefaultBot?: boolean;
    },
    ctx: ActorContext,
  ): ZaloRegistrationResult {
    const zaloUserId = parseOrThrow(zaloUserIdSchema, params.zaloUserId);
    const rawCode = typeof params.employeeCode === 'string' ? params.employeeCode.trim() : '';
    const botId = params.botId ?? null;
    const isDefaultBot = params.isDefaultBot ?? (botId === null);

    return inImmediateTransaction(this.db, () => {
      let employee: Employee;

      if (rawCode.length > 0) {
        const code = parseOrThrow(employeeCodeSchema, rawCode);
        const found = this.employees.findByCode(code);
        if (!found) {
          throw new NotFoundError(`Không tìm thấy nhân viên có mã ${code}.`, 'EMPLOYEE_NOT_FOUND');
        }
        const exactNameMatch = normalizePersonName(params.fullName) === normalizePersonName(found.fullName);
        const asciiNameMatch = normAscii(params.fullName) === normAscii(found.fullName);
        if (!exactNameMatch && !asciiNameMatch) {
          throw new BusinessRuleError(
            `Họ và tên "${params.fullName.trim()}" không khớp với hồ sơ nhân viên ${found.employeeCode}.`,
            'EMPLOYEE_NAME_MISMATCH',
          );
        }
        employee = found;
      } else {
        const resolved = this.resolveEmployeeByRef(params.fullName);
        if (resolved.status === 'AMBIGUOUS') {
          throw new ConflictError(resolved.message, 'EMPLOYEE_NAME_AMBIGUOUS');
        }
        if (resolved.status === 'NOT_FOUND') {
          throw new NotFoundError(resolved.message, 'EMPLOYEE_NOT_FOUND');
        }
        employee = resolved.employee;
      }

      if (!employee.isActive) {
        throw new BusinessRuleError(
          `Nhân viên ${employee.employeeCode} đang ở trạng thái không hoạt động.`,
          'EMPLOYEE_INACTIVE',
        );
      }
      if (!employee.canRegisterZalo) {
        throw new ForbiddenError(
          `Nhân viên ${employee.employeeCode} chưa được cấp quyền định danh Tổ trưởng. Vui lòng liên hệ quản lý Bảo Dưỡng.`,
          'ZALO_REGISTER_NOT_ALLOWED',
        );
      }

      const existingBotLink = this.employees.findZaloLinkByEmployeeAndBot(
        employee.id,
        botId,
        isDefaultBot,
      );
      if (existingBotLink === zaloUserId) {
        this.employees.upsertZaloBotLink({
          id: newId(),
          employeeId: employee.id,
          botId,
          zaloUserId,
          now: this.clock.now().toISOString(),
        });
        return { employee, alreadyLinked: true };
      }
      if (existingBotLink && existingBotLink !== zaloUserId) {
        throw new ConflictError(
          `Mã nhân viên ${employee.employeeCode} đã được liên kết với một tài khoản Zalo khác trên bot này. Vui lòng liên hệ quản lý Bảo Dưỡng để thay đổi.`,
          'EMPLOYEE_ZALO_ALREADY_LINKED',
        );
      }

      const existingOwner = this.employees.findOwnerByBotZaloUserId(zaloUserId, botId, isDefaultBot);
      if (existingOwner && existingOwner.id !== employee.id) {
        throw new ConflictError(
          `Tài khoản Zalo này đã được liên kết với nhân viên ${existingOwner.employeeCode} (${existingOwner.fullName}).`,
          'ZALO_USER_ALREADY_LINKED',
        );
      }

      const now = this.clock.now().toISOString();
      this.employees.upsertZaloBotLink({
        id: newId(),
        employeeId: employee.id,
        botId,
        zaloUserId,
        now,
      });

      let returnedEmployee = employee;
      if (!employee.zaloUserId || isDefaultBot) {
        const updated: Employee = {
          ...employee,
          zaloUserId,
          updatedAt: now,
        };
        this.employees.update(updated);
        returnedEmployee = updated;
      }

      this.audit.record(
        ctx,
        AUDIT_ACTIONS.EMPLOYEE_UPDATED,
        { type: 'employee', id: employee.id },
        {
          changes: { zaloUserId: { from: existingBotLink, to: zaloUserId }, botId },
          via: 'ZALO_SELF_REGISTER',
        },
      );
      return { employee: returnedEmployee, alreadyLinked: false };
    });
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
