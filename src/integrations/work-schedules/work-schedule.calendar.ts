import { compareIsoDates, isValidIsoDate, isoWeekKey } from '../../domain/calendar.js';
import { addDaysIso, getIsoWeekRange } from '../weekly-reports/weekly-report.calendar.js';

export interface WorkScheduleWeekRange {
  weekKey: string; // YYYY-Www
  isoWeekNumber: number;
  year: number;
  weekStart: string; // YYYY-MM-DD (Monday)
  weekEnd: string; // YYYY-MM-DD (Sunday)
  dates: string[]; // 7 dates Monday..Sunday
}

const WEEK_KEY_RE = /^(\d{4})-W(\d{2})$/;

export function isValidIsoWeekKey(weekKey: string): boolean {
  const m = WEEK_KEY_RE.exec(weekKey.trim());
  if (!m) return false;
  const year = Number(m[1]);
  const week = Number(m[2]);
  if (year < 2000 || year > 2100 || week < 1 || week > 53) return false;
  const parsed = parseIsoWeekKeyToRange(weekKey);
  return parsed.weekKey === weekKey.trim();
}

export function buildWeekRangeFromMonday(mondayIso: string): WorkScheduleWeekRange {
  const weekKey = isoWeekKey(mondayIso);
  const [yStr, wStr] = weekKey.split('-W');
  const dates: string[] = [];
  for (let i = 0; i < 7; i += 1) {
    dates.push(addDaysIso(mondayIso, i));
  }
  return {
    weekKey,
    year: Number(yStr),
    isoWeekNumber: Number(wStr),
    weekStart: dates[0]!,
    weekEnd: dates[6]!,
    dates,
  };
}

export function parseIsoWeekKeyToRange(weekKey: string): WorkScheduleWeekRange {
  const m = WEEK_KEY_RE.exec(weekKey.trim());
  if (!m) {
    throw new Error(`Mã tuần không hợp lệ: "${weekKey}" (định dạng YYYY-Www).`);
  }
  const isoYear = Number(m[1]);
  const isoWeek = Number(m[2]);
  if (isoWeek < 1 || isoWeek > 53) {
    throw new Error(`Số tuần không hợp lệ: "${weekKey}".`);
  }

  // Jan 4 is always in ISO week 1 of isoYear.
  const jan4Range = getIsoWeekRange(`${String(isoYear).padStart(4, '0')}-01-04`);
  const targetMonday = addDaysIso(jan4Range.weekStart, (isoWeek - 1) * 7);
  const range = buildWeekRangeFromMonday(targetMonday);
  if (range.weekKey !== weekKey.trim()) {
    throw new Error(`Tuần "${weekKey}" không tồn tại trong năm ${isoYear}.`);
  }
  return range;
}

export function getWorkScheduleWeekRangeForDate(isoDate: string): WorkScheduleWeekRange {
  if (!isValidIsoDate(isoDate)) {
    throw new Error(`Ngày không hợp lệ: "${isoDate}".`);
  }
  const base = getIsoWeekRange(isoDate);
  return buildWeekRangeFromMonday(base.weekStart);
}

export function listWeekKeysInRange(startDate: string, endDate: string): string[] {
  if (!isValidIsoDate(startDate) || !isValidIsoDate(endDate) || compareIsoDates(endDate, startDate) < 0) {
    return [];
  }
  const keys: string[] = [];
  const seen = new Set<string>();
  let cursor = getIsoWeekRange(startDate).weekStart;
  const endMonday = getIsoWeekRange(endDate).weekStart;
  while (compareIsoDates(cursor, endMonday) <= 0) {
    const wk = isoWeekKey(cursor);
    if (!seen.has(wk)) {
      seen.add(wk);
      keys.push(wk);
    }
    cursor = addDaysIso(cursor, 7);
  }
  return keys;
}
