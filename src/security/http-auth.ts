import type { FastifyReply, FastifyRequest, preHandlerHookHandler } from 'fastify';
import type { AppConfig } from '../config/env.js';
import type { ActorContext } from '../services/audit.service.js';
import type { AuthService, AuthenticatedSession } from '../services/auth.service.js';

declare module 'fastify' {
  interface FastifyRequest {
    auth?: AuthenticatedSession;
    actor?: ActorContext;
  }
}

export const SESSION_COOKIE_NAME = 'hrmb_session';
export const CSRF_COOKIE_NAME = 'hrmb_csrf';
export const CSRF_HEADER_NAME = 'x-csrf-token';

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export function setAuthCookies(
  reply: FastifyReply,
  config: AppConfig,
  sessionToken: string,
  csrfToken: string,
  expiresAt: string,
): void {
  const expires = new Date(expiresAt);
  reply.setCookie(SESSION_COOKIE_NAME, sessionToken, {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: 'strict',
    path: '/',
    expires,
  });
  // Readable by frontend JS so it can send the matching X-CSRF-Token header.
  reply.setCookie(CSRF_COOKIE_NAME, csrfToken, {
    httpOnly: false,
    secure: config.cookieSecure,
    sameSite: 'strict',
    path: '/',
    expires,
  });
}

export function clearAuthCookies(reply: FastifyReply, config: AppConfig): void {
  reply.clearCookie(SESSION_COOKIE_NAME, {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: 'strict',
    path: '/',
  });
  reply.clearCookie(CSRF_COOKIE_NAME, {
    httpOnly: false,
    secure: config.cookieSecure,
    sameSite: 'strict',
    path: '/',
  });
}

export function createRequireAdminHook(authService: AuthService): preHandlerHookHandler {
  return async function requireAdmin(request: FastifyRequest) {
    const token = request.cookies[SESSION_COOKIE_NAME];
    const auth = authService.authenticate(token);
    if (MUTATING_METHODS.has(request.method.toUpperCase())) {
      const rawHeader = request.headers[CSRF_HEADER_NAME];
      const csrfHeader = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
      authService.verifyCsrf(auth.session, csrfHeader);
    }
    request.auth = auth;
    request.actor = {
      actorType: 'ADMIN',
      adminId: auth.admin.id,
      ipAddress: request.ip ?? null,
    };
  };
}
