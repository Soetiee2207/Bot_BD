import { AsyncLocalStorage } from 'node:async_hooks';
import type { Db } from './connection.js';

export type DbDialect = 'sqlite' | 'postgres';

/**
 * Unified async database interface implemented by both:
 * - `SqliteAsyncDb` (wrapping `better-sqlite3` for local desktop & fast offline tests)
 * - `PgDatabase` (wrapping `pg.Pool` for Supabase PostgreSQL on Render Free)
 */
export interface AsyncDb {
  readonly dialect: DbDialect;
  readonly inTransaction: boolean;
  /** Underlying SQLite handle when `dialect === 'sqlite'` (for WAL hot backup & legacy migrations). */
  readonly rawSqlite?: Db;
  query<T = Record<string, unknown>>(
    sql: string,
    params?: unknown[] | Record<string, unknown>,
  ): Promise<T[]>;
  queryOne<T = Record<string, unknown>>(
    sql: string,
    params?: unknown[] | Record<string, unknown>,
  ): Promise<T | null>;
  execute(
    sql: string,
    params?: unknown[] | Record<string, unknown>,
  ): Promise<{ rowCount: number }>;
  transaction<T>(fn: () => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

/**
 * Translates minor PostgreSQL syntax constructs back to SQLite when running
 * unified repositories against local SQLite (`better-sqlite3`).
 */
export function normalizeSqlForSqlite(sql: string): string {
  return sql
    .replace(/::(?:text|int|integer|bigint|double precision|numeric|date)\b/gi, '')
    .replace(/\bILIKE\b/gi, 'LIKE')
    .replace(/\bFOR\s+UPDATE(?:\s+SKIP\s+LOCKED)?\b/gi, '');
}

interface SqliteTxContext {
  savepointDepth: number;
}

const sqliteTxStorage = new AsyncLocalStorage<SqliteTxContext>();
// Serialize async BEGIN IMMEDIATE transactions per SQLite file path inside the same
// Node.js process so two handles never deadlock better-sqlite3's synchronous busy_timeout.
const sqliteFileTxTail = new Map<string, Promise<void>>();

/**
 * Async wrapper around `better-sqlite3` that supports `async/await` inside
 * `BEGIN IMMEDIATE` transactions (serialized via a promise mutex) and nested `SAVEPOINT`s.
 */
export class SqliteAsyncDb implements AsyncDb {
  readonly dialect = 'sqlite' as const;
  private txTail: Promise<void> = Promise.resolve();

  constructor(private readonly db: Db) {}

  get rawSqlite(): Db {
    return this.db;
  }

  get inTransaction(): boolean {
    return sqliteTxStorage.getStore() !== undefined || this.db.inTransaction;
  }

  private runStmt<T>(
    mode: 'all' | 'get' | 'run',
    sql: string,
    params?: unknown[] | Record<string, unknown>,
  ): T {
    const stmt = this.db.prepare(normalizeSqlForSqlite(sql));
    if (params === undefined) {
      return stmt[mode]() as T;
    }
    if (Array.isArray(params)) {
      return stmt[mode](...params.map((v) => (v === undefined ? null : v))) as T;
    }
    const sanitized: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(params)) {
      sanitized[k] = v === undefined ? null : v;
    }
    return stmt[mode](sanitized) as T;
  }

  async query<T = Record<string, unknown>>(
    sql: string,
    params?: unknown[] | Record<string, unknown>,
  ): Promise<T[]> {
    return this.runStmt<T[]>('all', sql, params);
  }

  async queryOne<T = Record<string, unknown>>(
    sql: string,
    params?: unknown[] | Record<string, unknown>,
  ): Promise<T | null> {
    const row = this.runStmt<T | undefined>('get', sql, params);
    return row ?? null;
  }

  async execute(
    sql: string,
    params?: unknown[] | Record<string, unknown>,
  ): Promise<{ rowCount: number }> {
    const res = this.runStmt<{ changes: number }>('run', sql, params);
    return { rowCount: res.changes ?? 0 };
  }

  async transaction<T>(fn: () => Promise<T>): Promise<T> {
    const active = sqliteTxStorage.getStore();
    if (active) {
      const spName = `sp_${active.savepointDepth + 1}`;
      this.db.exec(`SAVEPOINT ${spName}`);
      active.savepointDepth += 1;
      try {
        const result = await fn();
        this.db.exec(`RELEASE SAVEPOINT ${spName}`);
        return result;
      } catch (err) {
        this.db.exec(`ROLLBACK TO SAVEPOINT ${spName}`);
        this.db.exec(`RELEASE SAVEPOINT ${spName}`);
        throw err;
      } finally {
        active.savepointDepth -= 1;
      }
    }

    // Serialize top-level async transactions on this connection (and across handles to the same file)
    let releaseLock!: () => void;
    const lockKey = this.db.memory ? null : this.db.name;
    const prev = lockKey ? (sqliteFileTxTail.get(lockKey) ?? Promise.resolve()) : this.txTail;
    const next = new Promise<void>((resolve) => {
      releaseLock = resolve;
    });
    if (lockKey) {
      sqliteFileTxTail.set(lockKey, next);
    }
    this.txTail = next;
    await prev;

    try {
      this.db.exec('BEGIN IMMEDIATE');
      const result = await sqliteTxStorage.run({ savepointDepth: 0 }, fn);
      this.db.exec('COMMIT');
      return result;
    } catch (err) {
      if (this.db.inTransaction) {
        try {
          this.db.exec('ROLLBACK');
        } catch {
          // ignore rollback error
        }
      }
      throw err;
    } finally {
      releaseLock();
      if (lockKey && sqliteFileTxTail.get(lockKey) === next) {
        sqliteFileTxTail.delete(lockKey);
      }
    }
  }

  async close(): Promise<void> {
    this.db.close();
  }
}

export function wrapSqliteDb(db: Db): AsyncDb {
  return new SqliteAsyncDb(db);
}

export async function inAsyncTransaction<T>(db: AsyncDb, fn: () => Promise<T>): Promise<T> {
  return db.transaction(fn);
}
