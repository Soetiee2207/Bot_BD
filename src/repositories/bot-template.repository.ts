import type { Db } from '../database/connection.js';
import type { BotMessageTemplate } from '../domain/entities.js';
import { newId } from '../shared/ids.js';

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

export class BotTemplateRepository {
  constructor(private readonly db: Db) {}

  listByBotId(botId: string): BotMessageTemplate[] {
    const rows = this.db
      .prepare('SELECT * FROM bot_message_templates WHERE bot_id = ? ORDER BY template_key ASC')
      .all(botId) as BotTemplateRow[];
    return rows.map(map);
  }

  findByBotAndKey(botId: string, templateKey: string): BotMessageTemplate | null {
    const row = this.db
      .prepare('SELECT * FROM bot_message_templates WHERE bot_id = ? AND template_key = ?')
      .get(botId, templateKey) as BotTemplateRow | undefined;
    return row ? map(row) : null;
  }

  upsert(botId: string, templateKey: string, content: string, updatedAt: string): BotMessageTemplate {
    const id = newId();
    this.db
      .prepare(
        `INSERT INTO bot_message_templates (id, bot_id, template_key, content, updated_at)
         VALUES (@id, @botId, @templateKey, @content, @updatedAt)
         ON CONFLICT(bot_id, template_key) DO UPDATE SET
           content = excluded.content,
           updated_at = excluded.updated_at`,
      )
      .run({ id, botId, templateKey, content, updatedAt });
    return this.findByBotAndKey(botId, templateKey)!;
  }

  deleteByBotAndKey(botId: string, templateKey: string): number {
    return this.db
      .prepare('DELETE FROM bot_message_templates WHERE bot_id = ? AND template_key = ?')
      .run(botId, templateKey).changes;
  }

  deleteAllByBotId(botId: string): number {
    return this.db.prepare('DELETE FROM bot_message_templates WHERE bot_id = ?').run(botId).changes;
  }
}
