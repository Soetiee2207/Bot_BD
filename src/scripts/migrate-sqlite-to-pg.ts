import 'dotenv/config';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import pg from 'pg';
import { openDatabase } from '../database/connection.js';
import { MIGRATIONS, runMigrations } from '../database/migrations/index.js';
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

const TARGET_SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1]!.version;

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
  const eqMatch = process.argv.find((a) => a.startsWith(prefix));
  if (eqMatch) return eqMatch.slice(prefix.length);

  const flag = `--${name}`;
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && idx + 1 < process.argv.length && !process.argv[idx + 1]!.startsWith('--')) {
    return process.argv[idx + 1];
  }
  return undefined;
}

function quoteIdent(ident: string): string {
  return `"${ident.replace(/"/g, '""')}"`;
}

function readSchemaVersion(sqlite: Database.Database): number {
  const exists = sqlite
    .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name = 'schema_migrations'")
    .get();
  if (!exists) return 0;
  const row = sqlite.prepare('SELECT MAX(version) AS v FROM schema_migrations').get() as {
    v: number | null;
  };
  return row.v ?? 0;
}

function copySqliteTrioToTemp(sourceDbPath: string): { tempDir: string; tempDbPath: string } {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bot-baoduong-migrate-'));
  const baseName = path.basename(sourceDbPath);
  const tempDbPath = path.join(tempDir, baseName);
  fs.copyFileSync(sourceDbPath, tempDbPath);
  for (const suffix of ['-wal', '-shm']) {
    const sidecar = `${sourceDbPath}${suffix}`;
    if (fs.existsSync(sidecar)) {
      fs.copyFileSync(sidecar, `${tempDbPath}${suffix}`);
    }
  }
  return { tempDir, tempDbPath };
}

/**
 * Resolves a template file path against `sourceDir` even if the DB stores an absolute
 * path from another machine (Windows `D:\...\data\...` or WSL `/mnt/d/.../data/...`).
 */
function resolveTemplateFromSourceDir(
  storedPath: string | null | undefined,
  sourceDir: string,
  localRootSubdir: string,
): string | null {
  if (!storedPath || !storedPath.trim()) return null;
  const trimmed = storedPath.trim();
  if (trimmed.startsWith('supabase://')) return null;

  // 1. Try extracting the relative subpath after the last `/data/` or `\data\` segment.
  const dataSegmentMatches = [...trimmed.matchAll(/[/\\]data[/\\](.+)$/gi)];
  if (dataSegmentMatches.length > 0) {
    const lastMatch = dataSegmentMatches[dataSegmentMatches.length - 1]!;
    const rel = lastMatch[1]!.replace(/[/\\]+/g, path.sep);
    const candidate = path.resolve(sourceDir, rel);
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }

  // 2. Fallback to existing verbatim / cross-platform / basename search under sourceDir.
  const allowedRoot = path.resolve(sourceDir, localRootSubdir);
  const searchDirs = [allowedRoot];
  if (fs.existsSync(allowedRoot)) {
    for (const entry of fs.readdirSync(allowedRoot, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        searchDirs.push(path.join(allowedRoot, entry.name));
      }
    }
  }
  return resolveExistingStoragePath(trimmed, searchDirs);
}

interface ResolvedTemplateItem {
  table: string;
  id: string;
  originalFileName: string;
  storedPath: string;
  localPath: string | null;
  storageKey: string | null;
}

function collectTemplates(sqlite: Database.Database, sourceDir: string): ResolvedTemplateItem[] {
  const items: ResolvedTemplateItem[] = [];
  for (const cfg of TEMPLATE_TABLE_CONFIG) {
    const exists = sqlite
      .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name = ?")
      .get(cfg.table);
    if (!exists) continue;

    const rows = sqlite
      .prepare(`SELECT id, file_path, original_file_name FROM ${cfg.table}`)
      .all() as Array<{ id: string; file_path: string; original_file_name: string }>;

    for (const row of rows) {
      const localPath = resolveTemplateFromSourceDir(row.file_path, sourceDir, cfg.localRootSubdir);
      const ext = localPath ? path.extname(localPath) || '.xlsx' : '.xlsx';
      items.push({
        table: cfg.table,
        id: row.id,
        originalFileName: row.original_file_name,
        storedPath: row.file_path,
        localPath,
        storageKey: localPath ? `${cfg.keyPrefix}/${row.id}${ext}` : null,
      });
    }
  }
  return items;
}

async function uploadTemplatesToSupabase(params: {
  items: ResolvedTemplateItem[];
  pgClient: pg.PoolClient;
  storage: SupabaseStorageAdapter;
}): Promise<{ uploaded: number; missing: number }> {
  console.log('\n=== Uploading master Excel templates to Supabase Storage ===');
  let uploaded = 0;
  let missing = 0;

  for (const item of params.items) {
    if (!item.localPath || !item.storageKey || !fs.existsSync(item.localPath)) {
      missing += 1;
      console.warn(`  [MISSING] ${item.table} (${item.id}): ${item.storedPath}`);
      continue;
    }
    const buf = fs.readFileSync(item.localPath);
    const ref = await params.storage.put(item.storageKey, buf, XLSX_CONTENT_TYPE);
    await params.pgClient.query(
      `UPDATE ${quoteIdent(item.table)} SET file_path = $1 WHERE id = $2`,
      [ref, item.id],
    );
    uploaded += 1;
    console.log(`  [OK] ${item.table} (${item.originalFileName}) -> ${ref}`);
  }

  return { uploaded, missing };
}

async function main(): Promise<void> {
  const dryRun = process.argv.includes('--dry-run');
  const skipTemplates = process.argv.includes('--skip-templates');
  const replaceMode = process.argv.includes('--replace');
  const confirmReplace = process.argv.includes('--confirm-replace');

  if (replaceMode && !confirmReplace && !dryRun) {
    console.error(
      'Refusing to run --replace without --confirm-replace.\n' +
        'This will TRUNCATE all tables in PostgreSQL and replace them with data from the source SQLite DB.\n' +
        'Run with --dry-run first, then: --replace --confirm-replace',
    );
    process.exit(1);
  }

  const explicitSourceDir = getArgValue('source-dir');
  const explicitSqlite = getArgValue('sqlite');
  const sourceDir = path.resolve(
    explicitSourceDir ??
      (explicitSqlite ? path.dirname(explicitSqlite) : path.dirname(process.env.DATABASE_PATH ?? './data/hrmb.db')),
  );
  const sqlitePath = path.resolve(explicitSqlite ?? path.join(sourceDir, 'hrmb.db'));
  const databaseUrl = getArgValue('pg') ?? process.env.DATABASE_URL;

  if (!fs.existsSync(sqlitePath)) {
    console.error(`SQLite database not found: ${sqlitePath}`);
    process.exit(1);
  }
  if (!dryRun && !databaseUrl) {
    console.error(
      'Missing DATABASE_URL (PostgreSQL connection string).\n' +
        'Usage: npx tsx src/scripts/migrate-sqlite-to-pg.ts [--dry-run] [--source-dir=./data] [--sqlite=./data/hrmb.db] [--replace --confirm-replace]',
    );
    process.exit(1);
  }

  const walExists = fs.existsSync(`${sqlitePath}-wal`);
  const shmExists = fs.existsSync(`${sqlitePath}-shm`);
  console.log(`Source Dir    : ${sourceDir}`);
  console.log(`Source SQLite : ${sqlitePath}${walExists || shmExists ? ` (WAL=${walExists}, SHM=${shmExists})` : ''}`);
  console.log(
    `Mode          : ${dryRun ? 'DRY-RUN (no writes)' : replaceMode ? 'LIVE REPLACE (TRUNCATE + full re-import)' : 'LIVE MERGE (ON CONFLICT DO NOTHING)'}`,
  );

  // Always inspect via temp copy if schema upgrade is needed (never touch source files!).
  let tempDirToClean: string | null = null;
  let sqlite: Database.Database | null = null;

  try {
    const inspectDb = new Database(sqlitePath, { readonly: true });
    const sourceVersion = readSchemaVersion(inspectDb);
    inspectDb.close();

    console.log(`Schema version: source=${sourceVersion}, target=${TARGET_SCHEMA_VERSION}`);
    let effectiveSqlitePath = sqlitePath;

    if (sourceVersion < TARGET_SCHEMA_VERSION) {
      if (dryRun) {
        console.warn(
          `[WARN] Source DB schema version is ${sourceVersion} (< ${TARGET_SCHEMA_VERSION}). ` +
            'During live migration, a temporary copy in os.tmpdir() will be upgraded automatically without modifying the source file.',
        );
      } else {
        const temp = copySqliteTrioToTemp(sqlitePath);
        tempDirToClean = temp.tempDir;
        effectiveSqlitePath = temp.tempDbPath;
        console.log(`Upgrading temp copy (${effectiveSqlitePath}) from v${sourceVersion} -> v${TARGET_SCHEMA_VERSION}...`);
        const upgradeConn = openDatabase(effectiveSqlitePath);
        try {
          const migResult = runMigrations(upgradeConn);
          console.log(
            `  [OK] Applied migrations: [${migResult.applied.join(', ')}], currentVersion=${migResult.currentVersion}`,
          );
        } finally {
          upgradeConn.close();
        }
      }
    }

    sqlite = new Database(effectiveSqlitePath, { readonly: true });

    if (dryRun) {
      console.log('\n=== Row count preview ===');
      for (const table of MIGRATION_TABLES) {
        const exists = sqlite
          .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name = ?")
          .get(table);
        if (!exists) {
          console.log(`  ${table.padEnd(32)} (table not in source DB — will be created by temp upgrade)`);
          continue;
        }
        const { c } = sqlite.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get() as { c: number };
        console.log(`  ${table.padEnd(32)} ${String(c).padStart(7)} rows`);
      }

      const templates = collectTemplates(sqlite, sourceDir);
      console.log('\n=== Master Excel templates check ===');
      let foundCount = 0;
      let missingCount = 0;
      for (const item of templates) {
        if (item.localPath && item.storageKey) {
          foundCount += 1;
          console.log(`  [FOUND]   ${item.table} (${item.originalFileName}) -> ${item.localPath}  =>  ${item.storageKey}`);
        } else {
          missingCount += 1;
          console.warn(`  [MISSING] ${item.table} (${item.id}): ${item.storedPath}`);
        }
      }
      console.log(`\nTemplates summary: found=${foundCount}, missing=${missingCount}, total=${templates.length}`);
      return;
    }

    const templateItems = collectTemplates(sqlite, sourceDir);

    const pool = new pg.Pool({
      connectionString: databaseUrl,
      ssl: { rejectUnauthorized: false },
    });
    const pgClient = await pool.connect();

    try {
      await pgClient.query('BEGIN');

      if (replaceMode) {
        console.log('\n=== Truncating existing PostgreSQL tables (RESTART IDENTITY CASCADE) ===');
        const { rows: existingPgTables } = await pgClient.query<{ tablename: string }>(
          "SELECT tablename FROM pg_tables WHERE schemaname = 'public'",
        );
        const pgTableSet = new Set(existingPgTables.map((r) => r.tablename));
        const tablesToTruncate = MIGRATION_TABLES.filter((t) => pgTableSet.has(t));
        if (tablesToTruncate.length > 0) {
          await pgClient.query(
            `TRUNCATE TABLE ${tablesToTruncate.map(quoteIdent).join(', ')} RESTART IDENTITY CASCADE`,
          );
          console.log(`  [OK] Truncated ${tablesToTruncate.length} tables.`);
        }
      }

      console.log('\n=== Migrating tables into Supabase PostgreSQL ===');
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
        const onConflictSql = replaceMode ? '' : ' ON CONFLICT DO NOTHING';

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
            `INSERT INTO ${quoteIdent(table)} (${colListSql}) VALUES ${tuples.join(', ')}${onConflictSql}`,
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
        const tplStats = await uploadTemplatesToSupabase({
          items: templateItems,
          pgClient,
          storage,
        });
        console.log(
          `Templates uploaded: ${tplStats.uploaded}/${templateItems.length} (missing: ${tplStats.missing})`,
        );
      } else if (!skipTemplates) {
        console.log(
          '\n[NOTE] SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not set — skipped uploading template .xlsx files.',
        );
      }

      const { rows: pgVersionRows } = await pgClient.query<{ v: number | null }>(
        'SELECT MAX(version) AS v FROM schema_migrations',
      );
      await pgClient.query('COMMIT');
      console.log('\nMigration committed successfully!');
      console.log(
        `Migrated ${summary.length} tables. PostgreSQL schema_migrations version = ${pgVersionRows[0]?.v ?? 0}.`,
      );
    } catch (err) {
      await pgClient.query('ROLLBACK').catch(() => undefined);
      console.error('\nMigration FAILED — rolled back transaction cleanly.');
      throw err;
    } finally {
      pgClient.release();
      await pool.end();
    }
  } finally {
    sqlite?.close();
    if (tempDirToClean) {
      fs.rmSync(tempDirToClean, { recursive: true, force: true });
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
