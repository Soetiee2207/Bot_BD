/**
 * Overtime time-range parsing, validation, and duration calculation helpers.
 *
 * Canonical stored format is 24-hour `HH:MM` (e.g. `17:00`, `21:30`, or `24:00` for end of day).
 */

const HHMM_RE = /^(\d{2}):(\d{2})$/;

/**
 * Parse a single clock-time token into canonical `HH:MM`.
 * Accepts formats such as:
 * - `17:00`, `7:30`, `07:05`, `24:00` (when `allow24` is true)
 * - `17h`, `17h00`, `17h30`, `7h`, `7h30`, `17g`, `17g30`
 * - `17`, `7`, `21`, `24` (when `allowBareHour` is true)
 */
export function normalizeOvertimeClockToken(
  raw: string,
  options?: { allow24?: boolean; allowBareHour?: boolean },
): string | null {
  const allow24 = options?.allow24 ?? false;
  const allowBareHour = options?.allowBareHour ?? false;
  const s = raw.trim().toLowerCase();
  if (!s) return null;

  let hourStr: string | undefined;
  let minuteStr: string | undefined;

  const colonOrLetter = /^(\d{1,2})\s*[:hg]\s*(\d{2})?$/.exec(s);
  if (colonOrLetter) {
    // Reject colon without minutes like "17:" (only "17h" / "17g" can omit minutes)
    if (s.includes(':') && !colonOrLetter[2]) {
      return null;
    }
    hourStr = colonOrLetter[1];
    minuteStr = colonOrLetter[2] ?? '00';
  } else if (allowBareHour && /^\d{1,2}$/.test(s)) {
    hourStr = s;
    minuteStr = '00';
  } else {
    return null;
  }

  const h = Number(hourStr);
  const m = Number(minuteStr);
  if (!Number.isInteger(h) || !Number.isInteger(m)) return null;
  if (m < 0 || m > 59) return null;

  if (h === 24 && m === 0 && allow24) {
    return '24:00';
  }
  if (h < 0 || h > 23) return null;

  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function isValidOvertimeClock(value: string, allow24 = false): boolean {
  const match = HHMM_RE.exec(value.trim());
  if (!match) return false;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (m < 0 || m > 59) return false;
  if (h === 24 && m === 0 && allow24) return true;
  return h >= 0 && h <= 23;
}

/**
 * Calculates overtime duration in hours from canonical `HH:MM` start and end times.
 * Supports crossing midnight (e.g. `22:00` to `02:00` = `4` hours) and `24:00` end time.
 * Returns `null` if either time is invalid or duration is 0 / out of `(0, 24]`.
 */
export function calculateOvertimeHours(startTime: string, endTime: string): number | null {
  if (!isValidOvertimeClock(startTime, false) || !isValidOvertimeClock(endTime, true)) {
    return null;
  }
  const [sh, sm] = startTime.split(':').map(Number) as [number, number];
  const [eh, em] = endTime.split(':').map(Number) as [number, number];

  const startMinutes = sh * 60 + sm;
  const endMinutes = eh * 60 + em;
  if (startMinutes === endMinutes) return null;

  const diffMinutes =
    endMinutes > startMinutes
      ? endMinutes - startMinutes
      : 24 * 60 - startMinutes + endMinutes;

  const hours = Math.round((diffMinutes / 60) * 100) / 100;
  if (!Number.isFinite(hours) || hours <= 0 || hours > 24) return null;
  return hours;
}

export interface ParsedOvertimeTimeRange {
  startTime: string;
  endTime: string;
  hours: number;
  rest: string;
}

const SINGLE_TIME_PATTERN = '\\d{1,2}(?:\\s*:\\s*\\d{2}|\\s*[hgHG]\\s*(?:\\d{2})?)?';

// Matches leading time range like:
// - "17:00-21:00 Sửa máy"
// - "17:30 - 21:30 Sửa máy"
// - "17h-21h Sửa máy", "17h30-21h30 Sửa máy", "17g-20g30 Sửa máy"
// - "17-21 Sửa máy"
// - "từ 17:00 đến 21:00 Sửa máy", "tu 17h den 21h Sửa máy"
// - "17:00 đến 21:00 Sửa máy"
const LEADING_TIME_RANGE_RE = new RegExp(
  `^(?:(?:t[ừu]\\s+)?(${SINGLE_TIME_PATTERN})\\s*(?:[-–—~]|đ[ếe]n|den|to)\\s*(${SINGLE_TIME_PATTERN}))[.,:;]?(?:\\s+([\\s\\S]+)|$)`,
  'i',
);

export function parseLeadingOvertimeTimeRange(input: string): ParsedOvertimeTimeRange | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  const match = LEADING_TIME_RANGE_RE.exec(trimmed);
  if (!match) return null;

  const rawStart = match[1]!;
  const rawEnd = match[2]!;
  const rest = (match[3] ?? '').trim();

  const startTime = normalizeOvertimeClockToken(rawStart, { allow24: false, allowBareHour: true });
  const endTime = normalizeOvertimeClockToken(rawEnd, { allow24: true, allowBareHour: true });
  if (!startTime || !endTime) return null;

  const hours = calculateOvertimeHours(startTime, endTime);
  if (hours === null) return null;

  return { startTime, endTime, hours, rest };
}

export function formatOvertimeTimeRange(
  startTime: string | null | undefined,
  endTime: string | null | undefined,
): string | null {
  if (!startTime || !endTime) return null;
  return `${startTime}-${endTime}`;
}
