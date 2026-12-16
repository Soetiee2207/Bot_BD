/**
 * Pure calendar-date helpers working on `YYYY-MM-DD` strings.
 * All arithmetic is done in UTC on date-only values so no timezone shift
 * can move a leave day. No weekend/holiday logic lives here on purpose:
 * working-calendar rules have not been confirmed by HR (see TASK_03 issues).
 */
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 24 * 60 * 60 * 1000;

export function isValidIsoDate(value: string): boolean {
  const m = ISO_DATE_RE.exec(value);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

function toUtc(value: string): Date {
  if (!isValidIsoDate(value)) {
    throw new RangeError(`Invalid ISO date: ${value}`);
  }
  return new Date(`${value}T00:00:00.000Z`);
}

/** Number of calendar days in [start, end], inclusive. */
export function inclusiveDayCount(start: string, end: string): number {
  return Math.round((toUtc(end).getTime() - toUtc(start).getTime()) / DAY_MS) + 1;
}

export function compareIsoDates(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function yearOf(date: string): number {
  return toUtc(date).getUTCFullYear();
}

/** Adds (or subtracts) calendar days to a `YYYY-MM-DD` ISO date string in UTC. */
export function addDaysIso(isoDate: string, deltaDays: number): string {
  const dt = new Date(toUtc(isoDate).getTime() + deltaDays * DAY_MS);
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

/**
 * ISO-8601 week key (`YYYY-Www`). Weeks run Monday → Sunday, which matches the
 * confirmed rule "tuần từ Thứ Hai đến Chủ Nhật". The week-year may differ from
 * the calendar year around New Year (e.g. 2026-12-31 → 2026-W53).
 */
export function isoWeekKey(date: string): string {
  const d = toUtc(date);
  const dayNum = d.getUTCDay() === 0 ? 7 : d.getUTCDay(); // Mon=1..Sun=7
  const thursday = new Date(d.getTime() + (4 - dayNum) * DAY_MS);
  const weekYear = thursday.getUTCFullYear();
  const jan1 = Date.UTC(weekYear, 0, 1);
  const week = Math.ceil(((thursday.getTime() - jan1) / DAY_MS + 1) / 7);
  return `${weekYear}-W${String(week).padStart(2, '0')}`;
}

const ISO_WEEK_KEY_RE = /^(\d{4})-W(\d{2})$/;

/** Converts an ISO-8601 week key (`YYYY-Www`) to its Monday–Sunday ISO date range. */
export function isoWeekRange(weekKey: string): { start: string; end: string } | null {
  const m = ISO_WEEK_KEY_RE.exec(weekKey.trim());
  if (!m) return null;
  const weekYear = Number(m[1]);
  const weekNum = Number(m[2]);
  if (!Number.isInteger(weekYear) || !Number.isInteger(weekNum) || weekNum < 1 || weekNum > 53) {
    return null;
  }
  const jan4 = new Date(Date.UTC(weekYear, 0, 4));
  const jan4Day = jan4.getUTCDay() === 0 ? 7 : jan4.getUTCDay(); // Mon=1..Sun=7
  const week1MondayMs = jan4.getTime() - (jan4Day - 1) * DAY_MS;
  const startDt = new Date(week1MondayMs + (weekNum - 1) * 7 * DAY_MS);
  const endDt = new Date(startDt.getTime() + 6 * DAY_MS);
  const fmt = (dt: Date) =>
    `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
  return { start: fmt(startDt), end: fmt(endDt) };
}

/**
 * Formats an ISO week key (`YYYY-Www`) as a Vietnamese date range, e.g.:
 * - `2026-W49` -> `từ 30/11 đến 06/12/2026`
 * - `2026-W01` -> `từ 29/12/2025 đến 04/01/2026`
 */
export function formatIsoWeekRangeVn(weekKey: string): string {
  const range = isoWeekRange(weekKey);
  if (!range) return weekKey;
  const [sy, sm, sd] = range.start.split('-') as [string, string, string];
  const [ey, em, ed] = range.end.split('-') as [string, string, string];
  if (sy === ey) {
    return `từ ${sd}/${sm} đến ${ed}/${em}/${ey}`;
  }
  return `từ ${sd}/${sm}/${sy} đến ${ed}/${em}/${ey}`;
}

/** Splits an inclusive range into per-calendar-year day counts. */
export function dayCountByYear(start: string, end: string): Map<number, number> {
  const result = new Map<number, number>();
  const startYear = yearOf(start);
  const endYear = yearOf(end);
  for (let y = startYear; y <= endYear; y++) {
    const segStart = y === startYear ? start : `${y}-01-01`;
    const segEnd = y === endYear ? end : `${y}-12-31`;
    result.set(y, inclusiveDayCount(segStart, segEnd));
  }
  return result;
}

/** Today's date (YYYY-MM-DD) in the given IANA timezone. */
export function todayIn(timezone: string, now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
  return parts; // en-CA formats as YYYY-MM-DD
}
