/**
 * Migration 019 – Split Tổ 3 (Phun tưới & BVTV) into two distinct groups:
 *   - `TO_BVTV`: 3A. Tổ Phun tưới – Nhóm Bảo vệ thực vật
 *   - `TO_PHUN_TUOI`: 3B. Tổ Phun tưới – Nhóm Tưới nước
 *
 * Updates the CHECK constraint on `daily_work_report_entries.team_key` and
 * `daily_work_plan_items.team_key` while preserving all existing rows.
 */
export const MIGRATION_019_SQL = `
CREATE TABLE daily_work_report_entries_new (
  id                       TEXT PRIMARY KEY,
  report_id                TEXT NOT NULL REFERENCES daily_work_reports(id) ON DELETE CASCADE,
  team_key                 TEXT NOT NULL CHECK (team_key IN ('TO_MAY', 'TO_CANH_QUAN', 'TO_BVTV', 'TO_PHUN_TUOI')),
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

INSERT INTO daily_work_report_entries_new
SELECT
  id, report_id, team_key, entry_type, sort_order, content, adjustment_note,
  completion_pct, submitted_by_employee_id, source_message_id, created_at, updated_at
FROM daily_work_report_entries;

DROP TABLE daily_work_report_entries;
ALTER TABLE daily_work_report_entries_new RENAME TO daily_work_report_entries;

CREATE INDEX idx_daily_report_entries_report
  ON daily_work_report_entries(report_id, team_key, entry_type, sort_order);

CREATE TABLE daily_work_plan_items_new (
  id                       TEXT PRIMARY KEY,
  report_id                TEXT NOT NULL REFERENCES daily_work_reports(id) ON DELETE CASCADE,
  plan_date                TEXT NOT NULL CHECK (date(plan_date) IS NOT NULL AND date(plan_date) = plan_date),
  team_key                 TEXT NOT NULL CHECK (team_key IN ('TO_MAY', 'TO_CANH_QUAN', 'TO_BVTV', 'TO_PHUN_TUOI')),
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

INSERT INTO daily_work_plan_items_new
SELECT
  id, report_id, plan_date, team_key, employee_id, employee_display_name, shift_time,
  task_1, task_1_pct, task_2, task_2_pct, task_3, task_3_pct, note,
  submitted_by_employee_id, source_message_id, created_at, updated_at
FROM daily_work_plan_items;

DROP TABLE daily_work_plan_items;
ALTER TABLE daily_work_plan_items_new RENAME TO daily_work_plan_items;

CREATE INDEX idx_daily_plan_items_report ON daily_work_plan_items(report_id, team_key, created_at);
CREATE INDEX idx_daily_plan_items_date ON daily_work_plan_items(plan_date);
`;
