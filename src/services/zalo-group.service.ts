import { inAsyncTransaction, type AsyncDb } from '../database/async-db.js';
import type { ZaloGroup } from '../domain/entities.js';
import type { ZaloBotRepository } from '../repositories/zalo-bot.repository.js';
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
    private readonly db: AsyncDb,
    private readonly groups: ZaloGroupRepository,
    private readonly audit: AuditService,
    private readonly clock: Clock,
    private readonly bots?: ZaloBotRepository,
  ) {}

  private async assertBotExists(botId: string | null | undefined): Promise<void> {
    if (!botId || !this.bots) return;
    if (!(await this.bots.findById(botId))) {
      throw new NotFoundError('Không tìm thấy Bot Zalo được gán cho nhóm.', 'ZALO_BOT_NOT_FOUND');
    }
  }

  async create(rawInput: unknown, ctx: ActorContext): Promise<ZaloGroup> {
    const input = parseOrThrow(zaloGroupCreateSchema, rawInput);
    return inAsyncTransaction(this.db, async () => {
      const existing = await this.groups.findByZaloGroupId(input.zaloGroupId);
      if (existing) {
        throw new ConflictError(
          `Nhóm Zalo ${input.zaloGroupId} đã được đăng ký trong hệ thống.`,
          'ZALO_GROUP_EXISTS',
        );
      }

      const botId = input.botId?.trim() || null;
      await this.assertBotExists(botId);

      const now = this.clock.now().toISOString();
      const group: ZaloGroup = {
        id: newId(),
        zaloGroupId: input.zaloGroupId,
        name: input.name,
        botId,
        groupType: input.groupType ?? 'LEAVE',
        isActive: input.isActive,
        createdAt: now,
        updatedAt: now,
      };
      await this.groups.insert(group);
      await this.audit.record(ctx, AUDIT_ACTIONS.ZALO_GROUP_CREATED, { type: 'zalo_group', id: group.id }, {
        zaloGroupId: group.zaloGroupId,
        name: group.name,
        botId: group.botId,
        groupType: group.groupType,
        isActive: group.isActive,
      });
      return group;
    });
  }

  async update(id: string, rawInput: unknown, ctx: ActorContext): Promise<ZaloGroup> {
    const input = parseOrThrow(zaloGroupUpdateSchema, rawInput);
    return inAsyncTransaction(this.db, async () => {
      const current = await this.groups.findById(id);
      if (!current) {
        throw new NotFoundError('Không tìm thấy nhóm Zalo.', 'ZALO_GROUP_NOT_FOUND');
      }

      const nextBotId = input.botId === undefined ? current.botId : input.botId?.trim() || null;
      await this.assertBotExists(nextBotId);

      const updated: ZaloGroup = {
        ...current,
        name: input.name ?? current.name,
        botId: nextBotId,
        groupType: input.groupType ?? current.groupType,
        isActive: input.isActive ?? current.isActive,
        updatedAt: this.clock.now().toISOString(),
      };
      await this.groups.update(updated);

      const changes: Record<string, { from: unknown; to: unknown }> = {};
      if (current.name !== updated.name) changes.name = { from: current.name, to: updated.name };
      if (current.botId !== updated.botId) changes.botId = { from: current.botId, to: updated.botId };
      if (current.groupType !== updated.groupType) {
        changes.groupType = { from: current.groupType, to: updated.groupType };
      }
      if (current.isActive !== updated.isActive) {
        changes.isActive = { from: current.isActive, to: updated.isActive };
      }

      await this.audit.record(
        ctx,
        AUDIT_ACTIONS.ZALO_GROUP_UPDATED,
        { type: 'zalo_group', id: updated.id },
        { changes },
      );
      return updated;
    });
  }

  async getById(id: string): Promise<ZaloGroup> {
    const g = await this.groups.findById(id);
    if (!g) {
      throw new NotFoundError('Không tìm thấy nhóm Zalo.', 'ZALO_GROUP_NOT_FOUND');
    }
    return g;
  }

  async delete(id: string, ctx: ActorContext): Promise<void> {
    await inAsyncTransaction(this.db, async () => {
      const current = await this.groups.findById(id);
      if (!current) {
        throw new NotFoundError('Không tìm thấy nhóm Zalo.', 'ZALO_GROUP_NOT_FOUND');
      }
      await this.groups.deleteById(id);
      await this.audit.record(
        ctx,
        AUDIT_ACTIONS.ZALO_GROUP_DELETED,
        { type: 'zalo_group', id },
        { zaloGroupId: current.zaloGroupId, name: current.name },
      );
    });
  }

  async list(rawQuery: unknown): Promise<ZaloGroup[]> {
    const q = parseOrThrow(zaloGroupListQuerySchema, rawQuery);
    return this.groups.list({
      isActive: q.isActive,
      botId: q.botId || undefined,
      search: q.search || undefined,
    });
  }

  /** Resolves an active, registered Zalo group by external Zalo chat.id. */
  async findActiveByZaloGroupId(zaloGroupId: string): Promise<ZaloGroup | null> {
    const g = await this.groups.findByZaloGroupId(zaloGroupId);
    if (!g || !g.isActive) return null;
    return g;
  }

  /**
   * Auto-registers an unseen Zalo group as active when the bot is called in it.
   * Respects explicit deactivation: if the group already exists with isActive=false,
   * returns null so it stays disabled.
   */
  async ensureAutoRegistered(
    zaloGroupId: string,
    ctx: ActorContext,
    botId?: string | null,
  ): Promise<{ group: ZaloGroup; created: boolean } | null> {
    return inAsyncTransaction(this.db, async () => {
      const existing = await this.groups.findByZaloGroupId(zaloGroupId);
      if (existing) {
        return existing.isActive ? { group: existing, created: false } : null;
      }

      const now = this.clock.now().toISOString();
      const group: ZaloGroup = {
        id: newId(),
        zaloGroupId,
        name: `Nhóm Zalo (${zaloGroupId})`,
        botId: botId ?? null,
        groupType: 'LEAVE',
        isActive: true,
        createdAt: now,
        updatedAt: now,
      };
      await this.groups.insert(group);
      await this.audit.record(
        ctx,
        AUDIT_ACTIONS.ZALO_GROUP_CREATED,
        { type: 'zalo_group', id: group.id },
        {
          zaloGroupId: group.zaloGroupId,
          name: group.name,
          isActive: group.isActive,
          autoRegistered: true,
        },
      );
      return { group, created: true };
    });
  }
}
