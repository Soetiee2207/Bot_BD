import type { AsyncDb } from '../database/async-db.js';
import type { AdminRole, AdminUser, AuditActorType, AuditLog, Session } from '../domain/entities.js';

interface AdminRow {
  id: string;
  username: string;
  password_hash: string;
  full_name: string;
  role: AdminRole;
  department: string | null;
  is_active: number;
  last_login_at: string | null;
  created_at: string;
  updated_at: string;
}

const mapAdmin = (r: AdminRow): AdminUser => ({
  id: r.id,
  username: r.username,
  passwordHash: r.password_hash,
  fullName: r.full_name,
  role: r.role ?? 'SUPER_ADMIN',
  department: r.department ?? null,
  isActive: r.is_active === undefined ? true : r.is_active === 1,
  lastLoginAt: r.last_login_at,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export class AdminUserRepository {
  constructor(private readonly db: AsyncDb) {}

  async count(): Promise<number> {
    const row = await this.db.queryOne<{ c: string }>('SELECT COUNT(*)::text AS c FROM admin_users');
    return Number(row?.c ?? 0);
  }

  async countActiveSuperAdmins(): Promise<number> {
    const row = await this.db.queryOne<{ c: string }>(
      "SELECT COUNT(*)::text AS c FROM admin_users WHERE role = 'SUPER_ADMIN' AND is_active = 1",
    );
    return Number(row?.c ?? 0);
  }

  async insert(a: AdminUser): Promise<void> {
    await this.db.execute(
      `INSERT INTO admin_users (id, username, password_hash, full_name, role, department, is_active, last_login_at, created_at, updated_at)
       VALUES (@id, @username, @passwordHash, @fullName, @role, @department, @isActive, @lastLoginAt, @createdAt, @updatedAt)`,
      { ...a, isActive: a.isActive ? 1 : 0 },
    );
  }

  async update(a: AdminUser): Promise<void> {
    await this.db.execute(
      `UPDATE admin_users
       SET full_name = @fullName,
           role = @role,
           department = @department,
           is_active = @isActive,
           updated_at = @updatedAt
       WHERE id = @id`,
      {
        id: a.id,
        fullName: a.fullName,
        role: a.role,
        department: a.department,
        isActive: a.isActive ? 1 : 0,
        updatedAt: a.updatedAt,
      },
    );
  }

  async list(): Promise<AdminUser[]> {
    const rows = await this.db.query<AdminRow>(
      'SELECT * FROM admin_users ORDER BY role ASC, created_at ASC',
    );
    return rows.map(mapAdmin);
  }

  async findByUsername(username: string): Promise<AdminUser | null> {
    const row = await this.db.queryOne<AdminRow>(
      'SELECT * FROM admin_users WHERE lower(username::text) = lower(?)',
      [username],
    );
    return row ? mapAdmin(row) : null;
  }

  async findById(id: string): Promise<AdminUser | null> {
    const row = await this.db.queryOne<AdminRow>('SELECT * FROM admin_users WHERE id = ?', [id]);
    return row ? mapAdmin(row) : null;
  }

  async deleteById(id: string): Promise<void> {
    await this.db.execute('DELETE FROM admin_users WHERE id = ?', [id]);
  }

  async findFirst(): Promise<AdminUser | null> {
    const row = await this.db.queryOne<AdminRow>(
      'SELECT * FROM admin_users ORDER BY created_at LIMIT 1',
    );
    return row ? mapAdmin(row) : null;
  }

  async updatePassword(id: string, passwordHash: string, updatedAt: string): Promise<void> {
    await this.db.execute(
      'UPDATE admin_users SET password_hash = ?, updated_at = ? WHERE id = ?',
      [passwordHash, updatedAt, id],
    );
  }

  async touchLogin(id: string, at: string): Promise<void> {
    await this.db.execute('UPDATE admin_users SET last_login_at = ?, updated_at = ? WHERE id = ?', [
      at,
      at,
      id,
    ]);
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
  constructor(private readonly db: AsyncDb) {}

  async insert(s: Session): Promise<void> {
    await this.db.execute(
      `INSERT INTO sessions (id, admin_id, csrf_token, expires_at, ip_address, user_agent, created_at, last_seen_at)
       VALUES (@id, @adminId, @csrfToken, @expiresAt, @ipAddress, @userAgent, @createdAt, @lastSeenAt)`,
      { ...s },
    );
  }

  async findById(id: string): Promise<Session | null> {
    const row = await this.db.queryOne<SessionRow>('SELECT * FROM sessions WHERE id = ?', [id]);
    return row ? mapSession(row) : null;
  }

  async findWithAdminById(id: string): Promise<{ session: Session; admin: AdminUser } | null> {
    const row = await this.db.queryOne<
      SessionRow & {
        a_id: string;
        a_username: string;
        a_password_hash: string;
        a_full_name: string;
        a_role: AdminRole;
        a_department: string | null;
        a_is_active: number;
        a_last_login_at: string | null;
        a_created_at: string;
        a_updated_at: string;
      }
    >(
      `SELECT s.*,
              a.id AS a_id,
              a.username AS a_username,
              a.password_hash AS a_password_hash,
              a.full_name AS a_full_name,
              a.role AS a_role,
              a.department AS a_department,
              a.is_active AS a_is_active,
              a.last_login_at AS a_last_login_at,
              a.created_at AS a_created_at,
              a.updated_at AS a_updated_at
       FROM sessions s
       JOIN admin_users a ON a.id = s.admin_id
       WHERE s.id = ?`,
      [id],
    );
    if (!row) return null;
    return {
      session: mapSession(row),
      admin: mapAdmin({
        id: row.a_id,
        username: row.a_username,
        password_hash: row.a_password_hash,
        full_name: row.a_full_name,
        role: row.a_role,
        department: row.a_department,
        is_active: row.a_is_active,
        last_login_at: row.a_last_login_at,
        created_at: row.a_created_at,
        updated_at: row.a_updated_at,
      }),
    };
  }

  async touch(id: string, at: string): Promise<void> {
    await this.db.execute('UPDATE sessions SET last_seen_at = ? WHERE id = ?', [at, id]);
  }

  async delete(id: string): Promise<void> {
    await this.db.execute('DELETE FROM sessions WHERE id = ?', [id]);
  }

  async deleteForAdmin(adminId: string): Promise<void> {
    await this.db.execute('DELETE FROM sessions WHERE admin_id = ?', [adminId]);
  }

  async deleteExpired(nowIso: string): Promise<number> {
    const res = await this.db.execute('DELETE FROM sessions WHERE expires_at <= ?', [nowIso]);
    return res.rowCount;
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
  constructor(private readonly db: AsyncDb) {}

  async insert(a: AuditLog): Promise<void> {
    await this.db.execute(
      `INSERT INTO audit_logs (id, actor_type, admin_id, action, target_type, target_id, details, ip_address, created_at)
       VALUES (@id, @actorType, @adminId, @action, @targetType, @targetId, @details, @ipAddress, @createdAt)`,
      {
        ...a,
        details: a.details === undefined || a.details === null ? null : JSON.stringify(a.details),
      },
    );
  }

  async list(filter: { action?: string; targetId?: string; limit: number }): Promise<AuditLog[]> {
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
    const rows = await this.db.query<AuditRow>(
      `SELECT * FROM audit_logs ${whereSql} ORDER BY created_at DESC, id DESC LIMIT @limit`,
      params,
    );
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
