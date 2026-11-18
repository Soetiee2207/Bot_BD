import type { Db } from '../database/connection.js';
import type { ZaloGroup } from '../domain/entities.js';

interface ZaloGroupRow {
  id: string;
  zalo_group_id: string;
  name: string;
  is_active: number;
  created_at: string;
  updated_at: string;
}

function map(row: ZaloGroupRow): ZaloGroup {
  return {
    id: row.id,
    zaloGroupId: row.zalo_group_id,
    name: row.name,
    isActive: row.is_active === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class ZaloGroupRepository {
  constructor(private readonly db: Db) {}

  insert(g: ZaloGroup): void {
    this.db
      .prepare(
        `INSERT INTO zalo_groups (id, zalo_group_id, name, is_active, created_at, updated_at)
         VALUES (@id, @zaloGroupId, @name, @isActive, @createdAt, @updatedAt)`,
      )
      .run({ ...g, isActive: g.isActive ? 1 : 0 });
  }

  update(g: ZaloGroup): void {
    this.db
      .prepare(
        `UPDATE zalo_groups
         SET name = @name, is_active = @isActive, updated_at = @updatedAt
         WHERE id = @id`,
      )
      .run({ ...g, isActive: g.isActive ? 1 : 0 });
  }

  findById(id: string): ZaloGroup | null {
    const row = this.db.prepare('SELECT * FROM zalo_groups WHERE id = ?').get(id) as
      | ZaloGroupRow
      | undefined;
    return row ? map(row) : null;
  }

  findByZaloGroupId(zaloGroupId: string): ZaloGroup | null {
    const row = this.db
      .prepare('SELECT * FROM zalo_groups WHERE zalo_group_id = ?')
      .get(zaloGroupId) as ZaloGroupRow | undefined;
    return row ? map(row) : null;
  }

  list(filter?: { isActive?: boolean; search?: string }): ZaloGroup[] {
    const where: string[] = [];
    const params: Record<string, unknown> = {};
    if (filter?.isActive !== undefined) {
      where.push('is_active = @isActive');
      params.isActive = filter.isActive ? 1 : 0;
    }
    if (filter?.search) {
      where.push("(name LIKE @like ESCAPE '\\' OR zalo_group_id LIKE @like ESCAPE '\\')");
      params.like = `%${filter.search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    }
    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const rows = this.db
      .prepare(`SELECT * FROM zalo_groups ${whereSql} ORDER BY created_at DESC`)
      .all(params) as ZaloGroupRow[];
    return rows.map(map);
  }
}
