import type { Db } from '../database/connection.js';
import type { Employee } from '../domain/entities.js';

interface EmployeeRow {
  id: string;
  employee_code: string;
  full_name: string;
  department: string | null;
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
    phone: row.phone,
    zaloUserId: row.zalo_user_id,
    isActive: row.is_active === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export interface EmployeeSearch {
  search?: string;
  isActive?: boolean;
  limit: number;
  offset: number;
}

export class EmployeeRepository {
  constructor(private readonly db: Db) {}

  insert(e: Employee): void {
    this.db
      .prepare(
        `INSERT INTO employees (id, employee_code, full_name, department, phone, zalo_user_id, is_active, created_at, updated_at)
         VALUES (@id, @employeeCode, @fullName, @department, @phone, @zaloUserId, @isActive, @createdAt, @updatedAt)`,
      )
      .run({ ...e, isActive: e.isActive ? 1 : 0 });
  }

  update(e: Employee): void {
    this.db
      .prepare(
        `UPDATE employees SET employee_code = @employeeCode, full_name = @fullName, department = @department, phone = @phone,
           zalo_user_id = @zaloUserId, is_active = @isActive, updated_at = @updatedAt
         WHERE id = @id`,
      )
      .run({ ...e, isActive: e.isActive ? 1 : 0 });
  }

  findById(id: string): Employee | null {
    const row = this.db.prepare('SELECT * FROM employees WHERE id = ?').get(id) as EmployeeRow | undefined;
    return row ? map(row) : null;
  }

  findByCode(code: string): Employee | null {
    const row = this.db
      .prepare('SELECT * FROM employees WHERE employee_code = ? COLLATE NOCASE')
      .get(code) as EmployeeRow | undefined;
    return row ? map(row) : null;
  }

  findByZaloUserId(zaloUserId: string): Employee | null {
    const row = this.db.prepare('SELECT * FROM employees WHERE zalo_user_id = ?').get(zaloUserId) as
      | EmployeeRow
      | undefined;
    return row ? map(row) : null;
  }

  search(q: EmployeeSearch): { items: Employee[]; total: number } {
    const where: string[] = [];
    const params: Record<string, unknown> = { limit: q.limit, offset: q.offset };
    if (q.search) {
      where.push(
        `(employee_code LIKE @like ESCAPE '\\' OR full_name LIKE @like ESCAPE '\\' OR department LIKE @like ESCAPE '\\' OR phone LIKE @like ESCAPE '\\' OR zalo_user_id LIKE @like ESCAPE '\\')`,
      );
      params.like = `%${q.search.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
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
}
