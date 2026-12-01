/**
 * Migration 017 – Per-Bot Employee Zalo User ID Linking.
 *
 * Zalo Bot API issues a distinct `from.id` (`zalo_user_id`) per Bot for the same
 * Zalo account. Storing links keyed by `(employee_id, bot_key)` allows one
 * employee / team leader to link and interact across multiple Zalo bots
 * simultaneously while keeping per-bot uniqueness.
 */
export const MIGRATION_017_SQL = `
CREATE TABLE IF NOT EXISTS employee_zalo_links (
  id           TEXT PRIMARY KEY,
  employee_id  TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  bot_id       TEXT REFERENCES zalo_bots(id) ON DELETE CASCADE,
  bot_key      TEXT NOT NULL,
  zalo_user_id TEXT NOT NULL,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  UNIQUE (employee_id, bot_key),
  UNIQUE (bot_key, zalo_user_id)
);

CREATE INDEX IF NOT EXISTS idx_employee_zalo_links_user ON employee_zalo_links(zalo_user_id);
CREATE INDEX IF NOT EXISTS idx_employee_zalo_links_emp ON employee_zalo_links(employee_id);

INSERT OR IGNORE INTO employee_zalo_links (id, employee_id, bot_id, bot_key, zalo_user_id, created_at, updated_at)
SELECT
  e.id || ':' || COALESCE((SELECT b.id FROM zalo_bots b WHERE b.is_default = 1 LIMIT 1), '__default__'),
  e.id,
  (SELECT b.id FROM zalo_bots b WHERE b.is_default = 1 LIMIT 1),
  COALESCE((SELECT b.id FROM zalo_bots b WHERE b.is_default = 1 LIMIT 1), '__default__'),
  e.zalo_user_id,
  e.created_at,
  e.updated_at
FROM employees e
WHERE e.is_deleted = 0
  AND e.zalo_user_id IS NOT NULL
  AND length(trim(e.zalo_user_id)) > 0;
`;
