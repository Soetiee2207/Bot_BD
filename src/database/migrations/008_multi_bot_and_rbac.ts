/**
 * Migration 008 – Multi-Bot Zalo management & Role-Based Admin access (RBAC).
 *
 * - Drops the legacy single-admin trigger and adds `role`, `department`, `is_active`
 *   to `admin_users` with a DB-level constraint requiring `department` for
 *   `DEPARTMENT_MANAGER`.
 * - Adds `zalo_bots` and `bot_message_templates` tables.
 * - Associates `zalo_groups`, `zalo_inbox_events`, and `leave_requests` with a bot.
 * - Scopes inbound Zalo message deduplication to `(COALESCE(bot_id, ''), source_message_id)`.
 */
export const MIGRATION_008_SQL = `
-- =========================================================
-- 1. Expand admin_users for SUPER_ADMIN & DEPARTMENT_MANAGER
-- =========================================================
DROP TRIGGER IF EXISTS trg_admin_users_single;

ALTER TABLE admin_users ADD COLUMN role TEXT NOT NULL DEFAULT 'SUPER_ADMIN'
  CHECK (role IN ('SUPER_ADMIN', 'DEPARTMENT_MANAGER'));
ALTER TABLE admin_users ADD COLUMN department TEXT;
ALTER TABLE admin_users ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1
  CHECK (is_active IN (0, 1));

CREATE TRIGGER trg_admin_users_role_department_insert
BEFORE INSERT ON admin_users
WHEN NEW.role = 'DEPARTMENT_MANAGER' AND (NEW.department IS NULL OR length(trim(NEW.department)) = 0)
BEGIN
  SELECT RAISE(ABORT, 'DEPARTMENT_REQUIRED_FOR_MANAGER');
END;

CREATE TRIGGER trg_admin_users_role_department_update
BEFORE UPDATE OF role, department ON admin_users
WHEN NEW.role = 'DEPARTMENT_MANAGER' AND (NEW.department IS NULL OR length(trim(NEW.department)) = 0)
BEGIN
  SELECT RAISE(ABORT, 'DEPARTMENT_REQUIRED_FOR_MANAGER');
END;

CREATE INDEX idx_admin_users_role_dept ON admin_users(role, department);

-- =========================================================
-- 2. zalo_bots
-- =========================================================
CREATE TABLE zalo_bots (
  id                     TEXT PRIMARY KEY,
  code                   TEXT NOT NULL COLLATE NOCASE UNIQUE CHECK (length(trim(code)) BETWEEN 2 AND 50),
  name                   TEXT NOT NULL CHECK (length(trim(name)) > 0),
  department             TEXT NOT NULL CHECK (length(trim(department)) > 0),
  bot_name               TEXT,
  mode                   TEXT NOT NULL DEFAULT 'polling' CHECK (mode IN ('disabled', 'polling', 'webhook')),
  is_active              INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  is_default             INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0, 1)),
  bot_token_enc          TEXT NOT NULL,
  webhook_secret_enc     TEXT,
  auto_register_groups   INTEGER NOT NULL DEFAULT 1 CHECK (auto_register_groups IN (0, 1)),
  restrict_to_department INTEGER NOT NULL DEFAULT 0 CHECK (restrict_to_department IN (0, 1)),
  sender_title           TEXT NOT NULL CHECK (length(trim(sender_title)) > 0),
  footer_text            TEXT NOT NULL,
  created_at             TEXT NOT NULL,
  updated_at             TEXT NOT NULL
);

CREATE UNIQUE INDEX uq_zalo_bots_single_default
  ON zalo_bots(is_default)
  WHERE is_default = 1;

CREATE INDEX idx_zalo_bots_department ON zalo_bots(department);
CREATE INDEX idx_zalo_bots_active_mode ON zalo_bots(is_active, mode);

-- =========================================================
-- 3. bot_message_templates
-- =========================================================
CREATE TABLE bot_message_templates (
  id           TEXT PRIMARY KEY,
  bot_id       TEXT NOT NULL REFERENCES zalo_bots(id) ON DELETE CASCADE,
  template_key TEXT NOT NULL CHECK (length(trim(template_key)) > 0),
  content      TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  UNIQUE (bot_id, template_key)
);

CREATE INDEX idx_bot_templates_bot_id ON bot_message_templates(bot_id);

-- =========================================================
-- 4. Link zalo_groups, zalo_inbox_events, leave_requests to zalo_bots
-- =========================================================
ALTER TABLE zalo_groups ADD COLUMN bot_id TEXT REFERENCES zalo_bots(id) ON DELETE SET NULL;
CREATE INDEX idx_zalo_groups_bot_id ON zalo_groups(bot_id);

ALTER TABLE zalo_inbox_events ADD COLUMN bot_id TEXT REFERENCES zalo_bots(id) ON DELETE SET NULL;
DROP INDEX IF EXISTS uq_zalo_inbox_message_id;
CREATE UNIQUE INDEX uq_zalo_inbox_bot_message_id
  ON zalo_inbox_events(COALESCE(bot_id, ''), source_message_id)
  WHERE source_message_id IS NOT NULL;
CREATE INDEX idx_zalo_inbox_bot_id ON zalo_inbox_events(bot_id);

ALTER TABLE leave_requests ADD COLUMN zalo_bot_id TEXT REFERENCES zalo_bots(id) ON DELETE SET NULL;
CREATE INDEX idx_leave_requests_zalo_bot_id ON leave_requests(zalo_bot_id);
`;
