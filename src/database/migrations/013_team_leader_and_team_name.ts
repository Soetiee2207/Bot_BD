/**
 * Migration 013 – Add team leader authorization (`can_register_zalo`) and
 * `team_name` to `employees`.
 *
 * - `can_register_zalo` defaults to 0 (admin/`baoduong` explicitly checks Team Leaders).
 * - Backfills `team_name` from existing `position` strings where obvious.
 */
export const MIGRATION_013_SQL = `
ALTER TABLE employees ADD COLUMN can_register_zalo INTEGER NOT NULL DEFAULT 0
  CHECK (can_register_zalo IN (0, 1));

ALTER TABLE employees ADD COLUMN team_name TEXT;

CREATE INDEX idx_employees_team_name ON employees(team_name);
CREATE INDEX idx_employees_can_register_zalo ON employees(can_register_zalo);

UPDATE employees
SET team_name = CASE
  WHEN lower(COALESCE(position, '')) LIKE '%lái máy%' THEN 'Tổ Máy'
  WHEN lower(COALESCE(position, '')) LIKE '%cảnh quan%' THEN 'Tổ Cảnh quan'
  WHEN lower(COALESCE(position, '')) LIKE '%phun tưới%'
    OR lower(COALESCE(position, '')) LIKE '%bvtv%' THEN 'Tổ Phun tưới & BVTV'
  ELSE team_name
END
WHERE team_name IS NULL AND position IS NOT NULL;
`;
