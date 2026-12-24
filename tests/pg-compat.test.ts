import { describe, expect, it } from 'vitest';
import { compileSqlForPg } from '../src/database/sql-compat.js';
import { PgDatabase } from '../src/database/pg.js';
import type pg from 'pg';

describe('PostgreSQL compatibility layer & nested transactions', () => {
  it('converts positional ? placeholders and strips COLLATE NOCASE while ignoring quoted literals', () => {
    const res = compileSqlForPg(
      "SELECT * FROM admin_users WHERE username = ? COLLATE NOCASE AND note = 'why?''no?' AND is_active = ?",
      ['giang', 1],
    );
    expect(res.text).toBe(
      "SELECT * FROM admin_users WHERE username = $1 AND note = 'why?''no?' AND is_active = $2",
    );
    expect(res.values).toEqual(['giang', 1]);
  });

  it('converts named @params and reuses placeholder index for repeated keys', () => {
    const res = compileSqlForPg(
      "UPDATE t SET a = @val, b = @val, c = '@ignored' WHERE id = @id",
      { val: 'hello', id: 'row-1' },
    );
    expect(res.text).toBe("UPDATE t SET a = $1, b = $1, c = '@ignored' WHERE id = $2");
    expect(res.values).toEqual(['hello', 'row-1']);
  });

  it('runs nested transactions using PostgreSQL SAVEPOINTs', async () => {
    const log: string[] = [];
    const mockClient = {
      query: async (sql: string) => {
        log.push(sql);
        return { rows: [], rowCount: 1 };
      },
      release: () => {
        log.push('RELEASE_CLIENT');
      },
    } as unknown as pg.PoolClient;

    const mockPool = {
      connect: async () => mockClient,
      query: async (sql: string) => {
        log.push(`POOL:${sql}`);
        return { rows: [], rowCount: 0 };
      },
      end: async () => undefined,
    } as unknown as pg.Pool;

    const db = new PgDatabase(mockPool);
    await db.transaction(async () => {
      await db.execute('INSERT INTO t VALUES (?)', [1]);
      await db.transaction(async () => {
        await db.execute('INSERT INTO t VALUES (?)', [2]);
      });
    });

    expect(log).toEqual([
      'BEGIN',
      'INSERT INTO t VALUES ($1)',
      'SAVEPOINT sp_1',
      'INSERT INTO t VALUES ($1)',
      'RELEASE SAVEPOINT sp_1',
      'COMMIT',
      'RELEASE_CLIENT',
    ]);
  });

  it('rolls back inner SAVEPOINT cleanly without aborting outer transaction', async () => {
    const log: string[] = [];
    const mockClient = {
      query: async (sql: string) => {
        log.push(sql);
        return { rows: [], rowCount: 1 };
      },
      release: () => {
        log.push('RELEASE_CLIENT');
      },
    } as unknown as pg.PoolClient;

    const mockPool = {
      connect: async () => mockClient,
      end: async () => undefined,
    } as unknown as pg.Pool;

    const db = new PgDatabase(mockPool);
    await db.transaction(async () => {
      await expect(
        db.transaction(async () => {
          throw new Error('inner boom');
        }),
      ).rejects.toThrow('inner boom');
    });

    expect(log).toEqual([
      'BEGIN',
      'SAVEPOINT sp_1',
      'ROLLBACK TO SAVEPOINT sp_1',
      'COMMIT',
      'RELEASE_CLIENT',
    ]);
  });
});
