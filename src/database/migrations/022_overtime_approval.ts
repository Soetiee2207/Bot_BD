/**
 * Migration 022 – Approval workflow for `overtime_records`.
 *
 * - Existing overtime records default to `APPROVED` (already credited to comp_hour_transactions).
 * - New Zalo `tc` submissions are created as `PENDING` and only credit comp hours / sync
 *   to WorkSchedule & Timesheet once approved by a manager.
 */
export const MIGRATION_022_SQL = `
ALTER TABLE overtime_records ADD COLUMN status TEXT NOT NULL DEFAULT 'APPROVED' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED'));
ALTER TABLE overtime_records ADD COLUMN decided_by TEXT REFERENCES admin_users(id) ON DELETE SET NULL;
ALTER TABLE overtime_records ADD COLUMN decided_at TEXT;
ALTER TABLE overtime_records ADD COLUMN rejection_reason TEXT;
ALTER TABLE overtime_records ADD COLUMN zalo_group_id TEXT REFERENCES zalo_groups(id) ON DELETE SET NULL;
ALTER TABLE overtime_records ADD COLUMN zalo_bot_id TEXT REFERENCES zalo_bots(id) ON DELETE SET NULL;
CREATE INDEX idx_overtime_records_status ON overtime_records(status, is_deleted, work_date DESC);
`;
