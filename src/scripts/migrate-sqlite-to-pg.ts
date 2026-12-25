import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import pg from 'pg';
import {
  SupabaseStorageAdapter,
  XLSX_CONTENT_TYPE,
} from '../integrations/storage/file-storage.adapter.js';
import { resolveExistingStoragePath } from '../shared/storage-paths.js';

/**
 * Tables ordered strictly so foreign-key parents are always inserted before children.
 */
const MIGRATION_TABLES = [
  'schema_migrations',
  'admin_users',
  'app_settings',
  'audit_logs',
  'sessions',
  'employees',
  'department_positions',
  'zalo_bots',
  'bot_message_templates',
  'zalo_groups',
  'employee_zalo_links',
  'zalo_inbox_events',
  'leave_balances',
  'leave_requests',
  'leave_transactions',
  'overtime_records',
  'comp_hour_transactions',
  'work_schedule_templates',
  'work_schedule_weeks',
  'timesheet_templates',
  'timesheet_periods',
  'timesheet_cell_overrides',
  'work_report_templates',
  'daily_work_reports',
  'daily_work_report_entries',
  'daily_work_plan_items',
  'work_report_deadline_alerts',
  'weekly_reports',
  'weekly_maintenance_templates',
  'weekly_maintenance_reports',
] as const;

const TEMPLATE_TABLE_CONFIG: Array<{
  table: string;
  keyPrefix: string;
  localRootSubdir: string;
}> = [
  {
    table: 'work_schedule_templates',
    keyPrefix: 'schedules/templates',
    localRootSubdir: 'schedules/templates',
  },
  {
    table: 'timesheet_templates',
    keyPrefix: 'timesheets/templates',
    localRootSubdir: 'timesheets/templates',
  },
  {
    table: 'work_report_templates',
    keyPrefix: 'work-reports/templates',
    localRootSubdir: 'work-reports/templates',
  },
  {
    table: 'weekly_maintenance_templates',
    keyPrefix: 'weekly-maintenance/templates',
    localRootSubdir: 'weekly-maintenance/templates',
  },
];

function getArgValue(name: string): string | undefined {
  const prefix = `--${name}=`;
  const found = process.argv.find((a) => a.startsWith(prefix));
  return found ? found.slice(prefix.length) : undefined;
}

function quoteIdent(ident: string): string {
  return `"${ident.replace(/"/g, '""')}"`;
}

async function migrateTemplatesToSupabase(params: {
  sqlite: Database.Database;
  pgClient: pg.PoolClient;
  dataDir: string;
  storage: SupabaseStorageAdapter;
  dryRun: boolean;
}): Promise<void> {
  console.log('\n=== Uploading master Excel templates to Supabase Storage ===');
  for (const cfg of TEMPLATE_TABLE_CONFIG) {
    const exists = params.sqlite
      .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name = ?")
      .get(cfg.table);
    if (!exists) continue;

    const rows = params.sqlite
      .prepare(`SELECT id, file_path, original_file_name FROM ${cfg.table}`)
      .all() as Array<{ id: string; file_path: string; original_file_name: string }>;

    const allowedRoot = path.resolve(params.dataDir, cfg.localRootSubdir);
    const searchDirs = [allowedRoot];
    if (fs.existsSync(allowedRoot)) {
      for (const entry of fs.readdirSync(allowedRoot, { withFileTypes: true })) {
        if (entry.isDirectory()) {
          searchDirs.push(path.join(allowedRoot, entry.name));
        }
      }
    }
    for (const row of rows) {
      const localPath = resolveExistingStoragePath(row.file_path, searchDirs);
      if (!localPath || !fs.existsSync(localPath)) {
        console.warn(`  [SKIP] ${cfg.table} (${row.id}): local file not found (${row.file_path})`);
        continue;
      }
      const ext = path.extname(localPath) || '.xlsx';
      const key = `${cfg.keyPrefix}/${row.id}${ext}`;
      if (params.dryRun) {
        console.log(`  [DRY-RUN] Would upload ${localPath} -> ${key}`);
        continue;
      }
      const buf = fs.readFileSync(localPath);
      const ref = await params.storage.put(key, buf, XLSX_CONTENT_TYPE);
      await params.pgClient.query(
        `UPDATE ${quoteIdent(cfg.table)} SET file_path = $1 WHERE id = $2`,
        [ref, row.id],
      );
      console.log(`  [OK] ${cfg.table} (${row.original_file_name}) -> ${ref}`);
    }
  }
}

async function main(): Promise<void> {
  const dryRun = process.argv.includes('--dry-run');
  const skipTemplates = process.argv.includes('--skip-templates');
  const sqlitePath = path.resolve(
    getArgValue('sqlite') ?? process.env.DATABASE_PATH ?? './data/hrmb.db',
  );
  const dataDir = path.dirname(sqlitePath);
  const databaseUrl = getArgValue('pg') ?? process.env.DATABASE_URL;

  if (!fs.existsSync(sqlitePath)) {
    console.error(`SQLite database not found: ${sqlitePath}`);
    process.exit(1);
  }
  if (!dryRun && !databaseUrl) {
    console.error(
      'Missing DATABASE_URL (PostgreSQL connection string).\n' +
        'Usage: npx tsx src/scripts/migrate-sqlite-to-pg.ts [--dry-run] [--sqlite=./data/hrmb.db] [--pg=postgres://...]',
    );
    process.exit(1);
  }

  console.log(`Source SQLite : ${sqlitePath}`);
  console.log(`Mode          : ${dryRun ? 'DRY-RUN (no writes)' : 'LIVE MIGRATION'}`);

  const sqlite = new Database(sqlitePath, { readonly: true });

  if (dryRun) {
    console.log('\n=== Row count preview ===');
    for (const table of MIGRATION_TABLES) {
      const exists = sqlite
        .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name = ?")
        .get(table);
      if (!exists) continue;
      const { c } = sqlite.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get() as { c: number };
      console.log(`  ${table.padEnd(32)} ${String(c).padStart(7)} rows`);
    }
    sqlite.close();
    return;
  }

  const pool = new pg.Pool({
    connectionString: databaseUrl,
    ssl: { rejectUnauthorized: false },
  });
  const pgClient = await pool.connect();

  try {
    console.log('\n=== Migrating tables into Supabase PostgreSQL ===');
    await pgClient.query('BEGIN');

    const summary: Array<{ table: string; sqliteCount: number; pgCount: number }> = [];

    for (const table of MIGRATION_TABLES) {
      const exists = sqlite
        .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name = ?")
        .get(table);
      if (!exists) continue;

      const sqliteRows = sqlite.prepare(`SELECT * FROM ${table}`).all() as Array<
        Record<string, unknown>
      >;
      if (sqliteRows.length === 0) {
        summary.push({ table, sqliteCount: 0, pgCount: 0 });
        continue;
      }

      const columns = Object.keys(sqliteRows[0]!);
      const colListSql = columns.map(quoteIdent).join(', ');
      const batchSize = 100;

      for (let i = 0; i < sqliteRows.length; i += batchSize) {
        const chunk = sqliteRows.slice(i, i + batchSize);
        const values: unknown[] = [];
        const tuples = chunk.map((row, rIdx) => {
          const placeholders = columns.map((col, cIdx) => {
            values.push(row[col] ?? null);
            return `$${rIdx * columns.length + cIdx + 1}`;
          });
          return `(${placeholders.join(', ')})`;
        });

        await pgClient.query(
          `INSERT INTO ${quoteIdent(table)} (${colListSql}) VALUES ${tuples.join(', ')} ON CONFLICT DO NOTHING`,
          values,
        );
      }

      const { rows: countRows } = await pgClient.query<{ c: string }>(
        `SELECT COUNT(*)::text AS c FROM ${quoteIdent(table)}`,
      );
      const pgCount = Number(countRows[0]?.c ?? 0);
      summary.push({ table, sqliteCount: sqliteRows.length, pgCount });
      console.log(
        `  [OK] ${table.padEnd(32)} sqlite=${String(sqliteRows.length).padStart(6)}  pg=${String(pgCount).padStart(6)}`,
      );
    }

    if (
      !skipTemplates &&
      process.env.SUPABASE_URL?.trim() &&
      process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()
    ) {
      const storage = new SupabaseStorageAdapter({
        supabaseUrl: process.env.SUPABASE_URL,
        serviceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY,
        bucket: process.env.SUPABASE_STORAGE_BUCKET?.trim() || 'bot-baoduong-templates',
      });
      await migrateTemplatesToSupabase({
        sqlite,
        pgClient,
        dataDir,
        storage,
        dryRun: false,
      });
    } else if (!skipTemplates) {
      console.log(
        '\n[NOTE] SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not set — skipped uploading template .xlsx files.',
      );
    }

    await pgClient.query('COMMIT');
    console.log('\nMigration committed successfully!');
    console.log(`Migrated ${summary.length} tables.`);
  } catch (err) {
    await pgClient.query('ROLLBACK');
    console.error('\nMigration FAILED — rolled back transaction cleanly.');
    throw err;
  } finally {
    pgClient.release();
    await pool.end();
    sqlite.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
