import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config/env.js';
import { createContainer } from '../src/container.js';
import { openDatabase } from '../src/database/connection.js';
import { runMigrations } from '../src/database/migrations/index.js';
import { BOT_TEMPLATE_KEYS } from '../src/integrations/zalo/zalo.templates.js';
import type { ZaloClientPort } from '../src/integrations/zalo/zalo.types.js';
import { CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from '../src/security/http-auth.js';
import { fixedClock } from '../src/shared/clock.js';
import { DEFAULT_TEST_NOW } from './helpers.js';

function extractCookieValue(setCookieHeader: string | string[] | undefined, name: string): string | undefined {
  const list = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
      ? [setCookieHeader]
      : [];
  for (const raw of list) {
    const first = raw.split(';')[0] ?? '';
    const idx = first.indexOf('=');
    if (idx > 0 && first.slice(0, idx).trim() === name) {
      return decodeURIComponent(first.slice(idx + 1).trim());
    }
  }
  return undefined;
}

describe('Task 07.4 – Zalo Bot Management & Template Admin API', () => {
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

  it('supports SUPER_ADMIN bot CRUD, secret masking, connection test, template customize/preview/export/import/reset, and blocks DEPARTMENT_MANAGER', async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      DATABASE_PATH: ':memory:',
      BOT_SECRETS_ENCRYPTION_KEY: 'test-bot-api-encryption-key-2026',
    });
    const clock = fixedClock(DEFAULT_TEST_NOW);
    db = openDatabase(':memory:');
    runMigrations(db);

    const mockClient: ZaloClientPort = {
      getMe: vi.fn(async () => ({
        id: '998877',
        account_name: 'bot.PhongIT',
        account_type: 'BASIC',
        can_join_groups: true,
      })),
      getUpdates: vi.fn(async () => null),
      sendMessage: vi.fn(async () => ({ message_id: 'm1', date: Date.now() })),
      setWebhook: vi.fn(async () => true),
      deleteWebhook: vi.fn(async () => ({ url: '', updated_at: Date.now() })),
    };

    const container = createContainer(db, config, clock, {
      zaloClientFactory: () => mockClient,
    });
    const admin = await container.services.auth.initializeAdmin({
      username: 'hcns_admin',
      password: 'StrongAdminPassword!2026',
      fullName: 'Admin Chính',
    });
    const actor = { actorType: 'ADMIN' as const, adminId: admin.id, ipAddress: '127.0.0.1' };
    await container.services.adminUsers.create(
      {
        username: 'mgr_it',
        fullName: 'Trưởng phòng IT',
        password: 'ManagerPassword!2026',
        role: 'DEPARTMENT_MANAGER',
        department: 'IT',
      },
      actor,
    );

    app = await buildApp(container);

    // Login as SUPER_ADMIN
    const superLogin = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'hcns_admin', password: 'StrongAdminPassword!2026' },
    });
    const superCookie = extractCookieValue(superLogin.headers['set-cookie'], SESSION_COOKIE_NAME)!;
    const superHeaders = {
      cookie: `${SESSION_COOKIE_NAME}=${superCookie}`,
      [CSRF_HEADER_NAME]: superLogin.json().data.csrfToken as string,
    };

    // Login as DEPARTMENT_MANAGER
    const mgrLogin = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'mgr_it', password: 'ManagerPassword!2026' },
    });
    const mgrCookie = extractCookieValue(mgrLogin.headers['set-cookie'], SESSION_COOKIE_NAME)!;
    const mgrHeaders = {
      cookie: `${SESSION_COOKIE_NAME}=${mgrCookie}`,
      [CSRF_HEADER_NAME]: mgrLogin.json().data.csrfToken as string,
    };

    // DEPARTMENT_MANAGER is blocked from /api/zalo-bots
    const mgrGet = await app.inject({ method: 'GET', url: '/api/zalo-bots', headers: mgrHeaders });
    expect(mgrGet.statusCode).toBe(403);
    expect(mgrGet.json().error.code).toBe('SUPER_ADMIN_REQUIRED');

    // CSRF required on POST /api/zalo-bots
    const noCsrf = await app.inject({
      method: 'POST',
      url: '/api/zalo-bots',
      headers: { cookie: `${SESSION_COOKIE_NAME}=${superCookie}` },
      payload: {
        code: 'it',
        name: 'Bot Phòng IT',
        department: 'IT',
        botToken: '123456:super-secret-token-it',
      },
    });
    expect(noCsrf.statusCode).toBe(403);

    // Create Bot IT (first bot becomes default, second bot is non-default)
    const rawTokenIT = '123456:super-secret-token-it';
    const createItRes = await app.inject({
      method: 'POST',
      url: '/api/zalo-bots',
      headers: superHeaders,
      payload: {
        code: 'it',
        name: 'Bot Phòng IT',
        department: 'IT',
        botName: 'Bot IT',
        botToken: rawTokenIT,
        senderTitle: 'Phòng IT',
        footerText: 'Trân trọng,\nPhòng IT.',
      },
    });
    expect(createItRes.statusCode).toBe(201);
    const botIT = createItRes.json().data;
    expect(JSON.stringify(botIT)).not.toContain(rawTokenIT);
    expect(botIT.botTokenMasked).toBe('****n-it');
    expect(botIT.senderTitle).toBe('Phòng IT');

    // Audit logs must never leak raw token
    const auditText = JSON.stringify(container.services.audit.list({ limit: 50 }));
    expect(auditText).not.toContain(rawTokenIT);

    // Create Bot Sale (non-default)
    const createSaleRes = await app.inject({
      method: 'POST',
      url: '/api/zalo-bots',
      headers: superHeaders,
      payload: {
        code: 'sale',
        name: 'Bot Kinh Doanh',
        department: 'Kinh doanh',
        botToken: '789012:super-secret-sale-token',
      },
    });
    expect(createSaleRes.statusCode).toBe(201);
    const botSale = createSaleRes.json().data;
    expect(botSale.senderTitle).toBe('Phòng Kinh doanh');

    // Test connection (getMe)
    const testConn = await app.inject({
      method: 'POST',
      url: `/api/zalo-bots/${botIT.id}/test-connection`,
      headers: superHeaders,
    });
    expect(testConn.statusCode).toBe(200);
    expect(testConn.json().data).toMatchObject({
      ok: true,
      botInfo: { account_name: 'bot.PhongIT' },
    });

    // Templates: list all 18, customize one, preview, export, import to Bot Sale, reset
    const listTpl = await app.inject({
      method: 'GET',
      url: `/api/zalo-bots/${botIT.id}/templates`,
      headers: superHeaders,
    });
    expect(listTpl.statusCode).toBe(200);
    expect(listTpl.json().data).toHaveLength(BOT_TEMPLATE_KEYS.length);

    const putTpl = await app.inject({
      method: 'PUT',
      url: `/api/zalo-bots/${botIT.id}/templates/leave_created_pending`,
      headers: superHeaders,
      payload: {
        content: '💻 [IT CUSTOM] {{senderTitle}} đã tiếp nhận đơn của {{employeeName}} ({{employeeCode}}).\n{{footer}}',
      },
    });
    expect(putTpl.statusCode).toBe(200);
    expect(putTpl.json().data.isCustomized).toBe(true);

    const previewRes = await app.inject({
      method: 'POST',
      url: `/api/zalo-bots/${botIT.id}/templates/preview`,
      headers: superHeaders,
      payload: { templateKey: 'leave_created_pending' },
    });
    expect(previewRes.statusCode).toBe(200);
    expect(previewRes.json().data.renderedText).toContain('💻 [IT CUSTOM] Phòng IT đã tiếp nhận đơn');

    const exportRes = await app.inject({
      method: 'GET',
      url: `/api/zalo-bots/${botIT.id}/templates/export`,
      headers: superHeaders,
    });
    expect(exportRes.statusCode).toBe(200);
    const exportedTemplates = exportRes.json().data.templates;

    const importRes = await app.inject({
      method: 'POST',
      url: `/api/zalo-bots/${botSale.id}/templates/import`,
      headers: superHeaders,
      payload: { templates: { leave_created_pending: exportedTemplates.leave_created_pending } },
    });
    expect(importRes.statusCode).toBe(200);
    const importedItem = importRes.json().data.find(
      (t: { key: string }) => t.key === 'leave_created_pending',
    );
    expect(importedItem.isCustomized).toBe(true);
    expect(importedItem.content).toContain('[IT CUSTOM]');

    const resetRes = await app.inject({
      method: 'POST',
      url: `/api/zalo-bots/${botSale.id}/templates/reset`,
      headers: superHeaders,
      payload: { templateKey: 'leave_created_pending' },
    });
    expect(resetRes.statusCode).toBe(200);
    const resetItem = resetRes.json().data.find(
      (t: { key: string }) => t.key === 'leave_created_pending',
    );
    expect(resetItem.isCustomized).toBe(false);

    // Assign group to botSale -> deleting botSale blocked (409), then unassign/move -> delete succeeds
    const grpRes = await app.inject({
      method: 'POST',
      url: '/api/zalo-groups',
      headers: superHeaders,
      payload: { zaloGroupId: 'zgr-sale-01', name: 'Nhóm Sale', botId: botSale.id },
    });
    expect(grpRes.statusCode).toBe(201);
    expect(grpRes.json().data.botId).toBe(botSale.id);
    expect(grpRes.json().data.botDepartment).toBe('Kinh doanh');

    const blockedDel = await app.inject({
      method: 'DELETE',
      url: `/api/zalo-bots/${botSale.id}`,
      headers: superHeaders,
    });
    expect(blockedDel.statusCode).toBe(409);
    expect(blockedDel.json().error.code).toBe('BOT_HAS_GROUPS');

    await app.inject({
      method: 'PATCH',
      url: `/api/zalo-groups/${grpRes.json().data.id}`,
      headers: superHeaders,
      payload: { botId: botIT.id },
    });

    const okDel = await app.inject({
      method: 'DELETE',
      url: `/api/zalo-bots/${botSale.id}`,
      headers: superHeaders,
    });
    expect(okDel.statusCode).toBe(200);
  });
});
