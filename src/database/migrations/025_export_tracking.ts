/**
 * Migration 025 – Export tracking columns for leave_requests and overtime_records.
 *
 * Tracks when and by whom an APPROVED leave request or overtime record was
 * exported to Excel, so subsequent exports can include only newly approved
 * (unexported) records and avoid duplicate entries.
 */
export const MIGRATION_025_SQL = `
ALTER TABLE leave_requests ADD COLUMN exported_at TEXT;
ALTER TABLE leave_requests ADD COLUMN exported_by TEXT;
CREATE INDEX IF NOT EXISTS idx_leave_requests_export_status
  ON leave_requests(status, exported_at) WHERE is_deleted = 0;

ALTER TABLE overtime_records ADD COLUMN exported_at TEXT;
ALTER TABLE overtime_records ADD COLUMN exported_by TEXT;
CREATE INDEX IF NOT EXISTS idx_overtime_records_export_status
  ON overtime_records(status, exported_at) WHERE is_deleted = 0;
`;
