/**
 * Migration 001 – initial schema (Task 03).
 *
 * Differences vs. TASK_02_DESIGN.md are documented in docs/DATABASE_SCHEMA.md
 * ("Thay đổi so với Task 02"). Key points:
 *  - All leave amounts are INTEGER units (1 unit = 0.5 day) for exact arithmetic.
 *  - leave_balances is per (employee_id, year) and only stores configured limits;
 *    remaining/used figures are DERIVED (view v_leave_balance_summary) so they
 *    can never drift from the ledger (leave_transactions).
 *  - No default 12 days/year or 1 day/month: limits are NOT NULL without default.
 *  - Ledger is append-only and its running balance is verified by a trigger.
 */
export const MIGRATION_001_SQL = `
-- =========================================================
-- 1. employees
-- =========================================================
CREATE TABLE employees (
  id            TEXT PRIMARY KEY,
  employee_code TEXT NOT NULL COLLATE NOCASE UNIQUE
                CHECK (length(trim(employee_code)) > 0),
  full_name     TEXT NOT NULL CHECK (length(trim(full_name)) > 0),
  phone         TEXT,
  zalo_user_id  TEXT UNIQUE,
  is_active     INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);
CREATE INDEX idx_employees_full_name ON employees(full_name);
CREATE INDEX idx_employees_active    ON employees(is_active);
CREATE INDEX idx_employees_phone     ON employees(phone);

-- =========================================================
-- 2. leave_balances (configuration per employee per year)
-- =========================================================
CREATE TABLE leave_balances (
  id                  TEXT PRIMARY KEY,
  employee_id         TEXT NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  year                INTEGER NOT NULL CHECK (year BETWEEN 2000 AND 2100),
  annual_limit_units  INTEGER NOT NULL CHECK (annual_limit_units >= 0),
  monthly_limit_units INTEGER NOT NULL CHECK (monthly_limit_units >= 0),
  created_at          TEXT NOT NULL,
  updated_at          TEXT NOT NULL,
  UNIQUE (employee_id, year)
);
CREATE INDEX idx_leave_balances_year ON leave_balances(year);

-- =========================================================
-- 3. zalo_groups
-- =========================================================
CREATE TABLE zalo_groups (
  id            TEXT PRIMARY KEY,
  zalo_group_id TEXT NOT NULL UNIQUE CHECK (length(trim(zalo_group_id)) > 0),
  name          TEXT NOT NULL,
  is_active     INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);

-- =========================================================
-- 4. admin_users (exactly one HCNS manager account)
-- =========================================================
CREATE TABLE admin_users (
  id            TEXT PRIMARY KEY,
  username      TEXT NOT NULL COLLATE NOCASE UNIQUE CHECK (length(trim(username)) >= 3),
  password_hash TEXT NOT NULL CHECK (password_hash LIKE '$argon2id$%'),
  full_name     TEXT NOT NULL,
  last_login_at TEXT,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
);
CREATE TRIGGER trg_admin_users_single
BEFORE INSERT ON admin_users
WHEN (SELECT COUNT(*) FROM admin_users) >= 1
BEGIN
  SELECT RAISE(ABORT, 'ONLY_ONE_ADMIN_ALLOWED');
END;

-- =========================================================
-- 5. leave_requests
-- =========================================================
CREATE TABLE leave_requests (
  id                TEXT PRIMARY KEY,
  employee_id       TEXT NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  zalo_group_id     TEXT REFERENCES zalo_groups(id) ON DELETE RESTRICT,
  source            TEXT NOT NULL CHECK (source IN ('ZALO', 'ADMIN', 'SYSTEM')),
  source_message_id TEXT,
  raw_message       TEXT,
  leave_type        TEXT NOT NULL CHECK (leave_type IN ('WEEKLY', 'ANNUAL', 'UNPAID', 'COMPENSATORY')),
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
  -- Weekly leave = exactly one session (buổi) on one day, tagged with its ISO week.
  CHECK (leave_type <> 'WEEKLY'
         OR (start_date = end_date AND session <> 'FULL_DAY' AND week_key IS NOT NULL)),
  CHECK (leave_type = 'WEEKLY' OR week_key IS NULL),
  -- Reason mandatory for ANNUAL / UNPAID / COMPENSATORY.
  CHECK (leave_type = 'WEEKLY' OR (reason IS NOT NULL AND length(trim(reason)) > 0)),
  -- Decided requests must carry a decision timestamp; rejections a reason.
  CHECK (status NOT IN ('APPROVED', 'REJECTED') OR decided_at IS NOT NULL),
  CHECK (status <> 'REJECTED' OR (rejection_reason IS NOT NULL AND length(trim(rejection_reason)) > 0))
);

-- Idempotency: the same inbound message can never create two requests.
CREATE UNIQUE INDEX uq_leave_requests_source_message
  ON leave_requests(source, source_message_id)
  WHERE source_message_id IS NOT NULL;

-- Hard DB guarantee for "max 1 weekly session per person per week".
CREATE UNIQUE INDEX uq_leave_requests_weekly_approved
  ON leave_requests(employee_id, week_key)
  WHERE leave_type = 'WEEKLY' AND status = 'APPROVED';

CREATE INDEX idx_leave_requests_emp_dates   ON leave_requests(employee_id, start_date, end_date);
CREATE INDEX idx_leave_requests_status      ON leave_requests(status, created_at);
CREATE INDEX idx_leave_requests_type_status ON leave_requests(leave_type, status);
CREATE INDEX idx_leave_requests_dates       ON leave_requests(start_date, end_date);
CREATE INDEX idx_leave_requests_group       ON leave_requests(zalo_group_id);

-- A decided request (APPROVED / REJECTED) can never change status again.
CREATE TRIGGER trg_leave_requests_final_status
BEFORE UPDATE OF status ON leave_requests
WHEN OLD.status IN ('APPROVED', 'REJECTED') AND NEW.status <> OLD.status
BEGIN
  SELECT RAISE(ABORT, 'LEAVE_REQUEST_ALREADY_DECIDED');
END;

-- =========================================================
-- 6. leave_transactions (append-only annual-leave ledger)
-- =========================================================
CREATE TABLE leave_transactions (
  id                  TEXT PRIMARY KEY,
  employee_id         TEXT NOT NULL,
  year                INTEGER NOT NULL,
  leave_request_id    TEXT REFERENCES leave_requests(id) ON DELETE RESTRICT,
  transaction_type    TEXT NOT NULL
                      CHECK (transaction_type IN ('OPENING_BALANCE', 'CARRY_OVER', 'ADJUSTMENT', 'DEDUCT_ANNUAL')),
  amount_units        INTEGER NOT NULL CHECK (amount_units <> 0),
  balance_after_units INTEGER NOT NULL CHECK (balance_after_units >= 0),
  notes               TEXT,
  created_by          TEXT REFERENCES admin_users(id) ON DELETE RESTRICT,
  created_at          TEXT NOT NULL,

  FOREIGN KEY (employee_id, year) REFERENCES leave_balances(employee_id, year) ON DELETE RESTRICT,
  CHECK (transaction_type <> 'DEDUCT_ANNUAL' OR (amount_units < 0 AND leave_request_id IS NOT NULL)),
  CHECK (transaction_type NOT IN ('OPENING_BALANCE', 'CARRY_OVER') OR amount_units > 0)
);

-- A request can be deducted at most once per year segment (no double deduction).
CREATE UNIQUE INDEX uq_leave_transactions_deduct
  ON leave_transactions(leave_request_id, year)
  WHERE transaction_type = 'DEDUCT_ANNUAL';
-- At most one opening balance per employee per year.
CREATE UNIQUE INDEX uq_leave_transactions_opening
  ON leave_transactions(employee_id, year)
  WHERE transaction_type = 'OPENING_BALANCE';

CREATE INDEX idx_leave_transactions_emp_year ON leave_transactions(employee_id, year, created_at);
CREATE INDEX idx_leave_transactions_request  ON leave_transactions(leave_request_id);

-- Running balance must equal previous ledger sum + amount.
CREATE TRIGGER trg_leave_transactions_running_balance
BEFORE INSERT ON leave_transactions
WHEN NEW.balance_after_units <> (
  SELECT COALESCE(SUM(amount_units), 0) FROM leave_transactions
  WHERE employee_id = NEW.employee_id AND year = NEW.year
) + NEW.amount_units
BEGIN
  SELECT RAISE(ABORT, 'LEDGER_BALANCE_MISMATCH');
END;

-- Deductions only for APPROVED ANNUAL requests of the same employee.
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

CREATE TRIGGER trg_leave_transactions_no_update
BEFORE UPDATE ON leave_transactions
BEGIN
  SELECT RAISE(ABORT, 'LEDGER_IS_APPEND_ONLY');
END;
CREATE TRIGGER trg_leave_transactions_no_delete
BEFORE DELETE ON leave_transactions
BEGIN
  SELECT RAISE(ABORT, 'LEDGER_IS_APPEND_ONLY');
END;

-- =========================================================
-- 7. sessions (admin login sessions; id = sha256(token))
-- =========================================================
CREATE TABLE sessions (
  id           TEXT PRIMARY KEY,
  admin_id     TEXT NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
  csrf_token   TEXT NOT NULL,
  expires_at   TEXT NOT NULL,
  ip_address   TEXT,
  user_agent   TEXT,
  created_at   TEXT NOT NULL,
  last_seen_at TEXT NOT NULL
);
CREATE INDEX idx_sessions_admin   ON sessions(admin_id);
CREATE INDEX idx_sessions_expires ON sessions(expires_at);

-- =========================================================
-- 8. audit_logs (append-only)
-- =========================================================
CREATE TABLE audit_logs (
  id          TEXT PRIMARY KEY,
  actor_type  TEXT NOT NULL CHECK (actor_type IN ('ADMIN', 'SYSTEM', 'BOT')),
  admin_id    TEXT REFERENCES admin_users(id),
  action      TEXT NOT NULL,
  target_type TEXT,
  target_id   TEXT,
  details     TEXT CHECK (details IS NULL OR json_valid(details)),
  ip_address  TEXT,
  created_at  TEXT NOT NULL
);
CREATE INDEX idx_audit_logs_created ON audit_logs(created_at);
CREATE INDEX idx_audit_logs_action  ON audit_logs(action, created_at);
CREATE INDEX idx_audit_logs_target  ON audit_logs(target_type, target_id);

CREATE TRIGGER trg_audit_logs_no_update
BEFORE UPDATE ON audit_logs
BEGIN
  SELECT RAISE(ABORT, 'AUDIT_LOG_IS_APPEND_ONLY');
END;
CREATE TRIGGER trg_audit_logs_no_delete
BEFORE DELETE ON audit_logs
BEGIN
  SELECT RAISE(ABORT, 'AUDIT_LOG_IS_APPEND_ONLY');
END;

-- =========================================================
-- Derived balance view (single source of truth = ledger + requests)
-- =========================================================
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
  (SELECT COUNT(*) FROM leave_requests r
    WHERE r.employee_id = b.employee_id AND r.leave_type = 'WEEKLY' AND r.status = 'APPROVED'
      AND CAST(substr(r.start_date, 1, 4) AS INTEGER) = b.year)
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
`;
