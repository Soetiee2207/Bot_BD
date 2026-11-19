import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { createContainer } from '../src/container.js';
import { GoogleSheetsSyncService, SHEET_NAMES } from '../src/integrations/google-sheets/google-sheets.sync.js';
import {
  GoogleSheetsApiError,
  type GoogleSheetsClientPort,
  type SheetValueRange,
} from '../src/integrations/google-sheets/google-sheets.types.js';
import type { ZaloClientPort } from '../src/integrations/zalo/zalo.types.js';
import { CSRF_HEADER_NAME } from '../src/security/http-auth.js';
import { createTestContext, type TestContext } from './helpers.js';

function createAcceptanceMocks() {
  const sentZaloMessages: Array<{ chatId: string; text: string }> = [];
  const zaloClient: ZaloClientPort = {
    async getMe() {
      return { id: 'bot-1', account_name: 'HRMB Bot', account_type: 'BASIC', can_join_groups: true };
    },
    async getUpdates() {
      return null;
    },
    async sendMessage({ chat_id, text }) {
      sentZaloMessages.push({ chatId: chat_id, text });
      return { message_id: `zalo-reply-${sentZaloMessages.length}`, date: Date.now() };
    },
    async setWebhook() {
      return true;
    },
    async deleteWebhook() {
      return { url: '', updated_at: Date.now() };
    },
  };

  const sheetDataByTitle = new Map<string, Array<Array<string | number>>>();
  let failOnBatchUpdate = false;

  const googleSheetsClient: GoogleSheetsClientPort = {
    async getSpreadsheetSheets() {
      return Array.from(sheetDataByTitle.keys());
    },
    async addSheets(_id, titles) {
      for (const t of titles) {
        if (!sheetDataByTitle.has(t)) sheetDataByTitle.set(t, []);
      }
    },
    async clearRanges(_id, ranges) {
      for (const r of ranges) {
        const title = r.split('!')[0]?.replace(/^'|'$/g, '').replace(/''/g, "'") ?? '';
        if (sheetDataByTitle.has(title)) {
          sheetDataByTitle.set(title, []);
        }
      }
    },
    async batchUpdateValues(_id, data: SheetValueRange[]) {
      if (failOnBatchUpdate) {
        throw new GoogleSheetsApiError('Google Sheets API 503 Unavailable', {
          statusCode: 503,
          retryable: true,
        });
      }
      for (const vr of data) {
        const title = vr.range.split('!')[0]?.replace(/^'|'$/g, '').replace(/''/g, "'") ?? '';
        const existing = sheetDataByTitle.get(title) ?? [];
        existing.push(...vr.values);
        sheetDataByTitle.set(title, existing);
      }
    },
  };

  return {
    sentZaloMessages,
    zaloClient,
    sheetDataByTitle,
    googleSheetsClient,
    setFailOnBatchUpdate(val: boolean) {
      failOnBatchUpdate = val;
    },
  };
}

describe('Task 05.7 – Full System Integration & Acceptance Tests', () => {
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

  it('verifies Scenarios A, B, C, D across Zalo Inbox -> Worker -> SQLite -> Dashboard API -> Zalo Decision Reply -> Google Sheets', async () => {
    ctx = await createTestContext();
    const mocks = createAcceptanceMocks();

    ctx.container.config.zalo = {
      ...ctx.container.config.zalo,
      mode: 'webhook',
      webhookSecret: 'test-webhook-secret-1234',
      botName: 'HRMB Bot',
    };
    ctx.container.config.googleSheets = {
      enabled: true,
      spreadsheetId: 'test-acceptance-sheet',
      serviceAccountEmail: 'sa@example.iam.gserviceaccount.com',
      serviceAccountPrivateKey: 'fake-key',
      timeoutMs: 5000,
      syncIntervalMs: 0,
    };

    ctx.container = createContainer(ctx.container.db, ctx.container.config, ctx.container.clock, {
      zaloClient: mocks.zaloClient,
      googleSheetsClient: mocks.googleSheetsClient,
    });
    app = await buildApp(ctx.container);

    // Admin login
    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: ctx.adminCredentials,
    });
    const rawCookie = (Array.isArray(loginRes.headers['set-cookie'])
      ? loginRes.headers['set-cookie'][0]
      : loginRes.headers['set-cookie']) as string;
    const cookie = rawCookie.split(';')[0]!;
    const csrf = (loginRes.json() as { data: { csrfToken: string } }).data.csrfToken;
    const adminHeaders = { cookie, [CSRF_HEADER_NAME]: csrf };

    // Register active Zalo group
    const grpRes = await app.inject({
      method: 'POST',
      url: '/api/zalo-groups',
      headers: adminHeaders,
      payload: { zaloGroupId: 'grp-acc-1', name: 'Nhóm Kiểm Thử', isActive: true },
    });
    expect(grpRes.statusCode).toBe(201);

    // Scenario D: HCNS creates employee on Dashboard, then links Zalo User ID
    const empRes = await app.inject({
      method: 'POST',
      url: '/api/employees',
      headers: adminHeaders,
      payload: { employeeCode: 'NV701', fullName: 'Đỗ Kiểm Thử' },
    });
    expect(empRes.statusCode).toBe(201);
    const empId = empRes.json().data.id as string;

    await app.inject({
      method: 'PATCH',
      url: `/api/employees/${empId}`,
      headers: adminHeaders,
      payload: { zaloUserId: 'zalo-u-701' },
    });

    // Configure 2026 balance = 10 days
    await app.inject({
      method: 'POST',
      url: `/api/employees/${empId}/balances`,
      headers: adminHeaders,
      payload: { year: 2026, annualLimitDays: 12, monthlyLimitDays: 1, openingBalanceDays: 10 },
    });

    const sendZaloWebhook = async (msgId: string, text: string) => {
      const res = await app!.inject({
        method: 'POST',
        url: '/api/v1/integrations/zalo/webhook',
        headers: { 'x-bot-api-secret-token': 'test-webhook-secret-1234' },
        payload: {
          event_name: 'message.text.received',
          message: {
            message_id: msgId,
            text,
            from: { id: 'zalo-u-701', display_name: 'Đỗ Kiểm Thử' },
            chat: { id: 'grp-acc-1', chat_type: 'GROUP' },
          },
        },
      });
      expect(res.statusCode).toBe(200);
      await ctx!.container.integrations.zaloWorker.trigger();
    };

    // Scenario A: Weekly leave (/xnt) -> auto-APPROVED + 2nd in same week auto-REJECTED
    await sendZaloWebhook('msg-w-1', '/xnt NV701 20/11 sáng');
    await sendZaloWebhook('msg-w-2', '/xnt NV701 21/11 chiều');
    expect(mocks.sentZaloMessages[0]?.text).toContain('Được chấp thuận');
    expect(mocks.sentZaloMessages[1]?.text).toContain('Bị từ chối');

    // Scenario B: Annual leave (/xnp) 0.5 day, 1 day, multi-day 2 days + 1 rejected
    await sendZaloWebhook('msg-a-half', '/xnp NV701 23/11 sáng Lý do: Khám răng');
    await sendZaloWebhook('msg-a-multi', '/xnp NV701 24/11-25/11 cả ngày Lý do: Việc gia đình');
    await sendZaloWebhook('msg-a-rej', '/xnp NV701 27/11 cả ngày Lý do: Du lịch');

    // Scenario C: Unpaid (/xnol) and Compensatory (/xnb)
    await sendZaloWebhook('msg-u-1', '/xnol NV701 28/11 sáng Lý do: Việc riêng');
    await sendZaloWebhook('msg-c-1', '/xnb NV701 29/11 chiều Lý do: Bù trực');

    // Verify all 5 are PENDING before HCNS approval and annual balance is still 10
    const empBefore = await app.inject({ method: 'GET', url: `/api/employees/${empId}`, headers: adminHeaders });
    expect(empBefore.json().data.balances[0].remainingAnnualDays).toBe(10);

    const pendingList = await app.inject({
      method: 'GET',
      url: `/api/leave-requests?status=PENDING&employeeId=${empId}`,
      headers: adminHeaders,
    });
    const pendingItems = pendingList.json().data as Array<{ id: string; leaveType: string; startDate: string }>;
    expect(pendingItems.length).toBe(5);

    const halfReq = pendingItems.find((r) => r.startDate === '2026-11-23')!;
    const multiReq = pendingItems.find((r) => r.startDate === '2026-11-24')!;
    const rejReq = pendingItems.find((r) => r.startDate === '2026-11-27')!;
    const unpaidReq = pendingItems.find((r) => r.leaveType === 'UNPAID')!;
    const compReq = pendingItems.find((r) => r.leaveType === 'COMPENSATORY')!;

    // Approve half-day (0.5) & multi-day (2 days), reject 1 annual, approve unpaid & compensatory
    await app.inject({ method: 'POST', url: `/api/leave-requests/${halfReq.id}/approve`, headers: adminHeaders, payload: {} });
    await app.inject({ method: 'POST', url: `/api/leave-requests/${multiReq.id}/approve`, headers: adminHeaders, payload: {} });
    await app.inject({
      method: 'POST',
      url: `/api/leave-requests/${rejReq.id}/reject`,
      headers: adminHeaders,
      payload: { rejectionReason: 'Không đủ nhân sự' },
    });
    await app.inject({ method: 'POST', url: `/api/leave-requests/${unpaidReq.id}/approve`, headers: adminHeaders, payload: {} });
    await app.inject({ method: 'POST', url: `/api/leave-requests/${compReq.id}/approve`, headers: adminHeaders, payload: {} });

    // Verify Zalo decision notifications were sent back to group
    const decisionReplies = mocks.sentZaloMessages.filter((m) => m.text.includes('[KẾT QUẢ DUYỆT ĐƠN]'));
    expect(decisionReplies.length).toBe(5);
    expect(decisionReplies.some((m) => m.text.includes('Không đủ nhân sự'))).toBe(true);

    // Verify annual balance deducted ONLY for approved ANNUAL (10 - 0.5 - 2 = 7.5)
    const empAfter = await app.inject({ method: 'GET', url: `/api/employees/${empId}`, headers: adminHeaders });
    expect(empAfter.json().data.balances[0].remainingAnnualDays).toBe(7.5);
    expect(empAfter.json().data.balances[0].usedWeeklySessions).toBe(1);
    expect(empAfter.json().data.balances[0].usedUnpaidDays).toBe(0.5);
    expect(empAfter.json().data.balances[0].usedCompensatoryDays).toBe(0.5);

    // Daily Staff Overview query for multi-day 2026-11-25 returns multiReq APPROVED
    const daily25 = await app.inject({
      method: 'GET',
      url: '/api/leave-requests?status=APPROVED&from=2026-11-25&to=2026-11-25',
      headers: adminHeaders,
    });
    expect(daily25.json().meta.total).toBe(1);

    // Sync Google Sheets -> verify 4 sheets populated accurately
    const sync1 = await app.inject({
      method: 'POST',
      url: '/api/reports/google-sheets/sync',
      headers: adminHeaders,
      payload: {},
    });
    expect(sync1.statusCode).toBe(200);
    expect(mocks.sheetDataByTitle.get(SHEET_NAMES.EMPLOYEES)?.length).toBe(2); // header + NV701
    expect(mocks.sheetDataByTitle.get(SHEET_NAMES.LEAVE_REQUESTS)?.length).toBe(8); // header + 7 requests
    expect(mocks.sheetDataByTitle.get(SHEET_NAMES.TRANSACTIONS)?.length).toBe(4); // header + OPENING + 2 DEDUCT_ANNUAL

    // Scenario D continued: Deactivate employee -> Zalo request blocked
    await app.inject({
      method: 'PATCH',
      url: `/api/employees/${empId}`,
      headers: adminHeaders,
      payload: { isActive: false },
    });
    const beforeInactiveCount = mocks.sentZaloMessages.length;
    await sendZaloWebhook('msg-inactive', '/xnol NV701 30/11 sáng Test');
    expect(mocks.sentZaloMessages.length).toBe(beforeInactiveCount + 1);
    expect(mocks.sentZaloMessages[mocks.sentZaloMessages.length - 1]?.text).toContain('Không thể xử lý');
  });

  it('verifies non-atomic batchClear + batchUpdate failure behavior and recovery in Google Sheets Sync', async () => {
    ctx = await createTestContext();
    const mocks = createAcceptanceMocks();

    const sync = new GoogleSheetsSyncService(
      ctx.container.db,
      mocks.googleSheetsClient,
      ctx.container.services.audit,
      ctx.container.clock,
      {
        enabled: true,
        spreadsheetId: 'test-sheet',
        businessTimezone: 'Asia/Ho_Chi_Minh',
      },
    );

    ctx.container.services.employees.create(
      { employeeCode: 'NV801', fullName: 'Kiểm Thử Phục Hồi' },
      ctx.adminActor,
    );

    // 1st sync succeeds
    await sync.syncNow(ctx.adminActor);
    expect(mocks.sheetDataByTitle.get(SHEET_NAMES.EMPLOYEES)?.length).toBe(2);

    // 2nd sync: batchClear succeeds, batchUpdate fails (503) -> Sheets are cleared (non-atomic!), SQLite intact
    mocks.setFailOnBatchUpdate(true);
    await expect(sync.syncNow(ctx.adminActor)).rejects.toThrow('503');
    expect(sync.getStatus().status).toBe('FAILED');
    expect(sync.getStatus().lastError).toContain('503');
    expect(mocks.sheetDataByTitle.get(SHEET_NAMES.EMPLOYEES)?.length).toBe(0); // Cleared!
    expect(ctx.container.services.employees.search({ page: 1, limit: 50 }).total).toBe(1); // SQLite intact!

    // 3rd sync recovers 100% of data
    mocks.setFailOnBatchUpdate(false);
    const recovered = await sync.syncNow(ctx.adminActor);
    expect(recovered.status).toBe('SUCCEEDED');
    expect(mocks.sheetDataByTitle.get(SHEET_NAMES.EMPLOYEES)?.length).toBe(2);
  });
});
