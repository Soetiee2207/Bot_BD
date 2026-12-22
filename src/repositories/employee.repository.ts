import type { Db } from '../database/connection.js';
import type { Employee } from '../domain/entities.js';

interface EmployeeRow {
  id: string;
  employee_code: string;
  full_name: string;
  department: string | null;
  position: string | null;
  team_name: string | null;
  can_register_zalo: number;
  phone: string | null;
  zalo_user_id: string | null;
  is_active: number;
  created_at: string;
  updated_at: string;
}

function map(row: EmployeeRow): Employee {
  return {
    id: row.id,
    employeeCode: row.employee_code,
    fullName: row.full_name,
    department: row.department,
    position: row.position ?? null,
    teamName: row.team_name ?? null,
    canRegisterZalo: row.can_register_zalo === 1,
    phone: row.phone,
    zaloUserId: row.zalo_user_id,
    isActive: row.is_active === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export interface EmployeeSearch {
  search?: string;
  department?: string;
  position?: string;
  teamName?: string;
  canRegisterZalo?: boolean;
  isActive?: boolean;
  limit: number;
  offset: number;
}

export class EmployeeRepository {
  constructor(private readonly db: Db) {}

  insert(e: Employee): void {
    this.db
      .prepare(
        `INSERT INTO employees (id, employee_code, full_name, department, position, team_name, can_register_zalo, phone, zalo_user_id, is_active, created_at, updated_at)
         VALUES (@id, @employeeCode, @fullName, @department, @position, @teamName, @canRegisterZalo, @phone, @zaloUserId, @isActive, @createdAt, @updatedAt)`,
      )
      .run({
        ...e,
        position: e.position ?? null,
        teamName: e.teamName ?? null,
        canRegisterZalo: e.canRegisterZalo ? 1 : 0,
        isActive: e.isActive ? 1 : 0,
      });
  }

  update(e: Employee): void {
    this.db
      .prepare(
        `UPDATE employees SET employee_code = @employeeCode, full_name = @fullName, department = @department, position = @position,
           team_name = @teamName, can_register_zalo = @canRegisterZalo, phone = @phone,
           zalo_user_id = @zaloUserId, is_active = @isActive, updated_at = @updatedAt
         WHERE id = @id`,
      )
      .run({
        ...e,
        position: e.position ?? null,
        teamName: e.teamName ?? null,
        canRegisterZalo: e.canRegisterZalo ? 1 : 0,
        isActive: e.isActive ? 1 : 0,
      });
  }

  findById(id: string): Employee | null {
    const row = this.db
      .prepare('SELECT * FROM employees WHERE id = ? AND is_deleted = 0')
      .get(id) as EmployeeRow | undefined;
    return row ? map(row) : null;
  }

  softDelete(id: string, deletedCode: string, updatedAt: string): void {
    this.db.prepare('DELETE FROM employee_zalo_links WHERE employee_id = ?').run(id);
    this.db
      .prepare(
        `UPDATE employees
         SET is_deleted = 1,
             is_active = 0,
             zalo_user_id = NULL,
             can_register_zalo = 0,
             employee_code = @deletedCode,
             updated_at = @updatedAt
         WHERE id = @id`,
      )
      .run({ id, deletedCode, updatedAt });
  }

  findByCode(code: string): Employee | null {
    const row = this.db
      .prepare('SELECT * FROM employees WHERE employee_code = ? COLLATE NOCASE AND is_deleted = 0')
      .get(code) as EmployeeRow | undefined;
    return row ? map(row) : null;
  }

  findByZaloUserId(zaloUserId: string, botId?: string | null): Employee | null {
    const botKey = botId ?? '__default__';
    const byBotLink = this.db
      .prepare(
        `SELECT e.*
         FROM employee_zalo_links l
         JOIN employees e ON e.id = l.employee_id
         WHERE l.bot_key = ? AND l.zalo_user_id = ? AND e.is_deleted = 0
         LIMIT 1`,
      )
      .get(botKey, zaloUserId) as EmployeeRow | undefined;
    if (byBotLink) return map(byBotLink);

    // Fallback for legacy single-bot / manually pasted employees.zalo_user_id (or default link)
    const legacyRow = this.db
      .prepare('SELECT * FROM employees WHERE zalo_user_id = ? AND is_deleted = 0 LIMIT 1')
      .get(zaloUserId) as EmployeeRow | undefined;
    if (legacyRow) return map(legacyRow);

    if (!botId) {
      const anyBotLink = this.db
        .prepare(
          `SELECT e.*
           FROM employee_zalo_links l
           JOIN employees e ON e.id = l.employee_id
           WHERE l.zalo_user_id = ? AND e.is_deleted = 0
           LIMIT 1`,
        )
        .get(zaloUserId) as EmployeeRow | undefined;
      if (anyBotLink) return map(anyBotLink);
    }

    return null;
  }

  findDefaultBotId(): string | null {
    const row = this.db
      .prepare('SELECT id FROM zalo_bots WHERE is_default = 1 LIMIT 1')
      .get() as { id: string } | undefined;
    return row?.id ?? null;
  }

  findZaloLinkByEmployeeAndBot(
    employeeId: string,
    botId?: string | null,
    isDefaultBot = true,
  ): string | null {
    const botKey = botId ?? '__default__';
    const direct = this.db
      .prepare('SELECT zalo_user_id FROM employee_zalo_links WHERE employee_id = ? AND bot_key = ?')
      .get(employeeId, botKey) as { zalo_user_id: string } | undefined;
    if (direct) return direct.zalo_user_id;

    if (botId && isDefaultBot) {
      const legacyDefault = this.db
        .prepare('SELECT zalo_user_id FROM employee_zalo_links WHERE employee_id = ? AND bot_key = ?')
        .get(employeeId, '__default__') as { zalo_user_id: string } | undefined;
      if (legacyDefault) return legacyDefault.zalo_user_id;
    }

    if (!botId || isDefaultBot) {
      const emp = this.findById(employeeId);
      return emp?.zaloUserId ?? null;
    }
    return null;
  }

  findOwnerByBotZaloUserId(
    zaloUserId: string,
    botId?: string | null,
    isDefaultBot = true,
  ): Employee | null {
    const botKey = botId ?? '__default__';
    const row = this.db
      .prepare(
        `SELECT e.*
         FROM employee_zalo_links l
         JOIN employees e ON e.id = l.employee_id
         WHERE l.bot_key = ? AND l.zalo_user_id = ? AND e.is_deleted = 0
         LIMIT 1`,
      )
      .get(botKey, zaloUserId) as EmployeeRow | undefined;
    if (row) return map(row);

    if (botId && isDefaultBot) {
      const legacyDefault = this.db
        .prepare(
          `SELECT e.*
           FROM employee_zalo_links l
           JOIN employees e ON e.id = l.employee_id
           WHERE l.bot_key = '__default__' AND l.zalo_user_id = ? AND e.is_deleted = 0
           LIMIT 1`,
        )
        .get(zaloUserId) as EmployeeRow | undefined;
      if (legacyDefault) return map(legacyDefault);
    }

    if (!botId || isDefaultBot) {
      const empRow = this.db
        .prepare('SELECT * FROM employees WHERE zalo_user_id = ? AND is_deleted = 0 LIMIT 1')
        .get(zaloUserId) as EmployeeRow | undefined;
      if (empRow) return map(empRow);
    }

    return null;
  }

  getZaloUserIdForBot(employeeId: string, botId?: string | null): string | null {
    if (botId) {
      const direct = this.db
        .prepare('SELECT zalo_user_id FROM employee_zalo_links WHERE employee_id = ? AND bot_key = ?')
        .get(employeeId, botId) as { zalo_user_id: string } | undefined;
      if (direct) return direct.zalo_user_id;
    }
    const emp = this.findById(employeeId);
    return emp?.zaloUserId ?? null;
  }

  upsertZaloBotLink(params: {
    id: string;
    employeeId: string;
    botId: string | null;
    zaloUserId: string;
    now: string;
  }): void {
    const botKey = params.botId ?? '__default__';
    this.db
      .prepare(
        `INSERT INTO employee_zalo_links (id, employee_id, bot_id, bot_key, zalo_user_id, created_at, updated_at)
         VALUES (@id, @employeeId, @botId, @botKey, @zaloUserId, @now, @now)
         ON CONFLICT(employee_id, bot_key) DO UPDATE SET
           bot_id = excluded.bot_id,
           zalo_user_id = excluded.zalo_user_id,
           updated_at = excluded.updated_at`,
      )
      .run({
        id: params.id,
        employeeId: params.employeeId,
        botId: params.botId,
        botKey,
        zaloUserId: params.zaloUserId,
        now: params.now,
      });
  }

  deleteZaloLinksByEmployee(employeeId: string): void {
    this.db.prepare('DELETE FROM employee_zalo_links WHERE employee_id = ?').run(employeeId);
  }

  listZaloLinksByEmployee(employeeId: string): Array<{
    botId: string | null;
    botCode: string | null;
    botName: string | null;
    zaloUserId: string;
    updatedAt: string;
  }> {
    const rows = this.db
      .prepare(
        `SELECT l.bot_id, l.zalo_user_id, l.updated_at, b.code AS bot_code, b.name AS bot_name
         FROM employee_zalo_links l
         LEFT JOIN zalo_bots b ON b.id = l.bot_id
         WHERE l.employee_id = ?
         ORDER BY CASE WHEN b.is_default = 1 THEN 0 ELSE 1 END, l.updated_at DESC`,
      )
      .all(employeeId) as Array<{
      bot_id: string | null;
      zalo_user_id: string;
      updated_at: string;
      bot_code: string | null;
      bot_name: string | null;
    }>;
    return rows.map((r) => ({
      botId: r.bot_id,
      botCode: r.bot_code,
      botName: r.bot_name,
      zaloUserId: r.zalo_user_id,
      updatedAt: r.updated_at,
    }));
  }

  listAll(activeOnly = false): Employee[] {
    const sql = activeOnly
      ? 'SELECT * FROM employees WHERE is_deleted = 0 AND is_active = 1 ORDER BY employee_code ASC'
      : 'SELECT * FROM employees WHERE is_deleted = 0 ORDER BY employee_code ASC';
    const rows = this.db.prepare(sql).all() as EmployeeRow[];
    return rows.map(map);
  }

  listAllByDepartmentIncludingDeleted(
    department: string,
  ): Array<Employee & { isDeleted: boolean; originalEmployeeCode: string }> {
    const normDept = department.trim().replace(/\s+/g, ' ').toLowerCase();
    const rows = this.db
      .prepare(
        `SELECT *, is_deleted
         FROM employees
         WHERE lower(trim(COALESCE(department, ''))) = ?
         ORDER BY is_deleted ASC, is_active DESC, employee_code ASC`,
      )
      .all(normDept) as Array<EmployeeRow & { is_deleted: number }>;
    return rows.map((row) => ({
      ...map(row),
      isDeleted: row.is_deleted === 1,
      originalEmployeeCode: row.employee_code.replace(/__del_[A-Za-z0-9-]+$/i, ''),
    }));
  }

  search(q: EmployeeSearch): { items: Employee[]; total: number } {
    const where: string[] = ['is_deleted = 0'];
    const params: Record<string, unknown> = { limit: q.limit, offset: q.offset };
    if (q.search) {
      where.push(
        `(employee_code LIKE @like ESCAPE '\\' OR full_name LIKE @like ESCAPE '\\' OR department LIKE @like ESCAPE '\\' OR position LIKE @like ESCAPE '\\' OR team_name LIKE @like ESCAPE '\\' OR phone LIKE @like ESCAPE '\\' OR zalo_user_id LIKE @like ESCAPE '\\')`,
      );
      params.like = `%${q.search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    }
    if (q.department) {
      where.push("lower(trim(COALESCE(department, ''))) = @department");
      params.department = q.department.trim().replace(/\s+/g, ' ').toLowerCase();
    }
    if (q.position) {
      where.push("lower(trim(COALESCE(position, ''))) = @position");
      params.position = q.position.trim().replace(/\s+/g, ' ').toLowerCase();
    }
    if (q.teamName) {
      where.push("lower(trim(COALESCE(team_name, ''))) = @teamName");
      params.teamName = q.teamName.trim().replace(/\s+/g, ' ').toLowerCase();
    }
    if (q.canRegisterZalo !== undefined) {
      where.push('can_register_zalo = @canRegisterZalo');
      params.canRegisterZalo = q.canRegisterZalo ? 1 : 0;
    }
    if (q.isActive !== undefined) {
      where.push('is_active = @isActive');
      params.isActive = q.isActive ? 1 : 0;
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = (
      this.db.prepare(`SELECT COUNT(*) AS c FROM employees ${whereSql}`).get(params) as { c: number }
    ).c;
    const rows = this.db
      .prepare(`SELECT * FROM employees ${whereSql} ORDER BY employee_code LIMIT @limit OFFSET @offset`)
      .all(params) as EmployeeRow[];
    return { items: rows.map(map), total };
  }

  listDepartments(): string[] {
    const rows = this.db
      .prepare(
        `SELECT DISTINCT trim(department) AS dept
         FROM employees
         WHERE is_deleted = 0 AND department IS NOT NULL AND length(trim(department)) > 0
         ORDER BY dept COLLATE NOCASE ASC`,
      )
      .all() as Array<{ dept: string }>;
    return rows.map((r) => r.dept);
  }

  listPositions(department?: string): string[] {
    const rows =
      department && department.trim().length > 0
        ? (this.db
            .prepare(
              `SELECT DISTINCT trim(position) AS pos
               FROM employees
               WHERE is_deleted = 0 AND position IS NOT NULL AND length(trim(position)) > 0
                 AND lower(trim(COALESCE(department, ''))) = lower(trim(?))
               ORDER BY pos COLLATE NOCASE ASC`,
            )
            .all(department) as Array<{ pos: string }>)
        : (this.db
            .prepare(
              `SELECT DISTINCT trim(position) AS pos
               FROM employees
               WHERE is_deleted = 0 AND position IS NOT NULL AND length(trim(position)) > 0
               ORDER BY pos COLLATE NOCASE ASC`,
            )
            .all() as Array<{ pos: string }>);
    return rows.map((r) => r.pos);
  }

  updatePositionById(id: string, position: string | null, updatedAt: string): void {
    this.db
      .prepare('UPDATE employees SET position = ?, updated_at = ? WHERE id = ?')
      .run(position, updatedAt, id);
  }
}
