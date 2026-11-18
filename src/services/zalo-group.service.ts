import { inImmediateTransaction, type Db } from '../database/connection.js';
import type { ZaloGroup } from '../domain/entities.js';
import type { ZaloGroupRepository } from '../repositories/zalo-group.repository.js';
import type { Clock } from '../shared/clock.js';
import { ConflictError, NotFoundError } from '../shared/errors.js';
import { newId } from '../shared/ids.js';
import { parseOrThrow } from '../validators/common.js';
import {
  zaloGroupCreateSchema,
  zaloGroupListQuerySchema,
  zaloGroupUpdateSchema,
} from '../validators/zalo-group.validators.js';
import { AUDIT_ACTIONS, type ActorContext, type AuditService } from './audit.service.js';

export class ZaloGroupService {
  constructor(
    private readonly db: Db,
    private readonly groups: ZaloGroupRepository,
    private readonly audit: AuditService,
    private readonly clock: Clock,
  ) {}

  create(rawInput: unknown, ctx: ActorContext): ZaloGroup {
    const input = parseOrThrow(zaloGroupCreateSchema, rawInput);
    return inImmediateTransaction(this.db, () => {
      const existing = this.groups.findByZaloGroupId(input.zaloGroupId);
      if (existing) {
        throw new ConflictError(
          `Nhóm Zalo ${input.zaloGroupId} đã được đăng ký trong hệ thống.`,
          'ZALO_GROUP_EXISTS',
        );
      }

      const now = this.clock.now().toISOString();
      const group: ZaloGroup = {
        id: newId(),
        zaloGroupId: input.zaloGroupId,
        name: input.name,
        isActive: input.isActive,
        createdAt: now,
        updatedAt: now,
      };
      this.groups.insert(group);
      this.audit.record(ctx, AUDIT_ACTIONS.ZALO_GROUP_CREATED, { type: 'zalo_group', id: group.id }, {
        zaloGroupId: group.zaloGroupId,
        name: group.name,
        isActive: group.isActive,
      });
      return group;
    });
  }

  update(id: string, rawInput: unknown, ctx: ActorContext): ZaloGroup {
    const input = parseOrThrow(zaloGroupUpdateSchema, rawInput);
    return inImmediateTransaction(this.db, () => {
      const current = this.groups.findById(id);
      if (!current) {
        throw new NotFoundError('Không tìm thấy nhóm Zalo.', 'ZALO_GROUP_NOT_FOUND');
      }

      const updated: ZaloGroup = {
        ...current,
        name: input.name ?? current.name,
        isActive: input.isActive ?? current.isActive,
        updatedAt: this.clock.now().toISOString(),
      };
      this.groups.update(updated);

      const changes: Record<string, { from: unknown; to: unknown }> = {};
      if (current.name !== updated.name) changes.name = { from: current.name, to: updated.name };
      if (current.isActive !== updated.isActive) {
        changes.isActive = { from: current.isActive, to: updated.isActive };
      }

      this.audit.record(
        ctx,
        AUDIT_ACTIONS.ZALO_GROUP_UPDATED,
        { type: 'zalo_group', id: updated.id },
        { changes },
      );
      return updated;
    });
  }

  getById(id: string): ZaloGroup {
    const g = this.groups.findById(id);
    if (!g) {
      throw new NotFoundError('Không tìm thấy nhóm Zalo.', 'ZALO_GROUP_NOT_FOUND');
    }
    return g;
  }

  list(rawQuery: unknown): ZaloGroup[] {
    const q = parseOrThrow(zaloGroupListQuerySchema, rawQuery);
    return this.groups.list({
      isActive: q.isActive,
      search: q.search || undefined,
    });
  }

  /** Resolves an active, registered Zalo group by external Zalo chat.id. */
  findActiveByZaloGroupId(zaloGroupId: string): ZaloGroup | null {
    const g = this.groups.findByZaloGroupId(zaloGroupId);
    if (!g || !g.isActive) return null;
    return g;
  }
}
