/**
 * Migration 029 – Add CANCELLED status & cancellation tracking to leave_requests,
 * plus interactive grid tables for Work Schedules, Timesheets, and Leave Ledger:
 * - work_schedule_cell_overrides
 * - work_schedule_week_locks
 * - timesheet_period_locks
 * - leave_ledger_configs
 */
export const MIGRATION_029_SQL = `
-- =========================================================
-- 1. Rebuild leave_requests to support CANCELLED status & metadata
-- =========================================================
CREATE TABLE leave_requests_new (
  id                TEXT PRIMARY KEY,
  employee_id       TEXT NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  zalo_group_id     TEXT REFERENCES zalo_groups(id) ON DELETE RESTRICT,
  zalo_bot_id       TEXT REFERENCES zalo_bots(id) ON DELETE SET NULL,
  source            TEXT NOT NULL CHECK (source IN ('ZALO', 'ADMIN', 'SYSTEM')),
  source_message_id TEXT,
  raw_message       TEXT,
  leave_type        TEXT NOT NULL CHECK (leave_type IN (
    'WEEKLY',
    'ANNUAL',
    'UNPAID',
    'COMPENSATORY',
    'HOLIDAY_COMP',
    'WEEKLY_COMP',
    'INSURANCE',
    'MATERNITY',
    'BUSINESS_TRIP',
    'HOLIDAY'
  )),
  session           TEXT NOT NULL CHECK (session IN ('MORNING', 'AFTERNOON', 'FULL_DAY')),
  start_date        TEXT NOT NULL CHECK (date(start_date) IS NOT NULL AND date(start_date) = start_date),
  end_date          TEXT NOT NULL CHECK (date(end_date) IS NOT NULL AND date(end_date) = end_date),
  day_count         INTEGER NOT NULL CHECK (day_count >= 1),
  duration_units    INTEGER NOT NULL CHECK (duration_units >= 1),
  week_key          TEXT,
  reason            TEXT,
  status            TEXT NOT NULL CHECK (status IN ('SUBMITTED', 'PENDING', 'APPROVED', 'REJECTED', 'CANCELLED')),
  decided_by        TEXT REFERENCES admin_users(id) ON DELETE RESTRICT,
  decided_at        TEXT,
  rejection_reason  TEXT,
  cancelled_by      TEXT REFERENCES admin_users(id) ON DELETE SET NULL,
  cancelled_at      TEXT,
  cancel_reason     TEXT,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,
  comp_hours        REAL CHECK (comp_hours IS NULL OR comp_hours > 0),
  is_deleted        INTEGER NOT NULL DEFAULT 0 CHECK (is_deleted IN (0, 1)),
  exported_at       TEXT,
  exported_by       TEXT,

  CHECK (end_date >= start_date),
  CHECK (day_count = CAST(julianday(end_date) - julianday(start_date) AS INTEGER) + 1),
  CHECK (duration_units = day_count * (CASE session WHEN 'FULL_DAY' THEN 2 ELSE 1 END)),
  CHECK (leave_type <> 'WEEKLY'
         OR (start_date = end_date AND week_key IS NOT NULL)),
  CHECK (leave_type = 'WEEKLY' OR week_key IS NULL),
  CHECK (leave_type IN ('WEEKLY', 'HOLIDAY', 'HOLIDAY_COMP', 'WEEKLY_COMP')
         OR (reason IS NOT NULL AND length(trim(reason)) > 0)),
  CHECK (status NOT IN ('APPROVED', 'REJECTED') OR decided_at IS NOT NULL),
  CHECK (status <> 'REJECTED' OR (rejection_reason IS NOT NULL AND length(trim(rejection_reason)) > 0))
);

INSERT INTO leave_requests_new (
  id, employee_id, zalo_group_id, zalo_bot_id, source, source_message_id, raw_message,
  leave_type, session, start_date, end_date, day_count, duration_units,
  week_key, reason, status, decided_by, decided_at, rejection_reason,
  cancelled_by, cancelled_at, cancel_reason,
  created_at, updated_at, comp_hours, is_deleted, exported_at, exported_by
)
SELECT
  id, employee_id, zalo_group_id, zalo_bot_id, source, source_message_id, raw_message,
  leave_type, session, start_date, end_date, day_count, duration_units,
  week_key, reason, status, decided_by, decided_at, rejection_reason,
  NULL, NULL, NULL,
  created_at, updated_at, comp_hours, is_deleted, exported_at, exported_by
FROM leave_requests;

DROP VIEW IF EXISTS v_leave_balance_summary;
DROP VIEW IF EXISTS v_employee_comp_hours;
DROP TRIGGER IF EXISTS trg_leave_transactions_deduct_requires_approved;
DROP TABLE leave_requests;
ALTER TABLE leave_requests_new RENAME TO leave_requests;

CREATE TRIGGER trg_leave_transactions_deduct_requires_approved
BEFORE INSERT ON leave_transactions
WHEN NEW.transaction_type = 'DEDUCT_ANNUAL' AND NOT EXISTS (
  SELECT 1 FROM leave_requests r
  WHERE r.id = NEW.leave_request_id
    AND r.employee_id = NEW.employee_id
    AND r.leave_type = 'ANNUAL'
    AND r.status = 'APPROVED'
)
BEGIN
  SELECT RAISE(ABORT, 'DEDUCT_REQUIRES_APPROVED_ANNUAL_REQUEST');
END;

CREATE UNIQUE INDEX uq_leave_requests_source_message
  ON leave_requests(source, source_message_id)
  WHERE source_message_id IS NOT NULL;

CREATE INDEX idx_leave_requests_emp_dates     ON leave_requests(employee_id, start_date, end_date);
CREATE INDEX idx_leave_requests_status        ON leave_requests(status, created_at);
CREATE INDEX idx_leave_requests_type_status   ON leave_requests(leave_type, status);
CREATE INDEX idx_leave_requests_dates         ON leave_requests(start_date, end_date);
CREATE INDEX idx_leave_requests_group         ON leave_requests(zalo_group_id);
CREATE INDEX idx_leave_requests_zalo_bot_id   ON leave_requests(zalo_bot_id);
CREATE INDEX idx_leave_requests_not_deleted   ON leave_requests(is_deleted, created_at DESC);
CREATE INDEX idx_leave_requests_export_status ON leave_requests(status, exported_at) WHERE is_deleted = 0;

CREATE TRIGGER trg_leave_requests_final_status
BEFORE UPDATE OF status ON leave_requests
WHEN OLD.status IN ('APPROVED', 'REJECTED', 'CANCELLED')
  AND NEW.status <> OLD.status
  AND NOT (
    OLD.status = 'APPROVED'
    AND NEW.status = 'CANCELLED'
  )
  AND NOT (
    OLD.status = 'APPROVED'
    AND NEW.status = 'REJECTED'
    AND NEW.rejection_reason = 'Nhân viên tự hủy đơn qua Zalo'
  )
BEGIN
  SELECT RAISE(ABORT, 'LEAVE_REQUEST_ALREADY_DECIDED');
END;

CREATE TRIGGER trg_leave_requests_weekly_max_units_insert
BEFORE INSERT ON leave_requests
WHEN NEW.is_deleted = 0 AND NEW.leave_type = 'WEEKLY' AND NEW.status = 'APPROVED' AND (
  SELECT COALESCE(SUM(duration_units), 0)
  FROM leave_requests
  WHERE employee_id = NEW.employee_id
    AND is_deleted = 0
    AND leave_type = 'WEEKLY'
    AND status = 'APPROVED'
    AND week_key = NEW.week_key
) + NEW.duration_units > 2
BEGIN
  SELECT RAISE(ABORT, 'WEEKLY_LIMIT_EXCEEDED');
END;

CREATE TRIGGER trg_leave_requests_weekly_max_units_update
BEFORE UPDATE OF start_date, end_date, session, duration_units, week_key, status, leave_type, is_deleted ON leave_requests
WHEN NEW.is_deleted = 0 AND NEW.leave_type = 'WEEKLY' AND NEW.status = 'APPROVED' AND (
  SELECT COALESCE(SUM(duration_units), 0)
  FROM leave_requests
  WHERE employee_id = NEW.employee_id
    AND is_deleted = 0
    AND leave_type = 'WEEKLY'
    AND status = 'APPROVED'
    AND week_key = NEW.week_key
    AND id <> NEW.id
) + NEW.duration_units > 2
BEGIN
  SELECT RAISE(ABORT, 'WEEKLY_LIMIT_EXCEEDED');
END;

CREATE VIEW v_employee_comp_hours AS
SELECT
  e.id AS employee_id,
  COALESCE((SELECT SUM(t.delta_hours) FROM comp_hour_transactions t WHERE t.employee_id = e.id), 0)
    AS available_hours,
  COALESCE((SELECT SUM(r.comp_hours) FROM leave_requests r
            WHERE r.employee_id = e.id
              AND r.is_deleted = 0
              AND r.leave_type = 'COMPENSATORY'
              AND r.status IN ('SUBMITTED', 'PENDING')
              AND r.comp_hours IS NOT NULL), 0)
    AS pending_hours
FROM employees e
WHERE e.is_deleted = 0;

CREATE VIEW v_leave_balance_summary AS
SELECT
  b.employee_id,
  b.year,
  b.annual_limit_units,
  b.monthly_limit_units,
  COALESCE((SELECT SUM(t.amount_units) FROM leave_transactions t
            WHERE t.employee_id = b.employee_id AND t.year = b.year
              AND t.transaction_type IN ('OPENING_BALANCE', 'CARRY_OVER', 'ADJUSTMENT')), 0)
    AS credited_units,
  COALESCE((SELECT SUM(t.amount_units) FROM leave_transactions t
            WHERE t.employee_id = b.employee_id AND t.year = b.year
              AND t.transaction_type = 'CARRY_OVER'), 0)
    AS carried_over_units,
  COALESCE((SELECT -SUM(t.amount_units) FROM leave_transactions t
            WHERE t.employee_id = b.employee_id AND t.year = b.year
              AND t.transaction_type = 'DEDUCT_ANNUAL'), 0)
    AS used_annual_units,
  COALESCE((SELECT SUM(t.amount_units) FROM leave_transactions t
            WHERE t.employee_id = b.employee_id AND t.year = b.year), 0)
    AS remaining_annual_units,
  COALESCE((SELECT SUM(r.duration_units) FROM leave_requests r
            WHERE r.employee_id = b.employee_id AND r.is_deleted = 0 AND r.leave_type = 'WEEKLY' AND r.status = 'APPROVED'
              AND CAST(substr(r.start_date, 1, 4) AS INTEGER) = b.year), 0)
    AS used_weekly_sessions,
  COALESCE((SELECT SUM(
              (CAST(julianday(MIN(r.end_date, printf('%04d-12-31', b.year)))
                  - julianday(MAX(r.start_date, printf('%04d-01-01', b.year))) AS INTEGER) + 1)
              * (CASE r.session WHEN 'FULL_DAY' THEN 2 ELSE 1 END))
            FROM leave_requests r
            WHERE r.employee_id = b.employee_id AND r.is_deleted = 0 AND r.leave_type = 'UNPAID' AND r.status = 'APPROVED'
              AND r.start_date <= printf('%04d-12-31', b.year)
              AND r.end_date   >= printf('%04d-01-01', b.year)), 0)
    AS used_unpaid_units,
  COALESCE((SELECT SUM(
              (CAST(julianday(MIN(r.end_date, printf('%04d-12-31', b.year)))
                  - julianday(MAX(r.start_date, printf('%04d-01-01', b.year))) AS INTEGER) + 1)
              * (CASE r.session WHEN 'FULL_DAY' THEN 2 ELSE 1 END))
            FROM leave_requests r
            WHERE r.employee_id = b.employee_id AND r.is_deleted = 0 AND r.leave_type = 'COMPENSATORY' AND r.status = 'APPROVED'
              AND r.start_date <= printf('%04d-12-31', b.year)
              AND r.end_date   >= printf('%04d-01-01', b.year)), 0)
    AS used_compensatory_units
FROM leave_balances b;

-- =========================================================
-- 2. work_schedule_cell_overrides (direct spreadsheet edits on web)
-- =========================================================
CREATE TABLE IF NOT EXISTS work_schedule_cell_overrides (
  id             TEXT PRIMARY KEY,
  department     TEXT NOT NULL CHECK (length(trim(department)) > 0),
  employee_id    TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  work_date      TEXT NOT NULL CHECK (date(work_date) IS NOT NULL AND date(work_date) = work_date),
  shift_code     TEXT NOT NULL,
  cell_note      TEXT,
  updated_by     TEXT REFERENCES admin_users(id) ON DELETE SET NULL,
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL,
  UNIQUE(department, employee_id, work_date)
);

CREATE INDEX IF NOT EXISTS idx_ws_cell_overrides_dept_date
  ON work_schedule_cell_overrides(department, work_date);

-- =========================================================
-- 3. work_schedule_week_locks
-- =========================================================
CREATE TABLE IF NOT EXISTS work_schedule_week_locks (
  id          TEXT PRIMARY KEY,
  department  TEXT NOT NULL CHECK (length(trim(department)) > 0),
  week_key    TEXT NOT NULL CHECK (length(trim(week_key)) > 0),
  is_locked   INTEGER NOT NULL DEFAULT 1 CHECK (is_locked IN (0, 1)),
  reason      TEXT,
  updated_by  TEXT REFERENCES admin_users(id) ON DELETE SET NULL,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  UNIQUE(department, week_key)
);

-- =========================================================
-- 4. timesheet_period_locks
-- =========================================================
CREATE TABLE IF NOT EXISTS timesheet_period_locks (
  id          TEXT PRIMARY KEY,
  department  TEXT NOT NULL CHECK (length(trim(department)) > 0),
  period_key  TEXT NOT NULL CHECK (length(trim(period_key)) = 7),
  is_locked   INTEGER NOT NULL DEFAULT 1 CHECK (is_locked IN (0, 1)),
  note        TEXT,
  updated_by  TEXT REFERENCES admin_users(id) ON DELETE SET NULL,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  UNIQUE(department, period_key)
);

-- =========================================================
-- 5. leave_ledger_configs (per-employee annual leave matrix config)
-- =========================================================
CREATE TABLE IF NOT EXISTS leave_ledger_configs (
  id                      TEXT PRIMARY KEY,
  employee_id             TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  year                    INTEGER NOT NULL,
  contract_date           TEXT,
  annual_entitlement_days REAL NOT NULL DEFAULT 12.0,
  seniority_days_override REAL,
  carry_over_days         REAL NOT NULL DEFAULT 0.0,
  carry_over_expiry_date  TEXT,
  notes                   TEXT,
  updated_by              TEXT REFERENCES admin_users(id) ON DELETE SET NULL,
  created_at              TEXT NOT NULL,
  updated_at              TEXT NOT NULL,
  UNIQUE(employee_id, year)
);

CREATE INDEX IF NOT EXISTS idx_leave_ledger_configs_year
  ON leave_ledger_configs(year);
`;
