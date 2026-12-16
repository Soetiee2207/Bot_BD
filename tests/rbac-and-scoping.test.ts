import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from '../src/security/http-auth.js';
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

async function loginAs(
  server: FastifyInstance,
  creds: { username: string; password: string },
) {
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
    user: body.data.user,
    headers: {
      cookie: `${SESSION_COOKIE_NAME}=${sessionToken}`,
      [CSRF_HEADER_NAME]: csrfToken,
    },
  };
}

describe('Task 07.2 – RBAC & Department Scoping (Anti-IDOR)', () => {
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

  it('enforces SUPER_ADMIN vs DEPARTMENT_MANAGER permissions and blocks cross-department IDOR', async () => {
    ctx = await createTestContext();
    app = await buildApp(ctx.container);

    const superAuth = await loginAs(app, ctx.adminCredentials);
    expect(superAuth.user.role).toBe('SUPER_ADMIN');

    // Create employees in IT and HCNS
    const itEmpRes = await app.inject({
      method: 'POST',
      url: '/api/employees',
      headers: superAuth.headers,
      payload: {
        employeeCode: 'IT001',
        fullName: 'Nguyễn Văn IT',
        department: 'IT',
        leaveBalance: { year: 2026, annualLimitDays: 15, monthlyLimitDays: 2, openingBalanceDays: 15 },
      },
    });
    expect(itEmpRes.statusCode).toBe(201);
    const itEmp = itEmpRes.json().data;
    expect(itEmp.department).toBe('IT');

    const hcnsEmpRes = await app.inject({
      method: 'POST',
      url: '/api/employees',
      headers: superAuth.headers,
      payload: {
        employeeCode: 'HR001',
        fullName: 'Trần Thị HCNS',
        department: 'HCNS',
        leaveBalance: { year: 2026, annualLimitDays: 15, monthlyLimitDays: 2, openingBalanceDays: 15 },
      },
    });
    expect(hcnsEmpRes.statusCode).toBe(201);
    const hcnsEmp = hcnsEmpRes.json().data;

    // Create leave requests in IT and HCNS
    const itReqRes = await app.inject({
      method: 'POST',
      url: '/api/leave-requests',
      headers: superAuth.headers,
      payload: {
        employeeCode: 'IT001',
        leaveType: 'ANNUAL',
        session: 'FULL_DAY',
        startDate: '2026-11-25',
        reason: 'Việc gia đình IT',
      },
    });
    expect(itReqRes.statusCode).toBe(201);
    const itReq = itReqRes.json().data;

    const hcnsReqRes = await app.inject({
      method: 'POST',
      url: '/api/leave-requests',
      headers: superAuth.headers,
      payload: {
        employeeCode: 'HR001',
        leaveType: 'ANNUAL',
        session: 'FULL_DAY',
        startDate: '2026-11-26',
        reason: 'Việc gia đình HCNS',
      },
    });
    expect(hcnsReqRes.statusCode).toBe(201);
    const hcnsReq = hcnsReqRes.json().data;

    // SUPER_ADMIN creates DEPARTMENT_MANAGER for IT
    const mgrPassword = 'ManagerPassword!2026';
    const mgrCreateRes = await app.inject({
      method: 'POST',
      url: '/api/admin-users',
      headers: superAuth.headers,
      payload: {
        username: 'truongphong_it',
        fullName: 'Trưởng phòng IT',
        password: mgrPassword,
        role: 'DEPARTMENT_MANAGER',
        department: 'IT',
      },
    });
    expect(mgrCreateRes.statusCode).toBe(201);
    const mgrUser = mgrCreateRes.json().data;
    expect(mgrUser.role).toBe('DEPARTMENT_MANAGER');
    expect(mgrUser.department).toBe('IT');
    expect(mgrUser.passwordHash).toBeUndefined();

    // Login as IT department manager
    const itAuth = await loginAs(app, { username: 'truongphong_it', password: mgrPassword });
    expect(itAuth.user.role).toBe('DEPARTMENT_MANAGER');
    expect(itAuth.user.department).toBe('IT');

    // IT manager list employees: even if passing ?department=HCNS, backend forces IT scope
    const listEmp = await app.inject({
      method: 'GET',
      url: '/api/employees?department=HCNS',
      headers: itAuth.headers,
    });
    expect(listEmp.statusCode).toBe(200);
    expect(listEmp.json().data.map((e: { employeeCode: string }) => e.employeeCode)).toEqual(['IT001']);

    // IT manager blocked from viewing/editing/balancing HCNS employee (IDOR -> 403)
    const getHcnsEmp = await app.inject({
      method: 'GET',
      url: `/api/employees/${hcnsEmp.id}`,
      headers: itAuth.headers,
    });
    expect(getHcnsEmp.statusCode).toBe(403);
    expect(getHcnsEmp.json().error.code).toBe('DEPARTMENT_FORBIDDEN');

    const patchHcnsEmp = await app.inject({
      method: 'PATCH',
      url: `/api/employees/${hcnsEmp.id}`,
      headers: itAuth.headers,
      payload: { fullName: 'Hacked' },
    });
    expect(patchHcnsEmp.statusCode).toBe(403);

    const postHcnsTx = await app.inject({
      method: 'POST',
      url: `/api/employees/${hcnsEmp.id}/balances/2026/transactions`,
      headers: itAuth.headers,
      payload: { type: 'ADJUSTMENT', amountDays: 1, notes: 'Hack' },
    });
    expect(postHcnsTx.statusCode).toBe(403);

    // IT manager cannot create employee in HCNS or move IT employee to HCNS
    const createInHcns = await app.inject({
      method: 'POST',
      url: '/api/employees',
      headers: itAuth.headers,
      payload: { employeeCode: 'HR999', fullName: 'Fake', department: 'HCNS' },
    });
    expect(createInHcns.statusCode).toBe(403);

    // IT manager creating employee without department automatically gets IT department
    const createInIt = await app.inject({
      method: 'POST',
      url: '/api/employees',
      headers: itAuth.headers,
      payload: { employeeCode: 'IT002', fullName: 'Lê Văn IT 2' },
    });
    expect(createInIt.statusCode).toBe(201);
    expect(createInIt.json().data.department).toBe('IT');

    // Leave requests scoping & anti-IDOR
    const listReqs = await app.inject({
      method: 'GET',
      url: '/api/leave-requests?department=HCNS',
      headers: itAuth.headers,
    });
    expect(listReqs.statusCode).toBe(200);
    expect(listReqs.json().data.map((r: { id: string }) => r.id)).toEqual([itReq.id]);

    const getHcnsReq = await app.inject({
      method: 'GET',
      url: `/api/leave-requests/${hcnsReq.id}`,
      headers: itAuth.headers,
    });
    expect(getHcnsReq.statusCode).toBe(403);

    const rejectHcnsReq = await app.inject({
      method: 'POST',
      url: `/api/leave-requests/${hcnsReq.id}/reject`,
      headers: itAuth.headers,
      payload: { rejectionReason: 'Không thuộc phòng' },
    });
    expect(rejectHcnsReq.statusCode).toBe(403);

    // Batch approve mixing IT and HCNS: IT succeeds, HCNS fails with DEPARTMENT_FORBIDDEN
    const batchRes = await app.inject({
      method: 'POST',
      url: '/api/leave-requests/batch-approve',
      headers: itAuth.headers,
      payload: { ids: [itReq.id, hcnsReq.id] },
    });
    expect(batchRes.statusCode).toBe(200);
    const batchData = batchRes.json().data;
    expect(batchData.approvedCount).toBe(1);
    expect(batchData.approved[0].id).toBe(itReq.id);
    expect(batchData.failedCount).toBe(1);
    expect(batchData.failed[0]).toMatchObject({
      id: hcnsReq.id,
      code: 'DEPARTMENT_FORBIDDEN',
    });

    // IT manager CAN access shared Google Drive folder link, but is blocked from SUPER_ADMIN endpoints
    const driveLinkRes = await app.inject({
      method: 'GET',
      url: '/api/reports/drive-link',
      headers: itAuth.headers,
    });
    expect(driveLinkRes.statusCode).toBe(200);
    expect(driveLinkRes.json().data).toHaveProperty('googleDriveFolderUrl');

    // IT manager blocked from SUPER_ADMIN endpoints
    for (const url of ['/api/admin-users', '/api/zalo-groups', '/api/reports/weekly', '/api/reports/backups/status']) {
      const r = await app.inject({ method: 'GET', url, headers: itAuth.headers });
      expect(r.statusCode).toBe(403);
      expect(r.json().error.code).toBe('SUPER_ADMIN_REQUIRED');
    }

    // SUPER_ADMIN disables IT manager -> active session immediately rejected (401)
    const disableRes = await app.inject({
      method: 'PATCH',
      url: `/api/admin-users/${mgrUser.id}`,
      headers: superAuth.headers,
      payload: { isActive: false },
    });
    expect(disableRes.statusCode).toBe(200);
    expect(disableRes.json().data.isActive).toBe(false);

    const afterDisable = await app.inject({
      method: 'GET',
      url: '/api/employees',
      headers: itAuth.headers,
    });
    expect(afterDisable.statusCode).toBe(401);

    const disabledLogin = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'truongphong_it', password: mgrPassword },
    });
    expect(disabledLogin.statusCode).toBe(403);
    expect(disabledLogin.json().error.code).toBe('ACCOUNT_DISABLED');

    // Cannot disable the last active SUPER_ADMIN
    const disableSuper = await app.inject({
      method: 'PATCH',
      url: `/api/admin-users/${superAuth.user.id}`,
      headers: superAuth.headers,
      payload: { isActive: false },
    });
    expect(disableSuper.statusCode).toBe(409);
    expect(disableSuper.json().error.code).toBe('LAST_SUPER_ADMIN_REQUIRED');
  });
});
