import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

export type Db = Database.Database;

export interface OpenDatabaseOptions {
  busyTimeoutMs?: number;
  readonly?: boolean;
}

/**
 * Opens a SQLite connection with the pragmas required by the design:
 * WAL journal, foreign keys ON, busy timeout (wait instead of failing when
 * another connection holds the write lock).
 */
export function openDatabase(filePath: string, opts: OpenDatabaseOptions = {}): Db {
  const inMemory = filePath === ':memory:';
  if (!inMemory) {
    fs.mkdirSync(path.dirname(path.resolve(filePath)), { recursive: true });
  }
  const db = new Database(filePath, { readonly: opts.readonly ?? false });
  db.pragma(`busy_timeout = ${Math.max(0, Math.floor(opts.busyTimeoutMs ?? 5000))}`);
  if (!inMemory) {
    db.pragma('journal_mode = WAL');
  }
  db.pragma('synchronous = NORMAL');
  db.pragma('foreign_keys = ON');

  const fk = db.pragma('foreign_keys', { simple: true });
  if (fk !== 1) {
    db.close();
    throw new Error('SQLite foreign_keys pragma could not be enabled');
  }
  return db;
}

/**
 * Runs `fn` inside a `BEGIN IMMEDIATE` transaction: the write lock is taken up
 * front, so check-then-write sequences (weekly limit, balance check) are
 * serialised across connections/processes. Rolls back on any thrown error.
 */
export function inImmediateTransaction<T>(db: Db, fn: () => T): T {
  if (db.inTransaction) {
    // Already inside a transaction (nested call) – better-sqlite3 uses savepoints.
    return db.transaction(fn)();
  }
  return db.transaction(fn).immediate();
}
