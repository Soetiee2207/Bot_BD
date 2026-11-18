import type { Db } from '../database/connection.js';
import type { AdminUser, AuditActorType, AuditLog, Session } from '../domain/entities.js';

interface AdminRow {
  id: string;
  username: string;
  password_hash: string;
  full_name: string;
  last_login_at: string | null;
  created_at: string;
  updated_at: string;
}

const mapAdmin = (r: AdminRow): AdminUser => ({
  id: r.id,
  username: r.username,
  passwordHash: r.password_hash,
  fullName: r.full_name,
  lastLoginAt: r.last_login_at,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export class AdminUserRepository {
  constructor(private readonly db: Db) {}

  count(): number {
    return (this.db.prepare('SELECT COUNT(*) AS c FROM admin_users').get() as { c: number }).c;
  }

  insert(a: AdminUser): void {
    this.db
      .prepare(
        `INSERT INTO admin_users (id, username, password_hash, full_name, last_login_at, created_at, updated_at)
         VALUES (@id, @username, @passwordHash, @fullName, @lastLoginAt, @createdAt, @updatedAt)`,
      )
      .run(a);
  }

  findByUsername(username: string): AdminUser | null {
    const row = this.db
      .prepare('SELECT * FROM admin_users WHERE username = ? COLLATE NOCASE')
      .get(username) as AdminRow | undefined;
    return row ? mapAdmin(row) : null;
  }

  findById(id: string): AdminUser | null {
    const row = this.db.prepare('SELECT * FROM admin_users WHERE id = ?').get(id) as AdminRow | undefined;
    return row ? mapAdmin(row) : null;
  }

  findFirst(): AdminUser | null {
    const row = this.db.prepare('SELECT * FROM admin_users ORDER BY created_at LIMIT 1').get() as
      | AdminRow
      | undefined;
    return row ? mapAdmin(row) : null;
  }

  updatePassword(id: string, passwordHash: string, updatedAt: string): void {
    this.db
      .prepare('UPDATE admin_users SET password_hash = ?, updated_at = ? WHERE id = ?')
      .run(passwordHash, updatedAt, id);
  }

  touchLogin(id: string, at: string): void {
    this.db.prepare('UPDATE admin_users SET last_login_at = ?, updated_at = ? WHERE id = ?').run(at, at, id);
  }
}

interface SessionRow {
  id: string;
  admin_id: string;
  csrf_token: string;
  expires_at: string;
  ip_address: string | null;
  user_agent: string | null;
  created_at: string;
  last_seen_at: string;
}

const mapSession = (r: SessionRow): Session => ({
  id: r.id,
  adminId: r.admin_id,
  csrfToken: r.csrf_token,
  expiresAt: r.expires_at,
  ipAddress: r.ip_address,
  userAgent: r.user_agent,
  createdAt: r.created_at,
  lastSeenAt: r.last_seen_at,
});

export class SessionRepository {
  constructor(private readonly db: Db) {}

  insert(s: Session): void {
    this.db
      .prepare(
        `INSERT INTO sessions (id, admin_id, csrf_token, expires_at, ip_address, user_agent, created_at, last_seen_at)
         VALUES (@id, @adminId, @csrfToken, @expiresAt, @ipAddress, @userAgent, @createdAt, @lastSeenAt)`,
      )
      .run(s);
  }

  findById(id: string): Session | null {
    const row = this.db.prepare('SELECT * FROM sessions WHERE id = ?').get(id) as SessionRow | undefined;
    return row ? mapSession(row) : null;
  }

  touch(id: string, at: string): void {
    this.db.prepare('UPDATE sessions SET last_seen_at = ? WHERE id = ?').run(at, id);
  }

  delete(id: string): void {
    this.db.prepare('DELETE FROM sessions WHERE id = ?').run(id);
  }

  deleteForAdmin(adminId: string): void {
    this.db.prepare('DELETE FROM sessions WHERE admin_id = ?').run(adminId);
  }

  deleteExpired(nowIso: string): number {
    return this.db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(nowIso).changes;
  }
}

interface AuditRow {
  id: string;
  actor_type: AuditActorType;
  admin_id: string | null;
  action: string;
  target_type: string | null;
  target_id: string | null;
  details: string | null;
  ip_address: string | null;
  created_at: string;
}

export class AuditLogRepository {
  constructor(private readonly db: Db) {}

  insert(a: AuditLog): void {
    this.db
      .prepare(
        `INSERT INTO audit_logs (id, actor_type, admin_id, action, target_type, target_id, details, ip_address, created_at)
         VALUES (@id, @actorType, @adminId, @action, @targetType, @targetId, @details, @ipAddress, @createdAt)`,
      )
      .run({ ...a, details: a.details === undefined || a.details === null ? null : JSON.stringify(a.details) });
  }

  list(filter: { action?: string; targetId?: string; limit: number }): AuditLog[] {
    const where: string[] = [];
    const params: Record<string, unknown> = { limit: filter.limit };
    if (filter.action) {
      where.push('action = @action');
      params.action = filter.action;
    }
    if (filter.targetId) {
      where.push('target_id = @targetId');
      params.targetId = filter.targetId;
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const rows = this.db
      .prepare(`SELECT * FROM audit_logs ${whereSql} ORDER BY created_at DESC, rowid DESC LIMIT @limit`)
      .all(params) as AuditRow[];
    return rows.map((r) => ({
      id: r.id,
      actorType: r.actor_type,
      adminId: r.admin_id,
      action: r.action,
      targetType: r.target_type,
      targetId: r.target_id,
      details: r.details ? (JSON.parse(r.details) as unknown) : null,
      ipAddress: r.ip_address,
      createdAt: r.created_at,
    }));
  }
}
