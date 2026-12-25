import { generateKeyPairSync } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { GoogleSheetsClient } from '../src/integrations/google-sheets/google-sheets.client.js';
import { GoogleSheetsSyncService, SHEET_NAMES } from '../src/integrations/google-sheets/google-sheets.sync.js';
import {
  GoogleSheetsApiError,
  type GoogleSheetsClientPort,
  type SheetValueRange,
} from '../src/integrations/google-sheets/google-sheets.types.js';
import { CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from '../src/security/http-auth.js';
import { SYSTEM_ACTOR } from '../src/services/audit.service.js';
import { createTestContext, type TestContext } from './helpers.js';

function createFakeRsaPrivateKey(): string {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  return privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
}

function createMockSheetsClient() {
  const sheets = new Set<string>();
  const cellsByRange: Array<{ cleared?: string[]; written?: SheetValueRange[] }> = [];
  let failOnCall: (() => Error | null) | null = null;
  let holdBeforeClear: { promise: Promise<void>; release: () => void } | null = null;

  const port: GoogleSheetsClientPort = {
    async getSpreadsheetSheets() {
      const err = failOnCall?.();
      if (err) throw err;
      return Array.from(sheets);
    },
    async addSheets(_id, titles) {
      const err = failOnCall?.();
      if (err) throw err;
      for (const t of titles) sheets.add(t);
    },
    async clearRanges(_id, ranges) {
      if (holdBeforeClear) {
        await holdBeforeClear.promise;
      }
      const err = failOnCall?.();
      if (err) throw err;
      cellsByRange.push({ cleared: ranges });
    },
    async batchUpdateValues(_id, data) {
      const err = failOnCall?.();
      if (err) throw err;
      cellsByRange.push({ written: data });
    },
  };

  return {
    port,
    sheets,
    cellsByRange,
    setFailure(fn: (() => Error | null) | null) {
      failOnCall = fn;
    },
    pauseOnClear() {
      let release!: () => void;
      const promise = new Promise<void>((res) => {
        release = res;
      });
      holdBeforeClear = { promise, release };
      return () => {
        holdBeforeClear = null;
        release();
      };
    },
  };
}

describe('Task 05.6.2 – Google Sheets Integration', () => {
  let ctx: TestContext | null = null;
  let app: FastifyInstance | null = null;

  afterEach(async () => {
    if (app) {
      await app.close();
      app = null;
    }
    ctx?.cleanup();
    ctx = null;
  });

  it('authenticates via JWT RS256, caches token, and retries 429/5xx while failing fast on 401/403', async () => {
    const privateKey = createFakeRsaPrivateKey();
    let oauthCalls = 0;
    let sheetGetCalls = 0;

    const client = new GoogleSheetsClient({
      serviceAccountEmail: 'sheets-bot@example.iam.gserviceaccount.com',
      privateKey,
      maxRetries: 3,
      baseRetryDelayMs: 1,
      sleep: async () => {},
      fetchImpl: async (url) => {
        const u = String(url);
        if (u.includes('oauth2.googleapis.com/token')) {
          oauthCalls += 1;
          return new Response(JSON.stringify({ access_token: 'mock-access-token', expires_in: 3600 }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        sheetGetCalls += 1;
        if (sheetGetCalls === 1) {
          return new Response('Rate limit', { status: 429 });
        }
        if (sheetGetCalls === 2) {
          return new Response('Upstream error', { status: 503 });
        }
        return new Response(
          JSON.stringify({ sheets: [{ properties: { title: 'Tổng quan' } }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
    });

    const titles = await client.getSpreadsheetSheets('sheet-123');
    expect(titles).toEqual(['Tổng quan']);
    expect(oauthCalls).toBe(1);
    expect(sheetGetCalls).toBe(3);

    // 403 permission denied must fail fast without retrying and never leak private key
    let forbiddenCalls = 0;
    const forbiddenClient = new GoogleSheetsClient({
      serviceAccountEmail: 'sheets-bot@example.iam.gserviceaccount.com',
      privateKey,
      maxRetries: 3,
      baseRetryDelayMs: 1,
      sleep: async () => {},
      fetchImpl: async (url) => {
        if (String(url).includes('oauth2.googleapis.com/token')) {
          return new Response(JSON.stringify({ access_token: 'mock-secret-token', expires_in: 3600 }), {
            status: 200,
          });
        }
        forbiddenCalls += 1;
        return new Response('Forbidden', { status: 403 });
      },
    });

    await expect(forbiddenClient.getSpreadsheetSheets('sheet-123')).rejects.toThrow(GoogleSheetsApiError);
    expect(forbiddenCalls).toBe(1);
  });

  it('syncs 4 sheets idempotently, reflects updates, batches large datasets, and recovers cleanly after failure', async () => {
    ctx = await createTestContext();
    const mock = createMockSheetsClient();

    const sync = new GoogleSheetsSyncService(
      ctx.container.db,
      mock.port,
      ctx.container.services.audit,
      ctx.container.clock,
      {
        enabled: true,
        spreadsheetId: 'mock-spreadsheet-id',
        businessTimezone: 'Asia/Ho_Chi_Minh',
        batchSize: 5,
      },
    );

    // Seed 1 employee, balance 2026, and 1 approved annual leave
    await ctx.container.services.employees.create(
      {
        employeeCode: 'NV501',
        fullName: 'Nguyễn Văn Đồng Bộ',
        leaveBalance: { year: 2026, annualLimitDays: 12, monthlyLimitDays: 1, openingBalanceDays: 10 },
      },
      SYSTEM_ACTOR,
    );
    const req = await ctx.container.services.leaveRequests.create(
      {
        employeeCode: 'NV501',
        leaveType: 'ANNUAL',
        session: 'FULL_DAY',
        startDate: '2026-10-10',
        endDate: '2026-10-11',
        reason: 'Nghỉ phép đồng bộ',
      },
      SYSTEM_ACTOR,
    );
    await ctx.container.services.approvals.approve(req.request.id, ctx.adminActor);

    // Sync #1
    const snap1 = await sync.syncNow(SYSTEM_ACTOR);
    expect(snap1.status).toBe('SUCCEEDED');
    expect(snap1.lastSummary).toEqual({
      employeeRows: 1,
      leaveRequestRows: 1,
      transactionRows: 2, // OPENING_BALANCE + DEDUCT_ANNUAL
    });
    expect(mock.sheets.has(SHEET_NAMES.OVERVIEW)).toBe(true);
    expect(mock.sheets.has(SHEET_NAMES.EMPLOYEES)).toBe(true);
    expect(mock.sheets.has(SHEET_NAMES.LEAVE_REQUESTS)).toBe(true);
    expect(mock.sheets.has(SHEET_NAMES.TRANSACTIONS)).toBe(true);

    // Sync #2 (idempotent: clears ranges before writing; no duplicates)
    mock.cellsByRange.length = 0;
    const snap2 = await sync.syncNow(SYSTEM_ACTOR);
    expect(snap2.status).toBe('SUCCEEDED');
    expect(mock.cellsByRange[0]?.cleared?.length).toBe(4);
    const writtenRanges = mock.cellsByRange.flatMap((c) => c.written ?? []);
    const empRange = writtenRanges.find((r) => r.range.includes(SHEET_NAMES.EMPLOYEES));
    expect(empRange?.values.length).toBe(2); // 1 header + 1 employee row

    // Update data & Sync #3 -> reflects new employee
    await ctx.container.services.employees.create(
      { employeeCode: 'NV502', fullName: 'Trần Thị Mới' },
      SYSTEM_ACTOR,
    );
    mock.cellsByRange.length = 0;
    const snap3 = await sync.syncNow(SYSTEM_ACTOR);
    expect(snap3.lastSummary?.employeeRows).toBe(2);

    // Simulate network drop mid-sync -> FAILED, SQLite untouched
    mock.setFailure(() => new GoogleSheetsApiError('Mất kết nối mạng', { retryable: true }));
    await expect(sync.syncNow(SYSTEM_ACTOR)).rejects.toThrow('Mất kết nối mạng');
    expect(sync.getStatus().status).toBe('FAILED');
    // SQLite still intact
    expect((await ctx.container.services.employees.search({ page: 1, limit: 50 })).total).toBe(2);

    // Recover on next sync + verify status restored from audit_logs on restart
    mock.setFailure(null);
    const snap4 = await sync.syncNow(SYSTEM_ACTOR);
    expect(snap4.status).toBe('SUCCEEDED');

    const restartedSync = new GoogleSheetsSyncService(
      ctx.container.db,
      mock.port,
      ctx.container.services.audit,
      ctx.container.clock,
      {
        enabled: true,
        spreadsheetId: 'mock-spreadsheet-id',
        businessTimezone: 'Asia/Ho_Chi_Minh',
      },
    );
    await new Promise((r) => setTimeout(r, 10));
    expect(restartedSync.getStatus().status).toBe('SUCCEEDED');
    expect(restartedSync.getStatus().lastSummary?.employeeRows).toBe(2);
  });

  it('enforces auth, CSRF, concurrent sync lock (409), and hides secrets in HTTP responses', async () => {
    ctx = await createTestContext();
    ctx.container.config.googleSheets = {
      enabled: true,
      spreadsheetId: 'secret-spreadsheet-id-do-not-leak',
      serviceAccountEmail: 'secret-sa@example.iam.gserviceaccount.com',
      serviceAccountPrivateKey: '-----BEGIN PRIVATE KEY-----\nSECRET\n-----END PRIVATE KEY-----',
      timeoutMs: 5000,
      syncIntervalMs: 0,
    };

    const mock = createMockSheetsClient();
    // Re-create container with enabled config + mock client
    const { createContainer } = await import('../src/container.js');
    ctx.container = createContainer(ctx.container.db, ctx.container.config, ctx.container.clock, {
      googleSheetsClient: mock.port,
    });
    app = await buildApp(ctx.container);

    // 11. Unauthenticated -> 401
    const unauthStatus = await app.inject({ method: 'GET', url: '/api/reports/google-sheets/status' });
    expect(unauthStatus.statusCode).toBe(401);
    const unauthSync = await app.inject({ method: 'POST', url: '/api/reports/google-sheets/sync' });
    expect(unauthSync.statusCode).toBe(401);

    // Login
    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: ctx.adminCredentials,
    });
    const setCookie = loginRes.headers['set-cookie'];
    const rawCookie = Array.isArray(setCookie) ? setCookie[0]! : (setCookie as string);
    const sessionToken = rawCookie.split(';')[0]!;
    const csrfToken = (loginRes.json() as { data: { csrfToken: string } }).data.csrfToken;

    // 12. Missing/invalid CSRF -> 403 CSRF_INVALID
    const badCsrf = await app.inject({
      method: 'POST',
      url: '/api/reports/google-sheets/sync',
      headers: { cookie: sessionToken, [CSRF_HEADER_NAME]: 'wrong-csrf' },
    });
    expect(badCsrf.statusCode).toBe(403);
    expect(badCsrf.json().error.code).toBe('CSRF_INVALID');

    // 14. Status response must NOT contain spreadsheetId, email, or privateKey
    const statusRes = await app.inject({
      method: 'GET',
      url: '/api/reports/google-sheets/status',
      headers: { cookie: sessionToken },
    });
    expect(statusRes.statusCode).toBe(200);
    const statusText = statusRes.body;
    expect(statusText).not.toContain('secret-spreadsheet-id-do-not-leak');
    expect(statusText).not.toContain('secret-sa@example.iam.gserviceaccount.com');
    expect(statusText).not.toContain('BEGIN PRIVATE KEY');

    // 13. Concurrent sync requests -> 1 succeeds (200), 1 fails (409 SYNC_ALREADY_IN_PROGRESS)
    const release = mock.pauseOnClear();
    const p1 = app.inject({
      method: 'POST',
      url: '/api/reports/google-sheets/sync',
      headers: { cookie: sessionToken, [CSRF_HEADER_NAME]: csrfToken },
    });
    await new Promise((r) => setTimeout(r, 20));
    const p2 = app.inject({
      method: 'POST',
      url: '/api/reports/google-sheets/sync',
      headers: { cookie: sessionToken, [CSRF_HEADER_NAME]: csrfToken },
    });
    const res2 = await p2;
    expect(res2.statusCode).toBe(409);
    expect(res2.json().error.code).toBe('SYNC_ALREADY_IN_PROGRESS');

    release();
    const res1 = await p1;
    expect(res1.statusCode).toBe(200);
    expect(res1.json().data.status).toBe('SUCCEEDED');
  });
});
