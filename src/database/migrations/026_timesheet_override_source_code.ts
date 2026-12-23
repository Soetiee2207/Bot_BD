/**
 * Migration 026 – Add source_code column to timesheet_cell_overrides.
 *
 * Preserves the original reason code when a manual override sets symbol `O`
 * (e.g., `NT`, `NBH`, `NỐ`, `NCỐ`, `NTS`, `NKL`) or `B` (`NB-4`, `NBG`).
 */
export const MIGRATION_026_SQL = `
ALTER TABLE timesheet_cell_overrides ADD COLUMN source_code TEXT;
`;
