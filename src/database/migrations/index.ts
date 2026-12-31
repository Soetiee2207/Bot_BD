import { sha256Hex } from '../../shared/ids.js';
import { inImmediateTransaction, type Db } from '../connection.js';
import { MIGRATION_001_SQL } from './001_initial_schema.js';
import { MIGRATION_002_SQL } from './002_zalo_inbox.js';
import { MIGRATION_003_SQL } from './003_zalo_inbox_reply_flag.js';
import { MIGRATION_004_SQL } from './004_weekly_reports.js';
import { MIGRATION_005_SQL } from './005_weekly_one_day_per_week.js';
import { MIGRATION_006_SQL } from './006_department_and_default_balances.js';
import { MIGRATION_007_SQL } from './007_allow_self_cancel_leave_request.js';
import { MIGRATION_008_SQL } from './008_multi_bot_and_rbac.js';
import { MIGRATION_009_SQL } from './009_employee_position.js';
import { MIGRATION_010_SQL } from './010_leave_types_and_work_schedules.js';
import { MIGRATION_011_SQL } from './011_department_positions.js';
import { MIGRATION_012_SQL } from './012_single_department_baoduong.js';
import { MIGRATION_013_SQL } from './013_team_leader_and_team_name.js';
import { MIGRATION_014_SQL } from './014_overtime_and_comp_hours.js';
import { MIGRATION_015_SQL } from './015_work_reports_and_daily_plans.js';
import { MIGRATION_016_SQL } from './016_soft_delete_support.js';
import { MIGRATION_017_SQL } from './017_employee_zalo_bot_links.js';
import { MIGRATION_018_SQL } from './018_zalo_bot_scope.js';
import { MIGRATION_019_SQL } from './019_split_bvtv_team_key.js';
import { MIGRATION_020_SQL } from './020_timesheets.js';
import { MIGRATION_021_SQL } from './021_overtime_time_range.js';
import { MIGRATION_022_SQL } from './022_overtime_approval.js';
import { MIGRATION_023_SQL } from './023_work_report_deadline_settings.js';
import { MIGRATION_024_SQL } from './024_drop_comp_hour_deduct_unique_index.js';
import { MIGRATION_025_SQL } from './025_export_tracking.js';
import { MIGRATION_026_SQL } from './026_timesheet_override_source_code.js';
import { MIGRATION_027_SQL } from './027_weekly_maintenance_reports.js';
import { MIGRATION_028_SQL } from './028_relax_leave_reason_check.js';
import { MIGRATION_029_SQL } from './029_cancelled_status_and_interactive_grids.js';
import { MIGRATION_030_SQL } from './030_shift_formula_and_meals.js';
import { MIGRATION_031_SQL } from './031_hrm_sync_and_locks.js';
import { MIGRATION_032_SQL } from './032_extend_sync_topics.js';

export interface Migration {
  version: number;
  name: string;
  sql: string;
  disableForeignKeys?: boolean;
}

/** Ordered list of migrations. Append new entries; never edit applied ones. */
export const MIGRATIONS: readonly Migration[] = [
  { version: 1, name: 'initial_schema', sql: MIGRATION_001_SQL },
  { version: 2, name: 'zalo_inbox', sql: MIGRATION_002_SQL },
  { version: 3, name: 'zalo_inbox_reply_flag', sql: MIGRATION_003_SQL },
  { version: 4, name: 'weekly_reports', sql: MIGRATION_004_SQL },
  { version: 5, name: 'weekly_one_day_per_week', sql: MIGRATION_005_SQL, disableForeignKeys: true },
  { version: 6, name: 'department_and_default_balances', sql: MIGRATION_006_SQL },
  { version: 7, name: 'allow_self_cancel_leave_request', sql: MIGRATION_007_SQL },
  { version: 8, name: 'multi_bot_and_rbac', sql: MIGRATION_008_SQL },
  { version: 9, name: 'employee_position', sql: MIGRATION_009_SQL },
  { version: 10, name: 'leave_types_and_work_schedules', sql: MIGRATION_010_SQL, disableForeignKeys: true },
  { version: 11, name: 'department_positions', sql: MIGRATION_011_SQL },
  { version: 12, name: 'single_department_baoduong', sql: MIGRATION_012_SQL },
  { version: 13, name: 'team_leader_and_team_name', sql: MIGRATION_013_SQL },
  { version: 14, name: 'overtime_and_comp_hours', sql: MIGRATION_014_SQL },
  { version: 15, name: 'work_reports_and_daily_plans', sql: MIGRATION_015_SQL },
  { version: 16, name: 'soft_delete_support', sql: MIGRATION_016_SQL },
  { version: 17, name: 'employee_zalo_bot_links', sql: MIGRATION_017_SQL },
  { version: 18, name: 'zalo_bot_scope', sql: MIGRATION_018_SQL },
  { version: 19, name: 'split_bvtv_team_key', sql: MIGRATION_019_SQL, disableForeignKeys: true },
  { version: 20, name: 'timesheets', sql: MIGRATION_020_SQL },
  { version: 21, name: 'overtime_time_range', sql: MIGRATION_021_SQL },
  { version: 22, name: 'overtime_approval', sql: MIGRATION_022_SQL },
  { version: 23, name: 'work_report_deadline_settings', sql: MIGRATION_023_SQL },
  { version: 24, name: 'drop_comp_hour_deduct_unique_index', sql: MIGRATION_024_SQL },
  { version: 25, name: 'export_tracking', sql: MIGRATION_025_SQL },
  { version: 26, name: 'timesheet_override_source_code', sql: MIGRATION_026_SQL },
  { version: 27, name: 'weekly_maintenance_reports', sql: MIGRATION_027_SQL },
  { version: 28, name: 'relax_leave_reason_check', sql: MIGRATION_028_SQL, disableForeignKeys: true },
  { version: 29, name: 'cancelled_status_and_interactive_grids', sql: MIGRATION_029_SQL, disableForeignKeys: true },
  { version: 30, name: 'shift_formula_and_meals', sql: MIGRATION_030_SQL },
  { version: 31, name: 'hrm_sync_and_locks', sql: MIGRATION_031_SQL },
  { version: 32, name: 'extend_sync_topics', sql: MIGRATION_032_SQL, disableForeignKeys: true },
];

export interface MigrationResult {
  applied: number[];
  alreadyApplied: number[];
  currentVersion: number;
}

function checksum(sql: string): string {
  return sha256Hex(sql.replace(/\r\n/g, '\n').trim());
}

/**
 * Applies pending migrations, each inside its own IMMEDIATE transaction.
 * Safe to run repeatedly (idempotent). Refuses to continue if an applied
 * migration's SQL was modified afterwards (checksum mismatch).
 */
export function runMigrations(db: Db, migrations: readonly Migration[] = MIGRATIONS): MigrationResult {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version    INTEGER PRIMARY KEY,
      name       TEXT NOT NULL,
      checksum   TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const sorted = [...migrations].sort((a, b) => a.version - b.version);
  const seen = new Set<number>();
  for (const m of sorted) {
    if (seen.has(m.version)) throw new Error(`Duplicate migration version ${m.version}`);
    seen.add(m.version);
  }

  const getApplied = db.prepare<[number], { version: number; checksum: string }>(
    'SELECT version, checksum FROM schema_migrations WHERE version = ?',
  );
  const insertApplied = db.prepare(
    'INSERT INTO schema_migrations (version, name, checksum, applied_at) VALUES (?, ?, ?, ?)',
  );

  const applied: number[] = [];
  const alreadyApplied: number[] = [];

  for (const m of sorted) {
    const sum = checksum(m.sql);
    const fkWasOn = db.pragma('foreign_keys', { simple: true }) === 1;
    const needFkOff = Boolean(m.disableForeignKeys && fkWasOn && !db.inTransaction);
    if (needFkOff) {
      db.pragma('foreign_keys = OFF');
    }
    try {
      inImmediateTransaction(db, () => {
        // Re-check inside the write lock: another process may have just applied it.
        const existing = getApplied.get(m.version);
        if (existing) {
          if (existing.checksum !== sum) {
            throw new Error(
              `Migration ${m.version}_${m.name} was modified after being applied (checksum mismatch)`,
            );
          }
          alreadyApplied.push(m.version);
          return;
        }
        db.exec(m.sql);
        insertApplied.run(m.version, m.name, sum, new Date().toISOString());
        applied.push(m.version);
      });
    } finally {
      if (needFkOff) {
        db.pragma('foreign_keys = ON');
      }
    }
  }

  const row = db.prepare('SELECT MAX(version) AS v FROM schema_migrations').get() as {
    v: number | null;
  };
  return { applied, alreadyApplied, currentVersion: row.v ?? 0 };
}
