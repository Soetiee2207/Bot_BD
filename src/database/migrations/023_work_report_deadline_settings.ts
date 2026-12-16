export const MIGRATION_023_SQL = `
CREATE TABLE IF NOT EXISTS app_settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_by TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS work_report_deadline_alerts (
  id                    TEXT PRIMARY KEY,
  alert_date            TEXT NOT NULL,
  deadline_time         TEXT NOT NULL,
  incomplete_teams_json TEXT NOT NULL,
  sent_group_count      INTEGER NOT NULL DEFAULT 0,
  sent_at               TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_work_report_deadline_alerts_unique
  ON work_report_deadline_alerts (alert_date, deadline_time);

INSERT OR IGNORE INTO app_settings (key, value, updated_by, updated_at)
VALUES
  ('work_report_deadline_enabled', 'true', NULL, '2026-01-01T00:00:00.000Z'),
  ('work_report_deadline_time', '16:00', NULL, '2026-01-01T00:00:00.000Z');
`;
