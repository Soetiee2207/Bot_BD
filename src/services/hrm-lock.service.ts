import { todayIn } from '../domain/calendar.js';
import type { OvertimePeriodLock, TimesheetPeriodLock, WorkScheduleWeekLock } from '../domain/entities.js';
import {
  resolveOvertimePeriodKeyForDate,
  resolveTimesheetPeriodKeysForDateRange,
  resolveWeekLock,
  type ResolvedWeekLock,
  type WeekLockStatusValue,
} from '../domain/hrm-lock-policy.js';
import { listWeekKeysInRange, parseIsoWeekKeyToRange } from '../integrations/work-schedules/work-schedule.calendar.js';
import type { LockEventPayload } from '../integrations/hrm-sync/hrm-sync.types.js';
import type { HrmLockRepository } from '../repositories/hrm-lock.repository.js';
import type { Clock } from '../shared/clock.js';
import { ForbiddenError, LockedError } from '../shared/errors.js';
import { newId } from '../shared/ids.js';
import { AUDIT_ACTIONS, type ActorContext, type AuditService } from './audit.service.js';

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export class HrmLockService {
  private onLockChangedHook: ((payload: LockEventPayload) => Promise<void> | void) | null = null;

  constructor(
    private readonly locks: HrmLockRepository,
    private readonly audit: AuditService,
    private readonly clock: Clock,
    private readonly businessTimezone: string,
  ) {}

  setOnLockChangedHook(hook: ((payload: LockEventPayload) => Promise<void> | void) | null): void {
    this.onLockChangedHook = hook;
  }

  private async emitLockChanged(payload: LockEventPayload): Promise<void> {
    if (!this.onLockChangedHook) return;
    await this.onLockChangedHook(payload);
  }

  private todayIso(): string {
    return todayIn(this.businessTimezone, this.clock.now());
  }

  private assertCanManageLocks(ctx: ActorContext): void {
    if (ctx.actorType === 'BOT') {
      throw new ForbiddenError('Không thể khóa/mở khóa kỳ qua Bot Zalo.', 'LOCK_FORBIDDEN');
    }
    if (ctx.actorType === 'ADMIN' && ctx.role === 'DEPARTMENT_MANAGER') {
      throw new ForbiddenError(
        'Chỉ Admin chính (SUPER_ADMIN) mới có quyền khóa hoặc mở khóa tuần/kỳ theo quy tắc HRM.',
        'LOCK_MANAGEMENT_FORBIDDEN',
      );
    }
  }

  async getWeekLock(
    department: string,
    weekKey: string,
    ctx?: ActorContext,
  ): Promise<ResolvedWeekLock> {
    const dept = department.trim();
    const record = await this.locks.findWeekLock(dept, weekKey);
    return resolveWeekLock({
      weekKey,
      todayIso: this.todayIso(),
      actor: ctx,
      lockRecord: record,
    });
  }

  async setWeekLock(
    params: {
      department: string;
      weekKey: string;
      status: WeekLockStatusValue | 'AUTO';
      reason?: string | null;
    },
    ctx: ActorContext,
    options?: { fromExternalSync?: boolean },
  ): Promise<{ isLocked: boolean; status: WeekLockStatusValue | 'AUTO'; reason: string | null }> {
    this.assertCanManageLocks(ctx);
    const dept = params.department.trim();
    const cleanReason = params.reason?.trim() || null;
    const now = this.clock.now().toISOString();

    if (params.status === 'AUTO') {
      await this.locks.deleteWeekLock(dept, params.weekKey);
    } else {
      const lock: WorkScheduleWeekLock = {
        id: newId(),
        department: dept,
        weekKey: params.weekKey,
        isLocked: params.status === 'LOCKED',
        status: params.status,
        reason: cleanReason,
        updatedBy: ctx.adminId,
        createdAt: now,
        updatedAt: now,
      };
      await this.locks.upsertWeekLock(lock);
    }

    await this.audit.record(
      ctx,
      AUDIT_ACTIONS.WORK_SCHEDULE_WEEK_LOCKED,
      { type: 'work_schedule_week', id: `${dept}:${params.weekKey}` },
      {
        department: dept,
        weekKey: params.weekKey,
        status: params.status,
        isLocked: params.status === 'LOCKED',
        reason: cleanReason,
      },
    );

    if (!options?.fromExternalSync) {
      const weekRange = parseIsoWeekKeyToRange(params.weekKey);
      await this.emitLockChanged({
        lockType: 'WEEK',
        departmentCode: dept,
        weekStart: weekRange.weekStart,
        weekKey: params.weekKey,
        status: params.status,
        reason: cleanReason,
        updatedAt: now,
      });
    }

    return {
      isLocked: params.status === 'LOCKED',
      status: params.status,
      reason: cleanReason,
    };
  }

  async getOvertimePeriodLock(
    department: string,
    year: number,
    month: number,
  ): Promise<OvertimePeriodLock | null> {
    return this.locks.findOvertimePeriodLock(department.trim(), year, month);
  }

  async listOvertimePeriodLocks(department: string, year?: number): Promise<OvertimePeriodLock[]> {
    return this.locks.listOvertimePeriodLocks(department.trim(), year);
  }

  async setOvertimePeriodLock(
    params: {
      department: string;
      year: number;
      month: number;
      isLocked: boolean;
      note?: string | null;
    },
    ctx: ActorContext,
    options?: { fromExternalSync?: boolean },
  ): Promise<OvertimePeriodLock> {
    this.assertCanManageLocks(ctx);
    const dept = params.department.trim();
    const cleanNote = params.note?.trim() || null;
    const now = this.clock.now().toISOString();

    const lock: OvertimePeriodLock = {
      id: newId(),
      department: dept,
      year: params.year,
      month: params.month,
      isLocked: params.isLocked,
      note: cleanNote,
      updatedBy: ctx.adminId,
      createdAt: now,
      updatedAt: now,
    };
    await this.locks.upsertOvertimePeriodLock(lock);

    await this.audit.record(
      ctx,
      AUDIT_ACTIONS.OVERTIME_PERIOD_LOCKED,
      { type: 'overtime_period', id: `${dept}:${params.year}-${pad2(params.month)}` },
      {
        department: dept,
        year: params.year,
        month: params.month,
        isLocked: params.isLocked,
        note: cleanNote,
      },
    );

    if (!options?.fromExternalSync) {
      await this.emitLockChanged({
        lockType: 'OVERTIME',
        departmentCode: dept,
        year: params.year,
        month: params.month,
        isLocked: params.isLocked,
        note: cleanNote,
        updatedAt: now,
      });
    }

    return lock;
  }

  async getTimesheetPeriodLock(
    department: string,
    periodKey: string,
  ): Promise<TimesheetPeriodLock | null> {
    return this.locks.findTimesheetPeriodLock(department.trim(), periodKey);
  }

  /**
   * Asserts that a work schedule week is editable under HRM rules:
   * - `MANUAL_LOCKED`: blocks ALL actors (`423 WEEK_LOCKED`).
   * - `AUTO_PAST`: blocks non-privileged actors (`DEPARTMENT_MANAGER`, `BOT`) (`423 WEEK_AUTO_LOCKED_PAST`),
   *   unless `requireExplicitOnly: true` (used where past-dated requests may still be submitted as PENDING).
   */
  async assertWeekUnlocked(
    department: string,
    weekKey: string,
    ctx?: ActorContext,
    options?: { explicitOnly?: boolean },
  ): Promise<ResolvedWeekLock> {
    const resolved = await this.getWeekLock(department, weekKey, ctx);
    if (resolved.isHardLocked) {
      throw new LockedError(
        `Tuần ${weekKey} của phòng ${department} đã bị khóa theo quy tắc HRM.${resolved.lockReason ? ` (${resolved.lockReason})` : ''}`,
        'WEEK_LOCKED',
        { department, weekKey, lockMode: resolved.lockMode, reason: resolved.lockReason },
      );
    }
    if (!options?.explicitOnly && !resolved.canEdit) {
      throw new LockedError(
        `Tuần ${weekKey} là tuần đã qua (tự động khóa theo quy tắc HRM). Chỉ Admin chính mới có thể mở khóa để chỉnh sửa.`,
        'WEEK_AUTO_LOCKED_PAST',
        { department, weekKey, lockMode: resolved.lockMode },
      );
    }
    return resolved;
  }

  async assertTimesheetPeriodUnlocked(department: string, workDate: string): Promise<void> {
    const dept = department.trim();
    const pKeys = resolveTimesheetPeriodKeysForDateRange(workDate, workDate);
    for (const pk of pKeys) {
      const lock = await this.locks.findTimesheetPeriodLock(dept, pk);
      if (lock?.isLocked) {
        throw new LockedError(
          `Kỳ chấm công ${pk} đã chốt khóa theo quy tắc HRM.${lock.note ? ` (${lock.note})` : ''}`,
          'TIMESHEET_PERIOD_LOCKED',
          { department: dept, periodKey: pk, note: lock.note },
        );
      }
    }
  }

  async assertOvertimePeriodUnlocked(department: string, workDate: string): Promise<void> {
    const dept = department.trim();
    const { year, month } = resolveOvertimePeriodKeyForDate(workDate);
    const lock = await this.locks.findOvertimePeriodLock(dept, year, month);
    if (lock?.isLocked) {
      throw new LockedError(
        `Kỳ tăng ca & nghỉ bù T${pad2(month)}/${year} đã chốt khóa theo quy tắc HRM.${lock.note ? ` (${lock.note})` : ''}`,
        'OVERTIME_PERIOD_LOCKED',
        { department: dept, year, month, note: lock.note },
      );
    }
    await this.assertTimesheetPeriodUnlocked(dept, workDate);
  }

  async assertDateRangeUnlockedForLeave(
    department: string | null | undefined,
    startDate: string,
    endDate: string,
    ctx?: ActorContext,
    options?: { explicitOnly?: boolean },
  ): Promise<void> {
    const dept = department?.trim() || 'BD';
    const weekKeys = listWeekKeysInRange(startDate, endDate);
    for (const wk of weekKeys) {
      await this.assertWeekUnlocked(dept, wk, ctx, { explicitOnly: options?.explicitOnly ?? true });
    }
    const pKeys = resolveTimesheetPeriodKeysForDateRange(startDate, endDate);
    for (const pk of pKeys) {
      const lock = await this.locks.findTimesheetPeriodLock(dept, pk);
      if (lock?.isLocked) {
        throw new LockedError(
          `Kỳ chấm công ${pk} đã chốt khóa theo quy tắc HRM.${lock.note ? ` (${lock.note})` : ''}`,
          'TIMESHEET_PERIOD_LOCKED',
          { department: dept, periodKey: pk, note: lock.note },
        );
      }
    }
  }
}
