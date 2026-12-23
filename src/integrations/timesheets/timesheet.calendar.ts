import { addDaysIso } from '../../domain/calendar.js';
import { ValidationError } from '../../shared/errors.js';

const PERIOD_KEY_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;
const WEEKDAY_VN_LABELS = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'] as const;

export interface TimesheetDayMeta {
  date: string; // YYYY-MM-DD
  year: number;
  month: number;
  day: number;
  weekdayIndex: number; // 0 = Sun, 1 = Mon, ... 6 = Sat
  weekdayLabel: string; // CN, T2..T7
  isSunday: boolean;
}

export interface TimesheetMonthGroup {
  year: number;
  month: number;
  label: string; // e.g. "THÁNG 11"
  startIndex: number;
  count: number;
}

export interface TimesheetPeriodRange {
  periodKey: string; // YYYY-MM
  year: number;
  month: number;
  prevYear: number;
  prevMonth: number;
  startDate: string; // YYYY-MM-DD (21st of previous month)
  endDate: string; // YYYY-MM-DD (20th of current month)
  totalDays: number;
  sundayCount: number;
  standardWorkDays: number;
  headerRangeLabel: string; // e.g. "THỨ, NGÀY TRONG THÁNG 11-12"
  days: TimesheetDayMeta[];
  monthGroups: TimesheetMonthGroup[];
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function buildPeriodKey(year: number, month: number): string {
  return `${year}-${pad2(month)}`;
}

/**
 * Resolves a payroll timesheet period following the fixed Heron Lake / HRM_System rule:
 * **21st of previous month → 20th of current month** (28..31 days).
 *
 * Example: period `2026-12` covers `2026-11-21` .. `2026-12-20` (30 days).
 * Example: period `2027-01` covers `2026-12-21` .. `2027-01-20` (31 days, 4 Sundays -> 27 standard work days).
 */
export function resolveTimesheetPeriod(params?: {
  periodKey?: string;
  year?: number;
  month?: number;
  referenceDate?: string; // YYYY-MM-DD
}): TimesheetPeriodRange {
  let year: number;
  let month: number;

  if (params?.periodKey) {
    const m = PERIOD_KEY_RE.exec(params.periodKey.trim());
    if (!m) {
      throw new ValidationError(`Kỳ chấm công "${params.periodKey}" không hợp lệ (định dạng YYYY-MM).`);
    }
    year = Number(m[1]);
    month = Number(m[2]);
  } else if (params?.year !== undefined && params?.month !== undefined) {
    if (!Number.isInteger(params.year) || params.year < 2000 || params.year > 2100) {
      throw new ValidationError('Năm chấm công không hợp lệ.');
    }
    if (!Number.isInteger(params.month) || params.month < 1 || params.month > 12) {
      throw new ValidationError('Tháng chấm công phải từ 1 đến 12.');
    }
    year = params.year;
    month = params.month;
  } else {
    const ref = params?.referenceDate ?? new Date().toISOString().slice(0, 10);
    const [ry, rm, rd] = ref.split('-').map(Number) as [number, number, number];
    // Day 1..20 belongs to period (ry, rm); day 21..31 moves into next month's payroll cycle
    if (rd <= 20) {
      year = ry;
      month = rm;
    } else if (rm === 12) {
      year = ry + 1;
      month = 1;
    } else {
      year = ry;
      month = rm + 1;
    }
  }

  const prevYear = month === 1 ? year - 1 : year;
  const prevMonth = month === 1 ? 12 : month - 1;

  const startDate = `${prevYear}-${pad2(prevMonth)}-21`;
  const endDate = `${year}-${pad2(month)}-20`;

  const days: TimesheetDayMeta[] = [];
  let cursor = startDate;
  while (cursor <= endDate) {
    const [cy, cm, cd] = cursor.split('-').map(Number) as [number, number, number];
    const utcDate = new Date(Date.UTC(cy, cm - 1, cd));
    const dow = utcDate.getUTCDay();
    days.push({
      date: cursor,
      year: cy,
      month: cm,
      day: cd,
      weekdayIndex: dow,
      weekdayLabel: WEEKDAY_VN_LABELS[dow]!,
      isSunday: dow === 0,
    });
    cursor = addDaysIso(cursor, 1);
  }

  const totalDays = days.length;
  const sundayCount = days.filter((d) => d.isSunday).length;
  const standardWorkDays = totalDays - sundayCount;

  const prevCount = days.filter((d) => d.year === prevYear && d.month === prevMonth).length;
  const currCount = totalDays - prevCount;
  const monthGroups: TimesheetMonthGroup[] = [
    {
      year: prevYear,
      month: prevMonth,
      label: `THÁNG ${prevMonth}`,
      startIndex: 0,
      count: prevCount,
    },
    {
      year,
      month,
      label: `THÁNG ${month}`,
      startIndex: prevCount,
      count: currCount,
    },
  ];

  return {
    periodKey: buildPeriodKey(year, month),
    year,
    month,
    prevYear,
    prevMonth,
    startDate,
    endDate,
    totalDays,
    sundayCount,
    standardWorkDays,
    headerRangeLabel: `THỨ, NGÀY TRONG THÁNG ${prevMonth}-${month}`,
    days,
    monthGroups,
  };
}

/**
 * Returns every `YYYY-MM` timesheet period key touched by `[fromDate, toDate]`.
 * Each date belongs to EXACTLY one period (no overlap on the 21st):
 * - days 1..20 -> month `M` (`21/(M-1) .. 20/M`)
 * - days 21..end -> month `M+1` (`21/M .. 20/(M+1)`)
 */
export function listTimesheetPeriodKeysForRange(fromDate: string, toDate: string): string[] {
  const keys = new Set<string>();
  const start = fromDate <= toDate ? fromDate : toDate;
  const end = fromDate <= toDate ? toDate : fromDate;
  let cursor = start;

  while (cursor <= end) {
    const [y, m, d] = cursor.split('-').map(Number) as [number, number, number];
    if (d <= 20) {
      keys.add(buildPeriodKey(y, m));
    } else {
      const nextY = m === 12 ? y + 1 : y;
      const nextM = m === 12 ? 1 : m + 1;
      keys.add(buildPeriodKey(nextY, nextM));
    }
    cursor = addDaysIso(cursor, 1);
  }

  return [...keys].sort();
}
