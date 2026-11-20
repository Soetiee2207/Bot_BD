export const MIGRATION_007_SQL = `
-- Allow self-service cancellation via Zalo ('Nhân viên tự hủy đơn qua Zalo')
-- to transition an APPROVED leave request to REJECTED, while still blocking
-- any other status transitions on already-decided requests.
DROP TRIGGER IF EXISTS trg_leave_requests_final_status;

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
`;
