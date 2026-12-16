export const DEFAULT_WORK_REPORT_DEADLINE_TIME = '16:00';
export const DEADLINE_TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

function parseWallPartsInTimezone(utcMs: number, timezone: string): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
} {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(new Date(utcMs));

  const get = (type: Intl.DateTimeFormatPartTypes): number =>
    Number(parts.find((p) => p.type === type)?.value ?? '0');

  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: get('hour') % 24,
    minute: get('minute'),
    second: get('second'),
  };
}

/**
 * Converts a local wall-clock date (`YYYY-MM-DD`) and time (`HH:mm`) in `timezone`
 * into an exact UTC timestamp in milliseconds (`HH:mm:00.000`).
 */
export function zonedWallTimeToUtcMs(
  isoDate: string,
  hhmm: string,
  timezone: string,
): number {
  const mDate = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  const mTime = DEADLINE_TIME_RE.exec(hhmm.trim());
  if (!mDate || !mTime) {
    throw new RangeError(`Invalid date/time for deadline: ${isoDate} ${hhmm}`);
  }

  const targetUtcGuess = Date.UTC(
    Number(mDate[1]),
    Number(mDate[2]) - 1,
    Number(mDate[3]),
    Number(mTime[1]),
    Number(mTime[2]),
    0,
  );

  // Two-pass convergence handles all fixed offsets and DST boundaries accurately.
  let estimate = targetUtcGuess;
  for (let i = 0; i < 2; i += 1) {
    const actual = parseWallPartsInTimezone(estimate, timezone);
    const actualAsUtc = Date.UTC(
      actual.year,
      actual.month - 1,
      actual.day,
      actual.hour,
      actual.minute,
      actual.second,
    );
    estimate += targetUtcGuess - actualAsUtc;
  }
  return estimate;
}

/**
 * Returns how many whole seconds `submittedAt` is past `(dueDateIso, deadlineTime)`
 * in `timezone`, or `0` if submitted on or before the deadline.
 */
export function computeLateSeconds(
  submittedAt: Date,
  dueDateIso: string,
  deadlineTime: string,
  timezone: string,
): number {
  const deadlineMs = zonedWallTimeToUtcMs(dueDateIso, deadlineTime, timezone);
  const diffMs = submittedAt.getTime() - deadlineMs;
  if (diffMs <= 0) return 0;
  return Math.max(1, Math.floor(diffMs / 1000));
}

/**
 * Formats a positive late duration clearly in Vietnamese minutes & seconds
 * (also showing hours in parentheses when >= 60 minutes).
 */
export function formatLateDurationVn(lateSeconds: number): string {
  const clamped = Math.max(0, Math.floor(lateSeconds));
  const totalMinutes = Math.floor(clamped / 60);
  const seconds = clamped % 60;
  if (totalMinutes >= 60) {
    const hours = Math.floor(totalMinutes / 60);
    const remMinutes = totalMinutes % 60;
    return `${totalMinutes} phút ${seconds} giây (${hours} giờ ${remMinutes} phút ${seconds} giây)`;
  }
  return `${totalMinutes} phút ${seconds} giây`;
}
