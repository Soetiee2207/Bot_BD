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

    const group = await container.services.zaloGroups.create(
      { zaloGroupId: 'zgr-hcns-01', name: 'Nhóm HCNS', isActive: true },
      adminActor,
    );

    const emp1 = await container.services.employees.create(
      {
        employeeCode: 'NV001',
        fullName: 'Nguyễn Văn A',
        department: 'BD',
        zaloUserId: 'zalo-user-01',
        canRegisterZalo: true,
        leaveBalance: { year: 2026, annualLimitDays: 12, monthlyLimitDays: 1, openingBalanceDays: 5 },
      },
      adminActor,
    );
    await container.services.overtime.recordBatch(
      {
        employeeCodes: ['NV001'],
        workDate: '2026-11-15',
        hours: 8,
        workDescription: 'Tăng ca test',
        source: 'ADMIN',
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
    const privEv = (await zaloInbox.enqueue({
      source: 'POLLING',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-priv-1',
      zaloChatId: 'zalo-user-01',
      zaloUserId: 'zalo-user-01',
      payload: makeGroupTextEvent({
        messageId: 'msg-priv-1',
        chatType: 'PRIVATE',
        groupId: 'zalo-user-01',
        text: '/xnt NV001 20/11/26 Sáng',
      }),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    })).event;
    expect((await zaloRouter.handleInboxEvent(privEv)).action).toBe('IGNORED_PRIVATE_CHAT');

    // 2. Bot self-message -> ignored
    const botEv = (await zaloInbox.enqueue({
      source: 'POLLING',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-bot-1',
      zaloChatId: 'zgr-hcns-01',
      zaloUserId: '19060000',
      payload: makeGroupTextEvent({
        messageId: 'msg-bot-1',
        isBot: true,
        text: '/xnt NV001 20/11/26 Sáng',
      }),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    })).event;
    expect((await zaloRouter.handleInboxEvent(botEv)).action).toBe('IGNORED_BOT_OR_EMPTY');

    // 3. Unsupported event -> ignored
    const imgEv = (await zaloInbox.enqueue({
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
    })).event;
    expect((await zaloRouter.handleInboxEvent(imgEv)).action).toBe('IGNORED_UNSUPPORTED_EVENT');

    // 4. Unregistered group -> ignored silently
    const unregEv = (await zaloInbox.enqueue({
      source: 'POLLING',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-unreg-1',
      zaloChatId: 'zgr-unknown',
      zaloUserId: 'zalo-user-01',
      payload: makeGroupTextEvent({
        messageId: 'msg-unreg-1',
        groupId: 'zgr-unknown',
        text: '/xnt NV001 20/11/26 Sáng',
      }),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    })).event;
    expect((await zaloRouter.handleInboxEvent(unregEv)).action).toBe('IGNORED_UNAUTHORIZED_GROUP');
    expect(sentMessages).toHaveLength(0);

    // 5. Unlinked Zalo User ID -> replies instructing HCNS link
    const unlinkedEv = (await zaloInbox.enqueue({
      source: 'POLLING',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-unlink-1',
      zaloChatId: 'zgr-hcns-01',
      zaloUserId: 'zalo-stranger',
      payload: makeGroupTextEvent({
        messageId: 'msg-unlink-1',
        userId: 'zalo-stranger',
        text: 'xnt NV001 20/11/26',
      }),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    })).event;
    expect((await zaloRouter.handleInboxEvent(unlinkedEv)).action).toBe('REPLIED_UNLINKED_USER');
    expect(sentMessages.at(-1)?.text).toContain('chưa định danh Tổ trưởng');

    // 6. Linked employee WITHOUT canRegisterZalo (non-team-leader) cannot send commands on group;
    //    whereas linked team leader CAN submit for another employee (NV002)
    await container.services.employees.create(
      {
        employeeCode: 'NV002',
        fullName: 'Trần Văn Thường',
        department: 'BD',
        zaloUserId: 'zalo-nonleader',
        canRegisterZalo: false,
      },
      adminActor,
    );
    const nonLeaderEv = (await zaloInbox.enqueue({
      source: 'POLLING',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-nonleader-1',
      zaloChatId: 'zgr-hcns-01',
      zaloUserId: 'zalo-nonleader',
      payload: makeGroupTextEvent({
        messageId: 'msg-nonleader-1',
        userId: 'zalo-nonleader',
        text: 'xnt NV002 20/11/26',
      }),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    })).event;
    expect((await zaloRouter.handleInboxEvent(nonLeaderEv)).action).toBe('REPLIED_BUSINESS_ERROR');
    expect(sentMessages.at(-1)?.text).toContain('Chỉ Tổ trưởng');

    // 7. Disabled group -> ignored
    await container.services.zaloGroups.update(group.id, { isActive: false }, adminActor);
    const disabledEv = (await zaloInbox.enqueue({
      source: 'POLLING',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-disabled-1',
      zaloChatId: 'zgr-hcns-01',
      zaloUserId: 'zalo-user-01',
      payload: makeGroupTextEvent({
        messageId: 'msg-disabled-1',
        text: '/xnt NV001 20/11/26 Sáng',
      }),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    })).event;
    expect((await zaloRouter.handleInboxEvent(disabledEv)).action).toBe('IGNORED_UNAUTHORIZED_GROUP');
    expect((await container.services.leaveRequests.list({ page: 1, limit: 50 })).total).toBe(0);
  });

  it('auto-registers unseen groups when autoRegisterGroups is enabled without re-enabling disabled groups', async () => {
    const { container, sentMessages } = await setupIntegration();
    const { zaloInbox } = container.repositories;
    const autoRouter = new ZaloEventRouter({
      zaloClient: container.integrations.zaloClient,
      zaloGroups: container.services.zaloGroups,
      employees: container.services.employees,
      leaveRequests: container.services.leaveRequests,
      balances: container.services.balances,
      inbox: zaloInbox,
      clock: container.clock,
      businessTimezone: container.config.businessTimezone,
      botNames: ['Bot quản lý lịch nghỉ'],
      autoRegisterGroups: true,
    });

    // 1. Unseen group pings bot without a specific command -> auto-registers and replies with intro
    const pingEv = (await zaloInbox.enqueue({
      source: 'POLLING',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-auto-ping-1',
      zaloChatId: 'zgr-auto-01',
      zaloUserId: 'zalo-user-01',
      payload: makeGroupTextEvent({
        messageId: 'msg-auto-ping-1',
        groupId: 'zgr-auto-01',
        text: '@Bot quản lý lịch nghỉ ơi',
      }),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    })).event;
    expect((await autoRouter.handleInboxEvent(pingEv)).action).toBe('REPLIED_GROUP_REGISTERED');
    expect(sentMessages.at(-1)?.chat_id).toBe('zgr-auto-01');
    expect(sentMessages.at(-1)?.text).toContain('Đã ghi nhận nhóm');
    const createdGroup1 = await container.services.zaloGroups.findActiveByZaloGroupId('zgr-auto-01');
    expect(createdGroup1).not.toBeNull();

    // 2. Unseen group calls a command directly -> auto-registers and executes the command
    const cmdEv = (await zaloInbox.enqueue({
      source: 'POLLING',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-auto-cmd-1',
      zaloChatId: 'zgr-auto-02',
      zaloUserId: 'zalo-user-01',
      payload: makeGroupTextEvent({
        messageId: 'msg-auto-cmd-1',
        groupId: 'zgr-auto-02',
        text: '@Bot quản lý lịch nghỉ intro',
      }),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    })).event;
    expect((await autoRouter.handleInboxEvent(cmdEv)).action).toBe('REPLIED_INTRO');
    expect(sentMessages.at(-1)?.chat_id).toBe('zgr-auto-02');
    expect(await container.services.zaloGroups.findActiveByZaloGroupId('zgr-auto-02')).not.toBeNull();

    // 3. Admin disables group -> autoRegisterGroups must NOT re-enable it
    await container.services.zaloGroups.update(
      createdGroup1!.id,
      { isActive: false },
      { actorType: 'ADMIN', adminId: null, ipAddress: null },
    );
    const disabledEv = (await zaloInbox.enqueue({
      source: 'POLLING',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-auto-disabled-1',
      zaloChatId: 'zgr-auto-01',
      zaloUserId: 'zalo-user-01',
      payload: makeGroupTextEvent({
        messageId: 'msg-auto-disabled-1',
        groupId: 'zgr-auto-01',
        text: '@Bot quản lý lịch nghỉ intro',
      }),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    })).event;
    expect((await autoRouter.handleInboxEvent(disabledEv)).action).toBe('IGNORED_UNAUTHORIZED_GROUP');
  });

  it('creates leave requests via LeaveRequestService preserving all Task 02/03 business rules', async () => {
    const { container, adminActor, group, emp1, sentMessages } = await setupIntegration();
    const { zaloInbox } = container.repositories;
    const { zaloWorker } = container.integrations;

    // 1. WEEKLY from Zalo enters PENDING until manager approves
    await zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-weekly-1',
      zaloChatId: 'zgr-hcns-01',
      zaloUserId: 'zalo-user-01',
      payload: makeGroupTextEvent({
        messageId: 'msg-weekly-1',
        text: '@Bot quản lý lịch nghỉ /xnt NV001 20/11/26',
      }),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });
    await zaloWorker.drainAvailable();

    const firstWeekly = (await container.services.leaveRequests
      .list({ employeeId: emp1.id, page: 1, limit: 20 }))
      .items.find((r) => r.sourceMessageId === 'msg-weekly-1')!;
    expect(firstWeekly.status).toBe('PENDING');

    // Manager approves 1st weekly -> 2nd in same week is now auto-REJECTED
    await container.services.approvals.approve(firstWeekly.id, adminActor);

    // 2. WEEKLY second request in same week -> auto REJECTED
    await zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-weekly-2',
      zaloChatId: 'zgr-hcns-01',
      zaloUserId: 'zalo-user-01',
      payload: makeGroupTextEvent({
        messageId: 'msg-weekly-2',
        text: 'xnt NV001 21/11/26',
      }),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });

    // 3. ANNUAL range -> PENDING, balance NOT deducted yet
    await zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-annual-1',
      zaloChatId: 'zgr-hcns-01',
      zaloUserId: 'zalo-user-01',
      payload: makeGroupTextEvent({
        messageId: 'msg-annual-1',
        text: '/xnp NV001 25/11/26-26/11/26 Cả ngày Lý do: Việc gia đình',
      }),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });

    // 4. Past-dated WEEKLY -> PENDING (not auto-approved!)
    await zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-weekly-past',
      zaloChatId: 'zgr-hcns-01',
      zaloUserId: 'zalo-user-01',
      payload: makeGroupTextEvent({
        messageId: 'msg-weekly-past',
        text: 'xnt NV001 10/11/26',
      }),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });

    await zaloWorker.drainAvailable();

    const { items } = await container.services.leaveRequests.list({ page: 1, limit: 50 });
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

    // Annual balance remains untouched (5 days = 10 units) until manager approves
    const summary = (await container.services.balances.getSummary(emp1.id, 2026)!)!;
    expect(summary.remainingAnnualUnits).toBe(10);
    expect(summary.usedWeeklySessions).toBe(2);

    // Messages: [0]=w1 pending, [1]=w2 rejected, [2]=a1 pending, [3]=wPast pending
    expect(sentMessages[0]!.text).toContain('Đang chờ xử lý');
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

    const first = await zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-retry-1',
      zaloChatId: 'zgr-hcns-01',
      zaloUserId: 'zalo-user-01',
      payload: {
        ...makeGroupTextEvent({ messageId: 'msg-retry-1', text: '/xnol NV001 20/11/26 Lý do: Test' }),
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
    const dup = await zaloInbox.enqueue({
      source: 'POLLING',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-retry-1',
      zaloChatId: 'zgr-hcns-01',
      zaloUserId: 'zalo-user-01',
      payload: makeGroupTextEvent({ messageId: 'msg-retry-1', text: '/xnol NV001 20/11/26 Lý do: Test' }),
      maxAttempts: 3,
      nowIso: clock.now().toISOString(),
    });
    expect(dup.inserted).toBe(false);
    expect(dup.event.id).toBe(first.event.id);

    // Worker attempt 1: sendMessage throws -> must NOT mark PROCESSED!
    const worker = new ZaloInboxWorker(zaloInbox, zaloRouter, clock, { retryBaseDelayMs: 5000 });
    await worker.drainAvailable();

    const afterFail = (await zaloInbox.findById(first.event.id)!)!;
    expect(afterFail.status).toBe('FAILED');
    expect(afterFail.attempts).toBe(1);
    expect(afterFail.replySent).toBe(false);
    expect(afterFail.lastError).toContain('Temporary Zalo outage');
    expect(afterFail.processedAt).toBeNull();

    // Advance clock past retry backoff -> attempt 2 resends reply WITHOUT creating a 2nd leave request!
    clock.advanceBy(6000);
    await worker.drainAvailable();

    const afterSuccess = (await zaloInbox.findById(first.event.id)!)!;
    expect(afterSuccess.status).toBe('PROCESSED');
    expect(afterSuccess.attempts).toBe(2);
    expect(afterSuccess.replySent).toBe(true);
    expect(sendCalls).toBe(2);
    expect((await container.services.leaveRequests.list({ page: 1, limit: 50 })).total).toBe(1);

    // Simulate crash mid-processing -> restart recovery must reset PROCESSING to FAILED
    const crashEv = (await zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-crash-1',
      zaloChatId: 'zgr-hcns-01',
      zaloUserId: 'zalo-user-01',
      payload: makeGroupTextEvent({ messageId: 'msg-crash-1', text: '/xnb NV001 4 22/11/26 Lý do: OT' }),
      maxAttempts: 2,
      nowIso: clock.now().toISOString(),
    })).event;
    const claimed = (await zaloInbox.claimNextReady(clock.now().toISOString())!)!;
    expect(claimed.id).toBe(crashEv.id);
    expect(claimed.status).toBe('PROCESSING');

    // Simulated restart:
    const recovered = await zaloInbox.recoverStaleOnStartup(clock.now().toISOString());
    expect(recovered).toBe(1);
    const afterRecover = (await zaloInbox.findById(crashEv.id)!)!;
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
    const dead = (await zaloInbox.findById(crashEv.id)!)!;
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
    expect((await container.repositories.zaloInbox.listAll())).toHaveLength(1);

    // If Inbox persistence fails, MUST NOT return 200
    vi.spyOn(container.repositories.zaloInbox, 'enqueue').mockImplementationOnce(() => {
      throw new Error('SQLITE_FULL: disk full');
    });
    const dbFail = await app.inject({
      method: 'POST',
      url: '/api/v1/integrations/zalo/webhook',
      headers: { 'x-bot-api-secret-token': 'super-secret-webhook-2026' },
      payload: makeGroupTextEvent({ messageId: 'msg-wh-2', text: '/xnt NV001 21/11/26 Sáng' }),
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
    expect((await container.repositories.zaloInbox.listAll())).toHaveLength(0);

    // Second poll: event received -> immediately persisted in Inbox with source POLLING
    expect(await runner.pollOnce()).toBe(true);
    const events = await container.repositories.zaloInbox.listAll();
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
    const e1 = await zaloInbox.enqueue({
      source: 'POLLING',
      eventName: 'system.ping',
      sourceMessageId: '',
      zaloChatId: null,
      zaloUserId: null,
      payload: { event_name: 'system.ping' },
      maxAttempts: 3,
      nowIso: clock.now().toISOString(),
    });
    const e2 = await zaloInbox.enqueue({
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
    const malformed = (await zaloInbox.enqueue({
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
          text: '/xnt NV001 20/11/26 Sáng',
        },
      },
      maxAttempts: 3,
      nowIso: clock.now().toISOString(),
    })).event;
    expect((await zaloRouter.handleInboxEvent(malformed)).action).toBe('IGNORED_BOT_OR_EMPTY');
    expect((await container.services.leaveRequests.list({ page: 1, limit: 50 })).total).toBe(0);
    await zaloWorker.drainAvailable();

    // 2. Crash AFTER sendMessage & markReplySent, BEFORE markProcessed -> no duplicate reply on retry
    const ev = (await zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-post-send-crash',
      zaloChatId: 'zgr-hcns-01',
      zaloUserId: 'zalo-user-01',
      payload: makeGroupTextEvent({ messageId: 'msg-post-send-crash', text: 'xnt NV001 20/11/26' }),
      maxAttempts: 3,
      nowIso: clock.now().toISOString(),
    })).event;
    const claimed = (await zaloInbox.claimNextReady(clock.now().toISOString())!)!;
    await zaloRouter.handleInboxEvent(claimed);
    expect(sentMessages).toHaveLength(1);
    expect((await zaloInbox.findById(ev.id))!.replySent).toBe(true);

    // Process restarts before markProcessed ran
    await zaloInbox.recoverStaleOnStartup(clock.now().toISOString());
    await zaloWorker.drainAvailable();
    expect(sentMessages).toHaveLength(1); // MUST NOT send a second reply!
    expect((await container.services.leaveRequests.list({ page: 1, limit: 50 })).total).toBe(1);
    expect((await zaloInbox.findById(ev.id))!.status).toBe('PROCESSED');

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

  it('handles /hd help and /dk team-leader registration (permission check, code + name match, conflict checks, and subsequent /xnt)', async () => {
    const { container, adminActor, sentMessages } = await setupIntegration();
    const { zaloInbox } = container.repositories;
    const { zaloWorker } = container.integrations;

    // Regular employee (cannot dk) and team leader (can dk)
    await container.services.employees.create(
      { employeeCode: '3013', fullName: 'Lê Văn Thường', canRegisterZalo: false },
      adminActor,
    );
    await container.services.employees.create(
      { employeeCode: '3012', fullName: 'Nguyễn Nhật Minh', canRegisterZalo: true },
      adminActor,
    );

    // 1. /hd returns concise help guide
    await zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-hd-1',
      zaloChatId: 'zgr-hcns-01',
      zaloUserId: 'zalo-new-user',
      payload: makeGroupTextEvent({
        messageId: 'msg-hd-1',
        userId: 'zalo-new-user',
        text: '/hd',
      }),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });

    // 2. Non-team-leader attempting /dk is rejected
    await zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-dk-not-allowed',
      zaloChatId: 'zgr-hcns-01',
      zaloUserId: 'zalo-regular-user',
      payload: makeGroupTextEvent({
        messageId: 'msg-dk-not-allowed',
        userId: 'zalo-regular-user',
        text: '/dk 3013 Lê Văn Thường',
      }),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });

    // 3. /dk with wrong fullName is rejected
    await zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-dk-mismatch',
      zaloChatId: 'zgr-hcns-01',
      zaloUserId: 'zalo-new-user',
      payload: makeGroupTextEvent({
        messageId: 'msg-dk-mismatch',
        userId: 'zalo-new-user',
        text: '/dk 3012 Trần Văn Sai',
      }),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });

    // 4. /dk with matching code + name for team leader succeeds
    await zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-dk-ok',
      zaloChatId: 'zgr-hcns-01',
      zaloUserId: 'zalo-new-user',
      payload: makeGroupTextEvent({
        messageId: 'msg-dk-ok',
        userId: 'zalo-new-user',
        text: '/dk 3012  nguyễn   nhật   minh ',
      }),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });

    // 5. Another Zalo user trying to claim already-linked 3012 is rejected
    await zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-dk-conflict',
      zaloChatId: 'zgr-hcns-01',
      zaloUserId: 'zalo-other-user',
      payload: makeGroupTextEvent({
        messageId: 'msg-dk-conflict',
        userId: 'zalo-other-user',
        text: '/dk 3012 Nguyễn Nhật Minh',
      }),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });

    // 6. Newly linked team leader can immediately submit /xnt (enters PENDING)
    await zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-xnt-after-dk',
      zaloChatId: 'zgr-hcns-01',
      zaloUserId: 'zalo-new-user',
      payload: makeGroupTextEvent({
        messageId: 'msg-xnt-after-dk',
        userId: 'zalo-new-user',
        text: 'xnt 3012 20/11/26',
      }),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });

    await zaloWorker.drainAvailable();

    expect(sentMessages).toHaveLength(6);
    expect(sentMessages[0]!.text).toContain('HƯỚNG DẪN CÚ PHÁP');
    expect(sentMessages[0]!.text).toContain('dk [Họ và Tên]');
    expect(sentMessages[1]!.text).toContain('Tổ trưởng');
    expect(sentMessages[2]!.text).toContain('không khớp');
    expect(sentMessages[3]!.text).toContain('Định danh thành công');
    expect(sentMessages[4]!.text).toContain('đã được liên kết với một tài khoản Zalo khác');
    expect(sentMessages[5]!.text).toContain('3012 - Nguyễn Nhật Minh');
    expect(sentMessages[5]!.text).toContain('Đang chờ xử lý');

    const linked = await container.services.employees.findByCode('3012');
    expect(linked?.zaloUserId).toBe('zalo-new-user');
  });

  it('handles /dc schedule amendment for PENDING ANNUAL and WEEKLY requests, while blocking approved ANNUAL', async () => {
    const { container, adminActor, emp1, sentMessages } = await setupIntegration();
    const { zaloInbox } = container.repositories;
    const { zaloWorker } = container.integrations;

    // 1. Create PENDING ANNUAL without specifying session (defaults to FULL_DAY)
    await zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-xnp-fullday',
      zaloChatId: 'zgr-hcns-01',
      zaloUserId: 'zalo-user-01',
      payload: makeGroupTextEvent({
        messageId: 'msg-xnp-fullday',
        text: '/xnp NV001 25/11/26 Lý do: Việc cá nhân',
      }),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });

    // 2. Amend PENDING ANNUAL from 25/11 FULL_DAY -> 26/11-27/11 FULL_DAY
    await zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-dc-annual',
      zaloChatId: 'zgr-hcns-01',
      zaloUserId: 'zalo-user-01',
      payload: makeGroupTextEvent({
        messageId: 'msg-dc-annual',
        text: '/dc NV001 xnp 25/11/26 - 26/11/26-27/11/26',
      }),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });

    // 3. Create WEEKLY on 20/11 FULL_DAY (PENDING), then amend to 21/11 FULL_DAY (still PENDING)
    await zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-xnt-1',
      zaloChatId: 'zgr-hcns-01',
      zaloUserId: 'zalo-user-01',
      payload: makeGroupTextEvent({
        messageId: 'msg-xnt-1',
        text: 'xnt NV001 20/11/26',
      }),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });

    await zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-dc-weekly',
      zaloChatId: 'zgr-hcns-01',
      zaloUserId: 'zalo-user-01',
      payload: makeGroupTextEvent({
        messageId: 'msg-dc-weekly',
        text: 'dc NV001 xnt 20/11/26 - 21/11/26',
      }),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });

    await zaloWorker.drainAvailable();

    const list1 = await container.services.leaveRequests.list({ employeeId: emp1.id, page: 1, limit: 20 });
    const annualReq = list1.items.find((r) => r.leaveType === 'ANNUAL')!;
    expect(annualReq.startDate).toBe('2026-11-26');
    expect(annualReq.endDate).toBe('2026-11-27');
    expect(annualReq.session).toBe('FULL_DAY');
    expect(annualReq.dayCount).toBe(2);
    expect(annualReq.durationUnits).toBe(4);
    expect(annualReq.status).toBe('PENDING');

    const weeklyReq = list1.items.find((r) => r.leaveType === 'WEEKLY')!;
    expect(weeklyReq.startDate).toBe('2026-11-21');
    expect(weeklyReq.session).toBe('FULL_DAY');
    expect(weeklyReq.status).toBe('PENDING');

    expect(sentMessages[1]!.text).toContain('[ĐÍNH CHÍNH]');
    expect(sentMessages[3]!.text).toContain('[ĐÍNH CHÍNH]');

    // 4. Approve the ANNUAL request, then verify /dc cannot amend an APPROVED ANNUAL request
    await container.services.approvals.approve(annualReq.id, adminActor);
    await zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-dc-approved-annual',
      zaloChatId: 'zgr-hcns-01',
      zaloUserId: 'zalo-user-01',
      payload: makeGroupTextEvent({
        messageId: 'msg-dc-approved-annual',
        text: '/dc NV001 xnp 26/11/26-27/11/26 - 28/11/26',
      }),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });

    await zaloWorker.drainAvailable();
    expect(sentMessages.at(-1)!.text).toContain('đã được duyệt');
  });

  it('handles /tracuu lookup, near-exhaustion balance warnings, and status icons', async () => {
    const { container, adminActor, emp1, sentMessages } = await setupIntegration();
    const { zaloInbox } = container.repositories;
    const { zaloWorker } = container.integrations;

    // NV001 starts with 5 days (10 units) annual balance in 2026 and 8h comp hours (from setupIntegration).
    // 1. Submit 1 full-day weekly leave -> PENDING; approve it -> weekly quota 1/1 used
    await zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-icon-w1',
      zaloChatId: 'zgr-hcns-01',
      zaloUserId: 'zalo-user-01',
      payload: makeGroupTextEvent({
        messageId: 'msg-icon-w1',
        text: 'xnt NV001 20/11/26',
      }),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });
    await zaloWorker.drainAvailable();
    const w1 = (await container.services.leaveRequests
      .list({ employeeId: emp1.id, page: 1, limit: 10 }))
      .items.find((r) => r.sourceMessageId === 'msg-icon-w1')!;
    await container.services.approvals.approve(w1.id, adminActor);

    // 2. Submit 4-day annual leave (leaves only 1 day = 2 units remaining -> near-exhaustion warning)
    await zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-warn-annual',
      zaloChatId: 'zgr-hcns-01',
      zaloUserId: 'zalo-user-01',
      payload: makeGroupTextEvent({
        messageId: 'msg-warn-annual',
        text: 'xnp NV001 23/11/26-26/11/26 Lý do: Nghỉ phép dài ngày',
      }),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });

    // 3. Submit invalid syntax -> ⚠️ Sai cú pháp
    await zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-warn-syntax',
      zaloChatId: 'zgr-hcns-01',
      zaloUserId: 'zalo-user-01',
      payload: makeGroupTextEvent({
        messageId: 'msg-warn-syntax',
        text: 'xnp NV001',
      }),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });

    // 4. Submit 2nd FULL_DAY weekly leave (exceeds 2 units/week) -> ❌ Bị từ chối
    await zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-reject-weekly',
      zaloChatId: 'zgr-hcns-01',
      zaloUserId: 'zalo-user-01',
      payload: makeGroupTextEvent({
        messageId: 'msg-reject-weekly',
        text: 'xnt NV001 21/11/26',
      }),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });

    // 5. tracuu NV001 -> shows weekly + annual + comp hours + pending
    await zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-tracuu-1',
      zaloChatId: 'zgr-hcns-01',
      zaloUserId: 'zalo-user-01',
      payload: makeGroupTextEvent({
        messageId: 'msg-tracuu-1',
        text: 'tracuu NV001',
      }),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });

    await zaloWorker.drainAvailable();

    // sentMessages: [0]=w1 pending, [1]=annual near-exhaust, [2]=syntax, [3]=weekly rejected, [4]=tracuu
    expect(sentMessages[0]!.text).toContain('⏳');
    expect(sentMessages[1]!.text).toContain('dự kiến còn 1 ngày');
    expect(sentMessages[2]!.text).toContain('⚠️ Sai cú pháp');
    expect(sentMessages[2]!.text).toContain('• Lệnh: "');
    expect(sentMessages[3]!.text).toContain('❌');
    expect(sentMessages[3]!.text).toContain('Bị từ chối');

    const lookupText = sentMessages[4]!.text;
    expect(lookupText).toContain('📊 TRA CỨU: NV001');
    expect(lookupText).toContain('1/1 ngày');
    expect(lookupText).toContain('chờ duyệt 4 ngày | còn 1 ngày');
    expect(lookupText).toContain('Quỹ nghỉ bù: 8h');
  });

  it('rejects /xnp and /xnt with clear member code + /xnol instruction when weekly & annual balances are exhausted', async () => {
    const { container, adminActor, sentMessages } = await setupIntegration();
    const { zaloInbox } = container.repositories;
    const { zaloWorker } = container.integrations;

    // Create team leader employee with 0 opening annual balance (exhausted annual leave)
    const empHet = await container.services.employees.create(
      {
        employeeCode: 'NV_HET',
        fullName: 'Trần Hết Phép',
        department: 'BD',
        zaloUserId: 'zalo-user-het',
        canRegisterZalo: true,
        leaveBalance: { year: 2026, annualLimitDays: 15, monthlyLimitDays: 2, openingBalanceDays: 0 },
      },
      adminActor,
    );

    // 1. Use up weekly leave (1 full day) and approve it
    await zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-het-w1',
      zaloChatId: 'zgr-hcns-01',
      zaloUserId: 'zalo-user-het',
      payload: makeGroupTextEvent({
        messageId: 'msg-het-w1',
        userId: 'zalo-user-het',
        text: '/xnt NV_HET 20/11/26',
      }),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });
    await zaloWorker.drainAvailable();
    const wHet = (await container.services.leaveRequests
      .list({ employeeId: empHet.id, page: 1, limit: 10 }))
      .items[0]!;
    await container.services.approvals.approve(wHet.id, adminActor);

    // 2. Try xnt again -> rejected + warns both weekly & annual exhausted, must use xnol
    await zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-het-w2',
      zaloChatId: 'zgr-hcns-01',
      zaloUserId: 'zalo-user-het',
      payload: makeGroupTextEvent({
        messageId: 'msg-het-w2',
        userId: 'zalo-user-het',
        text: 'xnt NV_HET 21/11/26',
      }),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });

    // 3. Try xnp -> rejected, names member, warns only unpaid leave (xnol) possible
    await zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-het-xnp',
      zaloChatId: 'zgr-hcns-01',
      zaloUserId: 'zalo-user-het',
      payload: makeGroupTextEvent({
        messageId: 'msg-het-xnp',
        userId: 'zalo-user-het',
        text: 'xnp NV_HET 22/11/26 Lý do: Việc riêng',
      }),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });

    await zaloWorker.drainAvailable();

    // sentMessages: [0]=w1 pending, [1]=w2 rejected, [2]=xnp annual exhausted
    const w2Msg = sentMessages[1]!.text;
    expect(w2Msg).toContain('Bị từ chối');
    expect(w2Msg).toContain('NV_HET - Trần Hết Phép');
    expect(w2Msg).toContain('Hết nghỉ tuần & phép năm');
    expect(w2Msg).toContain('xnol Trần Hết Phép');

    const xnpMsg = sentMessages[2]!.text;
    expect(xnpMsg).toContain('Không đủ phép năm');
    expect(xnpMsg).toContain('NV_HET - Trần Hết Phép');
    expect(xnpMsg).toContain('Hết nghỉ tuần & phép năm');
    expect(xnpMsg).toContain('xnol');
  });

  it('handles huy command: immediately accepts cancellation, frees weekly quota, and restores approved annual balance', async () => {
    const { container, adminActor, emp1, sentMessages } = await setupIntegration();
    const { zaloInbox } = container.repositories;
    const { zaloWorker } = container.integrations;

    // 1. Submit WEEKLY 20/11 (PENDING), approve it, then huy NV001 xnt 20/11 -> weekly quota freed!
    await zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-huy-w1',
      zaloChatId: 'zgr-hcns-01',
      zaloUserId: 'zalo-user-01',
      payload: makeGroupTextEvent({ messageId: 'msg-huy-w1', text: 'xnt NV001 20/11/26' }),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });
    await zaloWorker.drainAvailable();
    const w1Req = (await container.services.leaveRequests
      .list({ employeeId: emp1.id, page: 1, limit: 10 }))
      .items.find((r) => r.sourceMessageId === 'msg-huy-w1')!;
    await container.services.approvals.approve(w1Req.id, adminActor);

    await zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-huy-w1-cancel',
      zaloChatId: 'zgr-hcns-01',
      zaloUserId: 'zalo-user-01',
      payload: makeGroupTextEvent({ messageId: 'msg-huy-w1-cancel', text: 'huy NV001 xnt 20/11/26' }),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });
    await zaloWorker.drainAvailable();

    await zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-huy-w2',
      zaloChatId: 'zgr-hcns-01',
      zaloUserId: 'zalo-user-01',
      payload: makeGroupTextEvent({ messageId: 'msg-huy-w2', text: 'xnt NV001 21/11/26' }),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });

    // 2. Submit ANNUAL 25/11 0,5 sáng, approve it, then cancel via huy -> annual balance restored!
    await zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-huy-a1',
      zaloChatId: 'zgr-hcns-01',
      zaloUserId: 'zalo-user-01',
      payload: makeGroupTextEvent({
        messageId: 'msg-huy-a1',
        text: 'xnp NV001 25/11/26 0,5 sáng Lý do: Khám bệnh',
      }),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });

    await zaloWorker.drainAvailable();

    const annualReq = (await container.services.leaveRequests
      .list({ employeeId: emp1.id, page: 1, limit: 20 }))
      .items.find((r) => r.leaveType === 'ANNUAL')!;
    await container.services.approvals.approve(annualReq.id, adminActor);
    expect((await container.services.balances.getSummary(emp1.id, 2026))!.remainingAnnualUnits).toBe(9);

    await zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-huy-a1-cancel',
      zaloChatId: 'zgr-hcns-01',
      zaloUserId: 'zalo-user-01',
      payload: makeGroupTextEvent({
        messageId: 'msg-huy-a1-cancel',
        text: 'huy NV001 xnp 25/11/26',
      }),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });

    await zaloWorker.drainAvailable();

    // Weekly 21/11 was accepted (PENDING) because 20/11 was cancelled
    const allItems = ((await container.services.leaveRequests.list({ employeeId: emp1.id, page: 1, limit: 20 }))).items;
    expect(allItems.find((r) => r.sourceMessageId === 'msg-huy-w1')?.status).toBe('CANCELLED');
    expect(allItems.find((r) => r.sourceMessageId === 'msg-huy-w2')?.status).toBe('PENDING');
    expect(allItems.find((r) => r.sourceMessageId === 'msg-huy-a1')?.status).toBe('CANCELLED');

    // Annual balance restored back to 10 units
    expect((await container.services.balances.getSummary(emp1.id, 2026))!.remainingAnnualUnits).toBe(10);

    const cancelReplies = sentMessages.filter((m) => m.text.includes('[ĐÃ HỦY]'));
    expect(cancelReplies).toHaveLength(2);
    expect(cancelReplies[1]!.text).toContain('Đã hoàn 0.5 ngày phép năm');
  });

  it('handles intro command for unlinked newcomers with concise onboarding guide', async () => {
    const { container, sentMessages } = await setupIntegration();
    const { zaloInbox } = container.repositories;
    const { zaloWorker } = container.integrations;

    await zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-intro-newcomer',
      zaloChatId: 'zgr-hcns-01',
      zaloUserId: 'zalo-newcomer-999',
      payload: makeGroupTextEvent({
        messageId: 'msg-intro-newcomer',
        userId: 'zalo-newcomer-999',
        text: 'intro',
      }),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });

    await zaloWorker.drainAvailable();

    expect(sentMessages).toHaveLength(1);
    expect(sentMessages[0]!.text).toContain('Bot Phòng Bảo Dưỡng xin chào!');
    expect(sentMessages[0]!.text).toContain('dk [Họ và Tên]');
    expect(sentMessages[0]!.text).toContain('baocaongay / kehoachngay');
    expect(sentMessages[0]!.text).toContain('hd');
  });

  it('creates separate leave requests with distinct per-date sessions on a single xnp command', async () => {
    const { container, emp1, sentMessages } = await setupIntegration();
    const { zaloInbox } = container.repositories;
    const { zaloWorker } = container.integrations;

    await zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-xnp-mixed-sessions',
      zaloChatId: 'zgr-hcns-01',
      zaloUserId: 'zalo-user-01',
      payload: makeGroupTextEvent({
        messageId: 'msg-xnp-mixed-sessions',
        text: 'xnp NV001 11/12/26 0,5 Chiều, 12/12/26 0,5 Sáng Lý do : bận việc gia đình',
      }),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });

    await zaloWorker.drainAvailable();

    const created = (await container.services.leaveRequests
      .list({ employeeId: emp1.id, page: 1, limit: 20 }))
      .items.filter((r) => r.sourceMessageId?.startsWith('msg-xnp-mixed-sessions'));
    expect(created).toHaveLength(2);

    const day11 = created.find((r) => r.startDate === '2026-12-11')!;
    const day12 = created.find((r) => r.startDate === '2026-12-12')!;
    expect(day11).toMatchObject({
      leaveType: 'ANNUAL',
      session: 'AFTERNOON',
      durationUnits: 1,
      reason: 'bận việc gia đình',
      status: 'PENDING',
    });
    expect(day12).toMatchObject({
      leaveType: 'ANNUAL',
      session: 'MORNING',
      durationUnits: 1,
      reason: 'bận việc gia đình',
      status: 'PENDING',
    });

    expect(sentMessages).toHaveLength(1);
    expect(sentMessages[0]!.text).toContain('11/12/2026 (Chiều)');
    expect(sentMessages[0]!.text).toContain('12/12/2026 (Sáng)');
  });
});
