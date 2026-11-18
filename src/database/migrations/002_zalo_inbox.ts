export const MIGRATION_002_SQL = `
-- =========================================================
-- 9. zalo_inbox_events (durable inbound Zalo event inbox)
-- =========================================================
CREATE TABLE zalo_inbox_events (
  id                TEXT PRIMARY KEY,
  source            TEXT NOT NULL CHECK (source IN ('WEBHOOK', 'POLLING')),
  event_name        TEXT NOT NULL,
  source_message_id TEXT,
  zalo_chat_id      TEXT,
  zalo_user_id      TEXT,
  payload_json      TEXT NOT NULL,
  status            TEXT NOT NULL
                    CHECK (status IN ('RECEIVED', 'PROCESSING', 'PROCESSED', 'FAILED', 'DEAD_LETTER')),
  attempts          INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts      INTEGER NOT NULL DEFAULT 5 CHECK (max_attempts >= 1),
  next_retry_at     TEXT,
  last_error        TEXT,
  processed_at      TEXT,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL
);

-- Deduplicate inbound Zalo events by message ID (covers webhook retries & polling).
CREATE UNIQUE INDEX uq_zalo_inbox_message_id
  ON zalo_inbox_events(source_message_id)
  WHERE source_message_id IS NOT NULL;

-- Fast lookup for worker polling ready/retryable/stale events.
CREATE INDEX idx_zalo_inbox_pending
  ON zalo_inbox_events(status, next_retry_at, created_at)
  WHERE status IN ('RECEIVED', 'FAILED', 'PROCESSING');
`;
