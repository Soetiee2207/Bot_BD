/**
 * Migration 027 – Weekly Maintenance Report (Báo cáo Bảo dưỡng Tuần, T5 -> T4).
 *
 * Stores uploaded master Excel templates (`BC Tuần.xlsx`) and per-week
 * maintenance report state (routine marks, extra tasks, 5S, machine issues,
 * trainings, unmapped daily entries, AI/rule generation metadata).
 */
export const MIGRATION_027_SQL = `
CREATE TABLE weekly_maintenance_templates (
  id                  TEXT PRIMARY KEY,
  department          TEXT NOT NULL CHECK (length(trim(department)) > 0),
  name                TEXT NOT NULL CHECK (length(trim(name)) > 0),
  original_file_name  TEXT NOT NULL,
  sheet_name          TEXT NOT NULL,
  file_path           TEXT NOT NULL,
  parsed_catalog_json TEXT NOT NULL,
  is_active           INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  uploaded_by         TEXT REFERENCES admin_users(id) ON DELETE SET NULL,
  created_at          TEXT NOT NULL,
  updated_at          TEXT NOT NULL
);

CREATE INDEX idx_wm_templates_dept_active
  ON weekly_maintenance_templates(department, is_active);

CREATE TABLE weekly_maintenance_reports (
  id                TEXT PRIMARY KEY,
  department        TEXT NOT NULL CHECK (length(trim(department)) > 0),
  week_number       INTEGER NOT NULL,
  start_date        TEXT NOT NULL CHECK (date(start_date) IS NOT NULL AND date(start_date) = start_date),
  end_date          TEXT NOT NULL CHECK (date(end_date) IS NOT NULL AND date(end_date) = end_date),
  state_json        TEXT NOT NULL,
  generated_by_mode TEXT NOT NULL DEFAULT 'MANUAL' CHECK (generated_by_mode IN ('MANUAL', 'RULE_BASED', 'AI_OPENROUTER')),
  generated_model   TEXT,
  generated_at      TEXT,
  copy_file_path    TEXT,
  updated_by        TEXT REFERENCES admin_users(id) ON DELETE SET NULL,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,
  UNIQUE(department, start_date)
);

CREATE INDEX idx_wm_reports_dept_start
  ON weekly_maintenance_reports(department, start_date);
`;
