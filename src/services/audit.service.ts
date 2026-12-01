import type { AuditActorType } from '../domain/entities.js';
import type { AuditLogRepository } from '../repositories/auth.repository.js';
import type { Clock } from '../shared/clock.js';
import { newId } from '../shared/ids.js';

/** Who performed an operation – passed from the HTTP layer (or bot/system). */
export interface ActorContext {
  actorType: AuditActorType;
  adminId: string | null;
  ipAddress: string | null;
}

export const SYSTEM_ACTOR: ActorContext = { actorType: 'SYSTEM', adminId: null, ipAddress: null };

export const AUDIT_ACTIONS = {
  AUTH_LOGIN_SUCCEEDED: 'AUTH_LOGIN_SUCCEEDED',
  AUTH_LOGIN_FAILED: 'AUTH_LOGIN_FAILED',
  AUTH_LOGOUT: 'AUTH_LOGOUT',
  ADMIN_CREATED: 'ADMIN_CREATED',
  ADMIN_PASSWORD_RESET: 'ADMIN_PASSWORD_RESET',
  ADMIN_PASSWORD_CHANGED: 'ADMIN_PASSWORD_CHANGED',
  ADMIN_USER_CREATED: 'ADMIN_USER_CREATED',
  ADMIN_USER_UPDATED: 'ADMIN_USER_UPDATED',
  ADMIN_USER_DELETED: 'ADMIN_USER_DELETED',
  EMPLOYEE_CREATED: 'EMPLOYEE_CREATED',
  EMPLOYEE_UPDATED: 'EMPLOYEE_UPDATED',
  EMPLOYEE_DELETED: 'EMPLOYEE_DELETED',
  LEAVE_BALANCE_CREATED: 'LEAVE_BALANCE_CREATED',
  LEAVE_BALANCE_LIMITS_UPDATED: 'LEAVE_BALANCE_LIMITS_UPDATED',
  LEAVE_BALANCE_TRANSACTION_POSTED: 'LEAVE_BALANCE_TRANSACTION_POSTED',
  LEAVE_REQUEST_CREATED: 'LEAVE_REQUEST_CREATED',
  LEAVE_REQUEST_UPDATED: 'LEAVE_REQUEST_UPDATED',
  LEAVE_REQUEST_DELETED: 'LEAVE_REQUEST_DELETED',
  LEAVE_WEEKLY_AUTO_APPROVED: 'LEAVE_WEEKLY_AUTO_APPROVED',
  LEAVE_WEEKLY_AUTO_REJECTED: 'LEAVE_WEEKLY_AUTO_REJECTED',
  LEAVE_REQUEST_APPROVED: 'LEAVE_REQUEST_APPROVED',
  LEAVE_REQUEST_REJECTED: 'LEAVE_REQUEST_REJECTED',
  LEAVE_REQUEST_AMENDED: 'LEAVE_REQUEST_AMENDED',
  LEAVE_REQUEST_CANCELLED: 'LEAVE_REQUEST_CANCELLED',
  ZALO_GROUP_CREATED: 'ZALO_GROUP_CREATED',
  ZALO_GROUP_UPDATED: 'ZALO_GROUP_UPDATED',
  ZALO_GROUP_DELETED: 'ZALO_GROUP_DELETED',
  ZALO_BOT_CREATED: 'ZALO_BOT_CREATED',
  ZALO_BOT_UPDATED: 'ZALO_BOT_UPDATED',
  ZALO_BOT_DELETED: 'ZALO_BOT_DELETED',
  BOT_TEMPLATE_UPDATED: 'BOT_TEMPLATE_UPDATED',
  GOOGLE_SHEETS_SYNC_SUCCEEDED: 'GOOGLE_SHEETS_SYNC_SUCCEEDED',
  GOOGLE_SHEETS_SYNC_FAILED: 'GOOGLE_SHEETS_SYNC_FAILED',
  WEEKLY_REPORT_GENERATED: 'WEEKLY_REPORT_GENERATED',
  WEEKLY_REPORT_FAILED: 'WEEKLY_REPORT_FAILED',
  WORK_SCHEDULE_TEMPLATE_UPLOADED: 'WORK_SCHEDULE_TEMPLATE_UPLOADED',
  WORK_SCHEDULE_WEEK_SYNCED: 'WORK_SCHEDULE_WEEK_SYNCED',
  OVERTIME_RECORDED: 'OVERTIME_RECORDED',
  OVERTIME_UPDATED: 'OVERTIME_UPDATED',
  OVERTIME_DELETED: 'OVERTIME_DELETED',
  COMP_HOURS_ADJUSTED: 'COMP_HOURS_ADJUSTED',
  WORK_REPORT_TEMPLATE_UPLOADED: 'WORK_REPORT_TEMPLATE_UPLOADED',
  WORK_REPORT_UPDATED: 'WORK_REPORT_UPDATED',
  WORK_PLAN_UPDATED: 'WORK_PLAN_UPDATED',
} as const;
export type AuditAction = (typeof AUDIT_ACTIONS)[keyof typeof AUDIT_ACTIONS];

export class AuditService {
  constructor(
    private readonly repo: AuditLogRepository,
    private readonly clock: Clock,
  ) {}

  /** Writes an audit entry. Call inside the business transaction for atomicity. */
  record(
    ctx: ActorContext,
    action: AuditAction,
    target: { type: string; id: string } | null,
    details?: unknown,
  ): void {
    this.repo.insert({
      id: newId(),
      actorType: ctx.actorType,
      adminId: ctx.adminId,
      action,
      targetType: target?.type ?? null,
      targetId: target?.id ?? null,
      details: details ?? null,
      ipAddress: ctx.ipAddress,
      createdAt: this.clock.now().toISOString(),
    });
  }

  list(filter: { action?: string; targetId?: string; limit?: number }) {
    return this.repo.list({ ...filter, limit: filter.limit ?? 100 });
  }
}
