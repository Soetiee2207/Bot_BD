import { describe, expect, it } from 'vitest';
import { openDatabase } from '../src/database/connection.js';
import { MIGRATIONS, runMigrations } from '../src/database/migrations/index.js';
import { hashPassword } from '../src/security/password.js';

describe('Task 01 & 08 – Bảo Dưỡng Only Migrations (012 -> 015)', () => {
  it('migrates legacy multi-department DB (011 -> 015) preserving BD data, triggers, password_hash, and new schemas', async () => {
    const db = openDatabase(':memory:');
    try {
      const preMigrations = MIGRATIONS.filter((m) => m.version <= 11);
      const preRes = runMigrations(db, preMigrations);
      expect(preRes.currentVersion).toBe(11);

      const bdOriginalHash = await hashPassword('BdSecretPass!2026');
      const hcnsAdminHash = await hashPassword('HcnsAdminPass!2026');

      // Legacy admin accounts: hcns_admin, hcns, baotribaoduong
      db.prepare(
        `INSERT INTO admin_users (id, username, password_hash, full_name, role, department, is_active, created_at, updated_at)
         VALUES
           ('adm-hcns-admin', 'hcns_admin', ?, 'Admin HCNS', 'SUPER_ADMIN', NULL, 1, '2026-01-01', '2026-01-01'),
           ('adm-hcns', 'hcns', ?, 'Quản lý HCNS', 'DEPARTMENT_MANAGER', 'HCNS', 1, '2026-01-01', '2026-01-01'),
           ('adm-bd', 'baotribaoduong', ?, 'Kim Ngân BD', 'DEPARTMENT_MANAGER', 'BD', 1, '2026-01-01', '2026-01-01')`,
      ).run(hcnsAdminHash, hcnsAdminHash, bdOriginalHash);

      // Employees: active BD employees + active HCNS employee with append-only transactions
      db.prepare(
        `INSERT INTO employees (id, employee_code, full_name, department, position, is_active, created_at, updated_at)
         VALUES
           ('emp-bd-1', '2003', 'Nguyễn Thị Kim Ngân', 'BD', 'Lái máy', 1, '2026-01-01', '2026-01-01'),
           ('emp-bd-2', '2002', 'Nguyễn Xuân Thuỷ', 'BD', 'TT. Phun tưới & BVTV', 1, '2026-01-01', '2026-01-01'),
           ('emp-bd-3', '3004', 'Trần Cảnh Quan', 'BD', 'Cảnh quan', 1, '2026-01-01', '2026-01-01'),
           ('emp-hcns-1', '2207', 'Lê Thị HCNS', 'HCNS', 'Nhân sự', 1, '2026-01-01', '2026-01-01')`,
      ).run();

      db.prepare(
        `INSERT INTO leave_balances (id, employee_id, year, annual_limit_units, monthly_limit_units, created_at, updated_at)
         VALUES
           ('bal-bd-1', 'emp-bd-1', 2026, 30, 4, '2026-01-01', '2026-01-01'),
           ('bal-hcns-1', 'emp-hcns-1', 2026, 30, 4, '2026-01-01', '2026-01-01')`,
      ).run();

      // Append-only ledger + audit rows referencing legacy hcns_admin / hcns
      db.prepare(
        `INSERT INTO leave_transactions (id, employee_id, year, leave_request_id, transaction_type, amount_units, balance_after_units, notes, created_by, created_at)
         VALUES ('tx-hcns-1', 'emp-hcns-1', 2026, NULL, 'OPENING_BALANCE', 30, 30, 'Opening HCNS', 'adm-hcns-admin', '2026-01-01')`,
      ).run();
      db.prepare(
        `INSERT INTO audit_logs (id, actor_type, admin_id, action, target_type, target_id, created_at)
         VALUES ('aud-1', 'ADMIN', 'adm-hcns', 'LEGACY_ACTION', 'employee', 'emp-hcns-1', '2026-01-01')`,
      ).run();

      // Bots: legacy hcns default + non-default bao-duong bot
      db.prepare(
        `INSERT INTO zalo_bots (id, code, name, department, mode, is_active, is_default, bot_token_enc, auto_register_groups, restrict_to_department, sender_title, footer_text, created_at, updated_at)
         VALUES
           ('bot-hcns', 'hcns', 'Bot HCNS', 'HCNS', 'disabled', 1, 1, 'enc:v1:1', 1, 1, 'HCNS', 'HCNS', '2026-01-01', '2026-01-01'),
           ('bot-bd', 'bao-duong', 'Bot Bảo Dưỡng', 'BD', 'polling', 1, 0, 'enc:v1:2', 1, 1, 'BP BD', 'BD', '2026-01-01', '2026-01-01')`,
      ).run();

      db.prepare(
        `INSERT INTO zalo_groups (id, zalo_group_id, name, bot_id, is_active, created_at, updated_at)
         VALUES
           ('grp-hcns', 'zgr-hcns', 'Nhóm HCNS', 'bot-hcns', 1, '2026-01-01', '2026-01-01'),
           ('grp-bd', 'zgr-bd', 'Nhóm BD', 'bot-bd', 1, '2026-01-01', '2026-01-01')`,
      ).run();

      // Legacy work schedule templates for both BD and HCNS
      db.prepare(
        `INSERT INTO work_schedule_templates (id, department, name, original_file_name, sheet_name, file_path, parsed_grid_json, is_active, uploaded_by, created_at, updated_at)
         VALUES
           ('tpl-bd', 'BD', 'Lich BD', 'bd.xlsx', 'S1', './bd.xlsx', '{}', 1, 'adm-bd', '2026-01-01', '2026-01-01'),
           ('tpl-hcns', 'HCNS', 'Lich HCNS', 'hcns.xlsx', 'S1', './hcns.xlsx', '{}', 1, 'adm-hcns', '2026-01-01', '2026-01-01')`,
      ).run();

      // Apply migrations 012 -> latest
      const result = runMigrations(db);
      expect(result.applied).toContain(12);
      expect(result.currentVersion).toBe(MIGRATIONS[MIGRATIONS.length - 1]!.version);

      // 1. Account consolidation: hcns & hcns_admin gone; baotribaoduong -> baoduong keeping exact password_hash
      expect(db.prepare("SELECT id FROM admin_users WHERE username IN ('hcns', 'hcns_admin', 'baotribaoduong')").all()).toHaveLength(0);
      const baoduong = db.prepare("SELECT id, username, password_hash, role, department FROM admin_users WHERE username = 'baoduong'").get() as {
        id: string;
        username: string;
        password_hash: string;
        role: string;
        department: string;
      };
      expect(baoduong).toMatchObject({
        id: 'adm-bd',
        username: 'baoduong',
        password_hash: bdOriginalHash,
        role: 'DEPARTMENT_MANAGER',
        department: 'BD',
      });

      // 2. Append-only triggers remain enforced after migration 012
      expect(() =>
        db.prepare("UPDATE leave_transactions SET notes = 'Tamper' WHERE id = 'tx-hcns-1'").run(),
      ).toThrow(/APPEND_ONLY/i);
      expect(() =>
        db.prepare("UPDATE audit_logs SET action = 'Tamper' WHERE id = 'aud-1'").run(),
      ).toThrow(/APPEND_ONLY/i);

      // 3. Bots: HCNS bot removed, BD bot promoted to is_default = 1; HCNS template deleted, BD preserved
      const bots = db.prepare('SELECT id, code, is_default, department FROM zalo_bots').all() as Array<{
        id: string;
        code: string;
        is_default: number;
        department: string;
      }>;
      expect(bots).toEqual([{ id: 'bot-bd', code: 'bao-duong', is_default: 1, department: 'BD' }]);
      expect(db.prepare("SELECT id, is_active, bot_id FROM zalo_groups WHERE id = 'grp-hcns'").get()).toEqual({
        id: 'grp-hcns',
        is_active: 0,
        bot_id: null,
      });
      expect(db.prepare("SELECT id, group_type FROM zalo_groups WHERE id = 'grp-bd'").get()).toEqual({
        id: 'grp-bd',
        group_type: 'LEAVE',
      });
      expect(db.prepare('SELECT id, department FROM work_schedule_templates').all()).toEqual([
        { id: 'tpl-bd', department: 'BD' },
      ]);

      // 4. HCNS employee deactivated cleanly without losing leave_transactions; BD employees get team_name backfill & default can_register_zalo = 0
      const empHcns = db.prepare("SELECT is_active FROM employees WHERE employee_code = '2207'").get() as {
        is_active: number;
      };
      expect(empHcns.is_active).toBe(0);

      const bdEmps = db
        .prepare("SELECT employee_code, can_register_zalo, team_name FROM employees WHERE department = 'BD' ORDER BY employee_code")
        .all() as Array<{ employee_code: string; can_register_zalo: number; team_name: string | null }>;
      expect(bdEmps).toEqual([
        { employee_code: '2002', can_register_zalo: 0, team_name: 'Tổ Phun tưới & BVTV' },
        { employee_code: '2003', can_register_zalo: 0, team_name: 'Tổ Máy' },
        { employee_code: '3004', can_register_zalo: 0, team_name: 'Tổ Cảnh quan' },
      ]);

      // 5. Migrations 014 & 015 objects exist
      const tables = (
        db.prepare("SELECT name FROM sqlite_master WHERE type IN ('table', 'view')").all() as Array<{
          name: string;
        }>
      ).map((r) => r.name);
      for (const expected of [
        'overtime_records',
        'comp_hour_transactions',
        'v_employee_comp_hours',
        'work_report_templates',
        'daily_work_reports',
        'daily_work_report_entries',
        'daily_work_plan_items',
      ]) {
        expect(tables).toContain(expected);
      }

      // 6. leave_requests.comp_hours column exists
      const lrCols = (db.prepare('PRAGMA table_info(leave_requests)').all() as Array<{ name: string }>).map(
        (c) => c.name,
      );
      expect(lrCols).toContain('comp_hours');
    } finally {
      db.close();
    }
  });
});
