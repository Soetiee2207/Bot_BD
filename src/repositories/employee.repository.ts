import type { AsyncDb } from '../database/async-db.js';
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
  include_in_lunch?: number;
  include_in_dinner?: number;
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
    includeInLunch: row.include_in_lunch === undefined ? true : Number(row.include_in_lunch) === 1,
    includeInDinner: row.include_in_dinner === undefined ? true : Number(row.include_in_dinner) === 1,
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
  constructor(private readonly db: AsyncDb) {}

  async insert(e: Employee): Promise<void> {
    await this.db.execute(
      `INSERT INTO employees (id, employee_code, full_name, department, position, team_name, can_register_zalo, phone, zalo_user_id, is_active, include_in_lunch, include_in_dinner, created_at, updated_at)
       VALUES (@id, @employeeCode, @fullName, @department, @position, @teamName, @canRegisterZalo, @phone, @zaloUserId, @isActive, @includeInLunch, @includeInDinner, @createdAt, @updatedAt)`,
      {
        ...e,
        position: e.position ?? null,
        teamName: e.teamName ?? null,
        canRegisterZalo: e.canRegisterZalo ? 1 : 0,
        isActive: e.isActive ? 1 : 0,
        includeInLunch: e.includeInLunch === false ? 0 : 1,
        includeInDinner: e.includeInDinner === false ? 0 : 1,
      },
    );
  }

  async update(e: Employee): Promise<void> {
    await this.db.execute(
      `UPDATE employees SET employee_code = @employeeCode, full_name = @fullName, department = @department, position = @position,
         team_name = @teamName, can_register_zalo = @canRegisterZalo, phone = @phone,
         zalo_user_id = @zaloUserId, is_active = @isActive,
         include_in_lunch = @includeInLunch, include_in_dinner = @includeInDinner,
         updated_at = @updatedAt
       WHERE id = @id`,
      {
        ...e,
        position: e.position ?? null,
        teamName: e.teamName ?? null,
        canRegisterZalo: e.canRegisterZalo ? 1 : 0,
        isActive: e.isActive ? 1 : 0,
        includeInLunch: e.includeInLunch === false ? 0 : 1,
        includeInDinner: e.includeInDinner === false ? 0 : 1,
      },
    );
  }

  async findById(id: string): Promise<Employee | null> {
    const row = await this.db.queryOne<EmployeeRow>(
      'SELECT * FROM employees WHERE id = ? AND is_deleted = 0',
      [id],
    );
    return row ? map(row) : null;
  }

  /** Batch fetch active/non-deleted employees by IDs in a single query (eliminates N+1). */
  async findByIds(ids: readonly string[]): Promise<Map<string, Employee>> {
    const result = new Map<string, Employee>();
    const unique = Array.from(new Set(ids.filter(Boolean)));
    if (unique.length === 0) return result;
    const placeholders = unique.map(() => '?').join(', ');
    const rows = await this.db.query<EmployeeRow>(
      `SELECT * FROM employees WHERE id IN (${placeholders}) AND is_deleted = 0`,
      unique,
    );
    for (const r of rows) {
      const emp = map(r);
      result.set(emp.id, emp);
    }
    return result;
  }

  async softDelete(id: string, deletedCode: string, updatedAt: string): Promise<void> {
    await this.db.execute('DELETE FROM employee_zalo_links WHERE employee_id = ?', [id]);
    await this.db.execute(
      `UPDATE employees
       SET is_deleted = 1,
           is_active = 0,
           zalo_user_id = NULL,
           can_register_zalo = 0,
           employee_code = @deletedCode,
           updated_at = @updatedAt
       WHERE id = @id`,
      { id, deletedCode, updatedAt },
    );
  }

  async findByCode(code: string): Promise<Employee | null> {
    const row = await this.db.queryOne<EmployeeRow>(
      'SELECT * FROM employees WHERE lower(employee_code::text) = lower(?) AND is_deleted = 0',
      [code],
    );
    return row ? map(row) : null;
  }

  async findByZaloUserId(zaloUserId: string, botId?: string | null): Promise<Employee | null> {
    const botKey = botId ?? '__default__';
    const byBotLink = await this.db.queryOne<EmployeeRow>(
      `SELECT e.*
       FROM employee_zalo_links l
       JOIN employees e ON e.id = l.employee_id
       WHERE l.bot_key = ? AND l.zalo_user_id = ? AND e.is_deleted = 0
       LIMIT 1`,
      [botKey, zaloUserId],
    );
    if (byBotLink) return map(byBotLink);

    const legacyRow = await this.db.queryOne<EmployeeRow>(
      'SELECT * FROM employees WHERE zalo_user_id = ? AND is_deleted = 0 LIMIT 1',
      [zaloUserId],
    );
    if (legacyRow) return map(legacyRow);

    if (!botId) {
      const anyBotLink = await this.db.queryOne<EmployeeRow>(
        `SELECT e.*
         FROM employee_zalo_links l
         JOIN employees e ON e.id = l.employee_id
         WHERE l.zalo_user_id = ? AND e.is_deleted = 0
         LIMIT 1`,
        [zaloUserId],
      );
      if (anyBotLink) return map(anyBotLink);
    }

    return null;
  }

  async findDefaultBotId(): Promise<string | null> {
    const row = await this.db.queryOne<{ id: string }>(
      'SELECT id FROM zalo_bots WHERE is_default = 1 LIMIT 1',
    );
    return row?.id ?? null;
  }

  async findZaloLinkByEmployeeAndBot(
    employeeId: string,
    botId?: string | null,
    isDefaultBot = true,
  ): Promise<string | null> {
    const botKey = botId ?? '__default__';
    const direct = await this.db.queryOne<{ zalo_user_id: string }>(
      'SELECT zalo_user_id FROM employee_zalo_links WHERE employee_id = ? AND bot_key = ?',
      [employeeId, botKey],
    );
    if (direct) return direct.zalo_user_id;

    if (botId && isDefaultBot) {
      const legacyDefault = await this.db.queryOne<{ zalo_user_id: string }>(
        'SELECT zalo_user_id FROM employee_zalo_links WHERE employee_id = ? AND bot_key = ?',
        [employeeId, '__default__'],
      );
      if (legacyDefault) return legacyDefault.zalo_user_id;
    }

    if (!botId || isDefaultBot) {
      const emp = await this.findById(employeeId);
      return emp?.zaloUserId ?? null;
    }
    return null;
  }

  async findOwnerByBotZaloUserId(
    zaloUserId: string,
    botId?: string | null,
    isDefaultBot = true,
  ): Promise<Employee | null> {
    const botKey = botId ?? '__default__';
    const row = await this.db.queryOne<EmployeeRow>(
      `SELECT e.*
       FROM employee_zalo_links l
       JOIN employees e ON e.id = l.employee_id
       WHERE l.bot_key = ? AND l.zalo_user_id = ? AND e.is_deleted = 0
       LIMIT 1`,
      [botKey, zaloUserId],
    );
    if (row) return map(row);

    if (botId && isDefaultBot) {
      const legacyDefault = await this.db.queryOne<EmployeeRow>(
        `SELECT e.*
         FROM employee_zalo_links l
         JOIN employees e ON e.id = l.employee_id
         WHERE l.bot_key = '__default__' AND l.zalo_user_id = ? AND e.is_deleted = 0
         LIMIT 1`,
        [zaloUserId],
      );
      if (legacyDefault) return map(legacyDefault);
    }

    if (!botId || isDefaultBot) {
      const empRow = await this.db.queryOne<EmployeeRow>(
        'SELECT * FROM employees WHERE zalo_user_id = ? AND is_deleted = 0 LIMIT 1',
        [zaloUserId],
      );
      if (empRow) return map(empRow);
    }

    return null;
  }

  async getZaloUserIdForBot(employeeId: string, botId?: string | null): Promise<string | null> {
    if (botId) {
      const direct = await this.db.queryOne<{ zalo_user_id: string }>(
        'SELECT zalo_user_id FROM employee_zalo_links WHERE employee_id = ? AND bot_key = ?',
        [employeeId, botId],
      );
      if (direct) return direct.zalo_user_id;
    }
    const emp = await this.findById(employeeId);
    return emp?.zaloUserId ?? null;
  }

  async upsertZaloBotLink(params: {
    id: string;
    employeeId: string;
    botId: string | null;
    zaloUserId: string;
    now: string;
  }): Promise<void> {
    const botKey = params.botId ?? '__default__';
    await this.db.execute(
      `INSERT INTO employee_zalo_links (id, employee_id, bot_id, bot_key, zalo_user_id, created_at, updated_at)
       VALUES (@id, @employeeId, @botId, @botKey, @zaloUserId, @now, @now)
       ON CONFLICT(employee_id, bot_key) DO UPDATE SET
         bot_id = EXCLUDED.bot_id,
         zalo_user_id = EXCLUDED.zalo_user_id,
         updated_at = EXCLUDED.updated_at`,
      {
        id: params.id,
        employeeId: params.employeeId,
        botId: params.botId,
        botKey,
        zaloUserId: params.zaloUserId,
        now: params.now,
      },
    );
  }

  async deleteZaloLinksByEmployee(employeeId: string): Promise<void> {
    await this.db.execute('DELETE FROM employee_zalo_links WHERE employee_id = ?', [employeeId]);
  }

  async listZaloLinksByEmployee(employeeId: string): Promise<
    Array<{
      botId: string | null;
      botCode: string | null;
      botName: string | null;
      zaloUserId: string;
      updatedAt: string;
    }>
  > {
    const rows = await this.db.query<{
      bot_id: string | null;
      zalo_user_id: string;
      updated_at: string;
      bot_code: string | null;
      bot_name: string | null;
    }>(
      `SELECT l.bot_id, l.zalo_user_id, l.updated_at, b.code AS bot_code, b.name AS bot_name
       FROM employee_zalo_links l
       LEFT JOIN zalo_bots b ON b.id = l.bot_id
       WHERE l.employee_id = ?
       ORDER BY CASE WHEN b.is_default = 1 THEN 0 ELSE 1 END, l.updated_at DESC`,
      [employeeId],
    );
    return rows.map((r) => ({
      botId: r.bot_id,
      botCode: r.bot_code,
      botName: r.bot_name,
      zaloUserId: r.zalo_user_id,
      updatedAt: r.updated_at,
    }));
  }

  async listAll(activeOnly = false): Promise<Employee[]> {
    const sql = activeOnly
      ? 'SELECT * FROM employees WHERE is_deleted = 0 AND is_active = 1 ORDER BY employee_code ASC'
      : 'SELECT * FROM employees WHERE is_deleted = 0 ORDER BY employee_code ASC';
    const rows = await this.db.query<EmployeeRow>(sql);
    return rows.map(map);
  }

  async listAllByDepartmentIncludingDeleted(
    department: string,
  ): Promise<Array<Employee & { isDeleted: boolean; originalEmployeeCode: string }>> {
    const normDept = department.trim().replace(/\s+/g, ' ').toLowerCase();
    const rows = await this.db.query<EmployeeRow & { is_deleted: number }>(
      `SELECT *, is_deleted
       FROM employees
       WHERE lower(trim(COALESCE(department, ''))) = ?
       ORDER BY is_deleted ASC, is_active DESC, employee_code ASC`,
      [normDept],
    );
    return rows.map((row) => ({
      ...map(row),
      isDeleted: row.is_deleted === 1,
      originalEmployeeCode: row.employee_code.replace(/__del_[A-Za-z0-9-]+$/i, ''),
    }));
  }

  async search(q: EmployeeSearch): Promise<{ items: Employee[]; total: number }> {
    const where: string[] = ['is_deleted = 0'];
    const params: Record<string, unknown> = { limit: q.limit, offset: q.offset };
    if (q.search) {
      where.push(
        `(employee_code::text ILIKE @like ESCAPE '\\' OR full_name ILIKE @like ESCAPE '\\' OR department ILIKE @like ESCAPE '\\' OR position ILIKE @like ESCAPE '\\' OR team_name ILIKE @like ESCAPE '\\' OR phone ILIKE @like ESCAPE '\\' OR zalo_user_id ILIKE @like ESCAPE '\\')`,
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
    const countRow = await this.db.queryOne<{ c: string }>(
      `SELECT COUNT(*)::text AS c FROM employees ${whereSql}`,
      params,
    );
    const total = Number(countRow?.c ?? 0);
    const rows = await this.db.query<EmployeeRow>(
      `SELECT * FROM employees ${whereSql} ORDER BY employee_code LIMIT @limit OFFSET @offset`,
      params,
    );
    return { items: rows.map(map), total };
  }

  async listDepartments(): Promise<string[]> {
    const rows = await this.db.query<{ dept: string }>(
      `SELECT DISTINCT trim(department) AS dept, lower(trim(department)) AS sort_key
       FROM employees
       WHERE is_deleted = 0 AND department IS NOT NULL AND length(trim(department)) > 0
       ORDER BY sort_key ASC`,
    );
    return rows.map((r) => r.dept);
  }

  async listPositions(department?: string): Promise<string[]> {
    const rows =
      department && department.trim().length > 0
        ? await this.db.query<{ pos: string }>(
            `SELECT DISTINCT trim(position) AS pos, lower(trim(position)) AS sort_key
             FROM employees
             WHERE is_deleted = 0 AND position IS NOT NULL AND length(trim(position)) > 0
               AND lower(trim(COALESCE(department, ''))) = lower(trim(?))
             ORDER BY sort_key ASC`,
            [department],
          )
        : await this.db.query<{ pos: string }>(
            `SELECT DISTINCT trim(position) AS pos, lower(trim(position)) AS sort_key
             FROM employees
             WHERE is_deleted = 0 AND position IS NOT NULL AND length(trim(position)) > 0
             ORDER BY sort_key ASC`,
          );
    return rows.map((r) => r.pos);
  }

  async updatePositionById(id: string, position: string | null, updatedAt: string): Promise<void> {
    await this.db.execute('UPDATE employees SET position = ?, updated_at = ? WHERE id = ?', [
      position,
      updatedAt,
      id,
    ]);
  }
}
