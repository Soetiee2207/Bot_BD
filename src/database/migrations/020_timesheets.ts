/**
 * Migration 020 – Monthly Timesheet (Bảng chấm công) module.
 *
 * Stores uploaded master Excel templates (`Bảng chấm công Bảo dưỡng.xlsx`),
 * per-period synced Excel copies (21st prev month -> 21st current month),
 * and manual cell overrides entered by HR/Admin on the web spreadsheet.
 */
export const MIGRATION_020_SQL = `
CREATE TABLE timesheet_templates (
  id                 TEXT PRIMARY KEY,
  department         TEXT NOT NULL CHECK (length(trim(department)) > 0),
  name               TEXT NOT NULL CHECK (length(trim(name)) > 0),
  original_file_name TEXT NOT NULL,
  sheet_name         TEXT NOT NULL,
  file_path          TEXT NOT NULL,
  parsed_layout_json TEXT NOT NULL,
  is_active          INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  uploaded_by        TEXT REFERENCES admin_users(id) ON DELETE SET NULL,
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL
);

CREATE INDEX idx_timesheet_templates_dept_active
  ON timesheet_templates(department, is_active);

CREATE TABLE timesheet_periods (
  id             TEXT PRIMARY KEY,
  template_id    TEXT NOT NULL REFERENCES timesheet_templates(id) ON DELETE CASCADE,
  department     TEXT NOT NULL CHECK (length(trim(department)) > 0),
  period_key     TEXT NOT NULL CHECK (length(trim(period_key)) = 7),
  year           INTEGER NOT NULL,
  month          INTEGER NOT NULL CHECK (month BETWEEN 1 AND 12),
  start_date     TEXT NOT NULL CHECK (date(start_date) IS NOT NULL AND date(start_date) = start_date),
  end_date       TEXT NOT NULL CHECK (date(end_date) IS NOT NULL AND date(end_date) = end_date),
  copy_file_path TEXT NOT NULL,
  last_synced_at TEXT NOT NULL,
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL,
  UNIQUE(department, period_key)
);

CREATE INDEX idx_timesheet_periods_dept_year
  ON timesheet_periods(department, year, month);

CREATE TABLE timesheet_cell_overrides (
  id             TEXT PRIMARY KEY,
  department     TEXT NOT NULL CHECK (length(trim(department)) > 0),
  employee_id    TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  work_date      TEXT NOT NULL CHECK (date(work_date) IS NOT NULL AND date(work_date) = work_date),
  override_value TEXT NOT NULL CHECK (length(trim(override_value)) > 0),
  note           TEXT,
  updated_by     TEXT REFERENCES admin_users(id) ON DELETE SET NULL,
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL,
  UNIQUE(department, employee_id, work_date)
);

CREATE INDEX idx_timesheet_overrides_dept_date
  ON timesheet_cell_overrides(department, work_date);
`;
