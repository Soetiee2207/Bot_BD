import 'dotenv/config';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from '../src/config/env.js';
import { createContainer } from '../src/container.js';
import { openDatabase } from '../src/database/connection.js';
import { runMigrations } from '../src/database/migrations/index.js';
import { GoogleSheetsClient } from '../src/integrations/google-sheets/google-sheets.client.js';
import { GoogleSheetsSyncService } from '../src/integrations/google-sheets/google-sheets.sync.js';
import { SYSTEM_ACTOR } from '../src/services/audit.service.js';

async function main(): Promise<void> {
  const config = loadConfig();

  if (
    !config.googleSheets.enabled ||
    !config.googleSheets.spreadsheetId ||
    !config.googleSheets.serviceAccountEmail ||
    !config.googleSheets.serviceAccountPrivateKey
  ) {
    console.error(
      'BLOCKED: Missing Google Sheets staging configuration in .env (GOOGLE_SHEETS_ENABLED=true, GOOGLE_SHEETS_SPREADSHEET_ID, GOOGLE_SERVICE_ACCOUNT_EMAIL, GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY).',
    );
    process.exit(2);
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hrmb-gs-smoke-'));
  const dbPath = path.join(tmpDir, 'staging-smoke.db');
  const db = openDatabase(dbPath, { busyTimeoutMs: config.dbBusyTimeoutMs });

  try {
    runMigrations(db);
    const container = createContainer(db, config);
    const client = new GoogleSheetsClient({
      serviceAccountEmail: config.googleSheets.serviceAccountEmail,
      privateKey: config.googleSheets.serviceAccountPrivateKey,
      timeoutMs: config.googleSheets.timeoutMs,
    });

    // 1. Read existing spreadsheet sheets (verifies OAuth2 JWT + Spreadsheet access)
    const existingSheets = await client.getSpreadsheetSheets(config.googleSheets.spreadsheetId);
    console.log('1. OAuth2 JWT + Read Spreadsheet OK. Existing tabs:', existingSheets.length);

    // 2. Seed staging sample data
    const admin = await container.services.auth.initializeAdmin({
      username: 'staging_admin',
      password: 'StagingOnlyPassword!2026',
      fullName: 'Staging Admin',
    });
    const adminActor = { actorType: 'ADMIN' as const, adminId: admin.id, ipAddress: null };

    const emp = container.services.employees.create(
      { employeeCode: 'STG001', fullName: 'Nhân Viên Staging 01' },
      adminActor,
    );
    container.services.balances.createYear(
      emp.id,
      { year: 2026, annualLimitDays: 12, monthlyLimitDays: 1, openingBalanceDays: 12 },
      adminActor,
    );
    const req = container.services.leaveRequests.create(
      {
        employeeCode: 'STG001',
        leaveType: 'ANNUAL',
        session: 'MORNING',
        startDate: '2026-11-20',
        reason: 'Smoke test staging',
      },
      adminActor,
    );
    container.services.approvals.approve(req.request.id, adminActor);

    const sync = new GoogleSheetsSyncService(
      db,
      client,
      container.services.audit,
      container.clock,
      {
        enabled: true,
        spreadsheetId: config.googleSheets.spreadsheetId,
        businessTimezone: config.businessTimezone,
      },
    );

    // 3. First sync
    const snap1 = await sync.syncNow(SYSTEM_ACTOR);
    console.log('2. First sync status:', snap1.status, snap1.lastSummary);

    // 4. Second sync (idempotency)
    const snap2 = await sync.syncNow(SYSTEM_ACTOR);
    console.log('3. Second sync (idempotency) status:', snap2.status, snap2.lastSummary);

    // 5. Mutate staging SQLite data and re-sync
    container.services.employees.create(
      { employeeCode: 'STG002', fullName: 'Nhân Viên Staging 02' },
      SYSTEM_ACTOR,
    );
    const snap3 = await sync.syncNow(SYSTEM_ACTOR);
    console.log('4. Third sync (after update) status:', snap3.status, snap3.lastSummary);

    console.log('PASS: Google Sheets real staging smoke test completed.');
  } finally {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('Smoke test failed:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
