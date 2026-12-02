/**
 * Migration 018 – Add `bot_scope` to `zalo_bots` so Phòng Bảo Dưỡng can run
 * dedicated bots with isolated command & reply scopes:
 * - `LEAVE`       : only leave/overtime commands (xnt, xnp, xnol, xnb, ..., dc, huy, tc, tracuu)
 * - `WORK_REPORT` : only daily work report & daily plan commands (baocaongay, baocaongaybs, kehoachngay, kehoachngaybs)
 * - `BOTH`        : legacy combined mode (delegates to group_type)
 */
export const MIGRATION_018_SQL = `
ALTER TABLE zalo_bots ADD COLUMN bot_scope TEXT NOT NULL DEFAULT 'BOTH'
  CHECK (bot_scope IN ('LEAVE', 'WORK_REPORT', 'BOTH'));
`;
