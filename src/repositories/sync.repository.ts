import type { AsyncDb } from '../database/async-db.js';
import type {
  SyncInboxEvent,
  SyncOrigin,
  SyncOutboxEvent,
  SyncOutboxStatus,
  SyncTopic,
} from '../domain/entities.js';
import { newId } from '../shared/ids.js';

interface OutboxRow {
  id: string;
  event_id: string;
  topic: SyncTopic;
  payload_json: string;
  status: SyncOutboxStatus;
  attempts: number;
  next_retry_at: string | null;
  last_error: string | null;
  created_at: string;
  processed_at: string | null;
}

interface InboxRow {
  event_id: string;
  origin: SyncOrigin;
  topic: SyncTopic;
  received_at: string;
}

function mapOutbox(r: OutboxRow): SyncOutboxEvent {
  return {
    id: r.id,
    eventId: r.event_id,
    topic: r.topic,
    payloadJson: r.payload_json,
    status: r.status,
    attempts: Number(r.attempts),
    nextRetryAt: r.next_retry_at ?? null,
    lastError: r.last_error ?? null,
    createdAt: r.created_at,
    processedAt: r.processed_at ?? null,
  };
}

function mapInbox(r: InboxRow): SyncInboxEvent {
  return {
    eventId: r.event_id,
    origin: r.origin,
    topic: r.topic,
    receivedAt: r.received_at,
  };
}

export class SyncRepository {
  constructor(private readonly db: AsyncDb) {}

  /**
   * Idempotency guard for inbound sync deliveries.
   * Returns `true` if this `eventId` is newly recorded, or `false` if already processed.
   */
  async tryRecordInboxEvent(params: {
    eventId: string;
    origin: SyncOrigin;
    topic: SyncTopic;
    receivedAt: string;
  }): Promise<boolean> {
    const res = await this.db.execute(
      `INSERT INTO sync_inbox_events (event_id, origin, topic, received_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT (event_id) DO NOTHING`,
      [params.eventId, params.origin, params.topic, params.receivedAt],
    );
    return res.rowCount === 1;
  }

  async findInboxEvent(eventId: string): Promise<SyncInboxEvent | null> {
    const row = await this.db.queryOne<InboxRow>(
      `SELECT * FROM sync_inbox_events WHERE event_id = ? LIMIT 1`,
      [eventId],
    );
    return row ? mapInbox(row) : null;
  }

  async enqueueOutboxEvent(params: {
    eventId?: string;
    topic: SyncTopic;
    payload: unknown;
    createdAt: string;
  }): Promise<SyncOutboxEvent> {
    const event: SyncOutboxEvent = {
      id: newId(),
      eventId: params.eventId ?? newId(),
      topic: params.topic,
      payloadJson: JSON.stringify(params.payload),
      status: 'PENDING',
      attempts: 0,
      nextRetryAt: null,
      lastError: null,
      createdAt: params.createdAt,
      processedAt: null,
    };
    await this.db.execute(
      `INSERT INTO sync_outbox_events (
         id, event_id, topic, payload_json, status, attempts, next_retry_at, last_error, created_at, processed_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        event.id,
        event.eventId,
        event.topic,
        event.payloadJson,
        event.status,
        event.attempts,
        event.nextRetryAt,
        event.lastError,
        event.createdAt,
        event.processedAt,
      ],
    );
    return event;
  }

  async listReadyOutboxEvents(nowIso: string, limit = 50): Promise<SyncOutboxEvent[]> {
    const rows = await this.db.query<OutboxRow>(
      `SELECT * FROM sync_outbox_events
       WHERE status IN ('PENDING', 'FAILED')
         AND (next_retry_at IS NULL OR next_retry_at <= ?)
       ORDER BY created_at ASC
       LIMIT ?`,
      [nowIso, limit],
    );
    return rows.map(mapOutbox);
  }

  async markOutboxProcessing(id: string): Promise<boolean> {
    const res = await this.db.execute(
      `UPDATE sync_outbox_events
       SET status = 'PROCESSING', attempts = attempts + 1
       WHERE id = ? AND status IN ('PENDING', 'FAILED')`,
      [id],
    );
    return res.rowCount === 1;
  }

  async markOutboxSent(id: string, processedAt: string): Promise<void> {
    await this.db.execute(
      `UPDATE sync_outbox_events
       SET status = 'SENT', processed_at = ?, next_retry_at = NULL, last_error = NULL
       WHERE id = ?`,
      [processedAt, id],
    );
  }

  async markOutboxFailed(params: {
    id: string;
    lastError: string;
    nextRetryAt: string | null;
    deadLetter: boolean;
  }): Promise<void> {
    await this.db.execute(
      `UPDATE sync_outbox_events
       SET status = ?, next_retry_at = ?, last_error = ?
       WHERE id = ?`,
      [
        params.deadLetter ? 'DEAD_LETTER' : 'FAILED',
        params.deadLetter ? null : params.nextRetryAt,
        params.lastError.slice(0, 1000),
        params.id,
      ],
    );
  }

  async getOutboxStats(): Promise<Record<SyncOutboxStatus, number>> {
    const rows = await this.db.query<{ status: SyncOutboxStatus; cnt: string }>(
      `SELECT status, COUNT(*)::text AS cnt FROM sync_outbox_events GROUP BY status`,
    );
    const stats: Record<SyncOutboxStatus, number> = {
      PENDING: 0,
      PROCESSING: 0,
      SENT: 0,
      FAILED: 0,
      DEAD_LETTER: 0,
    };
    for (const r of rows) {
      if (r.status in stats) {
        stats[r.status] = Number(r.cnt);
      }
    }
    return stats;
  }
}
