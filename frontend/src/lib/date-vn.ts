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
