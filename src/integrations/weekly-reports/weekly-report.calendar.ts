import { isoWeekKey } from '../../domain/calendar.js';
import type { LeaveSession } from '../../domain/leave.js';

const DAY_MS = 24 * 60 * 60 * 1000;

export interface ZonedDateTimeParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  weekdayIso: number; // 1 = Monday .. 7 = Sunday
  isoDate: string; // YYYY-MM-DD
}

export interface IsoWeekRange {
  weekKey: string; // YYYY-Www
  weekStart: string; // YYYY-MM-DD (Monday)
  weekEnd: string; // YYYY-MM-DD (Sunday)
}

export function getZonedDateTimeParts(timezone: string, now: Date = new Date()): ZonedDateTimeParts {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });

  const parts = formatter.formatToParts(now);
  const get = (type: Intl.DateTimeFormatPartTypes): number => {
    const val = parts.find((p) => p.type === type)?.value;
    return Number(val ?? '0');
  };

  const year = get('year');
  const month = get('month');
  const day = get('day');
  const rawHour = get('hour');
  const hour = rawHour === 24 ? 0 : rawHour;
  const minute = get('minute');
  const second = get('second');

  const isoDate = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const utcDay = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  const weekdayIso = utcDay === 0 ? 7 : utcDay;

  return {
    year,
    month,
    day,
    hour,
    minute,
    second,
    weekdayIso,
    isoDate,
  };
}

export function addDaysIso(isoDate: string, deltaDays: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y ?? 0, (m ?? 1) - 1, d ?? 1) + deltaDays * DAY_MS);
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function getIsoWeekRange(isoDate: string): IsoWeekRange {
  const [y, m, d] = isoDate.split('-').map(Number);
  const utcDay = new Date(Date.UTC(y ?? 0, (m ?? 1) - 1, d ?? 1)).getUTCDay();
  const weekdayIso = utcDay === 0 ? 7 : utcDay; // Mon=1..Sun=7
  const weekStart = addDaysIso(isoDate, -(weekdayIso - 1));
  const weekEnd = addDaysIso(weekStart, 6);
  const weekKey = isoWeekKey(isoDate);
  return { weekKey, weekStart, weekEnd };
}

export function getPreviousIsoWeekRange(isoDate: string): IsoWeekRange {
  return getIsoWeekRange(addDaysIso(isoDate, -7));
}

/**
 * Report is due on Friday >= 16:00, or any time on Saturday / Sunday
 * in the configured business timezone (Asia/Ho_Chi_Minh).
 */
export function isWeeklyReportDue(
  timezone: string,
  now: Date = new Date(),
): { due: boolean; currentWeek: IsoWeekRange; parts: ZonedDateTimeParts } {
  const parts = getZonedDateTimeParts(timezone, now);
  const currentWeek = getIsoWeekRange(parts.isoDate);
  const due = (parts.weekdayIso === 5 && parts.hour >= 16) || parts.weekdayIso > 5;
  return { due, currentWeek, parts };
}

export function getClippedDaysInRange(
  startDate: string,
  endDate: string,
  session: LeaveSession,
  rangeStart: string,
  rangeEnd: string,
): number {
  const s = startDate > rangeStart ? startDate : rangeStart;
  const e = endDate < rangeEnd ? endDate : rangeEnd;
  if (e < s) return 0;

  const [sy, sm, sd] = s.split('-').map(Number);
  const [ey, em, ed] = e.split('-').map(Number);
  const startMs = Date.UTC(sy ?? 0, (sm ?? 1) - 1, sd ?? 1);
  const endMs = Date.UTC(ey ?? 0, (em ?? 1) - 1, ed ?? 1);
  const days = Math.floor((endMs - startMs) / DAY_MS) + 1;
  return days * (session === 'FULL_DAY' ? 1 : 0.5);
}

export function formatDateTimeInTz(iso: string | null, timezone: string): string {
  if (!iso) return '';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(dt);
}
