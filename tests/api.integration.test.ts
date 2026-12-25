import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import { MIGRATIONS } from '../src/database/migrations/index.js';
import {
  CSRF_HEADER_NAME,
  SESSION_COOKIE_NAME,
} from '../src/security/http-auth.js';
import { createTestContext, type TestContext } from './helpers.js';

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

describe('Task 03 – REST API Foundation & Security Integration Tests', () => {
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

  async function loginAsAdmin(server: FastifyInstance, creds: { username: string; password: string }) {
    const res = await server.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: creds,
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    const sessionToken = extractCookieValue(res.headers['set-cookie'], SESSION_COOKIE_NAME)!;
    const csrfToken = body.data.csrfToken as string;
    return {
      cookieHeader: `${SESSION_COOKIE_NAME}=${sessionToken}`,
      csrfToken,
      authHeaders: {
        cookie: `${SESSION_COOKIE_NAME}=${sessionToken}`,
        [CSRF_HEADER_NAME]: csrfToken,
      },
    };
  }

  it('serves /api/health without authentication and rejects unauthenticated admin endpoints', async () => {
    ctx = await createTestContext();
    app = await buildApp(ctx.container);

    const health = await app.inject({ method: 'GET', url: '/api/health' });
    expect(health.statusCode).toBe(200);
    expect(health.json()).toMatchObject({ status: 'ok', database: 'connected', schemaVersion: MIGRATIONS.length });

    const unauth = await app.inject({ method: 'GET', url: '/api/employees' });
    expect(unauth.statusCode).toBe(401);
    expect(unauth.json().error.code).toBe('UNAUTHORIZED');

    // No public registration route exists
    const reg = await app.inject({ method: 'POST', url: '/api/auth/register', payload: {} });
    expect(reg.statusCode).toBe(404);
  });

  it('enforces login, session cookie, CSRF token on mutating endpoints, and logout', async () => {
    ctx = await createTestContext();
    app = await buildApp(ctx.container);

    const badLogin = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'hcns_admin', password: 'wrong-password' },
    });
    expect(badLogin.statusCode).toBe(401);

    const { cookieHeader, authHeaders } = await loginAsAdmin(app, ctx.adminCredentials);

    const me = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie: cookieHeader },
    });
    expect(me.statusCode).toBe(200);
    expect(me.json().data.user.username).toBe('hcns_admin');

    // Mutating request WITHOUT X-CSRF-Token must be blocked with 403 CSRF_INVALID
    const missingCsrf = await app.inject({
      method: 'POST',
      url: '/api/employees',
      headers: { cookie: cookieHeader },
      payload: { employeeCode: 'NV900', fullName: 'Test CSRF' },
    });
    expect(missingCsrf.statusCode).toBe(403);
    expect(missingCsrf.json().error.code).toBe('CSRF_INVALID');

    // Logout invalidates the session
    const logout = await app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: authHeaders,
    });
    expect(logout.statusCode).toBe(200);

    const afterLogout = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie: cookieHeader },
    });
    expect(afterLogout.statusCode).toBe(401);
  });

  it('supports full Employee + Leave Request + Approval / Rejection lifecycle over HTTP', async () => {
    ctx = await createTestContext();
    app = await buildApp(ctx.container);
    const { authHeaders, cookieHeader } = await loginAsAdmin(app, ctx.adminCredentials);

    // 1. Create employee with 2026 balance
    const createEmp = await app.inject({
      method: 'POST',
      url: '/api/employees',
      headers: authHeaders,
      payload: {
        employeeCode: '3001',
        fullName: 'Nguyễn Thị Thu Huyền',
        phone: '0987654321',
        zaloUserId: 'zalo_3001',
        leaveBalance: {
          year: 2026,
          annualLimitDays: 12,
          monthlyLimitDays: 2,
          openingBalanceDays: 12,
        },
      },
    });
    expect(createEmp.statusCode).toBe(201);
    const empId = createEmp.json().data.id as string;
    expect(createEmp.json().data.balances[0]).toMatchObject({
      year: 2026,
      annualLimitDays: 12,
      monthlyLimitDays: 2,
      remainingAnnualDays: 12,
    });

    // 2. Update employee info
    const updateEmp = await app.inject({
      method: 'PATCH',
      url: `/api/employees/${empId}`,
      headers: authHeaders,
      payload: { phone: '0911222333' },
    });
    expect(updateEmp.statusCode).toBe(200);
    expect(updateEmp.json().data.phone).toBe('0911222333');

    // 3. Submit an ANNUAL leave request (1.5 days = 3 morning sessions? Or 1 full day + 1 half day: here 3 mornings = 1.5 days)
    const createLeave = await app.inject({
      method: 'POST',
      url: '/api/leave-requests',
      headers: authHeaders,
      payload: {
        employeeCode: '3001',
        leaveType: 'ANNUAL',
        session: 'MORNING',
        startDate: '2026-11-25',
        endDate: '2026-11-27',
        reason: 'Đi khám định kỳ 3 buổi sáng',
      },
    });
    expect(createLeave.statusCode).toBe(201);
    const leaveData = createLeave.json().data;
    expect(leaveData.status).toBe('PENDING');
    expect(leaveData.statusLabel).toBe('Đang chờ xử lý');
    expect(leaveData.durationDays).toBe(1.5);

    // 4. Approve the request
    const approveRes = await app.inject({
      method: 'POST',
      url: `/api/leave-requests/${leaveData.id}/approve`,
      headers: authHeaders,
    });
    expect(approveRes.statusCode).toBe(200);
    expect(approveRes.json().data.status).toBe('APPROVED');
    expect(approveRes.json().data.statusLabel).toBe('Được chấp thuận');
    expect(approveRes.json().data.transactions[0]).toMatchObject({
      amountDays: -1.5,
      balanceAfterDays: 10.5,
    });

    // 5. Submit an UNPAID leave request and reject it
    const unpaidLeave = await app.inject({
      method: 'POST',
      url: '/api/leave-requests',
      headers: authHeaders,
      payload: {
        employeeCode: '3001',
        leaveType: 'UNPAID',
        session: 'FULL_DAY',
        startDate: '2026-12-02',
        reason: 'Việc cá nhân',
      },
    });
    expect(unpaidLeave.statusCode).toBe(201);

    const rejectRes = await app.inject({
      method: 'POST',
      url: `/api/leave-requests/${unpaidLeave.json().data.id}/reject`,
      headers: authHeaders,
      payload: { rejectionReason: 'Cần nhân sự trực văn phòng' },
    });
    expect(rejectRes.statusCode).toBe(200);
    expect(rejectRes.json().data.status).toBe('REJECTED');
    expect(rejectRes.json().data.statusLabel).toBe('Bị từ chối');

    // 6. Verify employee detail reflects accurate balances & transactions
    const empDetail = await app.inject({
      method: 'GET',
      url: `/api/employees/${empId}`,
      headers: { cookie: cookieHeader },
    });
    expect(empDetail.statusCode).toBe(200);
    expect(empDetail.json().data.balances[0]).toMatchObject({
      usedAnnualDays: 1.5,
      remainingAnnualDays: 10.5,
      usedUnpaidDays: 0,
    });

    // 7. Edit approved ANNUAL leave request via PATCH /api/leave-requests/:id and verify balance adjusted
    const editLeave = await app.inject({
      method: 'PATCH',
      url: `/api/leave-requests/${leaveData.id}`,
      headers: authHeaders,
      payload: {
        session: 'FULL_DAY',
        startDate: '2026-11-25',
        endDate: '2026-11-26',
        reason: 'Sửa thành 2 ngày cả ngày',
      },
    });
    expect(editLeave.statusCode).toBe(200);
    expect(editLeave.json().data.durationDays).toBe(2);

    const empAfterEdit = await app.inject({
      method: 'GET',
      url: `/api/employees/${empId}`,
      headers: { cookie: cookieHeader },
    });
    expect(empAfterEdit.json().data.balances[0].remainingAnnualDays).toBe(10);

    // 8. Delete approved leave request via DELETE /api/leave-requests/:id and verify balance refunded
    const delLeave = await app.inject({
      method: 'DELETE',
      url: `/api/leave-requests/${leaveData.id}`,
      headers: authHeaders,
    });
    expect(delLeave.statusCode).toBe(200);

    const empAfterDelLeave = await app.inject({
      method: 'GET',
      url: `/api/employees/${empId}`,
      headers: { cookie: cookieHeader },
    });
    expect(empAfterDelLeave.json().data.balances[0].remainingAnnualDays).toBe(12);

    // 9. Delete employee via DELETE /api/employees/:id and confirm it disappears cleanly
    const delEmp = await app.inject({
      method: 'DELETE',
      url: `/api/employees/${empId}`,
      headers: authHeaders,
    });
    expect(delEmp.statusCode).toBe(200);

    const getDeletedEmp = await app.inject({
      method: 'GET',
      url: `/api/employees/${empId}`,
      headers: { cookie: cookieHeader },
    });
    expect(getDeletedEmp.statusCode).toBe(404);
  });

  it('supports PATCH approve/reject with empty JSON body and enforces login rate limiting (429)', async () => {
    ctx = await createTestContext({
      configOverrides: { loginRateLimitMax: 2, loginRateLimitWindowMs: 60_000 },
    });
    app = await buildApp(ctx.container);
    const { authHeaders } = await loginAsAdmin(app, ctx.adminCredentials);

    await app.inject({
      method: 'POST',
      url: '/api/employees',
      headers: authHeaders,
      payload: { employeeCode: 'NV_PATCH', fullName: 'Kiểm Tra PATCH' },
    });

    const req1 = await app.inject({
      method: 'POST',
      url: '/api/leave-requests',
      headers: authHeaders,
      payload: {
        employeeCode: 'NV_PATCH',
        leaveType: 'COMPENSATORY',
        session: 'MORNING',
        startDate: '2026-11-25',
        reason: 'Nghỉ bù',
      },
    });
    const req1Id = req1.json().data.id as string;

    // PATCH /approve with Content-Type: application/json and empty body
    const patchApprove = await app.inject({
      method: 'PATCH',
      url: `/api/leave-requests/${req1Id}/approve`,
      headers: { ...authHeaders, 'content-type': 'application/json' },
      payload: '',
    });
    expect(patchApprove.statusCode).toBe(200);
    expect(patchApprove.json().data.status).toBe('APPROVED');

    // Second approve via POST returns 409 LEAVE_REQUEST_ALREADY_DECIDED
    const secondApprove = await app.inject({
      method: 'POST',
      url: `/api/leave-requests/${req1Id}/approve`,
      headers: authHeaders,
    });
    expect(secondApprove.statusCode).toBe(409);
    expect(secondApprove.json().error.code).toBe('LEAVE_REQUEST_ALREADY_DECIDED');

    // Rate limit check on /api/auth/login (max = 2 per window; 1 was already used by loginAsAdmin)
    await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'hcns_admin', password: 'wrong' },
    });
    const rateLimited = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'hcns_admin', password: 'wrong' },
    });
    expect(rateLimited.statusCode).toBe(429);
    expect(rateLimited.json().error.code).toBe('RATE_LIMITED');
    expect(rateLimited.json().error.message).toMatch(/Thao tác quá nhiều lần/);
  });

  it('batch-approves pending leave requests and notifies both Zalo group and direct 1-1 employee chat', async () => {
    const sentMessages: Array<{ chat_id: string; text: string }> = [];
    ctx = await createTestContext({
      configOverrides: {
        zalo: {
          mode: 'polling',
          botToken: 'test-token',
          webhookSecret: null,
          botName: 'Bot test',
          pollingTimeoutSeconds: 20,
          apiTimeoutMs: 5000,
          inboxMaxAttempts: 5,
          inboxPollIntervalMs: 1000,
          autoRegisterGroups: false,
        },
      },
    });
    vi.spyOn(ctx.container.integrations.zaloClient, 'sendMessage').mockImplementation(async (params) => {
      sentMessages.push({ chat_id: params.chat_id, text: params.text });
      return { message_id: `m-${sentMessages.length}`, date: Date.now() };
    });
    app = await buildApp(ctx.container);
    const { authHeaders } = await loginAsAdmin(app, ctx.adminCredentials);
    const admin = await ctx.container.repositories.admins.findByUsername(ctx.adminCredentials.username);
    const adminActor = { actorType: 'ADMIN' as const, adminId: admin?.id ?? null, ipAddress: null };

    const group = await ctx.container.services.zaloGroups.create(
      { zaloGroupId: 'zgr-batch-01', name: 'Nhóm Batch', isActive: true },
      adminActor,
    );
    await ctx.container.services.employees.create(
      {
        employeeCode: 'NV_BATCH',
        fullName: 'Nhân Viên Batch',
        zaloUserId: 'zuser-batch-01',
      },
      adminActor,
    );

    const r1 = (
      await ctx.container.services.leaveRequests.create(
        {
          employeeCode: 'NV_BATCH',
          leaveType: 'UNPAID',
          session: 'FULL_DAY',
          startDate: '2026-12-10',
          reason: 'Việc gia đình 1',
          source: 'ZALO',
          zaloGroupId: group.id,
          sourceMessageId: 'msg-b1',
        },
        { actorType: 'BOT', adminId: null, ipAddress: null },
      )
    ).request;
    const r2 = (
      await ctx.container.services.leaveRequests.create(
        {
          employeeCode: 'NV_BATCH',
          leaveType: 'COMPENSATORY',
          session: 'MORNING',
          startDate: '2026-12-11',
          reason: 'Nghỉ bù 2',
          source: 'ADMIN',
        },
        adminActor,
      )
    ).request;

    const batchRes = await app.inject({
      method: 'POST',
      url: '/api/leave-requests/batch-approve',
      headers: authHeaders,
      payload: { ids: [r1.id, r2.id, 'non-existent-id'] },
    });
    expect(batchRes.statusCode).toBe(200);
    const body = batchRes.json().data;
    expect(body.approvedCount).toBe(2);
    expect(body.failedCount).toBe(1);
    expect(body.failed[0].id).toBe('non-existent-id');

    // r1 (ZALO) sends to group AND 1-1 DM; r2 (ADMIN) sends 1-1 DM to linked zaloUserId
    expect(sentMessages.filter((m) => m.chat_id === 'zgr-batch-01')).toHaveLength(1);
    expect(sentMessages.filter((m) => m.chat_id === 'zuser-batch-01')).toHaveLength(2);
  });
});
