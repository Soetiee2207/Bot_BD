import { AsyncLocalStorage } from 'node:async_hooks';
import pg from 'pg';
import type { AsyncDb } from './async-db.js';
import { compileSqlForPg } from './sql-compat.js';

export interface PgQueryable {
  query<T extends pg.QueryResultRow = pg.QueryResultRow>(
    text: string,
    values?: unknown[],
  ): Promise<pg.QueryResult<T>>;
}

export interface OpenPostgresOptions {
  maxConnections?: number;
  idleTimeoutMs?: number;
  connectionTimeoutMs?: number;
  ssl?: boolean | { rejectUnauthorized: boolean };
}

interface TxContext {
  client: pg.PoolClient;
  savepointDepth: number;
  afterCommitCallbacks: Array<() => void>;
}

const txStorage = new AsyncLocalStorage<TxContext>();

/**
 * Lightweight PostgreSQL wrapper supporting:
 * - Parameterized queries (`$1` or SQLite-style `?` / `@named` via `compileSqlForPg`)
 * - Transparent nested transactions using `AsyncLocalStorage` + PostgreSQL `SAVEPOINT`s
 */
export class PgDatabase implements AsyncDb {
  readonly dialect = 'postgres' as const;

  constructor(private readonly pool: pg.Pool) {}

  get rawPool(): pg.Pool {
    return this.pool;
  }

  private get runner(): PgQueryable {
    return txStorage.getStore()?.client ?? this.pool;
  }

  get inTransaction(): boolean {
    return txStorage.getStore() !== undefined;
  }

  async query<T = Record<string, unknown>>(
    sql: string,
    params?: unknown[] | Record<string, unknown>,
  ): Promise<T[]> {
    const compiled = compileSqlForPg(sql, params);
    const res = await this.runner.query(compiled.text, compiled.values);
    return res.rows as T[];
  }

  async queryOne<T = Record<string, unknown>>(
    sql: string,
    params?: unknown[] | Record<string, unknown>,
  ): Promise<T | null> {
    const rows = await this.query<T>(sql, params);
    return rows[0] ?? null;
  }

  async execute(
    sql: string,
    params?: unknown[] | Record<string, unknown>,
  ): Promise<{ rowCount: number }> {
    const compiled = compileSqlForPg(sql, params);
    const res = await this.runner.query(compiled.text, compiled.values);
    return { rowCount: res.rowCount ?? 0 };
  }

  afterCommit(cb: () => void): void {
    const active = txStorage.getStore();
    if (active) {
      active.afterCommitCallbacks.push(cb);
      return;
    }
    try {
      cb();
    } catch {
      // Post-commit hooks are best-effort and must never break the caller
    }
  }

  async transaction<T>(fn: () => Promise<T>): Promise<T> {
    const active = txStorage.getStore();
    if (active) {
      const spName = `sp_${active.savepointDepth + 1}`;
      const beforeLen = active.afterCommitCallbacks.length;
      await active.client.query(`SAVEPOINT ${spName}`);
      active.savepointDepth += 1;
      try {
        const result = await fn();
        await active.client.query(`RELEASE SAVEPOINT ${spName}`);
        return result;
      } catch (err) {
        active.afterCommitCallbacks.length = beforeLen;
        await active.client.query(`ROLLBACK TO SAVEPOINT ${spName}`);
        throw err;
      } finally {
        active.savepointDepth -= 1;
      }
    }

    const client = await this.pool.connect();
    const txContext: TxContext = { client, savepointDepth: 0, afterCommitCallbacks: [] };
    let committed = false;
    let result!: T;
    try {
      await client.query('BEGIN');
      result = await txStorage.run(txContext, fn);
      await client.query('COMMIT');
      committed = true;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }

    if (committed && txContext.afterCommitCallbacks.length > 0) {
      for (const cb of txContext.afterCommitCallbacks) {
        try {
          cb();
        } catch {
          // Post-commit hooks are best-effort and must never break the caller
        }
      }
    }
    return result;
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

export function openPostgresDatabase(
  connectionString: string,
  opts: OpenPostgresOptions = {},
): PgDatabase {
  const isLocal =
    connectionString.includes('localhost') || connectionString.includes('127.0.0.1');
  const pool = new pg.Pool({
    connectionString,
    max: opts.maxConnections ?? 5, // Conservative default for Render Free + Supabase Session Pooler
    idleTimeoutMillis: opts.idleTimeoutMs ?? 20_000,
    connectionTimeoutMillis: opts.connectionTimeoutMs ?? 15_000,
    ssl: opts.ssl ?? (isLocal ? false : { rejectUnauthorized: false }),
  });
  pool.on('error', (err) => {
    // Prevent unhandled idle client errors from crashing the Node process when Supabase recycles connections
    console.error('[pg-pool] idle client error:', err.message);
  });
  return new PgDatabase(pool);
}

export async function inPgTransaction<T>(
  db: PgDatabase,
  fn: () => Promise<T>,
): Promise<T> {
  return db.transaction(fn);
}
