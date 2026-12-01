import { inImmediateTransaction, type Db } from '../database/connection.js';
import type {
  ZaloInboxEvent,
  ZaloInboxSource,
  ZaloInboxStatus,
} from '../domain/entities.js';
import { newId } from '../shared/ids.js';

interface ZaloInboxRow {
  id: string;
  bot_id: string | null;
  source: ZaloInboxSource;
  event_name: string;
  source_message_id: string | null;
  zalo_chat_id: string | null;
  zalo_user_id: string | null;
  payload_json: string;
  status: ZaloInboxStatus;
  attempts: number;
  max_attempts: number;
  next_retry_at: string | null;
  last_error: string | null;
  reply_sent: number;
  processed_at: string | null;
  created_at: string;
  updated_at: string;
}

function map(row: ZaloInboxRow): ZaloInboxEvent {
  return {
    id: row.id,
    botId: row.bot_id ?? null,
    source: row.source,
    eventName: row.event_name,
    sourceMessageId: row.source_message_id,
    zaloChatId: row.zalo_chat_id,
    zaloUserId: row.zalo_user_id,
    payloadJson: row.payload_json,
    status: row.status,
    attempts: row.attempts,
    maxAttempts: row.max_attempts,
    nextRetryAt: row.next_retry_at,
    lastError: row.last_error,
    replySent: row.reply_sent === 1,
    processedAt: row.processed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function sanitizeInboxPayload(payload: unknown, secrets: Array<string | null | undefined> = []): string {
  let json = JSON.stringify(payload ?? {});
  for (const secret of secrets) {
    if (secret && secret.length > 0) {
      json = json.split(secret).join('[REDACTED]');
    }
  }
  // Defense-in-depth: redact any bot{token} pattern if accidentally embedded
  json = json.replace(/bot\d+:[A-Za-z0-9_-]+/g, 'bot[REDACTED_TOKEN]');
  return json;
}

export interface EnqueueInboxInput {
  botId?: string | null;
  source: ZaloInboxSource;
  eventName: string;
  sourceMessageId: string | null;
  zaloChatId: string | null;
  zaloUserId: string | null;
  payload: unknown;
  maxAttempts: number;
  nowIso: string;
  secretsToRedact?: Array<string | null | undefined>;
}

export interface EnqueueInboxResult {
  inserted: boolean;
  event: ZaloInboxEvent;
}

export class ZaloInboxRepository {
  constructor(private readonly db: Db) {}

  enqueue(input: EnqueueInboxInput): EnqueueInboxResult {
    const payloadJson = sanitizeInboxPayload(input.payload, input.secretsToRedact);
    const normalizedMessageId = input.sourceMessageId?.trim() || null;
    const botId = input.botId?.trim() || null;
    return inImmediateTransaction(this.db, () => {
      if (normalizedMessageId) {
        const existing = this.db
          .prepare(
            "SELECT * FROM zalo_inbox_events WHERE COALESCE(bot_id, '') = COALESCE(?, '') AND source_message_id = ?",
          )
          .get(botId, normalizedMessageId) as ZaloInboxRow | undefined;
        if (existing) {
          return { inserted: false, event: map(existing) };
        }
      }

      const id = newId();
      this.db
        .prepare(
          `INSERT INTO zalo_inbox_events (
             id, bot_id, source, event_name, source_message_id, zalo_chat_id, zalo_user_id,
             payload_json, status, attempts, max_attempts, next_retry_at, last_error,
             reply_sent, processed_at, created_at, updated_at
           ) VALUES (
             @id, @botId, @source, @eventName, @sourceMessageId, @zaloChatId, @zaloUserId,
             @payloadJson, 'RECEIVED', 0, @maxAttempts, NULL, NULL,
             0, NULL, @nowIso, @nowIso
           )`,
        )
        .run({
          id,
          botId,
          source: input.source,
          eventName: input.eventName,
          sourceMessageId: normalizedMessageId,
          zaloChatId: input.zaloChatId,
          zaloUserId: input.zaloUserId,
          payloadJson,
          maxAttempts: input.maxAttempts,
          nowIso: input.nowIso,
        });

      const created = this.db
        .prepare('SELECT * FROM zalo_inbox_events WHERE id = ?')
        .get(id) as ZaloInboxRow;
      return { inserted: true, event: map(created) };
    });
  }

  /**
   * Safe restart recovery: any event left in PROCESSING when the process stopped
   * is moved back to FAILED (if attempts remain) or DEAD_LETTER (if exhausted).
   */
  recoverStaleOnStartup(nowIso: string): number {
    return inImmediateTransaction(this.db, () => {
      const r1 = this.db
        .prepare(
          `UPDATE zalo_inbox_events
           SET status = 'DEAD_LETTER',
               last_error = COALESCE(last_error, 'Process restarted after max attempts'),
               next_retry_at = NULL,
               updated_at = @nowIso
           WHERE status = 'PROCESSING' AND attempts >= max_attempts`,
        )
        .run({ nowIso });

      const r2 = this.db
        .prepare(
          `UPDATE zalo_inbox_events
           SET status = 'FAILED',
               last_error = COALESCE(last_error, 'Process restarted during processing'),
               next_retry_at = @nowIso,
               updated_at = @nowIso
           WHERE status = 'PROCESSING' AND attempts < max_attempts`,
        )
        .run({ nowIso });

      return r1.changes + r2.changes;
    });
  }

  claimNextReady(nowIso: string): ZaloInboxEvent | null {
    return inImmediateTransaction(this.db, () => {
      const row = this.db
        .prepare(
          `SELECT * FROM zalo_inbox_events
           WHERE status = 'RECEIVED'
              OR (status = 'FAILED' AND attempts < max_attempts AND (next_retry_at IS NULL OR next_retry_at <= @nowIso))
           ORDER BY created_at ASC, rowid ASC
           LIMIT 1`,
        )
        .get({ nowIso }) as ZaloInboxRow | undefined;

      if (!row) return null;

      this.db
        .prepare(
          `UPDATE zalo_inbox_events
           SET status = 'PROCESSING',
               attempts = attempts + 1,
               updated_at = @nowIso
           WHERE id = @id`,
        )
        .run({ id: row.id, nowIso });

      const claimed = this.db
        .prepare('SELECT * FROM zalo_inbox_events WHERE id = ?')
        .get(row.id) as ZaloInboxRow;
      return map(claimed);
    });
  }

  markReplySent(id: string, nowIso: string): void {
    this.db
      .prepare(
        `UPDATE zalo_inbox_events
         SET reply_sent = 1,
             updated_at = @nowIso
         WHERE id = @id`,
      )
      .run({ id, nowIso });
  }

  markProcessed(id: string, nowIso: string): void {
    this.db
      .prepare(
        `UPDATE zalo_inbox_events
         SET status = 'PROCESSED',
             processed_at = @nowIso,
             next_retry_at = NULL,
             last_error = NULL,
             updated_at = @nowIso
         WHERE id = @id`,
      )
      .run({ id, nowIso });
  }

  markFailed(
    id: string,
    errorMessage: string,
    nextRetryAt: string | null,
    deadLetter: boolean,
    nowIso: string,
  ): void {
    this.db
      .prepare(
        `UPDATE zalo_inbox_events
         SET status = @status,
             last_error = @errorMessage,
             next_retry_at = @nextRetryAt,
             updated_at = @nowIso
         WHERE id = @id`,
      )
      .run({
        id,
        status: deadLetter ? 'DEAD_LETTER' : 'FAILED',
        errorMessage: errorMessage.slice(0, 2000),
        nextRetryAt: deadLetter ? null : nextRetryAt,
        nowIso,
      });
  }

  findById(id: string): ZaloInboxEvent | null {
    const row = this.db.prepare('SELECT * FROM zalo_inbox_events WHERE id = ?').get(id) as
      | ZaloInboxRow
      | undefined;
    return row ? map(row) : null;
  }

  listAll(): ZaloInboxEvent[] {
    const rows = this.db
      .prepare('SELECT * FROM zalo_inbox_events ORDER BY created_at ASC, rowid ASC')
      .all() as ZaloInboxRow[];
    return rows.map(map);
  }
}
