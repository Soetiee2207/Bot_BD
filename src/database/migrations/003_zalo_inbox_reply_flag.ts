export const MIGRATION_003_SQL = `
ALTER TABLE zalo_inbox_events
  ADD COLUMN reply_sent INTEGER NOT NULL DEFAULT 0 CHECK (reply_sent IN (0, 1));
`;
