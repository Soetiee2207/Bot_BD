import type { LeaveRequest } from '@/types/leave-request.types';

/**
 * Returns the current calendar date (YYYY-MM-DD) in Asia/Ho_Chi_Minh timezone.
 * Avoids UTC date-shift issues when calling `.toISOString()`.
 */
export function getTodayVietnamDate(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/** Adds (or subtracts) calendar days to a `YYYY-MM-DD` ISO date string. */
export function addDaysIso(iso: string, deltaDays: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y ?? 2026, (m ?? 1) - 1, d ?? 1) + deltaDays * 86_400_000);
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

/** Formats `YYYY-MM-DD` as `DD/MM`. */
export function formatDdMm(iso: string): string {
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
}

/** Formats `YYYY-MM-DD` as `DD/MM/YYYY`. */
export function formatDdMmYyyy(iso: string): string {
  return `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
}

/** Formats an ISO timestamp using Vietnamese locale (`vi-VN`), returning `fallback` when empty. */
export function formatDateTimeVn(iso: string | null | undefined, fallback = '—'): string {
  if (!iso) return fallback;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString('vi-VN');
}

/** Formats an ISO timestamp as compact `DD/MM/YYYY, HH:mm` in `vi-VN`. */
export function formatShortDateTimeVn(iso: string | null | undefined, fallback = '—'): string {
  if (!iso) return fallback;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export interface DailyLeaveStats {
  totalApprovedRequests: number;
  fullDayEmployees: number;
  halfDayEmployees: number;
}

/**
 * Computes daily statistics from APPROVED leave requests active on a day.
 * Deduplicates by employeeId:
 * - An employee with FULL_DAY or both MORNING and AFTERNOON counts once as full-day.
 * - An employee with only MORNING or only AFTERNOON counts once as half-day.
 */
export function computeDailyLeaveStats(
  requests: LeaveRequest[],
  totalFromMeta?: number
): DailyLeaveStats {
  const approved = requests.filter((r) => r.status === 'APPROVED');
  const sessionsByEmployee = new Map<string, Set<LeaveRequest['session']>>();

  for (const req of approved) {
    let set = sessionsByEmployee.get(req.employeeId);
    if (!set) {
      set = new Set();
      sessionsByEmployee.set(req.employeeId, set);
    }
    set.add(req.session);
  }

  let fullDayEmployees = 0;
  let halfDayEmployees = 0;

  for (const sessions of sessionsByEmployee.values()) {
    if (
      sessions.has('FULL_DAY') ||
      (sessions.has('MORNING') && sessions.has('AFTERNOON'))
    ) {
      fullDayEmployees += 1;
    } else {
      halfDayEmployees += 1;
    }
  }

  return {
    totalApprovedRequests: totalFromMeta ?? approved.length,
    fullDayEmployees,
    halfDayEmployees,
  };
}
