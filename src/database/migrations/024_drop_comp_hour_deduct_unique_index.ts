/**
 * Migration 024 – Drop `uq_comp_hour_tx_deduct_req` unique partial index.
 *
 * `comp_hour_transactions` is an append-only ledger. Initial approval idempotency
 * is already enforced inside `BEGIN IMMEDIATE` via `hasDeductionForLeaveRequest()`.
 * Keeping a unique index on `(ref_leave_request_id) WHERE delta_hours < 0` prevents
 * `recalculateForLeaveUpdate()` from attaching `ref_leave_request_id` when increasing
 * or re-enabling `COMPENSATORY` hours on an edited leave request.
 */
export const MIGRATION_024_SQL = `
DROP INDEX IF EXISTS uq_comp_hour_tx_deduct_req;
`;
