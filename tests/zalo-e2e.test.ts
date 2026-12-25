import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config/env.js';
import { createContainer } from '../src/container.js';
import { openDatabase } from '../src/database/connection.js';
import { runMigrations } from '../src/database/migrations/index.js';
import { ZaloBotClient } from '../src/integrations/zalo/zalo.client.js';
import { ZaloPollingRunner } from '../src/integrations/zalo/zalo.polling.js';
import type { ZaloWebhookEvent } from '../src/integrations/zalo/zalo.types.js';
import type { Clock } from '../src/shared/clock.js';
import { DEFAULT_TEST_NOW } from './helpers.js';

const TEST_BOT_TOKEN = '19069999:test-e2e-bot-secret';
const TEST_WEBHOOK_SECRET = 'e2e-webhook-secret-token-2026';
const TEST_BOT_NAME = 'Bot quản lý lịch nghỉ';

function createMutableClock(initialIso: string): Clock & { advanceBy: (ms: number) => void } {
  let currentMs = new Date(initialIso).getTime();
  return {
    now: () => new Date(currentMs),
    advanceBy: (ms: number) => {
      currentMs += ms;
    },
  };
}

interface CapturedSend {
  chat_id: string;
  text: string;
}

function createHttpMockZaloFetch(opts?: {
  onSendMessage?: (attempt: number, body: CapturedSend) => Response | null;
  pollingQueue?: Array<ZaloWebhookEvent | null>;
}) {
  const sentMessages: CapturedSend[] = [];
  let sendAttempt = 0;

  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input);
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};

    if (url.endsWith('/getMe')) {
      return new Response(
        JSON.stringify({
          ok: true,
          result: {
            id: '19069999',
            account_name: 'bot.E2ETest',
            account_type: 'BASIC',
            can_join_groups: true,
          },
        }),
        { status: 200 },
      );
    }

    if (url.endsWith('/getUpdates')) {
      const next = opts?.pollingQueue?.shift() ?? null;
      if (!next) {
        return new Response(
          JSON.stringify({ ok: false, error_code: 408, description: 'Request timeout' }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ ok: true, result: next }), { status: 200 });
    }

    if (url.endsWith('/sendMessage')) {
      sendAttempt++;
      const payload: CapturedSend = {
        chat_id: String(body.chat_id ?? ''),
        text: String(body.text ?? ''),
      };
      if (opts?.onSendMessage) {
        const custom = opts.onSendMessage(sendAttempt, payload);
        if (custom) return custom;
      }
      sentMessages.push(payload);
      return new Response(
        JSON.stringify({
          ok: true,
          result: {
            message_id: `zalo-reply-${sentMessages.length}`,
            date: Date.now(),
            message_type: 'CHAT_TEXT',
          },
        }),
        { status: 200 },
      );
    }

    return new Response(JSON.stringify({ ok: false, error_code: 404, description: 'Not found' }), {
      status: 404,
    });
  };

  return { fetchImpl, sentMessages, getSendAttemptCount: () => sendAttempt };
}

function makeWebhookEvent(opts: {
  messageId: string;
  groupId?: string;
  userId?: string;
  text: string;
}): ZaloWebhookEvent {
  return {
    event_name: 'message.text.received',
    message: {
      message_id: opts.messageId,
      date: 1794992113433,
      message_type: 'CHAT_TEXT',
      chat: { id: opts.groupId ?? 'zgr-hcns-e2e', chat_type: 'GROUP' },
      from: { id: opts.userId ?? 'zalo-u-001', is_bot: false, display_name: 'Nguyễn Văn A' },
      text: opts.text,
    },
  };
}

describe('Task 04.2C – End-to-End Zalo Bot Integration Tests', () => {
  const tempDirs: string[] = [];
  let app: FastifyInstance | null = null;
  let openDb: ReturnType<typeof openDatabase> | null = null;

  afterEach(async () => {
    if (app) {
      await app.close();
      app = null;
    }
    if (openDb) {
      openDb.close();
      openDb = null;
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  async function setupE2E(opts?: {
    mode?: 'webhook' | 'polling';
    onSendMessage?: (attempt: number, body: CapturedSend) => Response | null;
    pollingQueue?: Array<ZaloWebhookEvent | null>;
  }) {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hrmb-e2e-'));
    tempDirs.push(tmpDir);
    const dbPath = path.join(tmpDir, 'e2e.db');

    const config = loadConfig({
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      DATABASE_PATH: dbPath,
      ZALO_MODE: opts?.mode ?? 'webhook',
      ZALO_BOT_TOKEN: TEST_BOT_TOKEN,
      ZALO_WEBHOOK_SECRET: TEST_WEBHOOK_SECRET,
      ZALO_BOT_NAME: TEST_BOT_NAME,
      ZALO_POLLING_TIMEOUT_SECONDS: '20',
      ZALO_INBOX_MAX_ATTEMPTS: '3',
    });

    const clock = createMutableClock(DEFAULT_TEST_NOW);
    const mockHttp = createHttpMockZaloFetch({
      onSendMessage: opts?.onSendMessage,
      pollingQueue: opts?.pollingQueue,
    });
    const zaloClient = new ZaloBotClient({
      token: TEST_BOT_TOKEN,
      fetchImpl: mockHttp.fetchImpl,
      maxRetries: 0, // Let InboxWorker drive retries deterministically in E2E failure tests
      retryBaseDelayMs: 1,
    });

    const db = openDatabase(dbPath);
    openDb = db;
    runMigrations(db);

    const container = createContainer(db, config, clock, { zaloClient });
    const admin = await container.services.auth.initializeAdmin({
      username: 'hcns_admin',
      password: 'StrongAdminPassword!2026',
      fullName: 'Trưởng phòng HCNS',
    });
    const adminActor = { actorType: 'ADMIN' as const, adminId: admin.id, ipAddress: '127.0.0.1' };

    const activeGroup = await container.services.zaloGroups.create(
      { zaloGroupId: 'zgr-hcns-e2e', name: 'Phòng HCNS E2E', isActive: true },
      adminActor,
    );
    const disabledGroup = await container.services.zaloGroups.create(
      { zaloGroupId: 'zgr-hcns-disabled', name: 'Nhóm đã tắt', isActive: false },
      adminActor,
    );

    const emp1 = await container.services.employees.create(
      {
        employeeCode: 'NV001',
        fullName: 'Nguyễn Văn A',
        zaloUserId: 'zalo-u-001',
        canRegisterZalo: true,
        leaveBalance: { year: 2026, annualLimitDays: 12, monthlyLimitDays: 1, openingBalanceDays: 10 },
      },
      adminActor,
    );
    const emp2 = await container.services.employees.create(
      {
        employeeCode: 'NV002',
        fullName: 'Trần Thị B',
        zaloUserId: 'zalo-u-002',
        canRegisterZalo: true,
        leaveBalance: { year: 2026, annualLimitDays: 12, monthlyLimitDays: 1, openingBalanceDays: 10 },
      },
      adminActor,
    );
    await container.services.overtime.recordBatch(
      {
        employeeCodes: ['NV002'],
        workDate: '2026-11-15',
        hours: 8,
        workDescription: 'Tăng ca cuối tuần',
        source: 'ADMIN',
      },
      adminActor,
    );

    app = await buildApp(container);

    async function sendWebhook(payload: ZaloWebhookEvent) {
      const res = await app!.inject({
        method: 'POST',
        url: '/api/v1/integrations/zalo/webhook',
        headers: { 'x-bot-api-secret-token': TEST_WEBHOOK_SECRET },
        payload,
      });
      await container.integrations.zaloWorker.trigger();
      return res;
    }

    return {
      dbPath,
      db,
      clock,
      config,
      container,
      adminActor,
      activeGroup,
      disabledGroup,
      emp1,
      emp2,
      sentMessages: mockHttp.sentMessages,
      getSendAttemptCount: mockHttp.getSendAttemptCount,
      sendWebhook,
    };
  }

  it('E2E WEEKLY: Zalo xnt waits in PENDING, auto-rejects 2nd after 1st is approved, and rejects overlapping duplicate', async () => {
    const { container, adminActor, emp1, sentMessages, sendWebhook } = await setupE2E();

    // 1. Valid FULL_DAY WEEKLY request with @Bot mention -> PENDING for manager approval
    const res1 = await sendWebhook(
      makeWebhookEvent({
        messageId: 'e2e-w-1',
        text: `@${TEST_BOT_NAME} xnt NV001 20/11/26`,
      }),
    );
    expect(res1.statusCode).toBe(200);
    const firstReq = (await container.services.leaveRequests
      .list({ employeeId: emp1.id, page: 1, limit: 20 }))
      .items.find((r) => r.sourceMessageId === 'e2e-w-1')!;
    expect(firstReq.status).toBe('PENDING');

    // Approve 1st weekly request as manager -> consumes 2/2 weekly units
    await container.services.approvals.approve(firstReq.id, adminActor);

    // 2. Second WEEKLY in same ISO week (2026-W47) -> auto REJECTED
    const res2 = await sendWebhook(
      makeWebhookEvent({
        messageId: 'e2e-w-2',
        text: 'xnt NV001 21/11/26',
      }),
    );
    expect(res2.statusCode).toBe(200);

    // 3. New message overlapping 20/11 (already APPROVED) -> conflict error reply
    const res3 = await sendWebhook(
      makeWebhookEvent({
        messageId: 'e2e-w-3',
        text: 'xnt NV001 20/11/26',
      }),
    );
    expect(res3.statusCode).toBe(200);

    const { items } = await container.services.leaveRequests.list({ page: 1, limit: 20 });
    expect(items).toHaveLength(2); // 3rd conflicted and was NOT inserted
    expect(items.find((r) => r.sourceMessageId === 'e2e-w-1')?.status).toBe('APPROVED');
    expect(items.find((r) => r.sourceMessageId === 'e2e-w-2')?.status).toBe('REJECTED');

    const summary = (await container.services.balances.getSummary(emp1.id, 2026)!)!;
    expect(summary.usedWeeklySessions).toBe(2);
    expect(summary.remainingAnnualUnits).toBe(20); // WEEKLY never deducts annual leave

    expect(sentMessages).toHaveLength(3);
    expect(sentMessages[0]!.text).toContain('Đang chờ xử lý');
    expect(sentMessages[1]!.text).toContain('Bị từ chối');
    expect(sentMessages[2]!.text).toContain('trùng lịch');
  });

  it('E2E ANNUAL, UNPAID & COMPENSATORY: handles morning/afternoon/full-day/multi-day and keeps annual balance until approved', async () => {
    const { container, adminActor, emp1, emp2, sentMessages, sendWebhook } = await setupE2E();

    // ANNUAL Morning (0.5 day = 1 unit)
    await sendWebhook(
      makeWebhookEvent({
        messageId: 'e2e-a-1',
        userId: 'zalo-u-001',
        text: '/xnp NV001 20/11/26 Sáng Lý do: Khám răng',
      }),
    );
    // ANNUAL Afternoon on same day (0.5 day = 1 unit -> allowed, does NOT overlap Morning!)
    await sendWebhook(
      makeWebhookEvent({
        messageId: 'e2e-a-2',
        userId: 'zalo-u-001',
        text: '/xnp NV001 20/11/26 Chiều Lý do: Việc nhà',
      }),
    );
    // ANNUAL Full-day single (1 day = 2 units)
    await sendWebhook(
      makeWebhookEvent({
        messageId: 'e2e-a-3',
        userId: 'zalo-u-001',
        text: '/xnp NV001 22/11/26 Cả ngày Lý do: Về quê',
      }),
    );
    // ANNUAL Multi-day range (25/11-28/11 Cả ngày = 4 days = 8 units)
    await sendWebhook(
      makeWebhookEvent({
        messageId: 'e2e-a-4',
        userId: 'zalo-u-001',
        text: '/xnp NV001 25/11/26-28/11/26 Cả ngày Lý do: Du lịch gia đình',
      }),
    );
    // UNPAID & COMPENSATORY for NV002
    await sendWebhook(
      makeWebhookEvent({
        messageId: 'e2e-u-1',
        userId: 'zalo-u-002',
        text: '/xnol NV002 20/11/26 Lý do: Việc cá nhân',
      }),
    );
    await sendWebhook(
      makeWebhookEvent({
        messageId: 'e2e-c-1',
        userId: 'zalo-u-002',
        text: '/xnb NV002 4 21/11/26 Lý do: Làm thêm cuối tuần',
      }),
    );

    const list1 = await container.services.leaveRequests.list({ employeeId: emp1.id, page: 1, limit: 20 });
    expect(list1.total).toBe(4);
    expect(list1.items.every((r) => r.status === 'PENDING')).toBe(true);
    expect(list1.items.find((r) => r.sourceMessageId === 'e2e-a-1')?.durationUnits).toBe(1);
    expect(list1.items.find((r) => r.sourceMessageId === 'e2e-a-2')?.durationUnits).toBe(1);
    expect(list1.items.find((r) => r.sourceMessageId === 'e2e-a-3')?.durationUnits).toBe(2);
    expect(list1.items.find((r) => r.sourceMessageId === 'e2e-a-4')?.durationUnits).toBe(8);

    // Annual balance MUST NOT be deducted while PENDING
    expect((await container.services.balances.getSummary(emp1.id, 2026))!.remainingAnnualUnits).toBe(20);

    // Approve multi-day ANNUAL -> deducts 8 units (4 days)
    const multiReq = list1.items.find((r) => r.sourceMessageId === 'e2e-a-4')!;
    await container.services.approvals.approve(multiReq.id, adminActor);
    expect((await container.services.balances.getSummary(emp1.id, 2026))!.remainingAnnualUnits).toBe(12);

    const list2 = await container.services.leaveRequests.list({ employeeId: emp2.id, page: 1, limit: 20 });
    expect(list2.total).toBe(2);
    expect(list2.items.find((r) => r.leaveType === 'UNPAID')?.status).toBe('PENDING');
    const compReq = list2.items.find((r) => r.leaveType === 'COMPENSATORY')!;
    expect(compReq.status).toBe('PENDING');
    expect(compReq.compHours).toBe(4);

    expect(sentMessages).toHaveLength(6);
    expect(
      sentMessages.every(
        (m) =>
          m.chat_id === 'zgr-hcns-e2e' &&
          (m.text.includes('Đang chờ xử lý') || m.text.includes('Chờ duyệt')),
      ),
    ).toBe(true);
  });

  it('E2E validation & authorization: rejects bad syntax, missing info, unknown user, non-leader user, unregistered/disabled groups, and duplicate events', async () => {
    const { container, adminActor, sentMessages, sendWebhook } = await setupE2E();

    await container.services.employees.create(
      {
        employeeCode: 'NV003',
        fullName: 'Lê Văn Thường',
        zaloUserId: 'zalo-u-003',
        canRegisterZalo: false,
      },
      adminActor,
    );

    // 1. Bad syntax / missing reason / invalid date
    await sendWebhook(makeWebhookEvent({ messageId: 'e2e-bad-1', text: 'xnp NV001 20/11/26 0,5 sáng' }));
    await sendWebhook(makeWebhookEvent({ messageId: 'e2e-bad-2', text: 'xnt NV001 31/02/26' }));
    expect(sentMessages).toHaveLength(2);
    expect(sentMessages[0]!.text).toContain('Thiếu lý do');
    expect(sentMessages[1]!.text).toContain('không hợp lệ');

    // 2. Unlinked Zalo User ID (employee does not exist for this Zalo ID)
    await sendWebhook(
      makeWebhookEvent({
        messageId: 'e2e-unknown-user',
        userId: 'zalo-unknown-999',
        text: 'xnt NV001 20/11/26',
      }),
    );
    expect(sentMessages).toHaveLength(3);
    expect(sentMessages[2]!.text).toContain('chưa định danh Tổ trưởng');

    // 3. Linked non-team-leader user is blocked from group commands
    await sendWebhook(
      makeWebhookEvent({
        messageId: 'e2e-non-leader',
        userId: 'zalo-u-003',
        text: 'xnt NV003 20/11/26',
      }),
    );
    expect(sentMessages).toHaveLength(4);
    expect(sentMessages[3]!.text).toContain('Chỉ Tổ trưởng');

    // 4. Unregistered group & disabled group -> silently ignored, NO reply, NO leave request
    await sendWebhook(
      makeWebhookEvent({
        messageId: 'e2e-unreg-grp',
        groupId: 'zgr-never-registered',
        text: 'xnt NV001 20/11/26',
      }),
    );
    await sendWebhook(
      makeWebhookEvent({
        messageId: 'e2e-disabled-grp',
        groupId: 'zgr-hcns-disabled',
        text: 'xnt NV001 20/11/26',
      }),
    );
    expect(sentMessages).toHaveLength(4);
    expect((await container.services.leaveRequests.list({ page: 1, limit: 20 })).total).toBe(0);

    // 5. Duplicate Webhook event with identical message_id -> only 1 leave request & 1 reply
    const validEv = makeWebhookEvent({ messageId: 'e2e-dup-1', text: 'xnt NV001 20/11/26' });
    await sendWebhook(validEv);
    await sendWebhook(validEv);
    expect((await container.services.leaveRequests.list({ page: 1, limit: 20 })).total).toBe(1);
    expect((await container.repositories.zaloInbox.listAll()).filter((e) => e.sourceMessageId === 'e2e-dup-1')).toHaveLength(1);
    expect(sentMessages).toHaveLength(5);
  });

  it('E2E sendMessage failure + retry AND Polling -> DB persistence -> real Worker restart recovery', async () => {
    // Part A: sendMessage fails on HTTP attempt 1, succeeds on Worker retry without duplicating leave request
    const e2eA = await setupE2E({
      mode: 'webhook',
      onSendMessage: (attempt) => {
        if (attempt === 1) {
          return new Response(
            JSON.stringify({ ok: false, error_code: 503, description: 'Zalo unavailable' }),
            { status: 503 },
          );
        }
        return null;
      },
    });

    await e2eA.sendWebhook(
      makeWebhookEvent({
        messageId: 'e2e-retry-send',
        text: '/xnp NV001 24/11/26 Cả ngày Lý do: Xin nghỉ phép',
      }),
    );

    // Attempt 1 created the leave request, failed at sendMessage -> inbox is FAILED (not PROCESSED)
    expect((await e2eA.container.services.leaveRequests.list({ page: 1, limit: 20 })).total).toBe(1);
    expect(e2eA.sentMessages).toHaveLength(0);
    const failedInbox = (await e2eA.container.repositories.zaloInbox.listAll())[0]!;
    expect(failedInbox.status).toBe('FAILED');
    expect(failedInbox.replySent).toBe(false);

    // Advance clock & trigger worker retry -> NO 2nd leave request, reply IS sent!
    e2eA.clock.advanceBy(10_000);
    await e2eA.container.integrations.zaloWorker.drainAvailable();

    expect((await e2eA.container.services.leaveRequests.list({ page: 1, limit: 20 })).total).toBe(1);
    expect(e2eA.sentMessages).toHaveLength(1);
    expect(e2eA.sentMessages[0]!.text).toContain('Đang chờ xử lý');
    const retriedInbox = (await e2eA.container.repositories.zaloInbox.findById(failedInbox.id))!;
    expect(retriedInbox.status).toBe('PROCESSED');
    expect(retriedInbox.replySent).toBe(true);

    // Close Part A resources before Part B
    await app!.close();
    app = null;
    openDb!.close();
    openDb = null;

    // Part B: Polling -> Durable Inbox -> simulate process crash mid-PROCESSING -> real DB reopen & Worker restart recovery
    const pollEvent = makeWebhookEvent({
      messageId: 'e2e-poll-restart-1',
      text: 'xnt NV001 23/11/26',
    });
    const e2eB = await setupE2E({
      mode: 'polling',
      pollingQueue: [pollEvent],
    });

    const pausedWorker = { trigger: async () => 0 } as unknown as typeof e2eB.container.integrations.zaloWorker;
    const polling = new ZaloPollingRunner(
      e2eB.container.integrations.zaloClient,
      e2eB.container.repositories.zaloInbox,
      pausedWorker,
      e2eB.clock,
      { timeoutSeconds: 20, maxAttempts: 3 },
    );
    expect(await polling.pollOnce()).toBe(true);

    // Simulate process crashing right after claiming event (left in PROCESSING on disk)
    const claimed = (await e2eB.container.repositories.zaloInbox.claimNextReady(e2eB.clock.now().toISOString()))!;
    expect(claimed.status).toBe('PROCESSING');

    // Simulate full process shutdown & restart on the SAME SQLite file on disk
    await app!.close();
    app = null;
    openDb!.close();
    openDb = null;

    const reopenedDb = openDatabase(e2eB.dbPath);
    openDb = reopenedDb;
    const mockHttpRestart = createHttpMockZaloFetch();
    const restartedClient = new ZaloBotClient({
      token: TEST_BOT_TOKEN,
      fetchImpl: mockHttpRestart.fetchImpl,
      maxRetries: 0,
    });
    const restartedContainer = createContainer(reopenedDb, e2eB.config, e2eB.clock, {
      zaloClient: restartedClient,
    });

    const recoveredCount = await restartedContainer.integrations.zaloWorker.start();
    expect(recoveredCount).toBe(1);
    await restartedContainer.integrations.zaloWorker.trigger();
    await restartedContainer.integrations.zaloWorker.stop();

    const recoveredInbox = (await restartedContainer.repositories.zaloInbox.findById(claimed.id))!;
    expect(recoveredInbox.status).toBe('PROCESSED');
    expect(recoveredInbox.replySent).toBe(true);

    const leavesAfterRestart = await restartedContainer.services.leaveRequests.list({ page: 1, limit: 20 });
    expect(leavesAfterRestart.total).toBe(1);
    expect(leavesAfterRestart.items[0]!.status).toBe('PENDING');
    expect(mockHttpRestart.sentMessages).toHaveLength(1);
    expect(mockHttpRestart.sentMessages[0]!.text).toContain('Đang chờ xử lý');
  });
});
