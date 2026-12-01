/**
 * Migration 014 – Overtime (`tc`) and Compensatory Hour Ledger (`xnb` by hours).
 *
 * - Adds `overtime_records` and append-only `comp_hour_transactions`.
 * - Adds `v_employee_comp_hours` derived view.
 * - Adds `comp_hours` column to `leave_requests`.
 */
export const MIGRATION_014_SQL = `
CREATE TABLE overtime_records (
  id                      TEXT PRIMARY KEY,
  employee_id             TEXT NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  work_date               TEXT NOT NULL CHECK (date(work_date) IS NOT NULL AND date(work_date) = work_date),
  hours                   REAL NOT NULL CHECK (hours > 0 AND hours <= 24),
  work_description        TEXT NOT NULL CHECK (length(trim(work_description)) > 0),
  recorded_by_employee_id TEXT REFERENCES employees(id) ON DELETE SET NULL,
  source                  TEXT NOT NULL DEFAULT 'ZALO' CHECK (source IN ('ZALO', 'ADMIN')),
  source_message_id       TEXT,
  created_at              TEXT NOT NULL
);

CREATE UNIQUE INDEX uq_overtime_records_source_emp
  ON overtime_records(source, source_message_id, employee_id)
  WHERE source_message_id IS NOT NULL;
CREATE INDEX idx_overtime_records_emp_date ON overtime_records(employee_id, work_date DESC);
CREATE INDEX idx_overtime_records_date ON overtime_records(work_date DESC);

CREATE TABLE comp_hour_transactions (
  id                   TEXT PRIMARY KEY,
  employee_id          TEXT NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  delta_hours          REAL NOT NULL CHECK (delta_hours <> 0),
  reason               TEXT NOT NULL CHECK (length(trim(reason)) > 0),
  ref_overtime_id      TEXT REFERENCES overtime_records(id) ON DELETE RESTRICT,
  ref_leave_request_id TEXT REFERENCES leave_requests(id) ON DELETE RESTRICT,
  created_by           TEXT REFERENCES admin_users(id) ON DELETE RESTRICT,
  created_at           TEXT NOT NULL
);

CREATE INDEX idx_comp_hour_tx_emp ON comp_hour_transactions(employee_id, created_at DESC);
CREATE UNIQUE INDEX uq_comp_hour_tx_deduct_req
  ON comp_hour_transactions(ref_leave_request_id)
  WHERE ref_leave_request_id IS NOT NULL AND delta_hours < 0;

CREATE TRIGGER trg_comp_hour_tx_no_update
BEFORE UPDATE ON comp_hour_transactions
BEGIN
  SELECT RAISE(ABORT, 'COMP_HOUR_LEDGER_IS_APPEND_ONLY');
END;

CREATE TRIGGER trg_comp_hour_tx_no_delete
BEFORE DELETE ON comp_hour_transactions
BEGIN
  SELECT RAISE(ABORT, 'COMP_HOUR_LEDGER_IS_APPEND_ONLY');
END;

ALTER TABLE leave_requests ADD COLUMN comp_hours REAL CHECK (comp_hours IS NULL OR comp_hours > 0);

CREATE VIEW v_employee_comp_hours AS
SELECT
  e.id AS employee_id,
  COALESCE((SELECT SUM(t.delta_hours) FROM comp_hour_transactions t WHERE t.employee_id = e.id), 0)
    AS available_hours,
  COALESCE((SELECT SUM(r.comp_hours) FROM leave_requests r
            WHERE r.employee_id = e.id
              AND r.leave_type = 'COMPENSATORY'
              AND r.status IN ('SUBMITTED', 'PENDING')
              AND r.comp_hours IS NOT NULL), 0)
    AS pending_hours
FROM employees e;
`;
