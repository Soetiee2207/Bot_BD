/**
 * Migration 031 – Bidirectional HRM_System sync foundation & unified HRM locks:
 * - Extend work_schedule_week_locks with HRM-compatible `status` ('LOCKED' | 'UNLOCKED')
 * - Create overtime_period_locks
 * - Create sync_outbox_events & sync_inbox_events
 * - Add external_sync_id (+ partial unique index) to leave_requests and overtime_records
 */
export const MIGRATION_031_SQL = `
-- 1. Extend work_schedule_week_locks with explicit HRM status ('LOCKED' | 'UNLOCKED')
ALTER TABLE work_schedule_week_locks
  ADD COLUMN status TEXT CHECK (status IS NULL OR status IN ('LOCKED', 'UNLOCKED'));

UPDATE work_schedule_week_locks
SET status = CASE WHEN is_locked = 1 THEN 'LOCKED' ELSE 'UNLOCKED' END
WHERE status IS NULL;

-- 2. overtime_period_locks (mirrors HRM_System OvertimePeriodLock, scoped by department)
CREATE TABLE IF NOT EXISTS overtime_period_locks (
  id          TEXT PRIMARY KEY,
  department  TEXT NOT NULL CHECK (length(trim(department)) > 0),
  year        INTEGER NOT NULL CHECK (year >= 2000 AND year <= 2100),
  month       INTEGER NOT NULL CHECK (month >= 1 AND month <= 12),
  is_locked   INTEGER NOT NULL DEFAULT 1 CHECK (is_locked IN (0, 1)),
  note        TEXT,
  updated_by  TEXT REFERENCES admin_users(id) ON DELETE SET NULL,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  UNIQUE(department, year, month)
);

CREATE INDEX IF NOT EXISTS idx_overtime_period_locks_dept_ym
  ON overtime_period_locks(department, year, month);

-- 3. sync_outbox_events (outbound queue with exponential backoff)
CREATE TABLE IF NOT EXISTS sync_outbox_events (
  id            TEXT PRIMARY KEY,
  event_id      TEXT NOT NULL UNIQUE,
  topic         TEXT NOT NULL CHECK (topic IN (
    'LOCKS', 'WORK_SCHEDULE', 'TIMESHEET', 'OVERTIME', 'LEAVE_REQUEST', 'LEAVE_CONFIG'
  )),
  payload_json  TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN (
    'PENDING', 'PROCESSING', 'SENT', 'FAILED', 'DEAD_LETTER'
  )),
  attempts      INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_retry_at TEXT,
  last_error    TEXT,
  created_at    TEXT NOT NULL,
  processed_at  TEXT
);

CREATE INDEX IF NOT EXISTS idx_sync_outbox_status_retry
  ON sync_outbox_events(status, next_retry_at);

-- 4. sync_inbox_events (idempotency guard against duplicate deliveries & sync loops)
CREATE TABLE IF NOT EXISTS sync_inbox_events (
  event_id    TEXT PRIMARY KEY,
  origin      TEXT NOT NULL CHECK (origin IN ('BOT_BAODUONG', 'HRM_SYSTEM')),
  topic       TEXT NOT NULL CHECK (topic IN (
    'LOCKS', 'WORK_SCHEDULE', 'TIMESHEET', 'OVERTIME', 'LEAVE_REQUEST', 'LEAVE_CONFIG'
  )),
  received_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sync_inbox_received_at
  ON sync_inbox_events(received_at DESC);

-- 5. external_sync_id mapping keys on leave_requests & overtime_records
ALTER TABLE leave_requests ADD COLUMN external_sync_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS uq_leave_requests_external_sync_id
  ON leave_requests(external_sync_id)
  WHERE external_sync_id IS NOT NULL;

ALTER TABLE overtime_records ADD COLUMN external_sync_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS uq_overtime_records_external_sync_id
  ON overtime_records(external_sync_id)
  WHERE external_sync_id IS NOT NULL;
`;
