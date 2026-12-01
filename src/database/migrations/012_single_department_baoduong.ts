/**
 * Migration 012 – Convert the system exclusively to Phòng Bảo Dưỡng (BD).
 *
 * - Removes `hcns` / `hcns_admin` accounts safely (preserving append-only
 *   `leave_transactions` and `audit_logs` integrity by reassigning references
 *   to `admin`).
 * - Renames `baotribaoduong` -> `baoduong` while preserving its `password_hash`.
 * - Removes the `hcns` Zalo bot and promotes the Bảo Dưỡng bot as `is_default = 1`.
 * - Deactivates legacy HCNS-only employees & groups and deletes HCNS templates/positions.
 */
export const MIGRATION_012_SQL = `
-- 1. If legacy hcns_admin exists without an admin account, convert it in-place to admin
UPDATE admin_users
SET username = 'admin',
    full_name = 'Quản trị viên hệ thống',
    role = 'SUPER_ADMIN',
    department = NULL,
    is_active = 1,
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE LOWER(username) = 'hcns_admin'
  AND NOT EXISTS (SELECT 1 FROM admin_users WHERE LOWER(username) = 'admin');

-- 2. Reassign any references from remaining hcns / hcns_admin accounts to admin, then delete them
UPDATE leave_requests
SET decided_by = (SELECT id FROM admin_users WHERE LOWER(username) = 'admin' LIMIT 1)
WHERE decided_by IN (SELECT id FROM admin_users WHERE LOWER(username) IN ('hcns', 'hcns_admin'))
  AND EXISTS (SELECT 1 FROM admin_users WHERE LOWER(username) = 'admin');

UPDATE work_schedule_templates
SET uploaded_by = (SELECT id FROM admin_users WHERE LOWER(username) = 'admin' LIMIT 1)
WHERE uploaded_by IN (SELECT id FROM admin_users WHERE LOWER(username) IN ('hcns', 'hcns_admin'))
  AND EXISTS (SELECT 1 FROM admin_users WHERE LOWER(username) = 'admin');

DELETE FROM sessions
WHERE admin_id IN (SELECT id FROM admin_users WHERE LOWER(username) IN ('hcns', 'hcns_admin'));

DROP TRIGGER IF EXISTS trg_leave_transactions_no_update;
UPDATE leave_transactions
SET created_by = (SELECT id FROM admin_users WHERE LOWER(username) = 'admin' LIMIT 1)
WHERE created_by IN (SELECT id FROM admin_users WHERE LOWER(username) IN ('hcns', 'hcns_admin'))
  AND EXISTS (SELECT 1 FROM admin_users WHERE LOWER(username) = 'admin');
CREATE TRIGGER trg_leave_transactions_no_update
BEFORE UPDATE ON leave_transactions
BEGIN
  SELECT RAISE(ABORT, 'LEDGER_IS_APPEND_ONLY');
END;

DROP TRIGGER IF EXISTS trg_audit_logs_no_update;
UPDATE audit_logs
SET admin_id = (SELECT id FROM admin_users WHERE LOWER(username) = 'admin' LIMIT 1)
WHERE admin_id IN (SELECT id FROM admin_users WHERE LOWER(username) IN ('hcns', 'hcns_admin'))
  AND EXISTS (SELECT 1 FROM admin_users WHERE LOWER(username) = 'admin');
CREATE TRIGGER trg_audit_logs_no_update
BEFORE UPDATE ON audit_logs
BEGIN
  SELECT RAISE(ABORT, 'AUDIT_LOG_IS_APPEND_ONLY');
END;

DELETE FROM admin_users
WHERE LOWER(username) IN ('hcns', 'hcns_admin');

-- 3. Rename baotribaoduong -> baoduong (preserving password_hash and existing full_name)
UPDATE admin_users
SET username = 'baoduong',
    full_name = CASE
      WHEN full_name IS NULL OR length(trim(full_name)) = 0 THEN 'Quản lý Bảo Dưỡng'
      ELSE full_name
    END,
    department = 'BD',
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE LOWER(username) = 'baotribaoduong'
  AND NOT EXISTS (SELECT 1 FROM admin_users WHERE LOWER(username) = 'baoduong');

-- 4. Remove HCNS Zalo bot & deactivate its old groups, then ensure Bảo Dưỡng bot is default
DELETE FROM bot_message_templates
WHERE bot_id IN (
  SELECT id FROM zalo_bots WHERE LOWER(code) = 'hcns' OR LOWER(trim(department)) = 'hcns'
);

DELETE FROM zalo_inbox_events
WHERE bot_id IN (
  SELECT id FROM zalo_bots WHERE LOWER(code) = 'hcns' OR LOWER(trim(department)) = 'hcns'
);

UPDATE leave_requests
SET zalo_bot_id = NULL
WHERE zalo_bot_id IN (
  SELECT id FROM zalo_bots WHERE LOWER(code) = 'hcns' OR LOWER(trim(department)) = 'hcns'
);

UPDATE zalo_groups
SET is_active = 0,
    bot_id = NULL,
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE bot_id IN (
  SELECT id FROM zalo_bots WHERE LOWER(code) = 'hcns' OR LOWER(trim(department)) = 'hcns'
);

DELETE FROM zalo_bots
WHERE LOWER(code) = 'hcns' OR LOWER(trim(department)) = 'hcns';

UPDATE zalo_bots
SET is_default = 1,
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE id = (
  SELECT id FROM zalo_bots
  ORDER BY CASE WHEN lower(trim(department)) IN ('bd', 'bảo dưỡng', 'bao duong') THEN 0 ELSE 1 END,
           is_active DESC,
           created_at ASC
  LIMIT 1
)
AND NOT EXISTS (SELECT 1 FROM zalo_bots WHERE is_default = 1);

-- 5. Clean up HCNS-only positions/schedules and deactivate HCNS employees (preserving ledger FKs)
DELETE FROM department_positions WHERE lower(trim(department)) = 'hcns';
DELETE FROM work_schedule_weeks WHERE lower(trim(department)) = 'hcns';
DELETE FROM work_schedule_templates WHERE lower(trim(department)) = 'hcns';

UPDATE employees
SET is_active = 0,
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE lower(trim(COALESCE(department, ''))) = 'hcns';
`;
