import { inAsyncTransaction, type AsyncDb } from '../database/async-db.js';
import type { AdminUser } from '../domain/entities.js';
import type { AdminUserRepository, SessionRepository } from '../repositories/auth.repository.js';
import type { EmployeeRepository } from '../repositories/employee.repository.js';
import type { WorkScheduleRepository } from '../repositories/work-schedule.repository.js';
import type { ZaloBotRepository } from '../repositories/zalo-bot.repository.js';
import { hashPassword } from '../security/password.js';
import type { Clock } from '../shared/clock.js';
import { ConflictError, NotFoundError, ValidationError } from '../shared/errors.js';
import { newId } from '../shared/ids.js';
import {
  adminUserCreateSchema,
  adminUserResetPasswordSchema,
  adminUserUpdateSchema,
} from '../validators/admin-user.validators.js';
import { parseOrThrow } from '../validators/common.js';
import { AUDIT_ACTIONS, type ActorContext, type AuditService } from './audit.service.js';

export type PublicAdminUser = Omit<AdminUser, 'passwordHash'>;

function stripPassword(admin: AdminUser): PublicAdminUser {
  const { passwordHash: _ignored, ...rest } = admin;
  return rest;
}

export class AdminUserService {
  constructor(
    private readonly db: AsyncDb,
    private readonly admins: AdminUserRepository,
    private readonly sessions: SessionRepository,
    private readonly employees: EmployeeRepository,
    private readonly zaloBots: ZaloBotRepository,
    private readonly audit: AuditService,
    private readonly clock: Clock,
    private readonly workSchedules?: WorkScheduleRepository,
    private readonly onAdminSessionsInvalidated?: (adminId: string) => void,
  ) {}

  async list(): Promise<PublicAdminUser[]> {
    return (await this.admins.list()).map(stripPassword);
  }

  async create(rawInput: unknown, ctx: ActorContext): Promise<PublicAdminUser> {
    const input = parseOrThrow(adminUserCreateSchema, rawInput);
    const passwordHash = await hashPassword(input.password);
    const now = this.clock.now().toISOString();
    const department =
      input.role === 'DEPARTMENT_MANAGER'
        ? input.department!.trim()
        : input.department?.trim() || null;

    return inAsyncTransaction(this.db, async () => {
      const existing = await this.admins.findByUsername(input.username);
      if (existing) {
        throw new ConflictError(
          `Tên đăng nhập "${input.username}" đã tồn tại.`,
          'ADMIN_USERNAME_EXISTS',
        );
      }

      const admin: AdminUser = {
        id: newId(),
        username: input.username,
        passwordHash,
        fullName: input.fullName,
        role: input.role,
        department,
        isActive: input.isActive,
        lastLoginAt: null,
        createdAt: now,
        updatedAt: now,
      };
      await this.admins.insert(admin);
      await this.audit.record(
        ctx,
        AUDIT_ACTIONS.ADMIN_USER_CREATED,
        { type: 'admin_user', id: admin.id },
        {
          username: admin.username,
          fullName: admin.fullName,
          role: admin.role,
          department: admin.department,
          isActive: admin.isActive,
        },
      );
      return stripPassword(admin);
    });
  }

  async update(id: string, rawInput: unknown, ctx: ActorContext): Promise<PublicAdminUser> {
    const input = parseOrThrow(adminUserUpdateSchema, rawInput);

    return inAsyncTransaction(this.db, async () => {
      const current = await this.admins.findById(id);
      if (!current) {
        throw new NotFoundError('Không tìm thấy tài khoản quản trị.', 'ADMIN_USER_NOT_FOUND');
      }

      const nextRole = input.role ?? current.role;
      const nextIsActive = input.isActive ?? current.isActive;
      const rawDept =
        input.department === undefined
          ? current.department
          : input.department && input.department.trim().length > 0
            ? input.department.trim()
            : null;
      const nextDepartment = nextRole === 'DEPARTMENT_MANAGER' ? rawDept : rawDept;

      if (nextRole === 'DEPARTMENT_MANAGER' && !nextDepartment) {
        throw new ValidationError(
          'Phòng ban là bắt buộc đối với tài khoản Trưởng phòng.',
          [{ field: 'department', message: 'Phòng ban là bắt buộc.' }],
          'DEPARTMENT_REQUIRED_FOR_MANAGER',
        );
      }

      const wasActiveSuperAdmin = current.role === 'SUPER_ADMIN' && current.isActive;
      const willBeActiveSuperAdmin = nextRole === 'SUPER_ADMIN' && nextIsActive;
      if (wasActiveSuperAdmin && !willBeActiveSuperAdmin) {
        if ((await this.admins.countActiveSuperAdmins()) <= 1) {
          throw new ConflictError(
            'Không thể vô hiệu hóa hoặc hạ quyền tài khoản Admin chính duy nhất đang hoạt động.',
            'LAST_SUPER_ADMIN_REQUIRED',
          );
        }
      }

      const updated: AdminUser = {
        ...current,
        fullName: input.fullName ?? current.fullName,
        role: nextRole,
        department: nextDepartment,
        isActive: nextIsActive,
        updatedAt: this.clock.now().toISOString(),
      };
      await this.admins.update(updated);

      if (!updated.isActive) {
        await this.sessions.deleteForAdmin(updated.id);
        this.onAdminSessionsInvalidated?.(updated.id);
      } else {
        this.onAdminSessionsInvalidated?.(updated.id);
      }

      const changes: Record<string, { from: unknown; to: unknown }> = {};
      for (const k of ['fullName', 'role', 'department', 'isActive'] as const) {
        if (current[k] !== updated[k]) {
          changes[k] = { from: current[k], to: updated[k] };
        }
      }

      await this.audit.record(
        ctx,
        AUDIT_ACTIONS.ADMIN_USER_UPDATED,
        { type: 'admin_user', id: updated.id },
        { changes, sessionsRevoked: !updated.isActive },
      );

      return stripPassword(updated);
    });
  }

  async resetPassword(id: string, rawInput: unknown, ctx: ActorContext): Promise<void> {
    const input = parseOrThrow(adminUserResetPasswordSchema, rawInput);
    const newHash = await hashPassword(input.newPassword);
    const now = this.clock.now().toISOString();

    await inAsyncTransaction(this.db, async () => {
      const current = await this.admins.findById(id);
      if (!current) {
        throw new NotFoundError('Không tìm thấy tài khoản quản trị.', 'ADMIN_USER_NOT_FOUND');
      }

      await this.admins.updatePassword(current.id, newHash, now);
      await this.sessions.deleteForAdmin(current.id);
      this.onAdminSessionsInvalidated?.(current.id);
      await this.audit.record(
        ctx,
        AUDIT_ACTIONS.ADMIN_PASSWORD_RESET,
        { type: 'admin_user', id: current.id },
        { username: current.username, sessionsInvalidated: true },
      );
    });
  }

  async delete(id: string, ctx: ActorContext): Promise<void> {
    await inAsyncTransaction(this.db, async () => {
      if (ctx.adminId === id) {
        throw new ConflictError('Không thể xóa tài khoản đang đăng nhập.', 'CANNOT_DELETE_SELF');
      }
      const current = await this.admins.findById(id);
      if (!current) {
        throw new NotFoundError('Không tìm thấy tài khoản quản trị.', 'ADMIN_USER_NOT_FOUND');
      }
      if (
        current.role === 'SUPER_ADMIN' &&
        current.isActive &&
        (await this.admins.countActiveSuperAdmins()) <= 1
      ) {
        throw new ConflictError(
          'Không thể xóa tài khoản Admin chính duy nhất đang hoạt động.',
          'LAST_SUPER_ADMIN_REQUIRED',
        );
      }
      await this.sessions.deleteForAdmin(id);
      this.onAdminSessionsInvalidated?.(id);
      try {
        await this.admins.deleteById(id);
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (msg.includes('FOREIGN KEY')) {
          throw new ConflictError(
            'Tài khoản đã gắn với lịch sử duyệt đơn hoặc giao dịch. Vui lòng dùng nút "Khóa" thay cho Xóa.',
            'ADMIN_USER_HAS_HISTORY',
          );
        }
        throw err;
      }
      await this.audit.record(
        ctx,
        AUDIT_ACTIONS.ADMIN_USER_DELETED,
        { type: 'admin_user', id },
        { username: current.username, role: current.role },
      );
    });
  }

  async listDepartments(): Promise<string[]> {
    const set = new Map<string, string>();
    const add = (val: string | null | undefined) => {
      const trimmed = val?.trim();
      if (!trimmed) return;
      const key = trimmed.replace(/\s+/g, ' ').toLowerCase();
      if (!set.has(key)) set.set(key, trimmed);
    };

    const [empDepts, bots, admins, activeTpls] = await Promise.all([
      this.employees.listDepartments(),
      this.zaloBots.list(),
      this.admins.list(),
      this.workSchedules ? this.workSchedules.listActiveTemplates() : Promise.resolve([]),
    ]);

    for (const d of empDepts) add(d);
    for (const bot of bots) add(bot.department);
    for (const adm of admins) add(adm.department);
    for (const tpl of activeTpls) add(tpl.department);

    return Array.from(set.values()).sort((a, b) => a.localeCompare(b, 'vi'));
  }

  async listPositions(department?: string): Promise<string[]> {
    const seen = new Set<string>();
    const result: string[] = [];
    const add = (val: string | null | undefined) => {
      const trimmed = val?.trim().replace(/\s+/g, ' ');
      if (!trimmed) return;
      const key = trimmed.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        result.push(trimmed);
      }
    };

    const [deptPositions, empPositions] = await Promise.all([
      this.workSchedules ? this.workSchedules.listDepartmentPositions(department) : Promise.resolve([]),
      this.employees.listPositions(department),
    ]);

    for (const p of deptPositions) add(p);
    for (const p of empPositions) add(p);

    return result;
  }
}
