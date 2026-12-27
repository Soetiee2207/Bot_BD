import { timingSafeEqual } from 'node:crypto';
import { inAsyncTransaction, type AsyncDb } from '../database/async-db.js';
import type { AdminUser, Session } from '../domain/entities.js';
import type { AdminUserRepository, SessionRepository } from '../repositories/auth.repository.js';
import {
  MIN_ADMIN_PASSWORD_LENGTH,
  getDummyHash,
  hashPassword,
  verifyPassword,
} from '../security/password.js';
import type { Clock } from '../shared/clock.js';
import { ConflictError, ForbiddenError, UnauthorizedError, ValidationError } from '../shared/errors.js';
import { newId, randomToken, sha256Hex } from '../shared/ids.js';
import { changePasswordSchema, loginSchema } from '../validators/auth.validators.js';
import { parseOrThrow } from '../validators/common.js';
import { AUDIT_ACTIONS, SYSTEM_ACTOR, type ActorContext, type AuditService } from './audit.service.js';

export interface LoginResult {
  admin: Omit<AdminUser, 'passwordHash'>;
  sessionToken: string;
  csrfToken: string;
  expiresAt: string;
}

export interface AuthenticatedSession {
  admin: Omit<AdminUser, 'passwordHash'>;
  session: Session;
}

function stripPassword(admin: AdminUser): Omit<AdminUser, 'passwordHash'> {
  const { passwordHash: _ignored, ...rest } = admin;
  return rest;
}

export function safeEqualStrings(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export class AuthService {
  constructor(
    private readonly db: AsyncDb,
    private readonly admins: AdminUserRepository,
    private readonly sessions: SessionRepository,
    private readonly audit: AuditService,
    private readonly clock: Clock,
    private readonly sessionTtlMs: number,
  ) {}

  /**
   * Bootstraps the primary admin account (or resets its password when
   * `allowReset` is true). Never exposed over HTTP – only used by `admin:init`
   * CLI and test fixtures.
   */
  async initializeAdmin(params: {
    username: string;
    password: string;
    fullName: string;
    allowReset?: boolean;
  }): Promise<Omit<AdminUser, 'passwordHash'>> {
    const username = params.username.trim();
    const fullName = params.fullName.trim();
    if (username.length < 3 || username.length > 64 || !/^[A-Za-z0-9._-]+$/.test(username)) {
      throw new ValidationError('Tên đăng nhập quản lý không hợp lệ (3–64 ký tự, chữ/số/._-).');
    }
    if (fullName.length < 1 || fullName.length > 150) {
      throw new ValidationError('Họ tên quản lý là bắt buộc.');
    }
    if (params.password.length < MIN_ADMIN_PASSWORD_LENGTH) {
      throw new ValidationError(`Mật khẩu quản lý phải có ít nhất ${MIN_ADMIN_PASSWORD_LENGTH} ký tự.`);
    }

    const passwordHash = await hashPassword(params.password);
    const now = this.clock.now().toISOString();

    return inAsyncTransaction(this.db, async () => {
      const existing = await this.admins.findFirst();
      if (existing) {
        if (!params.allowReset) {
          throw new ConflictError(
            'Tài khoản quản trị đã tồn tại. Dùng cờ --reset-password nếu cần đặt lại mật khẩu.',
            'ADMIN_ALREADY_EXISTS',
          );
        }
        await this.admins.updatePassword(existing.id, passwordHash, now);
        await this.sessions.deleteForAdmin(existing.id);
        await this.audit.record(
          SYSTEM_ACTOR,
          AUDIT_ACTIONS.ADMIN_PASSWORD_RESET,
          { type: 'admin_user', id: existing.id },
          { username: existing.username },
        );
        return stripPassword({ ...existing, passwordHash, updatedAt: now });
      }

      const admin: AdminUser = {
        id: newId(),
        username,
        passwordHash,
        fullName,
        role: 'SUPER_ADMIN',
        department: null,
        isActive: true,
        lastLoginAt: null,
        createdAt: now,
        updatedAt: now,
      };
      await this.admins.insert(admin);
      await this.audit.record(
        SYSTEM_ACTOR,
        AUDIT_ACTIONS.ADMIN_CREATED,
        { type: 'admin_user', id: admin.id },
        { username: admin.username, fullName: admin.fullName },
      );
      return stripPassword(admin);
    });
  }

  async login(
    rawInput: unknown,
    meta: { ipAddress: string | null; userAgent: string | null },
  ): Promise<LoginResult> {
    const input = parseOrThrow(loginSchema, rawInput);
    const admin = await this.admins.findByUsername(input.username);

    // Always run Argon2 verification to avoid leaking whether the username exists.
    const hashToCheck = admin ? admin.passwordHash : await getDummyHash();
    const ok = await verifyPassword(hashToCheck, input.password);

    if (!admin || !ok) {
      await inAsyncTransaction(this.db, async () => {
        await this.audit.record(
          { actorType: 'SYSTEM', adminId: admin?.id ?? null, ipAddress: meta.ipAddress },
          AUDIT_ACTIONS.AUTH_LOGIN_FAILED,
          admin ? { type: 'admin_user', id: admin.id } : null,
          { username: input.username },
        );
      });
      throw new UnauthorizedError('Tên đăng nhập hoặc mật khẩu không đúng.', 'INVALID_CREDENTIALS');
    }

    if (!admin.isActive) {
      await inAsyncTransaction(this.db, async () => {
        await this.audit.record(
          { actorType: 'SYSTEM', adminId: admin.id, ipAddress: meta.ipAddress },
          AUDIT_ACTIONS.AUTH_LOGIN_FAILED,
          { type: 'admin_user', id: admin.id },
          { username: input.username, reason: 'ACCOUNT_DISABLED' },
        );
      });
      throw new ForbiddenError('Tài khoản đã bị vô hiệu hóa.', 'ACCOUNT_DISABLED');
    }

    const sessionToken = randomToken(32);
    const sessionId = sha256Hex(sessionToken);
    const csrfToken = randomToken(32);
    const nowDate = this.clock.now();
    const now = nowDate.toISOString();
    const expiresAt = new Date(nowDate.getTime() + this.sessionTtlMs).toISOString();

    return inAsyncTransaction(this.db, async () => {
      await this.sessions.deleteExpired(now);
      await this.sessions.insert({
        id: sessionId,
        adminId: admin.id,
        csrfToken,
        expiresAt,
        ipAddress: meta.ipAddress,
        userAgent: meta.userAgent,
        createdAt: now,
        lastSeenAt: now,
      });
      await this.admins.touchLogin(admin.id, now);
      await this.audit.record(
        { actorType: 'ADMIN', adminId: admin.id, ipAddress: meta.ipAddress },
        AUDIT_ACTIONS.AUTH_LOGIN_SUCCEEDED,
        { type: 'admin_user', id: admin.id },
        { sessionId },
      );
      return {
        admin: stripPassword({ ...admin, lastLoginAt: now, updatedAt: now }),
        sessionToken,
        csrfToken,
        expiresAt,
      };
    });
  }

  private static readonly SESSION_CACHE_TTL_MS = 30_000;
  private static readonly SESSION_TOUCH_INTERVAL_MS = 5 * 60_000;
  private readonly sessionCache = new Map<
    string,
    { admin: Omit<AdminUser, 'passwordHash'>; session: Session; cachedAtMs: number; lastTouchedMs: number }
  >();

  invalidateSession(sessionId: string): void {
    this.sessionCache.delete(sessionId);
  }

  invalidateAdmin(adminId: string): void {
    for (const [sid, entry] of this.sessionCache.entries()) {
      if (entry.admin.id === adminId) {
        this.sessionCache.delete(sid);
      }
    }
  }

  async authenticate(sessionToken: string | undefined): Promise<AuthenticatedSession> {
    if (!sessionToken) {
      throw new UnauthorizedError();
    }
    const sessionId = sha256Hex(sessionToken);
    const nowDate = this.clock.now();
    const nowMs = nowDate.getTime();
    const now = nowDate.toISOString();

    const cached = this.sessionCache.get(sessionId);
    if (cached && nowMs - cached.cachedAtMs < AuthService.SESSION_CACHE_TTL_MS) {
      if (cached.session.expiresAt <= now) {
        this.sessionCache.delete(sessionId);
        await this.sessions.delete(sessionId);
        throw new UnauthorizedError('Phiên đăng nhập đã hết hạn.', 'SESSION_EXPIRED');
      }
      if (!cached.admin.isActive) {
        this.sessionCache.delete(sessionId);
        await this.sessions.delete(sessionId);
        throw new UnauthorizedError('Tài khoản đã bị vô hiệu hóa.', 'ACCOUNT_DISABLED');
      }
      return { admin: cached.admin, session: cached.session };
    }

    const joined = await this.sessions.findWithAdminById(sessionId);
    if (!joined) {
      this.sessionCache.delete(sessionId);
      throw new UnauthorizedError();
    }
    const { session, admin } = joined;
    if (session.expiresAt <= now) {
      this.sessionCache.delete(sessionId);
      await this.sessions.delete(sessionId);
      throw new UnauthorizedError('Phiên đăng nhập đã hết hạn.', 'SESSION_EXPIRED');
    }
    if (!admin.isActive) {
      this.sessionCache.delete(sessionId);
      await this.sessions.delete(sessionId);
      throw new UnauthorizedError('Tài khoản đã bị vô hiệu hóa.', 'ACCOUNT_DISABLED');
    }

    const lastSeenMs = Date.parse(session.lastSeenAt) || 0;
    const prevTouchedMs = cached?.lastTouchedMs ?? lastSeenMs;
    const shouldTouch = nowMs - prevTouchedMs >= AuthService.SESSION_TOUCH_INTERVAL_MS;
    const nextSession = shouldTouch ? { ...session, lastSeenAt: now } : session;
    const nextLastTouchedMs = shouldTouch ? nowMs : prevTouchedMs;
    if (shouldTouch) {
      void this.sessions.touch(sessionId, now).catch(() => undefined);
    }

    const publicAdmin = stripPassword(admin);
    if (this.sessionCache.size > 200) {
      for (const [sid, entry] of this.sessionCache.entries()) {
        if (nowMs - entry.cachedAtMs >= AuthService.SESSION_CACHE_TTL_MS) {
          this.sessionCache.delete(sid);
        }
      }
    }
    this.sessionCache.set(sessionId, {
      admin: publicAdmin,
      session: nextSession,
      cachedAtMs: nowMs,
      lastTouchedMs: nextLastTouchedMs,
    });
    return { admin: publicAdmin, session: nextSession };
  }

  verifyCsrf(session: Session, csrfHeader: string | undefined): void {
    if (!csrfHeader || !safeEqualStrings(session.csrfToken, csrfHeader)) {
      throw new ForbiddenError('CSRF token không hợp lệ hoặc bị thiếu.', 'CSRF_INVALID');
    }
  }

  async logout(sessionToken: string | undefined, ctx: ActorContext): Promise<void> {
    if (!sessionToken) return;
    const sessionId = sha256Hex(sessionToken);
    this.invalidateSession(sessionId);
    await inAsyncTransaction(this.db, async () => {
      const existing = await this.sessions.findById(sessionId);
      if (!existing) return;
      await this.sessions.delete(sessionId);
      await this.audit.record(ctx, AUDIT_ACTIONS.AUTH_LOGOUT, { type: 'admin_user', id: existing.adminId }, {
        sessionId,
      });
    });
  }

  /**
   * Changes the authenticated admin's password after verifying the current
   * password with Argon2id, then invalidates all active sessions for this admin.
   */
  async changePassword(
    adminId: string,
    rawInput: unknown,
    ctx: ActorContext,
  ): Promise<void> {
    const input = parseOrThrow(changePasswordSchema, rawInput);
    const admin = await this.admins.findById(adminId);
    if (!admin) {
      throw new UnauthorizedError();
    }

    const currentOk = await verifyPassword(admin.passwordHash, input.currentPassword);
    if (!currentOk) {
      throw new ValidationError(
        'Mật khẩu hiện tại không đúng.',
        undefined,
        'INVALID_CURRENT_PASSWORD',
      );
    }

    if (safeEqualStrings(input.currentPassword, input.newPassword)) {
      throw new ValidationError(
        'Mật khẩu mới không được trùng với mật khẩu hiện tại.',
        undefined,
        'SAME_PASSWORD',
      );
    }

    const newHash = await hashPassword(input.newPassword);
    const now = this.clock.now().toISOString();

    await inAsyncTransaction(this.db, async () => {
      await this.admins.updatePassword(admin.id, newHash, now);
      await this.sessions.deleteForAdmin(admin.id);
      this.invalidateAdmin(admin.id);
      await this.audit.record(
        ctx,
        AUDIT_ACTIONS.ADMIN_PASSWORD_CHANGED,
        { type: 'admin_user', id: admin.id },
        { username: admin.username, sessionsInvalidated: true },
      );
    });
  }
}
