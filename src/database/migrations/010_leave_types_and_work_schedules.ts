/**
 * Migration 010 – Expand leave_type constraint to 10 leave types and add
 * work_schedule_templates + work_schedule_weeks tables.
 */
export const MIGRATION_010_SQL = `
-- =========================================================
-- 1. Rebuild leave_requests with expanded leave_type CHECK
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
  status            TEXT NOT NULL CHECK (status IN ('SUBMITTED', 'PENDING', 'APPROVED', 'REJECTED')),
  decided_by        TEXT REFERENCES admin_users(id) ON DELETE RESTRICT,
  decided_at        TEXT,
  rejection_reason  TEXT,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,

  CHECK (end_date >= start_date),
  CHECK (day_count = CAST(julianday(end_date) - julianday(start_date) AS INTEGER) + 1),
  CHECK (duration_units = day_count * (CASE session WHEN 'FULL_DAY' THEN 2 ELSE 1 END)),
  CHECK (leave_type <> 'WEEKLY'
         OR (start_date = end_date AND week_key IS NOT NULL)),
  CHECK (leave_type = 'WEEKLY' OR week_key IS NULL),
  CHECK (leave_type = 'WEEKLY' OR (reason IS NOT NULL AND length(trim(reason)) > 0)),
  CHECK (status NOT IN ('APPROVED', 'REJECTED') OR decided_at IS NOT NULL),
  CHECK (status <> 'REJECTED' OR (rejection_reason IS NOT NULL AND length(trim(rejection_reason)) > 0))
);

INSERT INTO leave_requests_new (
  id, employee_id, zalo_group_id, zalo_bot_id, source, source_message_id, raw_message,
  leave_type, session, start_date, end_date, day_count, duration_units,
  week_key, reason, status, decided_by, decided_at, rejection_reason,
  created_at, updated_at
)
SELECT
  id, employee_id, zalo_group_id, zalo_bot_id, source, source_message_id, raw_message,
  leave_type, session, start_date, end_date, day_count, duration_units,
  week_key, reason, status, decided_by, decided_at, rejection_reason,
  created_at, updated_at
FROM leave_requests;

DROP VIEW IF EXISTS v_leave_balance_summary;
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

CREATE INDEX idx_leave_requests_emp_dates   ON leave_requests(employee_id, start_date, end_date);
CREATE INDEX idx_leave_requests_status      ON leave_requests(status, created_at);
CREATE INDEX idx_leave_requests_type_status ON leave_requests(leave_type, status);
CREATE INDEX idx_leave_requests_dates       ON leave_requests(start_date, end_date);
CREATE INDEX idx_leave_requests_group       ON leave_requests(zalo_group_id);
CREATE INDEX idx_leave_requests_zalo_bot_id ON leave_requests(zalo_bot_id);

CREATE TRIGGER trg_leave_requests_final_status
BEFORE UPDATE OF status ON leave_requests
WHEN OLD.status IN ('APPROVED', 'REJECTED')
  AND NEW.status <> OLD.status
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
WHEN NEW.leave_type = 'WEEKLY' AND NEW.status = 'APPROVED' AND (
  SELECT COALESCE(SUM(duration_units), 0)
  FROM leave_requests
  WHERE employee_id = NEW.employee_id
    AND leave_type = 'WEEKLY'
    AND status = 'APPROVED'
    AND week_key = NEW.week_key
) + NEW.duration_units > 2
BEGIN
  SELECT RAISE(ABORT, 'WEEKLY_LIMIT_EXCEEDED');
END;

CREATE TRIGGER trg_leave_requests_weekly_max_units_update
BEFORE UPDATE OF start_date, end_date, session, duration_units, week_key, status ON leave_requests
WHEN NEW.leave_type = 'WEEKLY' AND NEW.status = 'APPROVED' AND (
  SELECT COALESCE(SUM(duration_units), 0)
  FROM leave_requests
  WHERE employee_id = NEW.employee_id
    AND leave_type = 'WEEKLY'
    AND status = 'APPROVED'
    AND week_key = NEW.week_key
    AND id <> NEW.id
) + NEW.duration_units > 2
BEGIN
  SELECT RAISE(ABORT, 'WEEKLY_LIMIT_EXCEEDED');
END;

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
            WHERE r.employee_id = b.employee_id AND r.leave_type = 'WEEKLY' AND r.status = 'APPROVED'
              AND CAST(substr(r.start_date, 1, 4) AS INTEGER) = b.year), 0)
    AS used_weekly_sessions,
  COALESCE((SELECT SUM(
              (CAST(julianday(MIN(r.end_date, printf('%04d-12-31', b.year)))
                  - julianday(MAX(r.start_date, printf('%04d-01-01', b.year))) AS INTEGER) + 1)
              * (CASE r.session WHEN 'FULL_DAY' THEN 2 ELSE 1 END))
            FROM leave_requests r
            WHERE r.employee_id = b.employee_id AND r.leave_type = 'UNPAID' AND r.status = 'APPROVED'
              AND r.start_date <= printf('%04d-12-31', b.year)
              AND r.end_date   >= printf('%04d-01-01', b.year)), 0)
    AS used_unpaid_units,
  COALESCE((SELECT SUM(
              (CAST(julianday(MIN(r.end_date, printf('%04d-12-31', b.year)))
                  - julianday(MAX(r.start_date, printf('%04d-01-01', b.year))) AS INTEGER) + 1)
              * (CASE r.session WHEN 'FULL_DAY' THEN 2 ELSE 1 END))
            FROM leave_requests r
            WHERE r.employee_id = b.employee_id AND r.leave_type = 'COMPENSATORY' AND r.status = 'APPROVED'
              AND r.start_date <= printf('%04d-12-31', b.year)
              AND r.end_date   >= printf('%04d-01-01', b.year)), 0)
    AS used_compensatory_units
FROM leave_balances b;

-- =========================================================
-- 2. work_schedule_templates
-- =========================================================
CREATE TABLE work_schedule_templates (
  id                 TEXT PRIMARY KEY,
  department         TEXT NOT NULL CHECK (length(trim(department)) > 0),
  name               TEXT NOT NULL CHECK (length(trim(name)) > 0),
  original_file_name TEXT NOT NULL,
  sheet_name         TEXT NOT NULL,
  file_path          TEXT NOT NULL,
  parsed_grid_json   TEXT NOT NULL,
  is_active          INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  uploaded_by        TEXT REFERENCES admin_users(id) ON DELETE SET NULL,
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL
);

CREATE INDEX idx_work_schedule_templates_dept_active
  ON work_schedule_templates(department, is_active);

-- =========================================================
-- 3. work_schedule_weeks
-- =========================================================
CREATE TABLE work_schedule_weeks (
  id              TEXT PRIMARY KEY,
  template_id     TEXT NOT NULL REFERENCES work_schedule_templates(id) ON DELETE CASCADE,
  department      TEXT NOT NULL CHECK (length(trim(department)) > 0),
  week_key        TEXT NOT NULL CHECK (length(trim(week_key)) > 0),
  week_start      TEXT NOT NULL CHECK (date(week_start) IS NOT NULL AND date(week_start) = week_start),
  week_end        TEXT NOT NULL CHECK (date(week_end) IS NOT NULL AND date(week_end) = week_end),
  copy_file_path  TEXT NOT NULL,
  last_synced_at  TEXT NOT NULL,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL,
  UNIQUE (department, week_key)
);

CREATE INDEX idx_work_schedule_weeks_dept_week
  ON work_schedule_weeks(department, week_key);
`;
