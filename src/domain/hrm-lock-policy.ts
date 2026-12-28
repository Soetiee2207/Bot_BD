import type { AdminRole } from './entities.js';
import { compareIsoDates } from './calendar.js';
import {
  listTimesheetPeriodKeysForRange,
  resolveTimesheetPeriod,
} from '../integrations/timesheets/timesheet.calendar.js';
import { parseIsoWeekKeyToRange } from '../integrations/work-schedules/work-schedule.calendar.js';

export type EffectiveLockMode = 'OPEN' | 'AUTO_PAST' | 'MANUAL_LOCKED' | 'MANUAL_UNLOCKED';
export type WeekLockStatusValue = 'LOCKED' | 'UNLOCKED';

export interface WeekLockRecordInput {
  isLocked?: boolean;
  status?: WeekLockStatusValue | null;
  reason?: string | null;
}

export interface ResolvedWeekLock {
  weekKey: string;
  weekEnd: string;
  lockMode: EffectiveLockMode;
  isPast: boolean;
  /** True when the week is locked for non-privileged roles (AUTO_PAST or MANUAL_LOCKED). */
  isLockedForManager: boolean;
  /** True when explicitly locked by an admin (`MANUAL_LOCKED`) — blocks ALL edits until unlocked. */
  isHardLocked: boolean;
  /** True when this actor can edit cells in this week. */
  canEdit: boolean;
  lockReason: string | null;
}

export interface LockActorLike {
  actorType: 'ADMIN' | 'SYSTEM' | 'BOT';
  role?: AdminRole | null;
}

/**
 * Mirrors HRM_System/server/src/utils/weekLock.util.ts:
 * - Only `ADMIN` / `HR_MANAGER` in HRM (mapped to `SUPER_ADMIN` in Bot_BaoDuong) are privileged.
 * - `SYSTEM` internal sync hooks are also privileged for `AUTO_PAST`.
 * - `DEPARTMENT_MANAGER` and `BOT` are NEVER privileged.
 * - When `ctx.actorType === 'ADMIN'` and `ctx.role` is omitted (e.g. legacy service calls/tests),
 *   keep backwards compatibility as privileged.
 */
export function isPrivilegedLockActor(actor?: LockActorLike | null): boolean {
  if (!actor) return false;
  if (actor.actorType === 'SYSTEM') return true;
  if (actor.actorType === 'BOT') return false;
  return actor.role !== 'DEPARTMENT_MANAGER';
}

export function isPastWeekEnd(weekEndIso: string, todayIso: string): boolean {
  return compareIsoDates(weekEndIso, todayIso) < 0;
}

export function resolveWeekLockStatus(record?: WeekLockRecordInput | null): WeekLockStatusValue | null {
  if (!record) return null;
  if (record.status === 'LOCKED' || record.status === 'UNLOCKED') {
    return record.status;
  }
  if (typeof record.isLocked === 'boolean') {
    return record.isLocked ? 'LOCKED' : 'UNLOCKED';
  }
  return null;
}

/**
 * Exact parity with HRM_System `resolveDepartmentWeekLock`:
 * - Past week (`weekEnd < todayIso`) -> `AUTO_PAST` unless explicitly `UNLOCKED`.
 * - Explicit `LOCKED` -> `MANUAL_LOCKED` (hard-locked until unlocked by privileged admin).
 * - Explicit `UNLOCKED` -> `MANUAL_UNLOCKED`.
 */
export function resolveWeekLock(params: {
  weekKey: string;
  weekEnd?: string;
  todayIso: string;
  actor?: LockActorLike | null;
  lockRecord?: WeekLockRecordInput | null;
}): ResolvedWeekLock {
  const weekEnd = params.weekEnd ?? parseIsoWeekKeyToRange(params.weekKey).weekEnd;
  const isPast = isPastWeekEnd(weekEnd, params.todayIso);
  let lockMode: EffectiveLockMode = isPast ? 'AUTO_PAST' : 'OPEN';

  const status = resolveWeekLockStatus(params.lockRecord);
  if (status === 'LOCKED') {
    lockMode = 'MANUAL_LOCKED';
  } else if (status === 'UNLOCKED') {
    lockMode = 'MANUAL_UNLOCKED';
  }

  const isHardLocked = lockMode === 'MANUAL_LOCKED';
  const isLockedForManager = lockMode === 'AUTO_PAST' || lockMode === 'MANUAL_LOCKED';
  const isPrivileged = isPrivilegedLockActor(params.actor);
  const canEdit = isHardLocked ? false : isPrivileged ? true : !isLockedForManager;

  return {
    weekKey: params.weekKey,
    weekEnd,
    lockMode,
    isPast,
    isLockedForManager,
    isHardLocked,
    canEdit,
    lockReason: params.lockRecord?.reason?.trim() || null,
  };
}

/** Returns `(year, month)` for an ISO date (`YYYY-MM-DD`) for OvertimePeriodLock checks. */
export function resolveOvertimePeriodKeyForDate(isoDate: string): { year: number; month: number } {
  const year = Number(isoDate.slice(0, 4));
  const month = Number(isoDate.slice(5, 7));
  return { year, month };
}

/**
 * Returns every `YYYY-MM` payroll timesheet period key touched by `[fromDate, toDate]`
 * following the fixed 21 -> 20 rule from HRM_System.
 */
export function resolveTimesheetPeriodKeysForDateRange(
  fromDate: string,
  toDate: string = fromDate,
): string[] {
  return listTimesheetPeriodKeysForRange(fromDate, toDate);
}

export function resolveTimesheetPeriodKeyForDate(isoDate: string): string {
  return resolveTimesheetPeriod({ referenceDate: isoDate }).periodKey;
}
