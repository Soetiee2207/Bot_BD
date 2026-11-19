import { sha256Hex } from '../../shared/ids.js';
import { inImmediateTransaction, type Db } from '../connection.js';
import { MIGRATION_001_SQL } from './001_initial_schema.js';
import { MIGRATION_002_SQL } from './002_zalo_inbox.js';
import { MIGRATION_003_SQL } from './003_zalo_inbox_reply_flag.js';
import { MIGRATION_004_SQL } from './004_weekly_reports.js';

export interface Migration {
  version: number;
  name: string;
  sql: string;
}

/** Ordered list of migrations. Append new entries; never edit applied ones. */
export const MIGRATIONS: readonly Migration[] = [
  { version: 1, name: 'initial_schema', sql: MIGRATION_001_SQL },
  { version: 2, name: 'zalo_inbox', sql: MIGRATION_002_SQL },
  { version: 3, name: 'zalo_inbox_reply_flag', sql: MIGRATION_003_SQL },
  { version: 4, name: 'weekly_reports', sql: MIGRATION_004_SQL },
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
  }

  const row = db.prepare('SELECT MAX(version) AS v FROM schema_migrations').get() as {
    v: number | null;
  };
  return { applied, alreadyApplied, currentVersion: row.v ?? 0 };
}
