import type { Db } from '../database/connection.js';
import type { ZaloBot, ZaloBotMode, ZaloBotScope } from '../domain/entities.js';

interface ZaloBotRow {
  id: string;
  code: string;
  name: string;
  department: string;
  bot_name: string | null;
  mode: ZaloBotMode;
  bot_scope: ZaloBotScope;
  is_active: number;
  is_default: number;
  bot_token_enc: string;
  webhook_secret_enc: string | null;
  auto_register_groups: number;
  restrict_to_department: number;
  sender_title: string;
  footer_text: string;
  created_at: string;
  updated_at: string;
}

function map(row: ZaloBotRow): ZaloBot {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    department: row.department,
    botName: row.bot_name,
    mode: row.mode,
    botScope: row.bot_scope ?? 'BOTH',
    isActive: row.is_active === 1,
    isDefault: row.is_default === 1,
    botTokenEnc: row.bot_token_enc,
    webhookSecretEnc: row.webhook_secret_enc,
    autoRegisterGroups: row.auto_register_groups === 1,
    restrictToDepartment: row.restrict_to_department === 1,
    senderTitle: row.sender_title,
    footerText: row.footer_text,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class ZaloBotRepository {
  constructor(private readonly db: Db) {}

  count(): number {
    return (this.db.prepare('SELECT COUNT(*) AS c FROM zalo_bots').get() as { c: number }).c;
  }

  insert(b: ZaloBot): void {
    this.db
      .prepare(
        `INSERT INTO zalo_bots (
           id, code, name, department, bot_name, mode, bot_scope, is_active, is_default,
           bot_token_enc, webhook_secret_enc, auto_register_groups, restrict_to_department,
           sender_title, footer_text, created_at, updated_at
         ) VALUES (
           @id, @code, @name, @department, @botName, @mode, @botScope, @isActive, @isDefault,
           @botTokenEnc, @webhookSecretEnc, @autoRegisterGroups, @restrictToDepartment,
           @senderTitle, @footerText, @createdAt, @updatedAt
         )`,
      )
      .run({
        ...b,
        botScope: b.botScope ?? 'BOTH',
        isActive: b.isActive ? 1 : 0,
        isDefault: b.isDefault ? 1 : 0,
        autoRegisterGroups: b.autoRegisterGroups ? 1 : 0,
        restrictToDepartment: b.restrictToDepartment ? 1 : 0,
      });
  }

  update(b: ZaloBot): void {
    this.db
      .prepare(
        `UPDATE zalo_bots
         SET code = @code,
             name = @name,
             department = @department,
             bot_name = @botName,
             mode = @mode,
             bot_scope = @botScope,
             is_active = @isActive,
             is_default = @isDefault,
             bot_token_enc = @botTokenEnc,
             webhook_secret_enc = @webhookSecretEnc,
             auto_register_groups = @autoRegisterGroups,
             restrict_to_department = @restrictToDepartment,
             sender_title = @senderTitle,
             footer_text = @footerText,
             updated_at = @updatedAt
         WHERE id = @id`,
      )
      .run({
        ...b,
        botScope: b.botScope ?? 'BOTH',
        isActive: b.isActive ? 1 : 0,
        isDefault: b.isDefault ? 1 : 0,
        autoRegisterGroups: b.autoRegisterGroups ? 1 : 0,
        restrictToDepartment: b.restrictToDepartment ? 1 : 0,
      });
  }

  delete(id: string): void {
    this.db.prepare('DELETE FROM zalo_bots WHERE id = ?').run(id);
  }

  findById(id: string): ZaloBot | null {
    const row = this.db.prepare('SELECT * FROM zalo_bots WHERE id = ?').get(id) as
      | ZaloBotRow
      | undefined;
    return row ? map(row) : null;
  }

  findByCode(code: string): ZaloBot | null {
    const row = this.db
      .prepare('SELECT * FROM zalo_bots WHERE code = ? COLLATE NOCASE')
      .get(code) as ZaloBotRow | undefined;
    return row ? map(row) : null;
  }

  findDefault(): ZaloBot | null {
    const row = this.db
      .prepare(
        `SELECT * FROM zalo_bots
         ORDER BY is_default DESC, is_active DESC, created_at ASC
         LIMIT 1`,
      )
      .get() as ZaloBotRow | undefined;
    return row ? map(row) : null;
  }

  findActiveByDepartment(department: string): ZaloBot | null {
    const normalized = department.trim().replace(/\s+/g, ' ').toLowerCase();
    const row = this.db
      .prepare(
        `SELECT * FROM zalo_bots
         WHERE is_active = 1
           AND lower(trim(department)) = ?
         ORDER BY is_default DESC, created_at ASC
         LIMIT 1`,
      )
      .get(normalized) as ZaloBotRow | undefined;
    return row ? map(row) : null;
  }

  list(filter?: { isActive?: boolean; mode?: ZaloBotMode; department?: string }): ZaloBot[] {
    const where: string[] = [];
    const params: Record<string, unknown> = {};
    if (filter?.isActive !== undefined) {
      where.push('is_active = @isActive');
      params.isActive = filter.isActive ? 1 : 0;
    }
    if (filter?.mode !== undefined) {
      where.push('mode = @mode');
      params.mode = filter.mode;
    }
    if (filter?.department) {
      where.push('lower(trim(department)) = @department');
      params.department = filter.department.trim().replace(/\s+/g, ' ').toLowerCase();
    }
    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const rows = this.db
      .prepare(`SELECT * FROM zalo_bots ${whereSql} ORDER BY is_default DESC, created_at ASC`)
      .all(params) as ZaloBotRow[];
    return rows.map(map);
  }

  countGroupsByBotId(botId: string): number {
    return (
      this.db
        .prepare('SELECT COUNT(*) AS c FROM zalo_groups WHERE bot_id = ?')
        .get(botId) as { c: number }
    ).c;
  }
}
