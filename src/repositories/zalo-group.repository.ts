import type { AsyncDb } from '../database/async-db.js';
import type { ZaloGroup, ZaloGroupType } from '../domain/entities.js';

interface ZaloGroupRow {
  id: string;
  zalo_group_id: string;
  name: string;
  bot_id: string | null;
  group_type: ZaloGroupType;
  is_active: number;
  created_at: string;
  updated_at: string;
}

function map(row: ZaloGroupRow): ZaloGroup {
  return {
    id: row.id,
    zaloGroupId: row.zalo_group_id,
    name: row.name,
    botId: row.bot_id ?? null,
    groupType: row.group_type ?? 'LEAVE',
    isActive: row.is_active === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class ZaloGroupRepository {
  constructor(private readonly db: AsyncDb) {}

  async insert(g: ZaloGroup): Promise<void> {
    await this.db.execute(
      `INSERT INTO zalo_groups (id, zalo_group_id, name, bot_id, group_type, is_active, created_at, updated_at)
       VALUES (@id, @zaloGroupId, @name, @botId, @groupType, @isActive, @createdAt, @updatedAt)`,
      {
        ...g,
        botId: g.botId ?? null,
        groupType: g.groupType ?? 'LEAVE',
        isActive: g.isActive ? 1 : 0,
      },
    );
  }

  async update(g: ZaloGroup): Promise<void> {
    await this.db.execute(
      `UPDATE zalo_groups
       SET name = @name, bot_id = @botId, group_type = @groupType, is_active = @isActive, updated_at = @updatedAt
       WHERE id = @id`,
      {
        ...g,
        botId: g.botId ?? null,
        groupType: g.groupType ?? 'LEAVE',
        isActive: g.isActive ? 1 : 0,
      },
    );
  }

  async backfillMissingBotId(botId: string): Promise<number> {
    const res = await this.db.execute('UPDATE zalo_groups SET bot_id = ? WHERE bot_id IS NULL', [
      botId,
    ]);
    return res.rowCount;
  }

  async findById(id: string): Promise<ZaloGroup | null> {
    const row = await this.db.queryOne<ZaloGroupRow>('SELECT * FROM zalo_groups WHERE id = ?', [
      id,
    ]);
    return row ? map(row) : null;
  }

  async deleteById(id: string): Promise<void> {
    await this.db.execute(
      'UPDATE leave_requests SET zalo_group_id = NULL WHERE zalo_group_id = ?',
      [id],
    );
    await this.db.execute('DELETE FROM zalo_groups WHERE id = ?', [id]);
  }

  async findByZaloGroupId(zaloGroupId: string): Promise<ZaloGroup | null> {
    const row = await this.db.queryOne<ZaloGroupRow>(
      'SELECT * FROM zalo_groups WHERE zalo_group_id = ?',
      [zaloGroupId],
    );
    return row ? map(row) : null;
  }

  async list(filter?: {
    isActive?: boolean;
    search?: string;
    botId?: string;
  }): Promise<ZaloGroup[]> {
    const where: string[] = [];
    const params: Record<string, unknown> = {};
    if (filter?.isActive !== undefined) {
      where.push('is_active = @isActive');
      params.isActive = filter.isActive ? 1 : 0;
    }
    if (filter?.botId) {
      where.push('bot_id = @botId');
      params.botId = filter.botId;
    }
    if (filter?.search) {
      where.push("(name ILIKE @like ESCAPE '\\' OR zalo_group_id ILIKE @like ESCAPE '\\')");
      params.like = `%${filter.search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    }
    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const rows = await this.db.query<ZaloGroupRow>(
      `SELECT * FROM zalo_groups ${whereSql} ORDER BY created_at DESC`,
      params,
    );
    return rows.map(map);
  }
}
