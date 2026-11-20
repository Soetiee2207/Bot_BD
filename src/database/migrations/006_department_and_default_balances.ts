/**
 * Migration 006 – Add `department` column to `employees` (defaulting existing
 * rows to 'HCNS') and backfill default annual leave balances (15 days/year,
 * 2 days/month, 15 opening days) for any existing employees missing a config
 * for the current business year (Asia/Ho_Chi_Minh).
 */
export const MIGRATION_006_SQL = `
ALTER TABLE employees ADD COLUMN department TEXT;

UPDATE employees
SET department = 'HCNS'
WHERE department IS NULL OR length(trim(department)) = 0;

INSERT INTO leave_balances (
  id, employee_id, year, annual_limit_units, monthly_limit_units, created_at, updated_at
)
SELECT
  lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', abs(random()) % 4 + 1, 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6))),
  e.id,
  CAST(strftime('%Y', 'now', '+7 hours') AS INTEGER),
  30,
  4,
  strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
  strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
FROM employees e
WHERE NOT EXISTS (
  SELECT 1
  FROM leave_balances b
  WHERE b.employee_id = e.id
    AND b.year = CAST(strftime('%Y', 'now', '+7 hours') AS INTEGER)
);

INSERT INTO leave_transactions (
  id, employee_id, year, leave_request_id, transaction_type,
  amount_units, balance_after_units, notes, created_by, created_at
)
SELECT
  lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-' || substr('89ab', abs(random()) % 4 + 1, 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6))),
  b.employee_id,
  b.year,
  NULL,
  'OPENING_BALANCE',
  30,
  30,
  'Quỹ phép mặc định 15 ngày/năm (2 ngày/tháng)',
  NULL,
  strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
FROM leave_balances b
WHERE b.year = CAST(strftime('%Y', 'now', '+7 hours') AS INTEGER)
  AND NOT EXISTS (
    SELECT 1
    FROM leave_transactions t
    WHERE t.employee_id = b.employee_id
      AND t.year = b.year
  );
`;
