import { afterEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../src/database/connection.js';
import { MIGRATIONS, runMigrations } from '../src/database/migrations/index.js';
import { createTestContext, type TestContext } from './helpers.js';

describe('Task 03 – Test #13: Migrations, Foreign Keys & Database Integrity Constraints', () => {
  let ctx: TestContext | null = null;

  afterEach(() => {
    ctx?.cleanup();
    ctx = null;
  });

  it('runs migrations idempotently and tracks versions + checksums', () => {
    const db = openDatabase(':memory:');
    try {
      const expectedVersions = MIGRATIONS.map((m) => m.version);
      const latestVersion = expectedVersions[expectedVersions.length - 1]!;

      const first = runMigrations(db);
      expect(first.applied).toEqual(expectedVersions);
      expect(first.alreadyApplied).toEqual([]);
      expect(first.currentVersion).toBe(latestVersion);

      const second = runMigrations(db);
      expect(second.applied).toEqual([]);
      expect(second.alreadyApplied).toEqual(expectedVersions);
      expect(second.currentVersion).toBe(latestVersion);

      // Tampering with an already-applied migration SQL must be rejected
      const tampered = [{ ...MIGRATIONS[0]!, sql: `${MIGRATIONS[0]!.sql}\n-- modified` }];
      expect(() => runMigrations(db, tampered)).toThrow(/checksum mismatch/i);
    } finally {
      db.close();
    }
  });

  it('enforces foreign key constraints across employees, leave_balances, leave_requests, and leave_transactions', async () => {
    ctx = await createTestContext();
    const db = ctx.container.db.rawSqlite!;

    // 1. leave_balances referencing a non-existent employee must fail
    expect(() =>
      db
        .prepare(
          `INSERT INTO leave_balances (id, employee_id, year, annual_limit_units, monthly_limit_units, created_at, updated_at)
           VALUES ('b1', 'non_existent_emp', 2026, 24, 2, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')`,
        )
        .run(),
    ).toThrow(/FOREIGN KEY constraint failed/i);

    // 2. leave_requests referencing a non-existent employee must fail
    expect(() =>
      db
        .prepare(
          `INSERT INTO leave_requests (
             id, employee_id, zalo_group_id, source, source_message_id, raw_message, leave_type, session,
             start_date, end_date, day_count, duration_units, week_key, reason, status,
             decided_by, decided_at, rejection_reason, created_at, updated_at)
           VALUES (
             'r1', 'non_existent_emp', NULL, 'ADMIN', NULL, NULL, 'ANNUAL', 'FULL_DAY',
             '2026-11-20', '2026-11-20', 1, 2, NULL, 'Việc riêng', 'PENDING',
             NULL, NULL, NULL, '2026-11-18T00:00:00Z', '2026-11-18T00:00:00Z')`,
        )
        .run(),
    ).toThrow(/FOREIGN KEY constraint failed/i);

    // 3. Deleting an employee who already has leave_balances / leave_requests is restricted
    const emp = await ctx.container.services.employees.create(
      {
        employeeCode: 'NV100',
        fullName: 'Nguyễn Văn A',
        leaveBalance: { year: 2026, annualLimitDays: 12, monthlyLimitDays: 1, openingBalanceDays: 12 },
      },
      ctx.adminActor,
    );

    expect(() => db.prepare('DELETE FROM employees WHERE id = ?').run(emp.id)).toThrow(
      /FOREIGN KEY constraint failed|LEDGER_IS_APPEND_ONLY/i,
    );
  });

  it('enforces admin role-department constraints and append-only triggers on leave_transactions and audit_logs', async () => {
    ctx = await createTestContext();
    const db = ctx.container.db.rawSqlite!;

    // Migration 008 allows DEPARTMENT_MANAGER with a department, and blocks one without a department
    expect(() =>
      db
        .prepare(
          `INSERT INTO admin_users (id, username, password_hash, full_name, role, department, is_active, last_login_at, created_at, updated_at)
           VALUES ('a_bad', 'bad_mgr', '$argon2id$v=19$m=19456,t=2,p=1$abc$def', 'Bad Manager', 'DEPARTMENT_MANAGER', NULL, 1, NULL, '2026-01-01', '2026-01-01')`,
        )
        .run(),
    ).toThrow(/DEPARTMENT_REQUIRED_FOR_MANAGER/);

    expect(() =>
      db
        .prepare(
          `INSERT INTO admin_users (id, username, password_hash, full_name, role, department, is_active, last_login_at, created_at, updated_at)
           VALUES ('a2', 'it_manager', '$argon2id$v=19$m=19456,t=2,p=1$abc$def', 'IT Manager', 'DEPARTMENT_MANAGER', 'IT', 1, NULL, '2026-01-01', '2026-01-01')`,
        )
        .run(),
    ).not.toThrow();

    // Audit logs cannot be updated or deleted
    const logs = await ctx.container.services.audit.list({ limit: 1 });
    expect(logs.length).toBeGreaterThan(0);
    expect(() =>
      db.prepare('UPDATE audit_logs SET action = ? WHERE id = ?').run('TAMPERED', logs[0]!.id),
    ).toThrow(/AUDIT_LOG_IS_APPEND_ONLY/);
    expect(() => db.prepare('DELETE FROM audit_logs WHERE id = ?').run(logs[0]!.id)).toThrow(
      /AUDIT_LOG_IS_APPEND_ONLY/,
    );

    // Leave transactions cannot be updated or deleted, and running balance must match
    const emp = await ctx.container.services.employees.create(
      {
        employeeCode: 'NV101',
        fullName: 'Trần Thị B',
        leaveBalance: { year: 2026, annualLimitDays: 12, monthlyLimitDays: 1, openingBalanceDays: 10 },
      },
      ctx.adminActor,
    );
    const txs = await ctx.container.services.balances.listTransactions(emp.id, 2026);
    expect(txs).toHaveLength(1);

    expect(() =>
      db.prepare('UPDATE leave_transactions SET amount_units = 999 WHERE id = ?').run(txs[0]!.id),
    ).toThrow(/LEDGER_IS_APPEND_ONLY/);
    expect(() => db.prepare('DELETE FROM leave_transactions WHERE id = ?').run(txs[0]!.id)).toThrow(
      /LEDGER_IS_APPEND_ONLY/,
    );

    // Inserting a ledger entry whose balance_after_units does not match running sum must fail
    expect(() =>
      db
        .prepare(
          `INSERT INTO leave_transactions
             (id, employee_id, year, leave_request_id, transaction_type, amount_units, balance_after_units, notes, created_by, created_at)
           VALUES ('bad_tx', ?, 2026, NULL, 'ADJUSTMENT', 2, 999, 'bad', NULL, '2026-11-18T00:00:00Z')`,
        )
        .run(emp.id),
    ).toThrow(/LEDGER_BALANCE_MISMATCH/);

    // Trigger trg_leave_transactions_deduct_requires_approved: cannot insert DEDUCT_ANNUAL for a PENDING request
    const pendingReq = await ctx.container.services.leaveRequests.create(
      {
        employeeCode: 'NV101',
        leaveType: 'ANNUAL',
        session: 'FULL_DAY',
        startDate: '2026-11-25',
        reason: 'Chưa duyệt',
      },
      ctx.adminActor,
    );
    expect(() =>
      db
        .prepare(
          `INSERT INTO leave_transactions
             (id, employee_id, year, leave_request_id, transaction_type, amount_units, balance_after_units, notes, created_by, created_at)
           VALUES ('illegal_deduct', ?, 2026, ?, 'DEDUCT_ANNUAL', -2, 18, 'bad', NULL, '2026-11-18T00:00:00Z')`,
        )
        .run(emp.id, pendingReq.request.id),
    ).toThrow(/DEDUCT_REQUIRES_APPROVED_ANNUAL_REQUEST/);
  });

  it('re-running migrations on a populated database preserves all existing data intact', async () => {
    ctx = await createTestContext();
    const { services } = ctx.container;
    const db = ctx.container.db.rawSqlite!;

    const emp = await services.employees.create(
      {
        employeeCode: 'NV_KEEP',
        fullName: 'Bảo Toàn Dữ Liệu',
        phone: '0909123456',
        leaveBalance: { year: 2026, annualLimitDays: 12, monthlyLimitDays: 1, openingBalanceDays: 12 },
      },
      ctx.adminActor,
    );
    const req = await services.leaveRequests.create(
      {
        employeeCode: 'NV_KEEP',
        leaveType: 'ANNUAL',
        session: 'MORNING',
        startDate: '2026-11-25',
        reason: 'Kiểm tra bảo toàn dữ liệu khi chạy lại migration',
      },
      ctx.adminActor,
    );
    await services.approvals.approve(req.request.id, ctx.adminActor);

    const beforeSummary = (await services.balances.getSummary(emp.id, 2026))!;
    const beforeTxCount = (await services.balances.listTransactions(emp.id, 2026)).length;
    const beforeAuditCount = (await services.audit.list({ limit: 500 })).length;

    // Re-run migrations multiple times
    const expectedVersions = MIGRATIONS.map((m) => m.version);
    const latestVersion = expectedVersions[expectedVersions.length - 1]!;
    const mig1 = runMigrations(db);
    const mig2 = runMigrations(db);
    expect(mig1.applied).toEqual([]);
    expect(mig1.alreadyApplied).toEqual(expectedVersions);
    expect(mig2.currentVersion).toBe(latestVersion);

    const afterEmp = await services.employees.getById(emp.id);
    const afterSummary = (await services.balances.getSummary(emp.id, 2026))!;
    const afterTxCount = (await services.balances.listTransactions(emp.id, 2026)).length;
    const afterAuditCount = (await services.audit.list({ limit: 500 })).length;

    expect(afterEmp.fullName).toBe('Bảo Toàn Dữ Liệu');
    expect(afterSummary).toEqual(beforeSummary);
    expect(afterTxCount).toBe(beforeTxCount);
    expect(afterAuditCount).toBe(beforeAuditCount);
  });
});
