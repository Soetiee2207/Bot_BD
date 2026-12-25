import type { AsyncDb } from '../database/async-db.js';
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
  constructor(private readonly db: AsyncDb) {}

  async count(): Promise<number> {
    const row = await this.db.queryOne<{ c: string }>('SELECT COUNT(*)::text AS c FROM zalo_bots');
    return Number(row?.c ?? 0);
  }

  async insert(b: ZaloBot): Promise<void> {
    await this.db.execute(
      `INSERT INTO zalo_bots (
         id, code, name, department, bot_name, mode, bot_scope, is_active, is_default,
         bot_token_enc, webhook_secret_enc, auto_register_groups, restrict_to_department,
         sender_title, footer_text, created_at, updated_at
       ) VALUES (
         @id, @code, @name, @department, @botName, @mode, @botScope, @isActive, @isDefault,
         @botTokenEnc, @webhookSecretEnc, @autoRegisterGroups, @restrictToDepartment,
         @senderTitle, @footerText, @createdAt, @updatedAt
       )`,
      {
        ...b,
        botScope: b.botScope ?? 'BOTH',
        isActive: b.isActive ? 1 : 0,
        isDefault: b.isDefault ? 1 : 0,
        autoRegisterGroups: b.autoRegisterGroups ? 1 : 0,
        restrictToDepartment: b.restrictToDepartment ? 1 : 0,
      },
    );
  }

  async update(b: ZaloBot): Promise<void> {
    await this.db.execute(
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
      {
        ...b,
        botScope: b.botScope ?? 'BOTH',
        isActive: b.isActive ? 1 : 0,
        isDefault: b.isDefault ? 1 : 0,
        autoRegisterGroups: b.autoRegisterGroups ? 1 : 0,
        restrictToDepartment: b.restrictToDepartment ? 1 : 0,
      },
    );
  }

  async delete(id: string): Promise<void> {
    await this.db.execute('DELETE FROM zalo_bots WHERE id = ?', [id]);
  }

  async findById(id: string): Promise<ZaloBot | null> {
    const row = await this.db.queryOne<ZaloBotRow>('SELECT * FROM zalo_bots WHERE id = ?', [id]);
    return row ? map(row) : null;
  }

  async findByCode(code: string): Promise<ZaloBot | null> {
    const row = await this.db.queryOne<ZaloBotRow>(
      'SELECT * FROM zalo_bots WHERE lower(code::text) = lower(?)',
      [code],
    );
    return row ? map(row) : null;
  }

  async findDefault(): Promise<ZaloBot | null> {
    const row = await this.db.queryOne<ZaloBotRow>(
      `SELECT * FROM zalo_bots
       ORDER BY is_default DESC, is_active DESC, created_at ASC
       LIMIT 1`,
    );
    return row ? map(row) : null;
  }

  async findActiveByDepartment(department: string): Promise<ZaloBot | null> {
    const normalized = department.trim().replace(/\s+/g, ' ').toLowerCase();
    const row = await this.db.queryOne<ZaloBotRow>(
      `SELECT * FROM zalo_bots
       WHERE is_active = 1
         AND lower(trim(department)) = ?
       ORDER BY is_default DESC, created_at ASC
       LIMIT 1`,
      [normalized],
    );
    return row ? map(row) : null;
  }

  async list(filter?: {
    isActive?: boolean;
    mode?: ZaloBotMode;
    department?: string;
  }): Promise<ZaloBot[]> {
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
    const rows = await this.db.query<ZaloBotRow>(
      `SELECT * FROM zalo_bots ${whereSql} ORDER BY is_default DESC, created_at ASC`,
      params,
    );
    return rows.map(map);
  }

  async countGroupsByBotId(botId: string): Promise<number> {
    const row = await this.db.queryOne<{ c: string }>(
      'SELECT COUNT(*)::text AS c FROM zalo_groups WHERE bot_id = ?',
      [botId],
    );
    return Number(row?.c ?? 0);
  }
}
