import { loadConfig } from '../config/env.js';
import { createContainer } from '../container.js';
import { wrapSqliteDb, type AsyncDb } from '../database/async-db.js';
import { openDatabase } from '../database/connection.js';
import { runMigrations } from '../database/migrations/index.js';
import { openPostgresDatabase } from '../database/pg.js';
import { randomToken } from '../shared/ids.js';

/**
 * Safe CLI bootstrap for the admin account.
 *
 * Usage:
 *   ADMIN_INIT_USERNAME=admin ADMIN_INIT_FULL_NAME="Quản trị viên hệ thống" npm run admin:init
 *   (or pass --username / --full-name / --reset-password)
 *
 * If ADMIN_INIT_PASSWORD is not provided, a cryptographically random password
 * is generated and printed ONCE to stdout.
 */
function parseArgs(argv: string[]): {
  username?: string;
  fullName?: string;
  password?: string;
  resetPassword: boolean;
} {
  let username: string | undefined;
  let fullName: string | undefined;
  let password: string | undefined;
  let resetPassword = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--reset-password' || arg === '--reset') {
      resetPassword = true;
    } else if (arg === '--username' && argv[i + 1]) {
      username = argv[++i];
    } else if (arg === '--full-name' && argv[i + 1]) {
      fullName = argv[++i];
    } else if (arg === '--password' && argv[i + 1]) {
      password = argv[++i];
    }
  }
  return { username, fullName, password, resetPassword };
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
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
    const container = createContainer(asyncDb, config);
    await container.init();

    const username = (args.username ?? process.env.ADMIN_INIT_USERNAME ?? 'admin').trim();
    const fullName = (
      args.fullName ??
      process.env.ADMIN_INIT_FULL_NAME ??
      'Quản trị viên hệ thống'
    ).trim();
    const providedPassword = args.password ?? process.env.ADMIN_INIT_PASSWORD;
    const generated = !providedPassword || providedPassword.trim().length === 0;
    const password = generated ? randomToken(18) : providedPassword!.trim();

    const admin = await container.services.auth.initializeAdmin({
      username,
      fullName,
      password,
      allowReset: args.resetPassword,
    });

    console.log('====================================================');
    console.log('✅ Khởi tạo / cập nhật tài khoản Quản trị hệ thống thành công');
    console.log(`   ID       : ${admin.id}`);
    console.log(`   Username : ${admin.username}`);
    console.log(`   Họ tên   : ${admin.fullName}`);
    if (generated) {
      console.log(`   Mật khẩu : ${password}`);
      console.log('   ⚠️  LƯU Ý: Hãy lưu mật khẩu này ngay, hệ thống chỉ hiển thị 1 lần duy nhất!');
    }
    console.log('====================================================');
  } finally {
    await asyncDb.close();
  }
}

main().catch((err) => {
  console.error('❌ Không thể khởi tạo tài khoản quản lý:', err instanceof Error ? err.message : err);
  process.exit(1);
});
