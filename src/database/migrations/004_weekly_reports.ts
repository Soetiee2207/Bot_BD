export const MIGRATION_004_SQL = `
CREATE TABLE weekly_reports (
  id              TEXT PRIMARY KEY,
  week_key        TEXT NOT NULL UNIQUE,
  week_start      TEXT NOT NULL,
  week_end        TEXT NOT NULL,
  file_name       TEXT NOT NULL,
  storage_path    TEXT NOT NULL,
  status          TEXT NOT NULL CHECK (status IN ('GENERATING', 'COMPLETED', 'FAILED')),
  file_size_bytes INTEGER NOT NULL DEFAULT 0 CHECK (file_size_bytes >= 0),
  error_message   TEXT,
  generated_at    TEXT,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);

CREATE INDEX idx_weekly_reports_week ON weekly_reports(week_key);
CREATE INDEX idx_weekly_reports_status_created ON weekly_reports(status, created_at DESC);
`;
