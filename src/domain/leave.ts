import { dayCountByYear, inclusiveDayCount } from './calendar.js';

/**
 * Leave amounts are stored as INTEGER "units" where 1 unit = 0.5 day (one buổi).
 * This keeps 0.5-day arithmetic exact (no floating point drift) in the DB.
 */
export const UNITS_PER_DAY = 2;

export const LEAVE_TYPES = [
  'WEEKLY',
  'ANNUAL',
  'UNPAID',
  'COMPENSATORY',
  'HOLIDAY_COMP',
  'WEEKLY_COMP',
  'INSURANCE',
  'MATERNITY',
  'BUSINESS_TRIP',
  'HOLIDAY',
] as const;
export type LeaveType = (typeof LEAVE_TYPES)[number];

export const LEAVE_SESSIONS = ['MORNING', 'AFTERNOON', 'FULL_DAY'] as const;
export type LeaveSession = (typeof LEAVE_SESSIONS)[number];

/** The only four statuses allowed (confirmed business rule #10). */
export const LEAVE_STATUSES = ['SUBMITTED', 'PENDING', 'APPROVED', 'REJECTED'] as const;
export type LeaveStatus = (typeof LEAVE_STATUSES)[number];

export const LEAVE_STATUS_LABELS: Record<LeaveStatus, string> = {
  SUBMITTED: 'Đã gửi',
  PENDING: 'Đang chờ xử lý',
  APPROVED: 'Được chấp thuận',
  REJECTED: 'Bị từ chối',
};

export const LEAVE_TYPE_LABELS: Record<LeaveType, string> = {
  WEEKLY: 'Nghỉ tuần',
  ANNUAL: 'Nghỉ phép',
  UNPAID: 'Nghỉ không lương',
  COMPENSATORY: 'Nghỉ bù',
  HOLIDAY_COMP: 'Nghỉ bù lễ',
  WEEKLY_COMP: 'Bù tuần',
  INSURANCE: 'Nghỉ bảo hiểm',
  MATERNITY: 'Nghỉ thai sản',
  BUSINESS_TRIP: 'Công tác',
  HOLIDAY: 'Nghỉ lễ',
};

export const LEAVE_TYPE_EXCEL_CODES: Record<LeaveType, string> = {
  ANNUAL: 'NP',
  WEEKLY: 'NT',
  UNPAID: 'OL',
  COMPENSATORY: 'NB',
  HOLIDAY_COMP: 'BL',
  WEEKLY_COMP: 'BT',
  INSURANCE: 'BH',
  MATERNITY: 'TS',
  BUSINESS_TRIP: 'CT',
  HOLIDAY: 'L',
};

/** Formats compensatory hours cleanly without trailing `.0` (e.g. `4`, `2.5`). */
export function formatCompHoursNumber(hours: number): string {
  const rounded = Math.round(hours * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : String(rounded);
}

/**
 * Formats a leave type & session into the Excel cell code:
 * - COMPENSATORY with `compHours > 0`: `NB-<hours>` (e.g. `NB-4`, `NB-2.5`)
 * - FULL_DAY: exact code (e.g. 'NP', 'OL', 'L', 'NT')
 * - MORNING / AFTERNOON: '1/2' + code (e.g. '1/2NP', '1/2L', '1/2OL')
 */
export function formatLeaveExcelSymbol(
  leaveType: LeaveType,
  session: LeaveSession,
  compHours?: number | null,
): string {
  if (leaveType === 'COMPENSATORY' && compHours !== undefined && compHours !== null && compHours > 0) {
    return `NB-${formatCompHoursNumber(compHours)}`;
  }
  const code = LEAVE_TYPE_EXCEL_CODES[leaveType];
  if (session === 'FULL_DAY') return code;
  return `1/2${code}`;
}

export interface TimesheetCellComputeInput {
  isPastOrToday: boolean;
  fillFutureWorkdays?: boolean;
  defaultIsWeeklyOff?: boolean;
  isSwappedWorkday?: boolean;
  approvedLeaves: ReadonlyArray<{
    leaveType: LeaveType;
    session: LeaveSession;
    compHours?: number | null;
  }>;
  overtimeHours: number;
  manualOverride?: string | null;
}

/**
 * Computes the attendance cell symbol for Bảng chấm công:
 * - Normal workday (<= today, or fillFutureWorkdays): `+`
 * - Leaves (NP, 1/2NP, NT, OL, L, BL, BT, BH, TS, CT): identical to WorkSchedule
 * - Compensatory leave (`COMPENSATORY` / xnb): `-<hours>` (e.g. `-4`, `-2.5`)
 * - Overtime (`tc`): `+<hours>` (e.g. `+4`, `+2.5`)
 * - Manual override (if set by HR/Admin): takes highest precedence
 */
export function formatTimesheetCellSymbol(input: TimesheetCellComputeInput): string {
  const override = input.manualOverride?.trim();
  if (override) return override;

  let compHoursTotal = 0;
  const nonCompTokens: string[] = [];

  for (const lv of input.approvedLeaves) {
    if (lv.leaveType === 'COMPENSATORY') {
      const hrs =
        lv.compHours !== undefined && lv.compHours !== null && lv.compHours > 0
          ? lv.compHours
          : lv.session === 'FULL_DAY'
            ? 8
            : 4;
      compHoursTotal += hrs;
    } else {
      const sym = formatLeaveExcelSymbol(lv.leaveType, lv.session, lv.compHours);
      if (!nonCompTokens.includes(sym)) {
        nonCompTokens.push(sym);
      }
    }
  }

  compHoursTotal = Math.round(compHoursTotal * 100) / 100;
  const otHours = Math.round(Math.max(0, input.overtimeHours) * 100) / 100;

  if (nonCompTokens.length > 0) {
    const parts = [nonCompTokens.join('/')];
    if (otHours > 0) parts.push(`+${formatCompHoursNumber(otHours)}`);
    if (compHoursTotal > 0) parts.push(`-${formatCompHoursNumber(compHoursTotal)}`);
    return parts.join(' ');
  }

  if (compHoursTotal > 0 && otHours > 0) {
    return `-${formatCompHoursNumber(compHoursTotal)} +${formatCompHoursNumber(otHours)}`;
  }
  if (compHoursTotal > 0) {
    return `-${formatCompHoursNumber(compHoursTotal)}`;
  }
  if (otHours > 0) {
    return `+${formatCompHoursNumber(otHours)}`;
  }

  if (input.defaultIsWeeklyOff && !input.isSwappedWorkday) {
    return 'NT';
  }

  if (input.isPastOrToday || input.fillFutureWorkdays) {
    return '+';
  }

  return '';
}

export const LEAVE_SESSION_LABELS: Record<LeaveSession, string> = {
  MORNING: 'Sáng',
  AFTERNOON: 'Chiều',
  FULL_DAY: 'Cả ngày',
};

export const LEAVE_SOURCES = ['ZALO', 'ADMIN', 'SYSTEM'] as const;
export type LeaveSource = (typeof LEAVE_SOURCES)[number];

/** Leave types that require an HR / department manager decision. WEEKLY is auto-decided. */
export const TYPES_REQUIRING_APPROVAL: readonly LeaveType[] = LEAVE_TYPES.filter(
  (t) => t !== 'WEEKLY',
);
/** Leave types for which a reason is mandatory. */
export const TYPES_REQUIRING_REASON: readonly LeaveType[] = LEAVE_TYPES.filter(
  (t) => t !== 'WEEKLY',
);

/** Statuses that "occupy" a date slot for overlap detection. */
export const ACTIVE_STATUSES: readonly LeaveStatus[] = ['SUBMITTED', 'PENDING', 'APPROVED'];

/** Weekly leave: at most 1 day (2 units / 2 sessions) per person per ISO week. */
export const WEEKLY_MAX_UNITS_PER_WEEK = 2;

/** Default company annual leave policy: 15 days/year, 2 days/month with monthly carry-over. */
export const DEFAULT_ANNUAL_LIMIT_DAYS = 15;
export const DEFAULT_MONTHLY_LIMIT_DAYS = 2;
export const DEFAULT_OPENING_BALANCE_DAYS = 15;

export function calculateAccruedAvailableUnits(
  summary: {
    annualLimitUnits: number;
    monthlyLimitUnits: number;
    creditedUnits: number;
    carriedOverUnits: number;
    usedAnnualUnits: number;
    remainingAnnualUnits: number;
  },
  month: number,
): number {
  const remaining = Math.max(0, summary.remainingAnnualUnits);
  if (summary.monthlyLimitUnits <= 0) {
    return remaining;
  }
  const clampedMonth = Math.max(1, Math.min(12, Math.floor(month)));
  const accruedBase = Math.min(summary.annualLimitUnits, clampedMonth * summary.monthlyLimitUnits);
  const capThroughMonth = Math.min(
    summary.creditedUnits,
    accruedBase + summary.carriedOverUnits,
  );
  const availableByAccrual = Math.max(0, capThroughMonth - summary.usedAnnualUnits);
  return Math.min(remaining, availableByAccrual);
}

export function unitsPerDayFor(session: LeaveSession): number {
  return session === 'FULL_DAY' ? 2 : 1;
}

/**
 * Duration in units for a request. The chosen session applies to every day of
 * the range (confirmed rule #5). Calendar days are counted as-is; weekends and
 * holidays are NOT excluded because no working calendar has been confirmed.
 */
export function durationUnits(start: string, end: string, session: LeaveSession): number {
  return inclusiveDayCount(start, end) * unitsPerDayFor(session);
}

export function durationUnitsByYear(
  start: string,
  end: string,
  session: LeaveSession,
): Map<number, number> {
  const perDay = unitsPerDayFor(session);
  const result = new Map<number, number>();
  for (const [year, days] of dayCountByYear(start, end)) {
    result.set(year, days * perDay);
  }
  return result;
}

export function unitsToDays(units: number): number {
  return units / UNITS_PER_DAY;
}

/** Converts a day amount (multiple of 0.5) to units; throws otherwise. */
export function daysToUnits(days: number): number {
  const units = days * UNITS_PER_DAY;
  if (!Number.isFinite(units) || !Number.isInteger(units)) {
    throw new RangeError(`Leave amount must be a multiple of 0.5 day, got ${days}`);
  }
  return units;
}

/** Sessions conflict unless they are MORNING vs AFTERNOON. */
export function sessionsOverlap(a: LeaveSession, b: LeaveSession): boolean {
  if (a === 'FULL_DAY' || b === 'FULL_DAY') return true;
  return a === b;
}
