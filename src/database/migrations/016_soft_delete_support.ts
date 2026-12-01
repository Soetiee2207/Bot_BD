/**
 * Migration 016 – Soft-delete support (`is_deleted`) for core operational tables
 * (`employees`, `leave_requests`, `overtime_records`) while preserving
 * append-only ledger invariants on `leave_transactions` & `comp_hour_transactions`.
 */
export const MIGRATION_016_SQL = `
ALTER TABLE employees ADD COLUMN is_deleted INTEGER NOT NULL DEFAULT 0 CHECK (is_deleted IN (0, 1));
ALTER TABLE leave_requests ADD COLUMN is_deleted INTEGER NOT NULL DEFAULT 0 CHECK (is_deleted IN (0, 1));
ALTER TABLE overtime_records ADD COLUMN is_deleted INTEGER NOT NULL DEFAULT 0 CHECK (is_deleted IN (0, 1));

CREATE INDEX idx_employees_not_deleted ON employees(is_deleted, employee_code);
CREATE INDEX idx_leave_requests_not_deleted ON leave_requests(is_deleted, created_at DESC);
CREATE INDEX idx_overtime_records_not_deleted ON overtime_records(is_deleted, work_date DESC);

DROP TRIGGER IF EXISTS trg_leave_requests_weekly_max_units_insert;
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

DROP TRIGGER IF EXISTS trg_leave_requests_weekly_max_units_update;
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

DROP VIEW IF EXISTS v_employee_comp_hours;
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

DROP VIEW IF EXISTS v_leave_balance_summary;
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
`;
