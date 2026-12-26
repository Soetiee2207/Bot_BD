/**
 * Migration 030 – Unified Shift Formula & Meal Config module (HRM_System SSOT):
 * - department_meal_configs
 * - department_shift_rules
 * - employees.include_in_lunch / include_in_dinner
 * - work_schedule_cell_overrides.has_lunch / has_dinner / is_manual_meal_override
 */
export const MIGRATION_030_SQL = `
CREATE TABLE IF NOT EXISTS department_meal_configs (
  department           TEXT PRIMARY KEY CHECK (length(trim(department)) > 0),
  display_name         TEXT NOT NULL,
  extra_lunch_per_day  INTEGER NOT NULL DEFAULT 0,
  extra_dinner_per_day INTEGER NOT NULL DEFAULT 0,
  updated_by           TEXT,
  updated_at           TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS department_shift_rules (
  id                  TEXT PRIMARY KEY,
  department          TEXT NOT NULL CHECK (length(trim(department)) > 0),
  shift_code          TEXT NOT NULL CHECK (length(trim(shift_code)) > 0),
  category            TEXT NOT NULL CHECK (category IN (
    'WORK','WEEKLY_OFF','ANNUAL_LEAVE','COMP_OFF','HOLIDAY','UNPAID_LEAVE','SICK_LEAVE','BUSINESS_TRIP'
  )),
  counts_as_work      INTEGER NOT NULL DEFAULT 1 CHECK (counts_as_work IN (0, 1)),
  work_days_weight    REAL NOT NULL DEFAULT 1.0,
  counts_as_lunch     INTEGER NOT NULL DEFAULT 0 CHECK (counts_as_lunch IN (0, 1)),
  counts_as_dinner    INTEGER NOT NULL DEFAULT 0 CHECK (counts_as_dinner IN (0, 1)),
  timesheet_symbol    TEXT,
  leave_ledger_bucket TEXT,
  description         TEXT,
  sort_order          INTEGER NOT NULL DEFAULT 0,
  is_active           INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at          TEXT NOT NULL,
  updated_at          TEXT NOT NULL,
  UNIQUE(department, shift_code)
);

CREATE INDEX IF NOT EXISTS idx_shift_rules_dept_order
  ON department_shift_rules(department, sort_order, shift_code);

ALTER TABLE employees ADD COLUMN include_in_lunch INTEGER NOT NULL DEFAULT 1;
ALTER TABLE employees ADD COLUMN include_in_dinner INTEGER NOT NULL DEFAULT 1;

ALTER TABLE work_schedule_cell_overrides ADD COLUMN has_lunch INTEGER;
ALTER TABLE work_schedule_cell_overrides ADD COLUMN has_dinner INTEGER;
ALTER TABLE work_schedule_cell_overrides ADD COLUMN is_manual_meal_override INTEGER NOT NULL DEFAULT 0;
`;
