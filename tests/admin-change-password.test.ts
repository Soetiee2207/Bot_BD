import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import {
  CSRF_HEADER_NAME,
  SESSION_COOKIE_NAME,
} from '../src/security/http-auth.js';
import { AUDIT_ACTIONS } from '../src/services/audit.service.js';
import {
  createTestContext,
  type TestContext,
} from './helpers.js';

function extractCookieValue(
  setCookieHeader: string | string[] | undefined,
  name: string,
): string | undefined {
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

describe('Task 06.3.1 – Admin Change Password', () => {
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

  async function loginAsAdmin(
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
      cookieHeader: `${SESSION_COOKIE_NAME}=${sessionToken}`,
      csrfToken,
      authHeaders: {
        cookie: `${SESSION_COOKIE_NAME}=${sessionToken}`,
        [CSRF_HEADER_NAME]: csrfToken,
      },
    };
  }

  it('rejects unauthenticated requests and missing/invalid CSRF tokens', async () => {
    ctx = await createTestContext();
    app = await buildApp(ctx.container);

    // 1. Unauthenticated
    const unauth = await app.inject({
      method: 'POST',
      url: '/api/auth/change-password',
      payload: {
        currentPassword: ctx.adminCredentials.password,
        newPassword: 'NewStrongPassword123',
        confirmNewPassword: 'NewStrongPassword123',
      },
    });
    expect(unauth.statusCode).toBe(401);
    expect(unauth.json().error.code).toBe('UNAUTHORIZED');

    // 2. Authenticated but missing CSRF token
    const session = await loginAsAdmin(app, {
      username: ctx.adminCredentials.username,
      password: ctx.adminCredentials.password,
    });

    const missingCsrf = await app.inject({
      method: 'POST',
      url: '/api/auth/change-password',
      headers: { cookie: session.cookieHeader },
      payload: {
        currentPassword: ctx.adminCredentials.password,
        newPassword: 'NewStrongPassword123',
        confirmNewPassword: 'NewStrongPassword123',
      },
    });
    expect(missingCsrf.statusCode).toBe(403);
    expect(missingCsrf.json().error.code).toBe('CSRF_INVALID');

    // 3. Invalid CSRF token
    const badCsrf = await app.inject({
      method: 'POST',
      url: '/api/auth/change-password',
      headers: {
        cookie: session.cookieHeader,
        [CSRF_HEADER_NAME]: 'wrong-csrf-token',
      },
      payload: {
        currentPassword: ctx.adminCredentials.password,
        newPassword: 'NewStrongPassword123',
        confirmNewPassword: 'NewStrongPassword123',
      },
    });
    expect(badCsrf.statusCode).toBe(403);
    expect(badCsrf.json().error.code).toBe('CSRF_INVALID');
  });

  it('validates currentPassword, password strength, confirm match, and same-password restriction', async () => {
    ctx = await createTestContext();
    app = await buildApp(ctx.container);
    const session = await loginAsAdmin(app, {
      username: ctx.adminCredentials.username,
      password: ctx.adminCredentials.password,
    });

    // 1. Too short (< 12 chars)
    const tooShort = await app.inject({
      method: 'POST',
      url: '/api/auth/change-password',
      headers: session.authHeaders,
      payload: {
        currentPassword: ctx.adminCredentials.password,
        newPassword: 'Short1A',
        confirmNewPassword: 'Short1A',
      },
    });
    expect(tooShort.statusCode).toBe(400);
    expect(tooShort.json().error.code).toBe('VALIDATION_ERROR');

    // 2. Weak password (missing uppercase/digits)
    const weak = await app.inject({
      method: 'POST',
      url: '/api/auth/change-password',
      headers: session.authHeaders,
      payload: {
        currentPassword: ctx.adminCredentials.password,
        newPassword: 'alllowercasepassword',
        confirmNewPassword: 'alllowercasepassword',
      },
    });
    expect(weak.statusCode).toBe(400);
    expect(weak.json().error.code).toBe('VALIDATION_ERROR');

    // 3. Mismatched confirmation
    const mismatch = await app.inject({
      method: 'POST',
      url: '/api/auth/change-password',
      headers: session.authHeaders,
      payload: {
        currentPassword: ctx.adminCredentials.password,
        newPassword: 'ValidNewPassword2026',
        confirmNewPassword: 'DifferentPassword2026',
      },
    });
    expect(mismatch.statusCode).toBe(400);
    expect(mismatch.json().error.code).toBe('VALIDATION_ERROR');

    // 4. Wrong current password
    const wrongCurrent = await app.inject({
      method: 'POST',
      url: '/api/auth/change-password',
      headers: session.authHeaders,
      payload: {
        currentPassword: 'WrongCurrentPassword123',
        newPassword: 'ValidNewPassword2026',
        confirmNewPassword: 'ValidNewPassword2026',
      },
    });
    expect(wrongCurrent.statusCode).toBe(400);
    expect(wrongCurrent.json().error.code).toBe('INVALID_CURRENT_PASSWORD');

    // 5. New password equals current password
    const samePass = await app.inject({
      method: 'POST',
      url: '/api/auth/change-password',
      headers: session.authHeaders,
      payload: {
        currentPassword: ctx.adminCredentials.password,
        newPassword: ctx.adminCredentials.password,
        confirmNewPassword: ctx.adminCredentials.password,
      },
    });
    expect(samePass.statusCode).toBe(400);
    expect(samePass.json().error.code).toBe('SAME_PASSWORD');

    // Session should still remain valid after failed validation attempts
    const stillValid = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie: session.cookieHeader },
    });
    expect(stillValid.statusCode).toBe(200);
  });

  it('changes password, invalidates all active sessions, enforces new credentials, and preserves business data', async () => {
    ctx = await createTestContext();
    app = await buildApp(ctx.container);

    // Seed business data (employee + leave balance + leave request) to ensure preservation
    const empSession = await loginAsAdmin(app, {
      username: ctx.adminCredentials.username,
      password: ctx.adminCredentials.password,
    });
    const otherSession = await loginAsAdmin(app, {
      username: ctx.adminCredentials.username,
      password: ctx.adminCredentials.password,
    });

    const createEmpRes = await app.inject({
      method: 'POST',
      url: '/api/employees',
      headers: empSession.authHeaders,
      payload: {
        employeeCode: 'NV_KEEP_01',
        fullName: 'Nguyen Van Giu Nguyen',
        phone: '0909123456',
      },
    });
    expect(createEmpRes.statusCode).toBe(201);
    const empId = createEmpRes.json().data.id as string;

    const newPassword = 'UpdatedAdminPass#2026';

    // Perform password change on empSession
    const changeRes = await app.inject({
      method: 'POST',
      url: '/api/auth/change-password',
      headers: empSession.authHeaders,
      payload: {
        currentPassword: ctx.adminCredentials.password,
        newPassword,
        confirmNewPassword: newPassword,
      },
    });
    expect(changeRes.statusCode).toBe(200);
    expect(changeRes.json().data).toEqual({
      changed: true,
      requiresRelogin: true,
    });

    // Verify stored hash is Argon2id and not plaintext
    const adminRow = await ctx.container.repositories.admins.findByUsername(ctx.adminCredentials.username);
    expect(adminRow).not.toBeNull();
    expect(adminRow!.passwordHash.startsWith('$argon2id$')).toBe(true);
    expect(adminRow!.passwordHash).not.toContain(newPassword);

    // Verify BOTH old sessions are invalidated immediately
    const checkSession1 = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie: empSession.cookieHeader },
    });
    expect(checkSession1.statusCode).toBe(401);

    const checkSession2 = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie: otherSession.cookieHeader },
    });
    expect(checkSession2.statusCode).toBe(401);

    // Verify old password can no longer log in
    const oldLogin = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: ctx.adminCredentials.username, password: ctx.adminCredentials.password },
    });
    expect(oldLogin.statusCode).toBe(401);
    expect(oldLogin.json().error.code).toBe('INVALID_CREDENTIALS');

    // Verify new password logs in successfully
    const newSession = await loginAsAdmin(app, {
      username: ctx.adminCredentials.username,
      password: newPassword,
    });

    // Verify business data is intact
    const getEmpRes = await app.inject({
      method: 'GET',
      url: `/api/employees/${empId}`,
      headers: { cookie: newSession.cookieHeader },
    });
    expect(getEmpRes.statusCode).toBe(200);
    expect(getEmpRes.json().data.employeeCode).toBe('NV_KEEP_01');

    // Verify audit log recorded ADMIN_PASSWORD_CHANGED without leaking passwords
    const logs = await ctx.container.repositories.auditLogs.list({
      action: AUDIT_ACTIONS.ADMIN_PASSWORD_CHANGED,
      limit: 5,
    });
    expect(logs.length).toBe(1);
    const serializedDetails = JSON.stringify(logs[0]!.details);
    expect(serializedDetails).not.toContain(newPassword);
    expect(serializedDetails).not.toContain(ctx.adminCredentials.password);
  });
});
