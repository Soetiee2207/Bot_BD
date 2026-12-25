import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import ExcelJS from 'exceljs';
import { afterEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config/env.js';
import { createContainer } from '../src/container.js';
import { openDatabase } from '../src/database/connection.js';
import { runMigrations } from '../src/database/migrations/index.js';
import { formatTimesheetCellSymbol } from '../src/domain/leave.js';
import type { GoogleDriveClientPort, GoogleDriveFileMeta } from '../src/integrations/google-drive/google-drive.client.js';
import {
  listTimesheetPeriodKeysForRange,
  resolveTimesheetPeriod,
} from '../src/integrations/timesheets/timesheet.calendar.js';
import {
  buildTimesheetExcelCopy,
  parseTimesheetTemplate,
} from '../src/integrations/timesheets/timesheet.excel.js';
import { SYSTEM_ACTOR } from '../src/services/audit.service.js';
import { fixedClock } from '../src/shared/clock.js';
import { translateCrossPlatformPath } from '../src/shared/storage-paths.js';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('Timesheet 21->20 period calendar & symbols', () => {
  it('resolves 21st prev month -> 20th current month across leap/non-leap & cross-year boundaries', () => {
    const dec = resolveTimesheetPeriod({ year: 2026, month: 12 });
    expect(dec.periodKey).toBe('2026-12');
    expect(dec.startDate).toBe('2026-11-21');
    expect(dec.endDate).toBe('2026-12-20');
    expect(dec.days).toHaveLength(30); // Nov has 30 days -> 21..30 (10) + 1..20 (20) = 30
    expect(dec.totalDays).toBe(30);
    expect(dec.standardWorkDays).toBe(30 - dec.sundayCount);

    const jan = resolveTimesheetPeriod({ year: 2027, month: 1 });
    expect(jan.startDate).toBe('2026-12-21');
    expect(jan.endDate).toBe('2027-01-20');
    expect(jan.days).toHaveLength(31); // Dec has 31 days -> 21..31 (11) + 1..20 (20) = 31
    expect(jan.sundayCount).toBe(4);
    expect(jan.standardWorkDays).toBe(27);

    const marNonLeap = resolveTimesheetPeriod({ year: 2026, month: 3 });
    expect(marNonLeap.startDate).toBe('2026-02-21');
    expect(marNonLeap.endDate).toBe('2026-03-20');
    expect(marNonLeap.days).toHaveLength(28); // Feb 2026 has 28 days -> 8 + 20 = 28

    const marLeap = resolveTimesheetPeriod({ year: 2028, month: 3 });
    expect(marLeap.days).toHaveLength(29); // Feb 2028 has 29 days -> 9 + 20 = 29
  });

  it('assigns each date to strictly one period (day 20 -> current, day 21 -> next)', () => {
    expect(listTimesheetPeriodKeysForRange('2026-12-20', '2026-12-20')).toEqual(['2026-12']);
    expect(listTimesheetPeriodKeysForRange('2026-12-21', '2026-12-21')).toEqual(['2027-01']);
    expect(listTimesheetPeriodKeysForRange('2026-12-05', '2026-12-05')).toEqual(['2026-12']);
    expect(listTimesheetPeriodKeysForRange('2026-12-22', '2026-12-22')).toEqual(['2027-01']);
  });

  it('formats canonical HRM_System timesheet symbols accurately (+, O, P, 1/2P, 1/2)', () => {
    expect(
      formatTimesheetCellSymbol({
        isPastOrToday: true,
        defaultIsWeeklyOff: false,
        approvedLeaves: [],
        overtimeHours: 0,
      }),
    ).toBe('+');

    expect(
      formatTimesheetCellSymbol({
        isPastOrToday: false,
        defaultIsWeeklyOff: false,
        approvedLeaves: [],
        overtimeHours: 0,
      }),
    ).toBe('');

    expect(
      formatTimesheetCellSymbol({
        isPastOrToday: true,
        defaultIsWeeklyOff: true,
        approvedLeaves: [],
        overtimeHours: 0,
      }),
    ).toBe('O');

    expect(
      formatTimesheetCellSymbol({
        isPastOrToday: true,
        defaultIsWeeklyOff: false,
        approvedLeaves: [{ leaveType: 'COMPENSATORY', session: 'AFTERNOON', compHours: 4 }],
        overtimeHours: 0,
      }),
    ).toBe('-4');

    expect(
      formatTimesheetCellSymbol({
        isPastOrToday: true,
        defaultIsWeeklyOff: false,
        approvedLeaves: [],
        overtimeHours: 2.5,
      }),
    ).toBe('+2.5');

    expect(
      formatTimesheetCellSymbol({
        isPastOrToday: true,
        defaultIsWeeklyOff: false,
        approvedLeaves: [{ leaveType: 'ANNUAL', session: 'MORNING', compHours: null }],
        overtimeHours: 2,
      }),
    ).toBe('1/2P +2');
  });

  it('translates cross-platform WSL <-> Windows storage paths safely', () => {
    if (process.platform === 'win32') {
      expect(translateCrossPlatformPath('/mnt/d/Projects/soevibes/Bot_HRMB/data/a.xlsx')).toBe(
        'D:\\Projects\\soevibes\\Bot_HRMB\\data\\a.xlsx',
      );
    } else {
      expect(translateCrossPlatformPath('D:\\Projects\\soevibes\\Bot_HRMB\\data\\a.xlsx')).toBe(
        '/mnt/d/Projects/soevibes/Bot_HRMB/data/a.xlsx',
      );
    }
  });
});

describe('3-way synchronization, Timesheet Excel export, Backup & Retention', () => {
  it('synchronizes Leave + Overtime across WorkSchedule and Timesheet, exports valid Excel, runs WAL hot backup, mirrors to Drive, and applies retention rules', async () => {
    const tmpRoot = makeTempDir('bot-hrmb-sync-');
    const dbPath = path.join(tmpRoot, 'hrmb.db');
    const driveSyncDir = path.join(tmpRoot, 'gdrive-desktop');
    const db = openDatabase(dbPath);
    try {
    const mig = runMigrations(db);
    expect(mig.currentVersion).toBeGreaterThanOrEqual(23);

    // Track Google Drive API calls with an in-memory mock
    const driveUploads: Array<{ folderId: string; fileName: string; size: number }> = [];
    const driveDeleted: Array<{ folderId: string; fileName: string }> = [];
    const driveFolders = new Map<string, string>();
    let folderSeq = 1;
    const mockDriveClient: GoogleDriveClientPort = {
      async ensureFolderPath(rootId, segments) {
        const key = `${rootId}/${segments.join('/')}`;
        if (!driveFolders.has(key)) {
          driveFolders.set(key, `folder-${folderSeq++}`);
        }
        return driveFolders.get(key)!;
      },
      async upsertFile(params): Promise<GoogleDriveFileMeta> {
        driveUploads.push({
          folderId: params.folderId,
          fileName: params.fileName,
          size: params.buffer.length,
        });
        return { id: `file-${driveUploads.length}`, name: params.fileName };
      },
      async deleteFileByName(folderId, fileName) {
        driveDeleted.push({ folderId, fileName });
        return true;
      },
      async listFiles() {
        return [];
      },
    };

    const config = loadConfig({
      NODE_ENV: 'test',
      DATABASE_PATH: dbPath,
      ZALO_MODE: 'disabled',
      WORK_SCHEDULE_STORAGE_DIR: path.join(tmpRoot, 'schedules'),
      WORK_REPORT_STORAGE_DIR: path.join(tmpRoot, 'work-reports'),
      TIMESHEET_STORAGE_DIR: path.join(tmpRoot, 'timesheets'),
      WEEKLY_REPORT_STORAGE_DIR: path.join(tmpRoot, 'weekly-reports'),
      BACKUP_ENABLED: 'true',
      BACKUP_STORAGE_DIR: path.join(tmpRoot, 'backups'),
      WORK_REPORT_FILE_RETENTION_DAYS: '30',
      YEARLY_FILE_GRACE_DAYS: '31',
      GOOGLE_DRIVE_SYNC_DIR: driveSyncDir,
      GOOGLE_DRIVE_API_ENABLED: 'true',
      GOOGLE_DRIVE_FOLDER_ID: 'root-drive-folder',
    });

    const clock = fixedClock('2026-12-05T04:00:00.000Z'); // 2026-12-05 11:00 VN
    const container = createContainer(db, config, clock, {
      googleDriveClient: mockDriveClient,
    });

    const adminId = 'admin-test-1';
    const nowIso = clock.now().toISOString();
    await container.repositories.admins.insert({
      id: adminId,
      username: 'admin_test',
      passwordHash: '$argon2id$v=19$m=65536,t=3,p=4$test$test',
      fullName: 'Test Admin',
      role: 'SUPER_ADMIN',
      department: null,
      isActive: true,
      lastLoginAt: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    });
    const adminActor = {
      actorType: 'ADMIN' as const,
      adminId,
      actorLabel: 'admin_test',
      ipAddress: null,
    };

    // 1. Seed 2 employees in department BD
    const emp1 = await container.services.employees.create(
      { employeeCode: '2001', fullName: 'Nguyễn Văn An', department: 'BD', position: 'Tổ Máy' },
      SYSTEM_ACTOR,
    );
    const emp2 = await container.services.employees.create(
      { employeeCode: '2002', fullName: 'Trần Thị Bình', department: 'BD', position: 'Tổ Cảnh quan' },
      SYSTEM_ACTOR,
    );

    // 2. Upload a real WorkSchedule template (Mon..Sun, emp1 has NT on Sun, emp2 works C1 all week)
    const wsWb = new ExcelJS.Workbook();
    const wsSheet = wsWb.addWorksheet('BD');
    wsSheet.getCell('A1').value = 'CÔNG TY TEST';
    wsSheet.getCell('A2').value = 'LỊCH LÀM VIỆC\nTUẦN 49. Từ ngày 30/11 - 06/12/2026';
    wsSheet.getCell('A4').value = 'STT';
    wsSheet.getCell('B4').value = 'HỌ VÀ TÊN';
    wsSheet.getCell('C4').value = 'MÃ NV';
    wsSheet.getCell('D4').value = 'CHỨC VỤ';
    wsSheet.getCell('E4').value = 'Lịch tháng 12/2026';
    ['THỨ 2', 'THỨ 3', 'THỨ 4', 'THỨ 5', 'THỨ 6', 'THỨ 7', 'CHỦ NHẬT'].forEach((h, i) => {
      wsSheet.getCell(5, 5 + i).value = h;
      wsSheet.getCell(6, 5 + i).value = new Date(Date.UTC(2026, 10, 30 + i));
    });
    wsSheet.getCell('A7').value = 1;
    wsSheet.getCell('B7').value = 'Nguyễn Văn An';
    wsSheet.getCell('C7').value = '2001';
    wsSheet.getCell('D7').value = 'Tổ Máy';
    ['C1', 'C1', 'C1', 'C1', 'C1', 'C1', 'NT'].forEach((s, i) => {
      wsSheet.getCell(7, 5 + i).value = s;
    });
    wsSheet.getCell('A8').value = 2;
    wsSheet.getCell('B8').value = 'Trần Thị Bình';
    wsSheet.getCell('C8').value = '2002';
    wsSheet.getCell('D8').value = 'Tổ Cảnh quan';
    ['C1', 'C1', 'C1', 'C1', 'C1', 'NT', 'C1'].forEach((s, i) => {
      wsSheet.getCell(8, 5 + i).value = s;
    });
    const wsBuf = Buffer.from(await wsWb.xlsx.writeBuffer());
    await container.services.workSchedules.uploadTemplate(
      { department: 'BD', fileName: 'lich_bd.xlsx', contentBase64: wsBuf.toString('base64') },
      SYSTEM_ACTOR,
    );

    // 3. Create approved leaves + overtime
    // emp1: overtime +3h on 2026-12-03
    await container.services.overtime.recordBatch(
      {
        employeeCodes: ['2001'],
        workDate: '2026-12-03',
        hours: 3,
        workDescription: 'Sửa máy cắt green',
        source: 'ADMIN',
      },
      SYSTEM_ACTOR,
    );
    // emp1: compensatory leave -4h on 2026-12-04 (approved)
    const compLeave = (await container.services.leaveRequests.create(
      {
        employeeCode: '2001',
        leaveType: 'COMPENSATORY',
        session: 'AFTERNOON',
        startDate: '2026-12-04',
        endDate: '2026-12-04',
        compHours: 4,
        reason: 'Nghỉ bù 4h',
        source: 'ADMIN',
      },
      SYSTEM_ACTOR,
    )).request;
    await container.services.approvals.approve(compLeave.id, adminActor);

    // emp2: annual leave 1/2NP on 2026-12-02 + overtime +2h on same day
    const annualLeave = (await container.services.leaveRequests.create(
      {
        employeeCode: '2002',
        leaveType: 'ANNUAL',
        session: 'MORNING',
        startDate: '2026-12-02',
        endDate: '2026-12-02',
        reason: 'Việc nhà',
        source: 'ADMIN',
      },
      SYSTEM_ACTOR,
    )).request;
    await container.services.approvals.approve(annualLeave.id, adminActor);
    await container.services.overtime.recordBatch(
      {
        employeeCodes: ['2002'],
        workDate: '2026-12-02',
        hours: 2,
        workDescription: 'Tưới bổ sung',
        source: 'ADMIN',
      },
      SYSTEM_ACTOR,
    );

    await container.services.workSchedules.flushPendingSyncs();
    await container.services.timesheets.flushPendingSyncs();
    await container.integrations.backup.flushPendingMirrors();

    // Verify WorkSchedule reflects overtime +3h on 2026-12-03 for emp1
    const weekView = await container.services.workSchedules.getWeekView({
      department: 'BD',
      date: '2026-12-03',
    });
    const emp1WsRow = weekView.rows.find((r) => r.employeeCode === '2001')!;
    const dec03WsCell = emp1WsRow.cells.find((c) => c.date === '2026-12-03')!;
    expect(dec03WsCell.overtimeHours).toBe(3);

    // Verify Timesheet displays +3, -4, 1/2P +2, O (NT) and keeps full 1.0 workValue for comp leave
    const tsView = await container.services.timesheets.getPeriodView({
      department: 'BD',
      year: 2026,
      month: 12,
    });
    expect(tsView.period.startDate).toBe('2026-11-21');
    expect(tsView.period.endDate).toBe('2026-12-20');

    const emp1TsRow = tsView.rows.find((r) => r.employeeCode === '2001')!;
    expect(emp1TsRow.cells.find((c) => c.date === '2026-12-01')?.value).toBe('+');
    const dec03Cell = emp1TsRow.cells.find((c) => c.date === '2026-12-03')!;
    expect(dec03Cell.value).toBe('+3');
    expect(dec03Cell.workValue).toBe(1);
    expect(dec03Cell.overtimeHours).toBe(3);
    const dec04Cell = emp1TsRow.cells.find((c) => c.date === '2026-12-04')!;
    expect(dec04Cell.value).toBe('-4');
    expect(dec04Cell.workValue).toBe(1);
    // 2026-11-29 is Sunday -> default NT from WorkSchedule mapped to O with sourceCode NT
    const sunCell = emp1TsRow.cells.find((c) => c.date === '2026-11-29')!;
    expect(sunCell.value).toBe('O');
    expect(sunCell.sourceCode).toBe('NT');
    // Future date 2026-12-10 -> empty when fillFutureWorkdays=false
    expect(emp1TsRow.cells.find((c) => c.date === '2026-12-10')?.value).toBe('');

    const emp2TsRow = tsView.rows.find((r) => r.employeeCode === '2002')!;
    const emp2Dec02Cell = emp2TsRow.cells.find((c) => c.date === '2026-12-02')!;
    expect(emp2Dec02Cell.value).toBe('1/2P +2');
    expect(emp2Dec02Cell.overtimeHours).toBe(2);
    expect(emp2Dec02Cell.workValue).toBe(0.5);
    expect(emp2Dec02Cell.leaveValue).toBe(0.5);

    // Manual override CT normalizes to `+` with sourceCode `CT` + reset
    await container.services.timesheets.setCellOverride(
      { department: 'BD', employeeId: emp1.id, workDate: '2026-12-01', overrideValue: 'CT', note: 'Đi tỉnh' },
      SYSTEM_ACTOR,
    );
    const tsOverridden = await container.services.timesheets.getPeriodView({
      department: 'BD',
      year: 2026,
      month: 12,
    });
    const ovCell = tsOverridden.rows.find((r) => r.employeeCode === '2001')!.cells.find((c) => c.date === '2026-12-01')!;
    expect(ovCell.value).toBe('+');
    expect(ovCell.sourceCode).toBe('CT');
    expect(ovCell.workValue).toBe(1);
    await container.services.timesheets.clearCellOverride(
      { department: 'BD', employeeId: emp1.id, workDate: '2026-12-01' },
      SYSTEM_ACTOR,
    );

    // 4. Verify Excel export contains live formulas (COUNTIF / SUM)
    const exported = await container.services.timesheets.exportPeriodExcel({
      department: 'BD',
      periodKey: '2026-12',
    });
    expect(exported.buffer.length).toBeGreaterThan(2000);
    const exportedWb = new ExcelJS.Workbook();
    await exportedWb.xlsx.load(exported.buffer as unknown as ExcelJS.Buffer);
    expect(exportedWb.worksheets.length).toBeGreaterThan(0);
    const expWs = exportedWb.worksheets[0]!;
    const stdHeader = expWs.getCell(5, 5 + tsView.period.days.length).value;
    expect(String(stdHeader)).toContain('CÔNG');
    const workedFormulaCell = expWs.getCell(9, 5 + tsView.period.days.length + 1).value as ExcelJS.CellFormulaValue;
    expect(workedFormulaCell).toHaveProperty('formula');
    expect(workedFormulaCell.formula).toContain('"+*"');
    expect(workedFormulaCell.formula).toContain('"-*"');
    // Verify colored OT (+3) and comp leave (-4) cells in exported Excel (2026-12-03 & 2026-12-04)
    const dec03Idx = tsView.period.days.findIndex((d) => d.date === '2026-12-03');
    const dec04Idx = tsView.period.days.findIndex((d) => d.date === '2026-12-04');
    const emp1ExcelRow = 9;
    expect(expWs.getCell(emp1ExcelRow, 5 + dec03Idx).value).toBe('+3');
    expect(expWs.getCell(emp1ExcelRow, 5 + dec03Idx).numFmt).toBe('@');
    expect((expWs.getCell(emp1ExcelRow, 5 + dec03Idx).fill as ExcelJS.FillPattern).fgColor?.argb).toBe('FFCCFBF1');
    expect(expWs.getCell(emp1ExcelRow, 5 + dec04Idx).value).toBe('-4');
    expect(expWs.getCell(emp1ExcelRow, 5 + dec04Idx).numFmt).toBe('@');
    expect((expWs.getCell(emp1ExcelRow, 5 + dec04Idx).fill as ExcelJS.FillPattern).fgColor?.argb).toBe('FFFEF3C7');

    // Verify mirrored files in Google Drive Desktop dir & Drive API mock
    await container.integrations.backup.flushPendingMirrors();
    const expectedMirrorTimesheet = path.join(
      driveSyncDir,
      '04_Bang_Cham_Cong',
      '2026',
      'BCC_BD_2026-12.xlsx',
    );
    expect(fs.existsSync(expectedMirrorTimesheet)).toBe(true);
    expect(driveUploads.some((u) => u.fileName === 'BCC_BD_2026-12.xlsx')).toBe(true);
    expect(driveUploads.some((u) => u.fileName.startsWith('BD_2026-W'))).toBe(true);

    // 5. Run WAL hot backup and verify PRAGMA integrity_check on the copied DB
    const backupInfo = await container.integrations.backup.runBackupNow(SYSTEM_ACTOR);
    expect(backupInfo.fileName).toBe('hrmb_2026-12-05.db');
    expect(backupInfo.mirroredToDriveSyncDir).toBe(true);
    const backupFileOnDisk = path.join(tmpRoot, 'backups', backupInfo.fileName);
    const verifyDb = new Database(backupFileOnDisk, { readonly: true });
    const integrity = verifyDb.pragma('integrity_check', { simple: true });
    verifyDb.close();
    expect(integrity).toBe('ok');

    // 6. Test retention cleanup:
    // - Daily report older than 30 days (2026-10-15) -> MUST be deleted (local + Drive)
    // - Daily report within 30 days (2026-12-01) -> MUST be kept
    // - Weekly schedule from current year (2026) -> MUST be kept until end of year
    const dailyDir = path.join(tmpRoot, 'work-reports', 'daily');
    fs.mkdirSync(dailyDir, { recursive: true });
    const oldDailyPath = path.join(dailyDir, 'BC_BD_2026-10-15.xlsx');
    const freshDailyPath = path.join(dailyDir, 'BC_BD_2026-12-01.xlsx');
    fs.writeFileSync(oldDailyPath, Buffer.from('old-report'));
    fs.writeFileSync(freshDailyPath, Buffer.from('fresh-report'));
    await container.integrations.backup.mirrorExportedFile('DAILY_REPORT', oldDailyPath);
    await container.integrations.backup.mirrorExportedFile('DAILY_REPORT', freshDailyPath);

    const cleanupRes = await container.integrations.backup.runRetentionCleanup(clock.now());
    expect(cleanupRes.deletedDailyReportFiles).toBe(1);
    expect(fs.existsSync(oldDailyPath)).toBe(false);
    expect(fs.existsSync(freshDailyPath)).toBe(true);
    expect(
      fs.existsSync(path.join(driveSyncDir, '05_Bao_Cao_Ngay', 'BC_BD_2026-10-15.xlsx')),
    ).toBe(false);
    expect(
      fs.existsSync(path.join(driveSyncDir, '05_Bao_Cao_Ngay', 'BC_BD_2026-12-01.xlsx')),
    ).toBe(true);
    expect(driveDeleted.some((d) => d.fileName === 'BC_BD_2026-10-15.xlsx')).toBe(true);
    // Current-year timesheet MUST still exist
    expect(fs.existsSync(expectedMirrorTimesheet)).toBe(true);
    } finally {
      db.close();
    }
  });

  it('parses and exports using the real Bảng chấm công Bảo dưỡng.xlsx template when present', async () => {
    const realTemplatePath = 'C:\\Users\\HRL.IT02\\Downloads\\Bảng chấm công Bảo dưỡng.xlsx';
    if (!fs.existsSync(realTemplatePath)) {
      return; // Skip gracefully on CI/other machines
    }
    const buf = fs.readFileSync(realTemplatePath);
    const parsed = await parseTimesheetTemplate(buf);
    expect(parsed.sheetName).toBe('BP.BẢO DƯỠNG');
    expect(parsed.rows.length).toBeGreaterThanOrEqual(45);
    expect(parsed.layout.dayEndCol).toBe(55); // BC

    const period = resolveTimesheetPeriod({ year: 2026, month: 12 });
    const outBuf = await buildTimesheetExcelCopy({
      templateFilePath: realTemplatePath,
      parsedTemplate: parsed,
      period,
      rows: parsed.rows.map((r, idx) => ({
        rowNumber: r.rowNumber,
        stt: idx + 1,
        fullName: r.fullName,
        position: r.position,
        employeeCode: r.employeeCode,
        dayValues: period.days.map((_, dIdx) => (dIdx === 0 ? '+' : dIdx === 1 ? 'NT' : dIdx === 2 ? '+3' : dIdx === 3 ? '-4' : '+')),
      })),
    });

    const outWb = new ExcelJS.Workbook();
    await outWb.xlsx.load(outBuf as unknown as ExcelJS.Buffer);
    const ws = outWb.getWorksheet('BP.BẢO DƯỠNG')!;
    expect(ws.getCell('C3').value).toBe(2026);
    expect(ws.getCell('C4').value).toBe(12);
    // For 30 days (2026-11-21..2026-12-20) ending at col 55 (BC), first visible day is col 26 (Z)
    expect(ws.getColumn(25).hidden).toBe(true);
    expect(ws.getColumn(26).hidden).toBe(false);
    expect(ws.getCell(9, 26).value).toBe('+');
    expect(ws.getCell(9, 27).value).toBe('NT');
    expect(ws.getCell(9, 28).value).toBe('+3');
    expect(ws.getCell(9, 29).value).toBe('-4');
  });

  it('keeps Google Drive files and cleans orphan temp files when BACKUP_KEEP_DRIVE_ON_CLEANUP=true', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'hrmb-keep-drive-'));
    const driveSyncDir = path.join(tmpRoot, 'gdrive-sync');
    const db = openDatabase(':memory:');
    runMigrations(db);
    try {
      const deletedCalls: string[] = [];
      const mockDriveClient: GoogleDriveClientPort = {
        async ensureFolderPath(_rootId, segs) {
          return `folder-${segs.join('/')}`;
        },
        async upsertFile(p) {
          return { id: `id-${p.fileName}`, name: p.fileName };
        },
        async deleteFileByName(_folderId, fileName) {
          deletedCalls.push(fileName);
          return true;
        },
        async listFiles() {
          return [];
        },
      };

      const clock = fixedClock('2026-12-10T05:00:00.000Z');
      const config = loadConfig({
        NODE_ENV: 'test',
        LOG_LEVEL: 'silent',
        DATABASE_PATH: ':memory:',
        ZALO_MODE: 'disabled',
        BACKUP_ENABLED: 'true',
        BACKUP_STORAGE_DIR: path.join(tmpRoot, 'backups'),
        WORK_SCHEDULE_STORAGE_DIR: path.join(tmpRoot, 'schedules'),
        WORK_REPORT_STORAGE_DIR: path.join(tmpRoot, 'work-reports'),
        TIMESHEET_STORAGE_DIR: path.join(tmpRoot, 'timesheets'),
        WORK_REPORT_FILE_RETENTION_DAYS: '15',
        BACKUP_KEEP_DRIVE_ON_CLEANUP: 'true',
        GOOGLE_DRIVE_SYNC_DIR: driveSyncDir,
        GOOGLE_DRIVE_API_ENABLED: 'true',
        GOOGLE_DRIVE_FOLDER_ID: 'root-folder',
      });

      const container = createContainer(db, config, clock, { googleDriveClient: mockDriveClient });

      const dailyDir = path.join(tmpRoot, 'work-reports', 'daily');
      fs.mkdirSync(dailyDir, { recursive: true });
      const oldDailyPath = path.join(dailyDir, 'BC_BD_2026-11-10.xlsx');
      fs.writeFileSync(oldDailyPath, Buffer.from('old-daily'));
      await container.integrations.backup.mirrorExportedFile('DAILY_REPORT', oldDailyPath);

      const backupDir = path.join(tmpRoot, 'backups');
      fs.mkdirSync(backupDir, { recursive: true });
      const orphanShm = path.join(backupDir, '.tmp-hrmb_2026-12-05.db-12345-shm');
      fs.writeFileSync(orphanShm, Buffer.from('tmp'));

      const res = await container.integrations.backup.runRetentionCleanup(clock.now());
      expect(container.integrations.backup.getStatus().googleDriveFolderUrl).toBe(
        'https://drive.google.com/drive/folders/root-folder?usp=sharing',
      );
      expect(res.deletedDailyReportFiles).toBe(1);
      expect(res.deletedDriveFiles).toBe(0);
      expect(fs.existsSync(oldDailyPath)).toBe(false);
      expect(fs.existsSync(orphanShm)).toBe(false);
      expect(fs.existsSync(path.join(driveSyncDir, '05_Bao_Cao_Ngay', 'BC_BD_2026-11-10.xlsx'))).toBe(
        true,
      );
      expect(deletedCalls).toHaveLength(0);
    } finally {
      db.close();
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});
