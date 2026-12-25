import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config/env.js';
import { createContainer } from '../src/container.js';
import { openDatabase } from '../src/database/connection.js';
import { runMigrations } from '../src/database/migrations/index.js';
import type { ZaloBot } from '../src/domain/entities.js';
import { deriveEncryptionKey, encryptSecret } from '../src/security/crypto.js';
import { CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from '../src/security/http-auth.js';
import { fixedClock } from '../src/shared/clock.js';
import type { ZaloClientPort, ZaloWebhookEvent } from '../src/integrations/zalo/zalo.types.js';
import { DEFAULT_TEST_NOW } from './helpers.js';

function createBotClientMock(botId: string, queue: Array<ZaloWebhookEvent | null> = []) {
  const sentMessages: Array<{ chat_id: string; text: string }> = [];
  const client: ZaloClientPort = {
    getMe: vi.fn(async () => ({
      id: botId,
      account_name: `bot.${botId}`,
      account_type: 'BASIC',
      can_join_groups: true,
    })),
    getUpdates: vi.fn(async () => queue.shift() ?? null),
    sendMessage: vi.fn(async (params) => {
      sentMessages.push({ chat_id: params.chat_id, text: params.text });
      return { message_id: `${botId}-sent-${sentMessages.length}`, date: Date.now() };
    }),
    setWebhook: vi.fn(async () => true),
    deleteWebhook: vi.fn(async () => ({ url: '', updated_at: Date.now() })),
  };
  return { client, sentMessages };
}

function makeGroupMsg(opts: {
  messageId: string;
  groupId: string;
  userId: string;
  text: string;
}): ZaloWebhookEvent {
  return {
    event_name: 'message.text.received',
    message: {
      message_id: opts.messageId,
      date: 1794992113433,
      message_type: 'CHAT_TEXT',
      chat: { id: opts.groupId, chat_type: 'GROUP' },
      from: { id: opts.userId, is_bot: false, display_name: 'Employee' },
      text: opts.text,
    },
  };
}

describe('Task 07.3 – Multi-Bot Polling, Department Routing & Role-Based Templates', () => {
  let app: FastifyInstance | null = null;
  let db: ReturnType<typeof openDatabase> | null = null;

  afterEach(async () => {
    if (app) {
      await app.close();
      app = null;
    }
    if (db) {
      db.close();
      db = null;
    }
  });

  it('routes IT and HCNS polling bots independently with department-specific templates and 1:1 group ownership', async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      DATABASE_PATH: ':memory:',
      ZALO_MODE: 'disabled',
      BOT_SECRETS_ENCRYPTION_KEY: 'test-multi-bot-encryption-key-2026',
    });
    const clock = fixedClock(DEFAULT_TEST_NOW);
    db = openDatabase(':memory:');
    runMigrations(db);

    const itQueue: Array<ZaloWebhookEvent | null> = [
      makeGroupMsg({
        messageId: 'msg-it-1',
        groupId: 'zgr-it-01',
        userId: 'zuser-it-1',
        text: 'xnp IT001 25/11/26 Lý do: Khám sức khỏe',
      }),
    ];
    const hcnsQueue: Array<ZaloWebhookEvent | null> = [
      makeGroupMsg({
        messageId: 'msg-hcns-1',
        groupId: 'zgr-hcns-01',
        userId: 'zuser-hcns-1',
        text: 'xnp HR001 26/11/26 Lý do: Việc gia đình',
      }),
    ];

    const itMock = createBotClientMock('bot-it', itQueue);
    const hcnsMock = createBotClientMock('bot-hcns', hcnsQueue);

    const container = createContainer(db, config, clock, {
      zaloClientFactory: (bot: ZaloBot) => {
        if (bot.code === 'it') return itMock.client;
        return hcnsMock.client;
      },
    });

    const admin = await container.services.auth.initializeAdmin({
      username: 'hcns_admin',
      password: 'StrongAdminPassword!2026',
      fullName: 'Admin Chính',
    });
    const actor = { actorType: 'ADMIN' as const, adminId: admin.id, ipAddress: '127.0.0.1' };
    const key = deriveEncryptionKey(config.botSecretsEncryptionKey);

    const botIT: ZaloBot = {
      id: 'bot-it-id',
      code: 'it',
      name: 'Bot Phòng IT',
      department: 'IT',
      botName: 'Bot IT',
      mode: 'polling',
      botScope: 'BOTH',
      isActive: true,
      isDefault: false,
      botTokenEnc: encryptSecret('1001:secret-it-token', key),
      webhookSecretEnc: encryptSecret('it-webhook-secret-2026', key),
      autoRegisterGroups: true,
      restrictToDepartment: true,
      senderTitle: 'Phòng IT',
      footerText: 'Trân trọng,\nPhòng IT.',
      createdAt: DEFAULT_TEST_NOW,
      updatedAt: DEFAULT_TEST_NOW,
    };

    const botHCNS: ZaloBot = {
      id: 'bot-hcns-id',
      code: 'hcns',
      name: 'Bot Phòng HCNS',
      department: 'HCNS',
      botName: 'Bot HCNS',
      mode: 'polling',
      botScope: 'BOTH',
      isActive: true,
      isDefault: true,
      botTokenEnc: encryptSecret('1002:secret-hcns-token', key),
      webhookSecretEnc: encryptSecret('hcns-webhook-secret-2026', key),
      autoRegisterGroups: true,
      restrictToDepartment: true,
      senderTitle: 'Phòng Hành chính Nhân sự',
      footerText: 'Trân trọng,\nPhòng Hành chính Nhân sự.',
      createdAt: DEFAULT_TEST_NOW,
      updatedAt: DEFAULT_TEST_NOW,
    };

    container.repositories.zaloBots.insert(botIT);
    container.repositories.zaloBots.insert(botHCNS);
    container.integrations.zaloBotManager.syncLoadedBots();

    // Pre-register groups or let autoRegister assign 1:1
    container.repositories.zaloGroups.insert({
      id: 'grp-it-db',
      zaloGroupId: 'zgr-it-01',
      name: 'Nhóm IT',
      botId: botIT.id,
      groupType: 'LEAVE',
      isActive: true,
      createdAt: DEFAULT_TEST_NOW,
      updatedAt: DEFAULT_TEST_NOW,
    });
    container.repositories.zaloGroups.insert({
      id: 'grp-hcns-db',
      zaloGroupId: 'zgr-hcns-01',
      name: 'Nhóm HCNS',
      botId: botHCNS.id,
      groupType: 'LEAVE',
      isActive: true,
      createdAt: DEFAULT_TEST_NOW,
      updatedAt: DEFAULT_TEST_NOW,
    });

    container.services.employees.create(
      {
        employeeCode: 'IT001',
        fullName: 'Nguyễn Văn IT',
        department: 'IT',
        zaloUserId: 'zuser-it-1',
        canRegisterZalo: true,
        leaveBalance: { year: 2026, annualLimitDays: 15, monthlyLimitDays: 2, openingBalanceDays: 15 },
      },
      actor,
    );
    container.services.employees.create(
      {
        employeeCode: 'HR001',
        fullName: 'Trần Thị HCNS',
        department: 'HCNS',
        zaloUserId: 'zuser-hcns-1',
        canRegisterZalo: true,
        leaveBalance: { year: 2026, annualLimitDays: 15, monthlyLimitDays: 2, openingBalanceDays: 15 },
      },
      actor,
    );

    // Enqueue events as two separate polling runners would
    const itEv = await itMock.client.getUpdates();
    container.repositories.zaloInbox.enqueue({
      botId: botIT.id,
      source: 'POLLING',
      eventName: itEv!.event_name,
      sourceMessageId: itEv!.message!.message_id,
      zaloChatId: itEv!.message!.chat.id,
      zaloUserId: itEv!.message!.from.id,
      payload: itEv,
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
      secretsToRedact: await container.integrations.zaloBotManager.getAllSecretsToRedact(),
    });

    const hcnsEv = await hcnsMock.client.getUpdates();
    await container.repositories.zaloInbox.enqueue({
      botId: botHCNS.id,
      source: 'POLLING',
      eventName: hcnsEv!.event_name,
      sourceMessageId: hcnsEv!.message!.message_id,
      zaloChatId: hcnsEv!.message!.chat.id,
      zaloUserId: hcnsEv!.message!.from.id,
      payload: hcnsEv,
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
      secretsToRedact: await container.integrations.zaloBotManager.getAllSecretsToRedact(),
    });

    await container.integrations.zaloWorker.drainAvailable();

    // IT bot replied for IT001, HCNS bot replied for HR001
    expect(itMock.sentMessages).toHaveLength(1);
    expect(itMock.sentMessages[0]!.chat_id).toBe('zgr-it-01');
    expect(itMock.sentMessages[0]!.text).toContain('IT001 - Nguyễn Văn IT');
    expect(itMock.sentMessages[0]!.text).toContain('Nghỉ phép');

    expect(hcnsMock.sentMessages).toHaveLength(1);
    expect(hcnsMock.sentMessages[0]!.chat_id).toBe('zgr-hcns-01');
    expect(hcnsMock.sentMessages[0]!.text).toContain('HR001 - Trần Thị HCNS');

    // Cross-department restriction check: HR001 sending into IT group is rejected by Bot IT
    container.repositories.zaloInbox.enqueue({
      botId: botIT.id,
      source: 'POLLING',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-it-wrong-dept',
      zaloChatId: 'zgr-it-01',
      zaloUserId: 'zuser-hcns-1',
      payload: makeGroupMsg({
        messageId: 'msg-it-wrong-dept',
        groupId: 'zgr-it-01',
        userId: 'zuser-hcns-1',
        text: 'xnp HR001 27/11/26 Lý do: Nhầm nhóm',
      }),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });
    await container.integrations.zaloWorker.drainAvailable();
    expect(itMock.sentMessages).toHaveLength(2);
    expect(itMock.sentMessages[1]!.text).toContain('không thuộc bộ phận IT');

    // Custom template override for IT bot
    await container.repositories.botTemplates.upsert(
      botIT.id,
      'approval_approved',
      '🎉 [IT APPROVED] Chào {{employeeText}}, đơn {{leaveTypeLabel}} ngày {{dateText}} đã được duyệt!\n{{footer}}',
      DEFAULT_TEST_NOW,
    );

    // Approve IT request via Web API -> notifies using IT bot and custom IT template
    app = await buildApp(container);
    const login = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'hcns_admin', password: 'StrongAdminPassword!2026' },
    });
    const sessionCookie = login.cookies.find((c) => c.name === SESSION_COOKIE_NAME)!;
    const csrfToken = login.json().data.csrfToken as string;

    const listReqs = await app.inject({
      method: 'GET',
      url: '/api/leave-requests?department=IT',
      headers: { cookie: `${SESSION_COOKIE_NAME}=${sessionCookie.value}` },
    });
    const itReq = listReqs.json().data[0];
    expect(itReq.zaloBotId).toBe(botIT.id);

    const approveRes = await app.inject({
      method: 'POST',
      url: `/api/leave-requests/${itReq.id}/approve`,
      headers: {
        cookie: `${SESSION_COOKIE_NAME}=${sessionCookie.value}`,
        [CSRF_HEADER_NAME]: csrfToken,
      },
    });
    expect(approveRes.statusCode).toBe(200);

    // IT bot sent group + direct 1-1 notification using custom template; HCNS bot untouched
    expect(itMock.sentMessages).toHaveLength(4);
    expect(itMock.sentMessages[2]!.text).toContain('[IT APPROVED]');
    expect(itMock.sentMessages[2]!.text).toContain('Trân trọng,\nPhòng IT.');
    expect(itMock.sentMessages[3]!.chat_id).toBe('zuser-it-1');
    expect(hcnsMock.sentMessages).toHaveLength(1);

    // Webhook route /:botCode works per-bot when switched to webhook mode
    await container.repositories.zaloBots.update({ ...botIT, mode: 'webhook', restrictToDepartment: false });
    await container.integrations.zaloBotManager.reloadBot(botIT.id);

    const badSecret = await app.inject({
      method: 'POST',
      url: '/api/v1/integrations/zalo/webhook/it',
      headers: { 'x-bot-api-secret-token': 'wrong-secret' },
      payload: makeGroupMsg({
        messageId: 'msg-wh-1',
        groupId: 'zgr-it-01',
        userId: 'zuser-it-1',
        text: 'hd',
      }),
    });
    expect(badSecret.statusCode).toBe(403);

    const goodWebhook = await app.inject({
      method: 'POST',
      url: '/api/v1/integrations/zalo/webhook/it',
      headers: { 'x-bot-api-secret-token': 'it-webhook-secret-2026' },
      payload: makeGroupMsg({
        messageId: 'msg-wh-2',
        groupId: 'zgr-it-01',
        userId: 'zuser-it-1',
        text: 'hd',
      }),
    });
    expect(goodWebhook.statusCode).toBe(200);
    await container.integrations.zaloWorker.drainAvailable();
    expect(itMock.sentMessages).toHaveLength(5);
    expect(itMock.sentMessages[4]!.text).toContain('HƯỚNG DẪN CÚ PHÁP (Phòng IT)');

    // Multi-bot per-bot Zalo user ID linking:
    // Same employee (HR001, already linked to botHCNS with zuser-hcns-1) links a different Zalo user ID on botIT!
    const crossBotLinkRes = await app.inject({
      method: 'POST',
      url: '/api/v1/integrations/zalo/webhook/it',
      headers: { 'x-bot-api-secret-token': 'it-webhook-secret-2026' },
      payload: makeGroupMsg({
        messageId: 'msg-wh-dk-cross-bot',
        groupId: 'zgr-it-01',
        userId: 'zuser-hr001-on-bot-it',
        text: 'dk Trần Thị HCNS',
      }),
    });
    expect(crossBotLinkRes.statusCode).toBe(200);
    await container.integrations.zaloWorker.drainAvailable();
    expect(itMock.sentMessages[5]!.text).toContain('Định danh thành công');

    // Now HR001 submits leave via botIT using botIT's distinct zaloUserId, AND same user can still act on botHCNS
    const crossBotLeaveRes = await app.inject({
      method: 'POST',
      url: '/api/v1/integrations/zalo/webhook/it',
      headers: { 'x-bot-api-secret-token': 'it-webhook-secret-2026' },
      payload: makeGroupMsg({
        messageId: 'msg-wh-leave-cross-bot',
        groupId: 'zgr-it-01',
        userId: 'zuser-hr001-on-bot-it',
        text: 'xnp Trần Thị HCNS 28/11/26 Lý do: Test multi-bot link',
      }),
    });
    expect(crossBotLeaveRes.statusCode).toBe(200);
    await container.integrations.zaloWorker.drainAvailable();
    expect(itMock.sentMessages[6]!.text).toContain('HR001 - Trần Thị HCNS');

    // Approve that request and ensure 1-1 DM goes to zuser-hr001-on-bot-it (NOT zuser-hcns-1)
    const hr001Reqs = (await container.services.leaveRequests
      .list({ page: 1, limit: 20 }))
      .items.filter((r) => r.zaloBotId === botIT.id && r.status === 'PENDING');
    expect(hr001Reqs.length).toBeGreaterThanOrEqual(1);
    const crossApproveRes = await app.inject({
      method: 'POST',
      url: `/api/leave-requests/${hr001Reqs[0]!.id}/approve`,
      headers: {
        cookie: `${SESSION_COOKIE_NAME}=${sessionCookie.value}`,
        [CSRF_HEADER_NAME]: csrfToken,
      },
    });
    expect(crossApproveRes.statusCode).toBe(200);
    expect(itMock.sentMessages.some((m) => m.chat_id === 'zuser-hr001-on-bot-it')).toBe(true);

    // 9. Verify GET /api/employees/:id returns per-bot zaloLinks for multi-bot tracking
    const hr001Emp = (await container.services.employees.findByCode('HR001'))!;
    const detailRes = await app.inject({
      method: 'GET',
      url: `/api/employees/${hr001Emp.id}`,
      headers: {
        cookie: `${SESSION_COOKIE_NAME}=${sessionCookie.value}`,
      },
    });
    expect(detailRes.statusCode).toBe(200);
    const detailBody = detailRes.json() as {
      data: {
        zaloLinks: Array<{ botId: string | null; botCode: string | null; zaloUserId: string }>;
      };
    };
    expect(detailBody.data.zaloLinks.length).toBeGreaterThanOrEqual(2);
    expect(detailBody.data.zaloLinks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ botCode: 'it', zaloUserId: 'zuser-hr001-on-bot-it' }),
        expect.objectContaining({ botCode: 'hcns', zaloUserId: 'zuser-hcns-1' }),
      ]),
    );
  });
});
