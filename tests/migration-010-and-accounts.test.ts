import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../src/database/connection.js';
import { MIGRATIONS, runMigrations } from '../src/database/migrations/index.js';
import { WorkScheduleRepository } from '../src/repositories/work-schedule.repository.js';
import { resetAdminAccounts } from '../src/scripts/reset-admin-accounts.js';
import { verifyPassword } from '../src/security/password.js';
import { createTestContext, type TestContext } from './helpers.js';

describe('Task 08.1 – Migration 010, Account Reset & WorkScheduleRepository', () => {
  let ctx: TestContext | null = null;

  afterEach(() => {
    ctx?.cleanup();
    ctx = null;
  });

  it('upgrades DB from migration 009 -> 010 preserving data, zalo_bot_id, self-cancel trigger, and 10 leave types', () => {
    const db = openDatabase(':memory:');
    try {
      const preMigrations = MIGRATIONS.filter((m) => m.version <= 9);
      const preRes = runMigrations(db, preMigrations);
      expect(preRes.currentVersion).toBe(9);

      // Seed employee, admin, balance, bot, and approved ANNUAL request before migration 010
      db.prepare(
        `INSERT INTO admin_users (id, username, password_hash, full_name, role, department, is_active, created_at, updated_at)
         VALUES ('adm-1', 'hcns_admin', '$argon2id$v=19$m=19456,t=2,p=1$abc$def', 'Admin', 'SUPER_ADMIN', NULL, 1, '2026-01-01', '2026-01-01')`,
      ).run();
      db.prepare(
        `INSERT INTO employees (id, employee_code, full_name, department, position, is_active, created_at, updated_at)
         VALUES ('emp-1', '2003', 'Nguyễn Thị Kim Ngân', 'BD', 'AD', 1, '2026-01-01', '2026-01-01')`,
      ).run();
      db.prepare(
        `INSERT INTO leave_balances (id, employee_id, year, annual_limit_units, monthly_limit_units, created_at, updated_at)
         VALUES ('bal-1', 'emp-1', 2026, 30, 4, '2026-01-01', '2026-01-01')`,
      ).run();
      db.prepare(
        `INSERT INTO zalo_bots (id, code, name, department, mode, is_active, is_default, bot_token_enc, auto_register_groups, restrict_to_department, sender_title, footer_text, created_at, updated_at)
         VALUES ('bot-bd', 'bd', 'Bot BD', 'BD', 'disabled', 1, 1, 'enc:v1:a:b:c', 1, 1, 'BP BD', 'Footer', '2026-01-01', '2026-01-01')`,
      ).run();
      db.prepare(
        `INSERT INTO leave_requests (
           id, employee_id, zalo_bot_id, source, leave_type, session, start_date, end_date,
           day_count, duration_units, reason, status, decided_by, decided_at, created_at, updated_at
         ) VALUES (
           'lr-old', 'emp-1', 'bot-bd', 'ZALO', 'ANNUAL', 'FULL_DAY', '2026-11-23', '2026-11-23',
           1, 2, 'Phép cũ', 'APPROVED', 'adm-1', '2026-11-20T00:00:00Z', '2026-11-20T00:00:00Z', '2026-11-20T00:00:00Z'
         )`,
      ).run();

      // Run remaining migrations (010+)
      const res = runMigrations(db);
      expect(res.applied).toContain(10);
      expect(res.currentVersion).toBe(MIGRATIONS[MIGRATIONS.length - 1]!.version);

      // Existing row + zalo_bot_id preserved
      const oldReq = db.prepare('SELECT leave_type, zalo_bot_id, status FROM leave_requests WHERE id = ?').get('lr-old') as {
        leave_type: string;
        zalo_bot_id: string | null;
        status: string;
      };
      expect(oldReq).toEqual({ leave_type: 'ANNUAL', zalo_bot_id: 'bot-bd', status: 'APPROVED' });

      // Migration 007 self-cancel exception must still work after rebuild
      expect(() =>
        db
          .prepare(
            `UPDATE leave_requests
             SET status = 'REJECTED', rejection_reason = 'Nhân viên tự hủy đơn qua Zalo', decided_at = '2026-11-21T00:00:00Z', updated_at = '2026-11-21T00:00:00Z'
             WHERE id = 'lr-old'`,
          )
          .run(),
      ).not.toThrow();

      // New leave types are accepted by CHECK constraint
      for (const lt of ['HOLIDAY_COMP', 'WEEKLY_COMP', 'INSURANCE', 'MATERNITY', 'BUSINESS_TRIP', 'HOLIDAY']) {
        db.prepare(
          `INSERT INTO leave_requests (
             id, employee_id, source, leave_type, session, start_date, end_date,
             day_count, duration_units, reason, status, created_at, updated_at
           ) VALUES (?, 'emp-1', 'ADMIN', ?, 'FULL_DAY', '2026-11-24', '2026-11-24', 1, 2, 'Test', 'PENDING', '2026-11-20', '2026-11-20')`,
        ).run(`lr-${lt}`, lt);
      }

      // Invalid leave type is rejected
      expect(() =>
        db
          .prepare(
            `INSERT INTO leave_requests (
               id, employee_id, source, leave_type, session, start_date, end_date,
               day_count, duration_units, reason, status, created_at, updated_at
             ) VALUES ('lr-bad', 'emp-1', 'ADMIN', 'INVALID_TYPE', 'FULL_DAY', '2026-11-24', '2026-11-24', 1, 2, 'Test', 'PENDING', '2026-11-20', '2026-11-20')`,
          )
          .run(),
      ).toThrow(/CHECK constraint failed/i);
    } finally {
      db.close();
    }
  });

  it('resetAdminAccounts removes hcns_admin and hcns safely transferring FKs, creates admin, and renames baotribaoduong to baoduong', async () => {
    ctx = await createTestContext();
    const { db, services } = ctx.container;

    // Create a department manager `baotribaoduong` for BD and legacy `hcns` manager
    await services.adminUsers.create(
      {
        username: 'baotribaoduong',
        password: 'StrongPassword123',
        fullName: 'Kim Ngân',
        role: 'DEPARTMENT_MANAGER',
        department: 'BD',
      },
      ctx.adminActor,
    );
    await services.adminUsers.create(
      {
        username: 'hcns',
        password: 'StrongPassword123',
        fullName: 'HCNS cũ',
        role: 'DEPARTMENT_MANAGER',
        department: 'HCNS',
      },
      ctx.adminActor,
    );

    // Create an employee, balance (referencing hcns_admin as created_by), and approved request (decided_by = hcns_admin)
    services.employees.create(
      {
        employeeCode: 'NV01',
        fullName: 'Nhân viên 01',
        department: 'BD',
        leaveBalance: { year: 2026, annualLimitDays: 15, monthlyLimitDays: 2, openingBalanceDays: 15 },
      },
      ctx.adminActor,
    );
    const created = await services.leaveRequests.create(
      {
        employeeCode: 'NV01',
        leaveType: 'ANNUAL',
        session: 'FULL_DAY',
        startDate: '2026-11-25',
        reason: 'Việc riêng',
      },
      ctx.adminActor,
    );
    await services.approvals.approve(created.request.id, ctx.adminActor);

    const legacyBefore = (await ctx.container.repositories.admins.findByUsername('hcns_admin'))!;
    expect(legacyBefore).not.toBeNull();

    const result = await resetAdminAccounts(db);
    expect(result.removedLegacyHcnsAdmin).toBe(true);

    expect(await ctx.container.repositories.admins.findByUsername('hcns_admin')).toBeNull();
    expect(await ctx.container.repositories.admins.findByUsername('hcns')).toBeNull();
    expect(await ctx.container.repositories.admins.findByUsername('baotribaoduong')).toBeNull();

    const admin = (await ctx.container.repositories.admins.findByUsername('admin'))!;
    expect(admin).not.toBeNull();
    expect(admin.role).toBe('SUPER_ADMIN');
    expect(admin.department).toBeNull();
    expect(await verifyPassword(admin.passwordHash, 'Password123456')).toBe(true);

    const bdMgr = (await ctx.container.repositories.admins.findByUsername('baoduong'))!;
    expect(bdMgr).not.toBeNull();
    expect(bdMgr.id).toBe(result.baoduongId);
    expect(bdMgr.role).toBe('DEPARTMENT_MANAGER');
    expect(bdMgr.department).toBe('BD');
    expect(await verifyPassword(bdMgr.passwordHash, 'Password123456')).toBe(true);

    // Verify FK references transferred to new `admin`
    const reqAfter = (await ctx.container.repositories.leaveRequests.findById(created.request.id))!;
    expect(reqAfter.decidedBy).toBe(admin.id);
  });

  it('WorkScheduleRepository stores and queries templates and weekly copies by department', async () => {
    ctx = await createTestContext();
    const repo = new WorkScheduleRepository(ctx.container.db);
    const admin = (await ctx.container.repositories.admins.findFirst())!;

    await repo.insertTemplate({
      id: 'tpl-1',
      department: 'BD',
      name: 'Lịch mẫu BD',
      originalFileName: 'Book1.xlsx',
      sheetName: 'Tuần 47 (2)',
      filePath: './data/schedules/templates/BD/tpl-1.xlsx',
      parsedGridJson: '{}',
      isActive: true,
      uploadedBy: admin.id,
      createdAt: '2026-11-20T00:00:00Z',
      updatedAt: '2026-11-20T00:00:00Z',
    });

    const active = await repo.findActiveTemplateByDepartment(' bd ');
    expect(active?.id).toBe('tpl-1');

    await repo.upsertWeek({
      id: 'wk-1',
      templateId: 'tpl-1',
      department: 'BD',
      weekKey: '2026-W47',
      weekStart: '2026-11-16',
      weekEnd: '2026-11-22',
      copyFilePath: './data/schedules/copies/BD_2026-W47.xlsx',
      lastSyncedAt: '2026-11-20T01:00:00Z',
      createdAt: '2026-11-20T01:00:00Z',
      updatedAt: '2026-11-20T01:00:00Z',
    });

    expect((await repo.findWeek('BD', '2026-W47'))?.copyFilePath).toBe('./data/schedules/copies/BD_2026-W47.xlsx');
    expect(await repo.listWeeksByDepartment('BD')).toHaveLength(1);

    await repo.deactivateByDepartment('BD', '2026-11-21T00:00:00Z');
    expect(await repo.findActiveTemplateByDepartment('BD')).toBeNull();
  });
});
