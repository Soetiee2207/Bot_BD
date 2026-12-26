-- ============================================================================
-- Migration 029 (Supabase PostgreSQL) – CANCELLED status on leave_requests
-- + interactive grid tables for Work Schedules, Timesheets, and Leave Ledger.
-- Safe & idempotent: can be run repeatedly in Supabase SQL Editor.
-- ============================================================================

-- 1. Ensure cancellation metadata columns exist on leave_requests
ALTER TABLE leave_requests
  ADD COLUMN IF NOT EXISTS cancelled_by TEXT REFERENCES admin_users(id) ON DELETE SET NULL;
ALTER TABLE leave_requests
  ADD COLUMN IF NOT EXISTS cancelled_at TEXT;
ALTER TABLE leave_requests
  ADD COLUMN IF NOT EXISTS cancel_reason TEXT;

-- 2. Replace old status CHECK constraint (without CANCELLED) with one that allows CANCELLED
DO $$
DECLARE
  rec RECORD;
BEGIN
  FOR rec IN
    SELECT con.conname
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
    WHERE nsp.nspname = current_schema()
      AND rel.relname = 'leave_requests'
      AND con.contype = 'c'
      AND pg_get_constraintdef(con.oid) ILIKE '%status%'
      AND pg_get_constraintdef(con.oid) ILIKE '%APPROVED%'
      AND pg_get_constraintdef(con.oid) ILIKE '%REJECTED%'
  LOOP
    EXECUTE format('ALTER TABLE leave_requests DROP CONSTRAINT %I', rec.conname);
  END LOOP;
END $$;

ALTER TABLE leave_requests
  ADD CONSTRAINT leave_requests_status_check
  CHECK (status IN ('SUBMITTED', 'PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'));

-- 3. Interactive grid tables
CREATE TABLE IF NOT EXISTS work_schedule_cell_overrides (
  id             TEXT PRIMARY KEY,
  department     TEXT NOT NULL CHECK (length(trim(department)) > 0),
  employee_id    TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  work_date      TEXT NOT NULL,
  shift_code     TEXT NOT NULL,
  cell_note      TEXT,
  updated_by     TEXT REFERENCES admin_users(id) ON DELETE SET NULL,
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL,
  UNIQUE (department, employee_id, work_date)
);

CREATE INDEX IF NOT EXISTS idx_ws_cell_overrides_dept_date
  ON work_schedule_cell_overrides(department, work_date);

CREATE TABLE IF NOT EXISTS work_schedule_week_locks (
  id          TEXT PRIMARY KEY,
  department  TEXT NOT NULL CHECK (length(trim(department)) > 0),
  week_key    TEXT NOT NULL CHECK (length(trim(week_key)) > 0),
  is_locked   INTEGER NOT NULL DEFAULT 1 CHECK (is_locked IN (0, 1)),
  reason      TEXT,
  updated_by  TEXT REFERENCES admin_users(id) ON DELETE SET NULL,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  UNIQUE (department, week_key)
);

CREATE TABLE IF NOT EXISTS timesheet_period_locks (
  id          TEXT PRIMARY KEY,
  department  TEXT NOT NULL CHECK (length(trim(department)) > 0),
  period_key  TEXT NOT NULL CHECK (length(trim(period_key)) = 7),
  is_locked   INTEGER NOT NULL DEFAULT 1 CHECK (is_locked IN (0, 1)),
  note        TEXT,
  updated_by  TEXT REFERENCES admin_users(id) ON DELETE SET NULL,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  UNIQUE (department, period_key)
);

CREATE TABLE IF NOT EXISTS leave_ledger_configs (
  id                      TEXT PRIMARY KEY,
  employee_id             TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  year                    INTEGER NOT NULL,
  contract_date           TEXT,
  annual_entitlement_days DOUBLE PRECISION NOT NULL DEFAULT 12.0,
  seniority_days_override DOUBLE PRECISION,
  carry_over_days         DOUBLE PRECISION NOT NULL DEFAULT 0.0,
  carry_over_expiry_date  TEXT,
  notes                   TEXT,
  updated_by              TEXT REFERENCES admin_users(id) ON DELETE SET NULL,
  created_at              TEXT NOT NULL,
  updated_at              TEXT NOT NULL,
  UNIQUE (employee_id, year)
);

CREATE INDEX IF NOT EXISTS idx_leave_ledger_configs_year
  ON leave_ledger_configs(year);
