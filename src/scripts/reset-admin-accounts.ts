import { pathToFileURL } from 'node:url';
import { loadConfig } from '../config/env.js';
import { inAsyncTransaction, wrapSqliteDb, type AsyncDb } from '../database/async-db.js';
import { openDatabase, type Db } from '../database/connection.js';
import { runMigrations } from '../database/migrations/index.js';
import { openPostgresDatabase } from '../database/pg.js';
import { hashPassword } from '../security/password.js';
import { newId } from '../shared/ids.js';

export interface ResetAccountsResult {
  adminId: string;
  baoduongId: string;
  removedLegacyHcnsAdmin: boolean;
  accounts: Array<{
    id: string;
    username: string;
    fullName: string;
    role: string;
    department: string | null;
    isActive: number;
  }>;
}

const DEFAULT_RESET_PASSWORD = 'Password123456';

/**
 * Ensures only the 2 target accounts exist:
 * - `admin` (SUPER_ADMIN)
 * - `baoduong` (DEPARTMENT_MANAGER for BD; migrated from `baotribaoduong` if present)
 * Cleanly removes any legacy `hcns` / `hcns_admin` accounts while preserving
 * append-only `leave_transactions` and `audit_logs` FK integrity.
 */
export async function resetAdminAccounts(
  dbInput: Db | AsyncDb,
  options?: { password?: string; nowIso?: string },
): Promise<ResetAccountsResult> {
  const db: AsyncDb = 'dialect' in dbInput ? dbInput : wrapSqliteDb(dbInput);
  const password = options?.password ?? DEFAULT_RESET_PASSWORD;
  const passwordHash = await hashPassword(password);
  const now = options?.nowIso ?? new Date().toISOString();

  return inAsyncTransaction(db, async () => {
    const existingAdmin = await db.queryOne<{ id: string }>(
      'SELECT id FROM admin_users WHERE LOWER(username) = LOWER(?)',
      ['admin'],
    );

    const legacyHcnsRows = await db.query<{ id: string; username: string }>(
      "SELECT id, username FROM admin_users WHERE LOWER(username) IN ('hcns', 'hcns_admin')",
    );

    let adminId: string;
    let removedLegacyHcnsAdmin = false;

    if (existingAdmin) {
      adminId = existingAdmin.id;
      await db.execute(
        `UPDATE admin_users
         SET password_hash = ?, full_name = ?, role = 'SUPER_ADMIN', department = NULL, is_active = 1, updated_at = ?
         WHERE id = ?`,
        [passwordHash, 'Quản trị viên hệ thống', now, adminId],
      );
      await db.execute('DELETE FROM sessions WHERE admin_id = ?', [adminId]);
    } else {
      const hcnsAdminRow = legacyHcnsRows.find((r) => r.username.toLowerCase() === 'hcns_admin');
      if (hcnsAdminRow) {
        adminId = hcnsAdminRow.id;
        await db.execute('DELETE FROM sessions WHERE admin_id = ?', [adminId]);
        await db.execute(
          `UPDATE admin_users
           SET username = 'admin',
               password_hash = ?,
               full_name = 'Quản trị viên hệ thống',
               role = 'SUPER_ADMIN',
               department = NULL,
               is_active = 1,
               last_login_at = NULL,
               updated_at = ?
           WHERE id = ?`,
          [passwordHash, now, adminId],
        );
        removedLegacyHcnsAdmin = true;
      } else {
        adminId = newId();
        await db.execute(
          `INSERT INTO admin_users (
             id, username, password_hash, full_name, role, department, is_active, last_login_at, created_at, updated_at
           ) VALUES (?, 'admin', ?, 'Quản trị viên hệ thống', 'SUPER_ADMIN', NULL, 1, NULL, ?, ?)`,
          [adminId, passwordHash, now, now],
        );
      }
    }

    for (const legacy of legacyHcnsRows) {
      if (legacy.id === adminId) continue;

      await db.execute('UPDATE leave_requests SET decided_by = ? WHERE decided_by = ?', [
        adminId,
        legacy.id,
      ]);
      const hasTemplatesTable =
        db.dialect === 'postgres'
          ? await db.queryOne(
              "SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'work_schedule_templates'",
            )
          : await db.queryOne(
              "SELECT 1 FROM sqlite_master WHERE type='table' AND name='work_schedule_templates'",
            );
      if (hasTemplatesTable) {
        await db.execute(
          'UPDATE work_schedule_templates SET uploaded_by = ? WHERE uploaded_by = ?',
          [adminId, legacy.id],
        );
      }
      await db.execute('DELETE FROM sessions WHERE admin_id = ?', [legacy.id]);

      const txRefsRow = await db.queryOne<{ c: string }>(
        'SELECT COUNT(*)::text AS c FROM leave_transactions WHERE created_by = ?',
        [legacy.id],
      );
      const txRefs = Number(txRefsRow?.c ?? 0);
      const auditRefsRow = await db.queryOne<{ c: string }>(
        'SELECT COUNT(*)::text AS c FROM audit_logs WHERE admin_id = ?',
        [legacy.id],
      );
      const auditRefs = Number(auditRefsRow?.c ?? 0);

      if (txRefs > 0) {
        if (db.dialect === 'sqlite' && db.rawSqlite) {
          db.rawSqlite.exec('DROP TRIGGER IF EXISTS trg_leave_transactions_no_update');
          await db.execute('UPDATE leave_transactions SET created_by = ? WHERE created_by = ?', [
            adminId,
            legacy.id,
          ]);
          db.rawSqlite.exec(
            `CREATE TRIGGER trg_leave_transactions_no_update BEFORE UPDATE ON leave_transactions BEGIN SELECT RAISE(ABORT, 'LEDGER_IS_APPEND_ONLY'); END;`,
          );
        } else {
          await db.execute('UPDATE leave_transactions SET created_by = ? WHERE created_by = ?', [
            adminId,
            legacy.id,
          ]);
        }
      }
      if (auditRefs > 0) {
        if (db.dialect === 'sqlite' && db.rawSqlite) {
          db.rawSqlite.exec('DROP TRIGGER IF EXISTS trg_audit_logs_no_update');
          await db.execute('UPDATE audit_logs SET admin_id = ? WHERE admin_id = ?', [
            adminId,
            legacy.id,
          ]);
          db.rawSqlite.exec(
            `CREATE TRIGGER trg_audit_logs_no_update BEFORE UPDATE ON audit_logs BEGIN SELECT RAISE(ABORT, 'AUDIT_LOG_IS_APPEND_ONLY'); END;`,
          );
        } else {
          await db.execute('UPDATE audit_logs SET admin_id = ? WHERE admin_id = ?', [
            adminId,
            legacy.id,
          ]);
        }
      }

      await db.execute('DELETE FROM admin_users WHERE id = ?', [legacy.id]);
      removedLegacyHcnsAdmin = true;
    }

    const existingBaoduong = await db.queryOne<{ id: string }>(
      "SELECT id FROM admin_users WHERE LOWER(username) IN ('baoduong', 'baotribaoduong') ORDER BY CASE WHEN LOWER(username) = 'baoduong' THEN 0 ELSE 1 END LIMIT 1",
    );

    let baoduongId: string;
    if (existingBaoduong) {
      baoduongId = existingBaoduong.id;
      await db.execute(
        `UPDATE admin_users
         SET username = 'baoduong',
             password_hash = ?,
             role = 'DEPARTMENT_MANAGER',
             department = 'BD',
             is_active = 1,
             updated_at = ?
         WHERE id = ?`,
        [passwordHash, now, baoduongId],
      );
      await db.execute('DELETE FROM sessions WHERE admin_id = ?', [baoduongId]);
    } else {
      baoduongId = newId();
      await db.execute(
        `INSERT INTO admin_users (
           id, username, password_hash, full_name, role, department, is_active, last_login_at, created_at, updated_at
         ) VALUES (?, 'baoduong', ?, 'Quản lý Bảo Dưỡng', 'DEPARTMENT_MANAGER', 'BD', 1, NULL, ?, ?)`,
        [baoduongId, passwordHash, now, now],
      );
    }

    const accounts = await db.query<ResetAccountsResult['accounts'][number]>(
      `SELECT id, username, full_name AS "fullName", role, department, is_active AS "isActive"
       FROM admin_users
       ORDER BY role ASC, username ASC`,
    );

    return {
      adminId,
      baoduongId,
      removedLegacyHcnsAdmin,
      accounts,
    };
  });
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const pwFlagIdx = args.indexOf('--password');
  const cliPassword =
    (pwFlagIdx >= 0 ? args[pwFlagIdx + 1]?.trim() : undefined) ||
    process.env.ADMIN_RESET_PASSWORD?.trim();
  if (!cliPassword || cliPassword.length < 10) {
    throw new Error(
      'Vui lòng cung cấp mật khẩu mới (>= 10 ký tự) qua --password <pw> hoặc biến môi trường ADMIN_RESET_PASSWORD.',
    );
  }

  const config = loadConfig();
  let asyncDb: AsyncDb;
  if (config.dbDriver === 'postgres') {
    if (!config.databaseUrl) {
      throw new Error('DATABASE_URL is required when DB_DRIVER=postgres');
    }
    asyncDb = openPostgresDatabase(config.databaseUrl);
  } else {
    const sqliteDb = openDatabase(config.databasePath, { busyTimeoutMs: config.dbBusyTimeoutMs });
    runMigrations(sqliteDb);
    asyncDb = wrapSqliteDb(sqliteDb);
  }
  try {
    const result = await resetAdminAccounts(asyncDb, { password: cliPassword });
    console.log('====================================================');
    console.log('✅ Cập nhật tài khoản quản trị Phòng Bảo Dưỡng thành công');
    console.log(`   Đã xóa hcns/hcns_admin cũ : ${result.removedLegacyHcnsAdmin ? 'Có' : 'Không tìm thấy'}`);
    for (const acc of result.accounts) {
      console.log(
        `   - ${acc.username} | ${acc.role} | dept=${acc.department ?? 'ALL'} | active=${acc.isActive} | ${acc.fullName}`,
      );
    }
    console.log('====================================================');
  } finally {
    await asyncDb.close();
  }
}

const isEntry =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isEntry) {
  main().catch((err) => {
    console.error('❌ Lỗi cập nhật tài khoản:', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
