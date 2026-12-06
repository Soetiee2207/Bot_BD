/**
 * Migration 021 – Store overtime start_time and end_time (HH:MM) on `overtime_records`.
 *
 * Existing rows remain valid with NULL start_time/end_time; all new Zalo `tc`
 * commands and admin UI entries record the exact time range and auto-calculate `hours`.
 */
export const MIGRATION_021_SQL = `
ALTER TABLE overtime_records ADD COLUMN start_time TEXT;
ALTER TABLE overtime_records ADD COLUMN end_time   TEXT;
`;
