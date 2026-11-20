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
  EMPLOYEE_CREATED: 'EMPLOYEE_CREATED',
  EMPLOYEE_UPDATED: 'EMPLOYEE_UPDATED',
  LEAVE_BALANCE_CREATED: 'LEAVE_BALANCE_CREATED',
  LEAVE_BALANCE_LIMITS_UPDATED: 'LEAVE_BALANCE_LIMITS_UPDATED',
  LEAVE_BALANCE_TRANSACTION_POSTED: 'LEAVE_BALANCE_TRANSACTION_POSTED',
  LEAVE_REQUEST_CREATED: 'LEAVE_REQUEST_CREATED',
  LEAVE_WEEKLY_AUTO_APPROVED: 'LEAVE_WEEKLY_AUTO_APPROVED',
  LEAVE_WEEKLY_AUTO_REJECTED: 'LEAVE_WEEKLY_AUTO_REJECTED',
  LEAVE_REQUEST_APPROVED: 'LEAVE_REQUEST_APPROVED',
  LEAVE_REQUEST_REJECTED: 'LEAVE_REQUEST_REJECTED',
  LEAVE_REQUEST_AMENDED: 'LEAVE_REQUEST_AMENDED',
  LEAVE_REQUEST_CANCELLED: 'LEAVE_REQUEST_CANCELLED',
  ZALO_GROUP_CREATED: 'ZALO_GROUP_CREATED',
  ZALO_GROUP_UPDATED: 'ZALO_GROUP_UPDATED',
  GOOGLE_SHEETS_SYNC_SUCCEEDED: 'GOOGLE_SHEETS_SYNC_SUCCEEDED',
  GOOGLE_SHEETS_SYNC_FAILED: 'GOOGLE_SHEETS_SYNC_FAILED',
  WEEKLY_REPORT_GENERATED: 'WEEKLY_REPORT_GENERATED',
  WEEKLY_REPORT_FAILED: 'WEEKLY_REPORT_FAILED',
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
