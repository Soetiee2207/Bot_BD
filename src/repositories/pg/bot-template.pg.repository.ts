import type { PgDatabase } from '../../database/pg.js';
import type { BotMessageTemplate } from '../../domain/entities.js';
import { newId } from '../../shared/ids.js';

interface BotTemplateRow {
  id: string;
  bot_id: string;
  template_key: string;
  content: string;
  updated_at: string;
}

function map(row: BotTemplateRow): BotMessageTemplate {
  return {
    id: row.id,
    botId: row.bot_id,
    templateKey: row.template_key,
    content: row.content,
    updatedAt: row.updated_at,
  };
}

export class BotTemplatePgRepository {
  constructor(private readonly db: PgDatabase) {}

  async listByBotId(botId: string): Promise<BotMessageTemplate[]> {
    const rows = await this.db.query<BotTemplateRow>(
      'SELECT * FROM bot_message_templates WHERE bot_id = ? ORDER BY template_key ASC',
      [botId],
    );
    return rows.map(map);
  }

  async findByBotAndKey(botId: string, templateKey: string): Promise<BotMessageTemplate | null> {
    const row = await this.db.queryOne<BotTemplateRow>(
      'SELECT * FROM bot_message_templates WHERE bot_id = ? AND template_key = ?',
      [botId, templateKey],
    );
    return row ? map(row) : null;
  }

  async upsert(
    botId: string,
    templateKey: string,
    content: string,
    updatedAt: string,
  ): Promise<BotMessageTemplate> {
    const id = newId();
    await this.db.execute(
      `INSERT INTO bot_message_templates (id, bot_id, template_key, content, updated_at)
       VALUES (@id, @botId, @templateKey, @content, @updatedAt)
       ON CONFLICT(bot_id, template_key) DO UPDATE SET
         content = EXCLUDED.content,
         updated_at = EXCLUDED.updated_at`,
      { id, botId, templateKey, content, updatedAt },
    );
    return (await this.findByBotAndKey(botId, templateKey))!;
  }

  async deleteByBotAndKey(botId: string, templateKey: string): Promise<number> {
    const res = await this.db.execute(
      'DELETE FROM bot_message_templates WHERE bot_id = ? AND template_key = ?',
      [botId, templateKey],
    );
    return res.rowCount;
  }

  async deleteAllByBotId(botId: string): Promise<number> {
    const res = await this.db.execute('DELETE FROM bot_message_templates WHERE bot_id = ?', [
      botId,
    ]);
    return res.rowCount;
  }
}
