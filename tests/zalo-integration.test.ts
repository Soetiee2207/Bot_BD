import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config/env.js';
import { createContainer } from '../src/container.js';
import { openDatabase } from '../src/database/connection.js';
import { runMigrations } from '../src/database/migrations/index.js';
import { ZaloEventRouter } from '../src/integrations/zalo/zalo.event-router.js';
import { ZaloInboxWorker } from '../src/integrations/zalo/zalo.inbox-worker.js';
import { ZaloPollingRunner } from '../src/integrations/zalo/zalo.polling.js';
import type { ZaloClientPort, ZaloWebhookEvent } from '../src/integrations/zalo/zalo.types.js';
import type { Clock } from '../src/shared/clock.js';
import { DEFAULT_TEST_NOW, createTestContext } from './helpers.js';

function createMutableClock(initialIso: string): Clock & { advanceBy: (ms: number) => void } {
  let currentMs = new Date(initialIso).getTime();
  return {
    now: () => new Date(currentMs),
    advanceBy: (ms: number) => {
      currentMs += ms;
    },
  };
}

function createMockZaloClient(overrides?: Partial<ZaloClientPort>): {
  client: ZaloClientPort;
  sentMessages: Array<{ chat_id: string; text: string }>;
} {
  const sentMessages: Array<{ chat_id: string; text: string }> = [];
  const client: ZaloClientPort = {
    getMe: vi.fn(async () => ({
      id: '19060000',
      account_name: 'bot.MVfRUxHu',
      account_type: 'BASIC',
      can_join_groups: true,
    })),
    getUpdates: vi.fn(async () => null),
    sendMessage: vi.fn(async (params) => {
      sentMessages.push({ chat_id: params.chat_id, text: params.text });
      return { message_id: `sent-${sentMessages.length}`, date: Date.now() };
    }),
    setWebhook: vi.fn(async () => true),
    deleteWebhook: vi.fn(async () => ({ url: '', updated_at: Date.now() })),
    ...overrides,
  };
  return { client, sentMessages };
}

function makeGroupTextEvent(opts: {
  messageId: string;
  groupId?: string;
  userId?: string;
  text: string;
  chatType?: 'GROUP' | 'PRIVATE';
  isBot?: boolean;
  eventName?: string;
}): ZaloWebhookEvent {
  return {
    event_name: opts.eventName ?? 'message.text.received',
    message: {
      message_id: opts.messageId,
      date: 1794992113433,
      message_type: 'CHAT_TEXT',
      chat: {
        id: opts.groupId ?? 'zgr-hcns-01',
        chat_type: opts.chatType ?? 'GROUP',
      },
      from: {
        id: opts.userId ?? 'zalo-user-01',
        is_bot: opts.isBot ?? false,
        display_name: 'Nhân viên Test',
      },
      text: opts.text,
    },
  };
}

describe('Task 04.2B – Zalo Integration (Group API, Mapping, Inbox, Router, Webhook, Polling)', () => {
  let app: FastifyInstance | null = null;
  let cleanupFn: (() => void) | null = null;

  afterEach(async () => {
    if (app) {
      await app.close();
      app = null;
    }
    if (cleanupFn) {
      cleanupFn();
      cleanupFn = null;
    }
  });

  async function setupIntegration(opts?: {
    zaloMode?: 'disabled' | 'polling' | 'webhook';
    webhookSecret?: string;
    botToken?: string;
    mockClient?: ZaloClientPort;
  }) {
    const baseConfig = loadConfig({
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      DATABASE_PATH: ':memory:',
      ZALO_MODE: opts?.zaloMode ?? 'disabled',
      ...(opts?.botToken ? { ZALO_BOT_TOKEN: opts.botToken } : {}),
      ...(opts?.webhookSecret ? { ZALO_WEBHOOK_SECRET: opts.webhookSecret } : {}),
      ZALO_BOT_NAME: 'Bot quản lý lịch nghỉ',
    });
    const clock = createMutableClock(DEFAULT_TEST_NOW);
    const db = openDatabase(':memory:');
    runMigrations(db);
    const { client, sentMessages } = opts?.mockClient
      ? { client: opts.mockClient, sentMessages: [] }
      : createMockZaloClient();

    const container = createContainer(db, baseConfig, clock, { zaloClient: client });
    const admin = await container.services.auth.initializeAdmin({
      username: 'hcns_admin',
      password: 'StrongAdminPassword!2026',
      fullName: 'Trưởng phòng HCNS',
    });
    const adminActor = { actorType: 'ADMIN' as const, adminId: admin.id, ipAddress: '127.0.0.1' };

    const group = container.services.zaloGroups.create(
      { zaloGroupId: 'zgr-hcns-01', name: 'Nhóm HCNS', isActive: true },
      adminActor,
    );

    const emp1 = container.services.employees.create(
      {
        employeeCode: 'NV001',
        fullName: 'Nguyễn Văn A',
        zaloUserId: 'zalo-user-01',
        leaveBalance: { year: 2026, annualLimitDays: 12, monthlyLimitDays: 1, openingBalanceDays: 5 },
      },
      adminActor,
    );

    cleanupFn = () => db.close();
    return { db, clock, container, adminActor, group, emp1, client, sentMessages };
  }

  it('manages Zalo groups via HCNS REST API (auth + CSRF + list/create/toggle)', async () => {
    const ctx = await createTestContext();
    cleanupFn = ctx.cleanup;
    app = await buildApp(ctx.container);

    // Unauthenticated rejected
    const unauth = await app.inject({ method: 'GET', url: '/api/zalo-groups' });
    expect(unauth.statusCode).toBe(401);

    // Login as HCNS admin
    const login = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: ctx.adminCredentials,
    });
    expect(login.statusCode).toBe(200);
    const sessionCookie = login.cookies.find((c) => c.name === 'hrmb_session')!;
    const csrfToken = login.json().data.csrfToken as string;

    // Create group
    const created = await app.inject({
      method: 'POST',
      url: '/api/zalo-groups',
      cookies: { hrmb_session: sessionCookie.value },
      headers: { 'x-csrf-token': csrfToken },
      payload: { zaloGroupId: 'zgr-test-123', name: 'Phòng HCNS Tổng hợp' },
    });
    expect(created.statusCode).toBe(201);
    const groupId = created.json().data.id as string;
    expect(created.json().data.isActive).toBe(true);

    // Duplicate zaloGroupId -> 409
    const dup = await app.inject({
      method: 'POST',
      url: '/api/zalo-groups',
      cookies: { hrmb_session: sessionCookie.value },
      headers: { 'x-csrf-token': csrfToken },
      payload: { zaloGroupId: 'zgr-test-123', name: 'Trùng' },
    });
    expect(dup.statusCode).toBe(409);

    // Toggle off
    const updated = await app.inject({
      method: 'PATCH',
      url: `/api/zalo-groups/${groupId}`,
      cookies: { hrmb_session: sessionCookie.value },
      headers: { 'x-csrf-token': csrfToken },
      payload: { isActive: false, name: 'Phòng HCNS (Tạm tắt)' },
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json().data.isActive).toBe(false);

    const list = await app.inject({
      method: 'GET',
      url: '/api/zalo-groups?isActive=false',
      cookies: { hrmb_session: sessionCookie.value },
    });
    expect(list.statusCode).toBe(200);
    expect(list.json().data).toHaveLength(1);
  });

  it('enforces group allowlist, ignores PRIVATE/bot/unsupported events, and validates employee mapping', async () => {
    const { container, group, adminActor, sentMessages } = await setupIntegration();
    const { zaloInbox } = container.repositories;
    const { zaloRouter } = container.integrations;

    // 1. PRIVATE chat -> ignored, no leave request created
    const privEv = zaloInbox.enqueue({
      source: 'POLLING',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-priv-1',
      zaloChatId: 'zalo-user-01',
      zaloUserId: 'zalo-user-01',
      payload: makeGroupTextEvent({
        messageId: 'msg-priv-1',
        chatType: 'PRIVATE',
        groupId: 'zalo-user-01',
        text: '/xnt NV001 20/11 Sáng',
      }),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    }).event;
    expect((await zaloRouter.handleInboxEvent(privEv)).action).toBe('IGNORED_PRIVATE_CHAT');

    // 2. Bot self-message -> ignored
    const botEv = zaloInbox.enqueue({
      source: 'POLLING',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-bot-1',
      zaloChatId: 'zgr-hcns-01',
      zaloUserId: '19060000',
      payload: makeGroupTextEvent({
        messageId: 'msg-bot-1',
        isBot: true,
        text: '/xnt NV001 20/11 Sáng',
      }),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    }).event;
    expect((await zaloRouter.handleInboxEvent(botEv)).action).toBe('IGNORED_BOT_OR_EMPTY');

    // 3. Unsupported event -> ignored
    const imgEv = zaloInbox.enqueue({
      source: 'POLLING',
      eventName: 'message.image.received',
      sourceMessageId: 'msg-img-1',
      zaloChatId: 'zgr-hcns-01',
      zaloUserId: 'zalo-user-01',
      payload: makeGroupTextEvent({
        messageId: 'msg-img-1',
        eventName: 'message.image.received',
        text: '',
      }),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    }).event;
    expect((await zaloRouter.handleInboxEvent(imgEv)).action).toBe('IGNORED_UNSUPPORTED_EVENT');

    // 4. Unregistered group -> ignored silently
    const unregEv = zaloInbox.enqueue({
      source: 'POLLING',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-unreg-1',
      zaloChatId: 'zgr-unknown',
      zaloUserId: 'zalo-user-01',
      payload: makeGroupTextEvent({
        messageId: 'msg-unreg-1',
        groupId: 'zgr-unknown',
        text: '/xnt NV001 20/11 Sáng',
      }),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    }).event;
    expect((await zaloRouter.handleInboxEvent(unregEv)).action).toBe('IGNORED_UNAUTHORIZED_GROUP');
    expect(sentMessages).toHaveLength(0);

    // 5. Unlinked Zalo User ID -> replies instructing HCNS link
    const unlinkedEv = zaloInbox.enqueue({
      source: 'POLLING',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-unlink-1',
      zaloChatId: 'zgr-hcns-01',
      zaloUserId: 'zalo-stranger',
      payload: makeGroupTextEvent({
        messageId: 'msg-unlink-1',
        userId: 'zalo-stranger',
        text: '/xnt NV001 20/11 Sáng',
      }),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    }).event;
    expect((await zaloRouter.handleInboxEvent(unlinkedEv)).action).toBe('REPLIED_UNLINKED_USER');
    expect(sentMessages.at(-1)?.text).toContain('chưa được liên kết');

    // 6. Mismatched employeeCode (zalo-user-01 belongs to NV001, tries submitting NV999)
    const mismatchEv = zaloInbox.enqueue({
      source: 'POLLING',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-mismatch-1',
      zaloChatId: 'zgr-hcns-01',
      zaloUserId: 'zalo-user-01',
      payload: makeGroupTextEvent({
        messageId: 'msg-mismatch-1',
        userId: 'zalo-user-01',
        text: '/xnt NV999 20/11 Sáng',
      }),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    }).event;
    expect((await zaloRouter.handleInboxEvent(mismatchEv)).action).toBe('REPLIED_EMPLOYEE_MISMATCH');
    expect(sentMessages.at(-1)?.text).toContain('không khớp');

    // 7. Disabled group -> ignored
    container.services.zaloGroups.update(group.id, { isActive: false }, adminActor);
    const disabledEv = zaloInbox.enqueue({
      source: 'POLLING',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-disabled-1',
      zaloChatId: 'zgr-hcns-01',
      zaloUserId: 'zalo-user-01',
      payload: makeGroupTextEvent({
        messageId: 'msg-disabled-1',
        text: '/xnt NV001 20/11 Sáng',
      }),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    }).event;
    expect((await zaloRouter.handleInboxEvent(disabledEv)).action).toBe('IGNORED_UNAUTHORIZED_GROUP');
    expect(container.services.leaveRequests.list({ page: 1, limit: 50 }).total).toBe(0);
  });

  it('creates leave requests via LeaveRequestService preserving all Task 02/03 business rules', async () => {
    const { container, group, emp1, sentMessages } = await setupIntegration();
    const { zaloInbox } = container.repositories;
    const { zaloWorker } = container.integrations;

    // 1. WEEKLY today/future -> auto APPROVED (1st session in week)
    zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-weekly-1',
      zaloChatId: 'zgr-hcns-01',
      zaloUserId: 'zalo-user-01',
      payload: makeGroupTextEvent({
        messageId: 'msg-weekly-1',
        text: '@Bot quản lý lịch nghỉ /xnt NV001 20/11 Sáng',
      }),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });

    // 2. WEEKLY second session in same week -> auto REJECTED
    zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-weekly-2',
      zaloChatId: 'zgr-hcns-01',
      zaloUserId: 'zalo-user-01',
      payload: makeGroupTextEvent({
        messageId: 'msg-weekly-2',
        text: '/xnt NV001 21/11 Chiều',
      }),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });

    // 3. ANNUAL range -> PENDING, balance NOT deducted yet
    zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-annual-1',
      zaloChatId: 'zgr-hcns-01',
      zaloUserId: 'zalo-user-01',
      payload: makeGroupTextEvent({
        messageId: 'msg-annual-1',
        text: '/xnp NV001 25/11-26/11 Cả ngày Lý do: Việc gia đình',
      }),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });

    // 4. Past-dated WEEKLY -> PENDING (not auto-approved!)
    zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-weekly-past',
      zaloChatId: 'zgr-hcns-01',
      zaloUserId: 'zalo-user-01',
      payload: makeGroupTextEvent({
        messageId: 'msg-weekly-past',
        text: '/xnt NV001 10/11 Sáng',
      }),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });

    await zaloWorker.drainAvailable();

    const { items } = container.services.leaveRequests.list({ page: 1, limit: 50 });
    expect(items).toHaveLength(4);

    const w1 = items.find((r) => r.sourceMessageId === 'msg-weekly-1')!;
    expect(w1.status).toBe('APPROVED');
    expect(w1.zaloGroupId).toBe(group.id);
    expect(w1.source).toBe('ZALO');

    const w2 = items.find((r) => r.sourceMessageId === 'msg-weekly-2')!;
    expect(w2.status).toBe('REJECTED');

    const a1 = items.find((r) => r.sourceMessageId === 'msg-annual-1')!;
    expect(a1.status).toBe('PENDING');
    expect(a1.dayCount).toBe(2);
    expect(a1.durationUnits).toBe(4);

    const wPast = items.find((r) => r.sourceMessageId === 'msg-weekly-past')!;
    expect(wPast.status).toBe('PENDING');

    // Annual balance remains untouched (5 days = 10 units) until HCNS approves
    const summary = container.services.balances.getSummary(emp1.id, 2026)!;
    expect(summary.remainingAnnualUnits).toBe(10);
    expect(summary.usedWeeklySessions).toBe(1);

    expect(sentMessages).toHaveLength(4);
    expect(sentMessages[0]!.text).toContain('Được chấp thuận');
    expect(sentMessages[1]!.text).toContain('Bị từ chối');
    expect(sentMessages[2]!.text).toContain('Đang chờ xử lý');
  });

  it('handles Inbox deduplication, retry on failure, dead-letter, and restart recovery safely', async () => {
    let sendCalls = 0;
    const failingClient: ZaloClientPort = {
      getMe: vi.fn(async () => ({
        id: '1906',
        account_name: 'bot.Test',
        account_type: 'BASIC',
        can_join_groups: true,
      })),
      getUpdates: vi.fn(async () => null),
      sendMessage: vi.fn(async () => {
        sendCalls++;
        if (sendCalls === 1) {
          throw new Error('Temporary Zalo outage');
        }
        return { message_id: 'ok-after-retry', date: Date.now() };
      }),
      setWebhook: vi.fn(async () => true),
      deleteWebhook: vi.fn(async () => ({ url: '', updated_at: Date.now() })),
    };

    const { container, clock } = await setupIntegration({
      botToken: '999:super-secret-bot-token',
      mockClient: failingClient,
    });
    const { zaloInbox } = container.repositories;
    const { zaloRouter } = container.integrations;

    const first = zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-retry-1',
      zaloChatId: 'zgr-hcns-01',
      zaloUserId: 'zalo-user-01',
      payload: {
        ...makeGroupTextEvent({ messageId: 'msg-retry-1', text: '/xnol NV001 20/11 Lý do: Test' }),
        leakedSecret: '999:super-secret-bot-token',
      },
      maxAttempts: 3,
      nowIso: clock.now().toISOString(),
      secretsToRedact: ['999:super-secret-bot-token'],
    });
    expect(first.inserted).toBe(true);
    expect(first.event.payloadJson).not.toContain('999:super-secret-bot-token');
    expect(first.event.payloadJson).toContain('[REDACTED]');

    // Duplicate message_id rejected by unique index / idempotency
    const dup = zaloInbox.enqueue({
      source: 'POLLING',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-retry-1',
      zaloChatId: 'zgr-hcns-01',
      zaloUserId: 'zalo-user-01',
      payload: makeGroupTextEvent({ messageId: 'msg-retry-1', text: '/xnol NV001 20/11 Lý do: Test' }),
      maxAttempts: 3,
      nowIso: clock.now().toISOString(),
    });
    expect(dup.inserted).toBe(false);
    expect(dup.event.id).toBe(first.event.id);

    // Worker attempt 1: sendMessage throws -> must NOT mark PROCESSED!
    const worker = new ZaloInboxWorker(zaloInbox, zaloRouter, clock, { retryBaseDelayMs: 5000 });
    await worker.drainAvailable();

    const afterFail = zaloInbox.findById(first.event.id)!;
    expect(afterFail.status).toBe('FAILED');
    expect(afterFail.attempts).toBe(1);
    expect(afterFail.replySent).toBe(false);
    expect(afterFail.lastError).toContain('Temporary Zalo outage');
    expect(afterFail.processedAt).toBeNull();

    // Advance clock past retry backoff -> attempt 2 resends reply WITHOUT creating a 2nd leave request!
    clock.advanceBy(6000);
    await worker.drainAvailable();

    const afterSuccess = zaloInbox.findById(first.event.id)!;
    expect(afterSuccess.status).toBe('PROCESSED');
    expect(afterSuccess.attempts).toBe(2);
    expect(afterSuccess.replySent).toBe(true);
    expect(sendCalls).toBe(2);
    expect(container.services.leaveRequests.list({ page: 1, limit: 50 }).total).toBe(1);

    // Simulate crash mid-processing -> restart recovery must reset PROCESSING to FAILED
    const crashEv = zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-crash-1',
      zaloChatId: 'zgr-hcns-01',
      zaloUserId: 'zalo-user-01',
      payload: makeGroupTextEvent({ messageId: 'msg-crash-1', text: '/xnb NV001 22/11 Lý do: OT' }),
      maxAttempts: 2,
      nowIso: clock.now().toISOString(),
    }).event;
    const claimed = zaloInbox.claimNextReady(clock.now().toISOString())!;
    expect(claimed.id).toBe(crashEv.id);
    expect(claimed.status).toBe('PROCESSING');

    // Simulated restart:
    const recovered = zaloInbox.recoverStaleOnStartup(clock.now().toISOString());
    expect(recovered).toBe(1);
    const afterRecover = zaloInbox.findById(crashEv.id)!;
    expect(afterRecover.status).toBe('FAILED');

    // Exhaust max_attempts -> DEAD_LETTER
    const alwaysFailClient: ZaloClientPort = {
      ...failingClient,
      sendMessage: vi.fn(async () => {
        throw new Error('Permanent outage');
      }),
    };
    const failingRouter = new ZaloEventRouter({
      zaloClient: alwaysFailClient,
      zaloGroups: container.services.zaloGroups,
      employees: container.services.employees,
      leaveRequests: container.services.leaveRequests,
      clock,
      businessTimezone: 'Asia/Ho_Chi_Minh',
      botNames: [],
    });
    const deadWorker = new ZaloInboxWorker(zaloInbox, failingRouter, clock, { retryBaseDelayMs: 100 });
    await deadWorker.drainAvailable();
    const dead = zaloInbox.findById(crashEv.id)!;
    expect(dead.status).toBe('DEAD_LETTER');
    expect(dead.attempts).toBe(2);
  });

  it('validates Webhook secret token, persists Inbox before HTTP 200, and fails closed on DB error', async () => {
    const { container } = await setupIntegration({
      zaloMode: 'webhook',
      botToken: '123:tok',
      webhookSecret: 'super-secret-webhook-2026',
    });
    app = await buildApp(container);

    const payload = makeGroupTextEvent({
      messageId: 'msg-wh-1',
      text: '/xnt NV001 20/11 Sáng',
    });

    // Missing or wrong secret -> 403
    const missingSecret = await app.inject({
      method: 'POST',
      url: '/api/v1/integrations/zalo/webhook',
      payload,
    });
    expect(missingSecret.statusCode).toBe(403);

    const wrongSecret = await app.inject({
      method: 'POST',
      url: '/api/v1/integrations/zalo/webhook',
      headers: { 'x-bot-api-secret-token': 'wrong-secret' },
      payload,
    });
    expect(wrongSecret.statusCode).toBe(403);

    // Valid secret -> 200 and persisted in Inbox immediately
    const ok = await app.inject({
      method: 'POST',
      url: '/api/v1/integrations/zalo/webhook',
      headers: { 'x-bot-api-secret-token': 'super-secret-webhook-2026' },
      payload,
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toEqual({ ok: true });
    expect(container.repositories.zaloInbox.listAll()).toHaveLength(1);

    // If Inbox persistence fails, MUST NOT return 200
    vi.spyOn(container.repositories.zaloInbox, 'enqueue').mockImplementationOnce(() => {
      throw new Error('SQLITE_FULL: disk full');
    });
    const dbFail = await app.inject({
      method: 'POST',
      url: '/api/v1/integrations/zalo/webhook',
      headers: { 'x-bot-api-secret-token': 'super-secret-webhook-2026' },
      payload: makeGroupTextEvent({ messageId: 'msg-wh-2', text: '/xnt NV001 21/11 Sáng' }),
    });
    expect(dbFail.statusCode).toBe(500);
  });

  it('polls getUpdates, handles 408 timeout cleanly, and persists received Auto-Ack events to Inbox', async () => {
    const sampleEvent = makeGroupTextEvent({
      messageId: 'msg-poll-1',
      text: '/xnt NV001 20/11 Sáng',
    });
    const getUpdatesMock = vi
      .fn<ZaloClientPort['getUpdates']>()
      .mockResolvedValueOnce(null) // simulates 408 timeout
      .mockResolvedValueOnce(sampleEvent);

    const { client } = createMockZaloClient({ getUpdates: getUpdatesMock });
    const { container, clock } = await setupIntegration({
      zaloMode: 'polling',
      botToken: '123:tok',
      mockClient: client,
    });

    const runner = new ZaloPollingRunner(
      client,
      container.repositories.zaloInbox,
      container.integrations.zaloWorker,
      clock,
      { timeoutSeconds: 20, maxAttempts: 5 },
    );

    // First poll: 408 timeout -> false, nothing enqueued
    expect(await runner.pollOnce()).toBe(false);
    expect(container.repositories.zaloInbox.listAll()).toHaveLength(0);

    // Second poll: event received -> immediately persisted in Inbox with source POLLING
    expect(await runner.pollOnce()).toBe(true);
    const events = container.repositories.zaloInbox.listAll();
    expect(events).toHaveLength(1);
    expect(events[0]!.source).toBe('POLLING');
    expect(events[0]!.sourceMessageId).toBe('msg-poll-1');

    await container.integrations.zaloWorker.stop();
  });

  it('audit regression: avoids duplicate reply after crash post-sendMessage, normalizes empty message_id, and enforces CSRF on group mutations', async () => {
    const { container, clock, group, sentMessages } = await setupIntegration();
    const { zaloInbox } = container.repositories;
    const { zaloRouter, zaloWorker } = container.integrations;

    // 1. Events with empty/whitespace/null sourceMessageId normalize to null & do not collide
    const e1 = zaloInbox.enqueue({
      source: 'POLLING',
      eventName: 'system.ping',
      sourceMessageId: '',
      zaloChatId: null,
      zaloUserId: null,
      payload: { event_name: 'system.ping' },
      maxAttempts: 3,
      nowIso: clock.now().toISOString(),
    });
    const e2 = zaloInbox.enqueue({
      source: 'POLLING',
      eventName: 'system.ping',
      sourceMessageId: '   ',
      zaloChatId: null,
      zaloUserId: null,
      payload: { event_name: 'system.ping' },
      maxAttempts: 3,
      nowIso: clock.now().toISOString(),
    });
    expect(e1.inserted).toBe(true);
    expect(e2.inserted).toBe(true);
    expect(e1.event.sourceMessageId).toBeNull();
    expect(e2.event.sourceMessageId).toBeNull();

    // Malformed group command missing message_id must be ignored cleanly
    const malformed = zaloInbox.enqueue({
      source: 'POLLING',
      eventName: 'message.text.received',
      sourceMessageId: null,
      zaloChatId: 'zgr-hcns-01',
      zaloUserId: 'zalo-user-01',
      payload: {
        event_name: 'message.text.received',
        message: {
          message_id: '',
          chat: { id: 'zgr-hcns-01', chat_type: 'GROUP' },
          from: { id: 'zalo-user-01', is_bot: false },
          text: '/xnt NV001 20/11 Sáng',
        },
      },
      maxAttempts: 3,
      nowIso: clock.now().toISOString(),
    }).event;
    expect((await zaloRouter.handleInboxEvent(malformed)).action).toBe('IGNORED_BOT_OR_EMPTY');
    expect(container.services.leaveRequests.list({ page: 1, limit: 50 }).total).toBe(0);
    await zaloWorker.drainAvailable();

    // 2. Crash AFTER sendMessage & markReplySent, BEFORE markProcessed -> no duplicate reply on retry
    const ev = zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-post-send-crash',
      zaloChatId: 'zgr-hcns-01',
      zaloUserId: 'zalo-user-01',
      payload: makeGroupTextEvent({ messageId: 'msg-post-send-crash', text: '/xnt NV001 20/11 Sáng' }),
      maxAttempts: 3,
      nowIso: clock.now().toISOString(),
    }).event;
    const claimed = zaloInbox.claimNextReady(clock.now().toISOString())!;
    await zaloRouter.handleInboxEvent(claimed);
    expect(sentMessages).toHaveLength(1);
    expect(zaloInbox.findById(ev.id)!.replySent).toBe(true);

    // Process restarts before markProcessed ran
    zaloInbox.recoverStaleOnStartup(clock.now().toISOString());
    await zaloWorker.drainAvailable();
    expect(sentMessages).toHaveLength(1); // MUST NOT send a second reply!
    expect(container.services.leaveRequests.list({ page: 1, limit: 50 }).total).toBe(1);
    expect(zaloInbox.findById(ev.id)!.status).toBe('PROCESSED');

    // 3. HCNS Group mutating APIs require both Session cookie and X-CSRF-Token
    const ctx = await createTestContext();
    try {
      app = await buildApp(ctx.container);
      const login = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: ctx.adminCredentials,
      });
      const sessionCookie = login.cookies.find((c) => c.name === 'hrmb_session')!;

      const postNoCsrf = await app.inject({
        method: 'POST',
        url: '/api/zalo-groups',
        cookies: { hrmb_session: sessionCookie.value },
        payload: { zaloGroupId: 'zgr-csrf-test', name: 'Test' },
      });
      expect(postNoCsrf.statusCode).toBe(403);
      expect(postNoCsrf.json().error.code).toBe('CSRF_INVALID');

      const patchNoCsrf = await app.inject({
        method: 'PATCH',
        url: `/api/zalo-groups/${group.id}`,
        cookies: { hrmb_session: sessionCookie.value },
        payload: { isActive: false },
      });
      expect(patchNoCsrf.statusCode).toBe(403);
      expect(patchNoCsrf.json().error.code).toBe('CSRF_INVALID');

      const postNoAuth = await app.inject({
        method: 'POST',
        url: '/api/zalo-groups',
        payload: { zaloGroupId: 'zgr-unauth-test', name: 'Test' },
      });
      expect(postNoAuth.statusCode).toBe(401);
    } finally {
      ctx.cleanup();
    }
  });
});
