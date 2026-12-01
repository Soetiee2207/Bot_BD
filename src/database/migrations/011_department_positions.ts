/**
 * Migration 011 – Create `department_positions` table to store distinct job
 * positions (Chức vụ) auto-extracted when importing department work schedules.
 */
export const MIGRATION_011_SQL = `
CREATE TABLE department_positions (
  id         TEXT PRIMARY KEY,
  department TEXT NOT NULL CHECK (length(trim(department)) > 0),
  name       TEXT NOT NULL CHECK (length(trim(name)) > 0),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (department, name COLLATE NOCASE)
);

CREATE INDEX idx_department_positions_dept_sort
  ON department_positions(department, sort_order, name);
`;
