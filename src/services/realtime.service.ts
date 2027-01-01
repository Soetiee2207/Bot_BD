import type { AuditAction } from './audit.service.js';

export const REALTIME_TOPICS = [
  'leave_requests',
  'work_schedules',
  'timesheets',
  'overtime',
  'work_reports',
  'employees',
  'leave_ledger',
  'shift_rules',
  'zalo',
  'admin_users',
  'reports',
] as const;

export type RealtimeTopic = (typeof REALTIME_TOPICS)[number];

export interface RealtimeSnapshot {
  versions: Record<RealtimeTopic, number>;
  updatedAt: string;
}

/**
 * Maps every domain audit action to the realtime module topics that should refresh.
 */
export function topicsForAuditAction(action: AuditAction): readonly RealtimeTopic[] {
  if (action.startsWith('LEAVE_REQUEST_') || action.startsWith('LEAVE_WEEKLY_')) {
    return ['leave_requests', 'work_schedules', 'timesheets', 'leave_ledger', 'work_reports', 'employees'];
  }
  if (action.startsWith('LEAVE_BALANCE_') || action.startsWith('LEAVE_LEDGER_')) {
    return ['leave_ledger', 'employees'];
  }
  if (action.startsWith('WORK_SCHEDULE_')) {
    return ['work_schedules', 'timesheets', 'leave_ledger'];
  }
  if (action.startsWith('TIMESHEET_')) {
    return ['timesheets'];
  }
  if (action.startsWith('OVERTIME_') || action.startsWith('COMP_HOURS_')) {
    return ['overtime', 'work_schedules', 'timesheets', 'employees'];
  }
  if (action.startsWith('WORK_REPORT_') || action.startsWith('WORK_PLAN_') || action.startsWith('WEEKLY_MAINTENANCE_')) {
    return ['work_reports'];
  }
  if (action.startsWith('EMPLOYEE_')) {
    return ['employees', 'work_schedules', 'timesheets', 'leave_ledger'];
  }
  if (action.startsWith('SHIFT_')) {
    return ['shift_rules', 'work_schedules', 'timesheets', 'leave_ledger'];
  }
  if (action.startsWith('ZALO_') || action.startsWith('BOT_TEMPLATE_')) {
    return ['zalo'];
  }
  if (action.startsWith('ADMIN_USER_') || action.startsWith('ADMIN_PASSWORD_')) {
    return ['admin_users'];
  }
  if (action.startsWith('BACKUP_') || action.startsWith('RETENTION_')) {
    return ['reports'];
  }
  if (action.startsWith('WEEKLY_REPORT_')) {
    return ['work_reports', 'leave_requests', 'reports'];
  }
  return [];
}

export type RealtimeListener = (snapshot: RealtimeSnapshot, changedTopics: readonly RealtimeTopic[]) => void;

/**
 * Lightweight in-memory monotonic version bus per module.
 * Supports both instant SSE push (`/api/realtime/stream`) and zero-DB polling
 * fallback (`/api/realtime/version`) behind Vercel/Render proxies.
 */
export class RealtimeBus {
  private readonly versions: Record<RealtimeTopic, number> = {
    leave_requests: 1,
    work_schedules: 1,
    timesheets: 1,
    overtime: 1,
    work_reports: 1,
    employees: 1,
    leave_ledger: 1,
    shift_rules: 1,
    zalo: 1,
    admin_users: 1,
    reports: 1,
  };
  private updatedAt = new Date().toISOString();
  private readonly listeners = new Set<RealtimeListener>();

  subscribe(listener: RealtimeListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  publish(topics: RealtimeTopic | readonly RealtimeTopic[]): void {
    const list: readonly RealtimeTopic[] = Array.isArray(topics) ? topics : [topics as RealtimeTopic];
    if (list.length === 0) return;
    for (const topic of list) {
      this.versions[topic] = (this.versions[topic] ?? 0) + 1;
    }
    this.updatedAt = new Date().toISOString();
    if (this.listeners.size > 0) {
      const snapshot = this.getSnapshot();
      for (const listener of this.listeners) {
        try {
          listener(snapshot, list);
        } catch {
          // Isolate listener errors so other subscribers still receive updates
        }
      }
    }
  }

  getSnapshot(): RealtimeSnapshot {
    return {
      versions: { ...this.versions },
      updatedAt: this.updatedAt,
    };
  }
}
