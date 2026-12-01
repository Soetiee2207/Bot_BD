/**
 * Migration 015 – Work groups (`group_type`), Daily Work Reports & Daily Work Plans.
 *
 * - Adds `group_type` ('LEAVE' | 'WORK_REPORT' | 'BOTH') to `zalo_groups`.
 * - Creates `work_report_templates` (for DAILY_REPORT and DAILY_PLAN master base files).
 * - Creates `daily_work_reports`, `daily_work_report_entries`, and `daily_work_plan_items`.
 */
export const MIGRATION_015_SQL = `
ALTER TABLE zalo_groups ADD COLUMN group_type TEXT NOT NULL DEFAULT 'LEAVE'
  CHECK (group_type IN ('LEAVE', 'WORK_REPORT', 'BOTH'));

CREATE INDEX idx_zalo_groups_type ON zalo_groups(group_type);

CREATE TABLE work_report_templates (
  id                 TEXT PRIMARY KEY,
  template_kind      TEXT NOT NULL CHECK (template_kind IN ('DAILY_REPORT', 'DAILY_PLAN')),
  name               TEXT NOT NULL CHECK (length(trim(name)) > 0),
  original_file_name TEXT NOT NULL,
  file_path          TEXT NOT NULL,
  is_active          INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  uploaded_by        TEXT REFERENCES admin_users(id) ON DELETE SET NULL,
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL
);

CREATE INDEX idx_work_report_templates_kind_active
  ON work_report_templates(template_kind, is_active);

CREATE TABLE daily_work_reports (
  id                 TEXT PRIMARY KEY,
  report_date        TEXT NOT NULL UNIQUE CHECK (date(report_date) IS NOT NULL AND date(report_date) = report_date),
  report_template_id TEXT REFERENCES work_report_templates(id) ON DELETE SET NULL,
  report_copy_path   TEXT,
  plan_template_id   TEXT REFERENCES work_report_templates(id) ON DELETE SET NULL,
  plan_copy_path     TEXT,
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL
);

CREATE TABLE daily_work_report_entries (
  id                       TEXT PRIMARY KEY,
  report_id                TEXT NOT NULL REFERENCES daily_work_reports(id) ON DELETE CASCADE,
  team_key                 TEXT NOT NULL CHECK (team_key IN ('TO_MAY', 'TO_CANH_QUAN', 'TO_PHUN_TUOI')),
  entry_type               TEXT NOT NULL CHECK (entry_type IN ('DONE', 'NEXT_PLAN')),
  sort_order               INTEGER NOT NULL DEFAULT 0,
  content                  TEXT NOT NULL CHECK (length(trim(content)) > 0),
  adjustment_note          TEXT,
  completion_pct           TEXT,
  submitted_by_employee_id TEXT REFERENCES employees(id) ON DELETE SET NULL,
  source_message_id        TEXT,
  created_at               TEXT NOT NULL,
  updated_at               TEXT NOT NULL
);

CREATE INDEX idx_daily_report_entries_report
  ON daily_work_report_entries(report_id, team_key, entry_type, sort_order);

CREATE TABLE daily_work_plan_items (
  id                       TEXT PRIMARY KEY,
  report_id                TEXT NOT NULL REFERENCES daily_work_reports(id) ON DELETE CASCADE,
  plan_date                TEXT NOT NULL CHECK (date(plan_date) IS NOT NULL AND date(plan_date) = plan_date),
  team_key                 TEXT NOT NULL CHECK (team_key IN ('TO_MAY', 'TO_CANH_QUAN', 'TO_PHUN_TUOI')),
  employee_id              TEXT REFERENCES employees(id) ON DELETE SET NULL,
  employee_display_name    TEXT NOT NULL CHECK (length(trim(employee_display_name)) > 0),
  shift_time               TEXT,
  task_1                   TEXT,
  task_1_pct               TEXT,
  task_2                   TEXT,
  task_2_pct               TEXT,
  task_3                   TEXT,
  task_3_pct               TEXT,
  note                     TEXT,
  submitted_by_employee_id TEXT REFERENCES employees(id) ON DELETE SET NULL,
  source_message_id        TEXT,
  created_at               TEXT NOT NULL,
  updated_at               TEXT NOT NULL
);

CREATE INDEX idx_daily_plan_items_report ON daily_work_plan_items(report_id, team_key, created_at);
CREATE INDEX idx_daily_plan_items_date ON daily_work_plan_items(plan_date);
`;
