/**
 * Migration 009 – Add nullable `position` (Chức vụ) column to `employees`.
 */
export const MIGRATION_009_SQL = `
ALTER TABLE employees ADD COLUMN position TEXT;
`;
