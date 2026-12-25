import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { afterEach, describe, expect, it } from 'vitest';
import { createContainer } from '../src/container.js';
import { fixedClock } from '../src/shared/clock.js';
import { createTestContext, type TestContext } from './helpers.js';

function resolveBook1Path(): string {
  const candidates = [
    'C:\\Users\\HRL.IT02\\Downloads\\Book1.xlsx',
    '/mnt/c/Users/HRL.IT02/Downloads/Book1.xlsx',
    path.resolve(process.cwd(), 'data/schedules/templates/BD/06a5c217-84f0-41be-9b88-bb1a196e4ffd.xlsx'),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  throw new Error('Book1.xlsx sample file not found for cross-table sync tests.');
}

describe('Employee cross-table sync & Lê vs Lệ strict matching', () => {
  let ctx: TestContext | null = null;
  const tmpDirs: string[] = [];

  function makeStorageDir(prefix: string): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    tmpDirs.push(dir);
    return dir;
  }

  afterEach(() => {
    ctx?.cleanup();
    ctx = null;
    while (tmpDirs.length > 0) {
      fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
    }
  });

  it('syncs newly added employee to WorkSchedule (Web + Excel + NT rotation), Timesheet, and Daily Plan, and syncs edits/deactivation', async () => {
    const book1Buffer = fs.readFileSync(resolveBook1Path());
    const wsDir = makeStorageDir('hrmb-sync-ws-');
    const tsDir = makeStorageDir('hrmb-sync-ts-');
    const wrDir = makeStorageDir('hrmb-sync-wr-');
    const clock = fixedClock('2026-12-21T02:00:00.000Z'); // 2026-W52 anchor week

    ctx = await createTestContext({
      clock,
      configOverrides: {
        workSchedule: { storageDir: wsDir },
        timesheet: { storageDir: tsDir },
        workReport: { storageDir: wrDir },
      },
    });
    ctx.container = createContainer(ctx.container.db, ctx.container.config, clock);

    await ctx.container.services.workSchedules.uploadTemplate(
      { department: 'BD', fileName: 'Book1.xlsx', contentBase64: book1Buffer.toString('base64') },
      ctx.adminActor,
    );

    // Seed an existing template employee so we can verify edit & deactivate sync
    const empThuy = await ctx.container.services.employees.create(
      {
        employeeCode: '2002',
        fullName: 'Nguyễn Xuân Thuỷ',
        department: 'BD',
        position: 'TT. Phun tưới & BVTV',
        teamName: 'Tổ Phun tưới & BVTV',
      },
      ctx.adminActor,
    );

    // 1. Add a BRAND NEW employee not in Book1.xlsx
    const empNew = await ctx.container.services.employees.create(
      {
        employeeCode: '9901',
        fullName: 'Trần Văn Mới',
        department: 'BD',
        position: 'Cảnh quan',
        teamName: 'Tổ Cảnh quan',
      },
      ctx.adminActor,
    );
    await ctx.container.services.balances.postManualTransaction(
      empNew.id,
      2026,
      { type: 'ADJUSTMENT', amountDays: 10, notes: 'Seed balance' },
      ctx.adminActor,
    );

    // WorkSchedule W52 (anchor week): 9901 appears with isDynamicEmployee=true and Cảnh quan shifts (G5x5, G3, NT)
    const w52 = await ctx.container.services.workSchedules.getWeekView({
      department: 'BD',
      weekKey: '2026-W52',
    });
    const newRowW52 = w52.rows.find((r) => r.employeeCode === '9901');
    expect(newRowW52).toBeDefined();
    expect(newRowW52!.isDynamicEmployee).toBe(true);
    expect(newRowW52!.cells.map((c) => c.defaultValue)).toEqual([
      'G5',
      'G5',
      'G5',
      'G5',
      'G5',
      'G3',
      'NT',
    ]);

    // Check weekly off detection includes new employee on Sunday (W52) and Saturday (odd week W53)
    const offSunW52 = await ctx.container.services.workSchedules.getWeeklyOffEmployeesForDate('2026-12-27');
    expect(offSunW52.some((e) => e.employeeCode === '9901')).toBe(true);
    const offSatW53 = await ctx.container.services.workSchedules.getWeeklyOffEmployeesForDate('2027-01-02');
    expect(offSatW53.some((e) => e.employeeCode === '9901')).toBe(true);

    // Approve NP on Mon 2026-12-21 for 9901 -> visible in Web view AND exported Excel (pink fill FFF5B7C0)
    const rNp = await ctx.container.services.leaveRequests.create(
      {
        employeeCode: '9901',
        leaveType: 'ANNUAL',
        session: 'FULL_DAY',
        startDate: '2026-12-21',
        reason: 'Nghỉ phép NV mới',
      },
      ctx.adminActor,
    );
    await ctx.container.services.approvals.approve(rNp.request.id, ctx.adminActor);

    const w52AfterLeave = await ctx.container.services.workSchedules.getWeekView({
      department: 'BD',
      weekKey: '2026-W52',
    });
    const newRowAfterLeave = w52AfterLeave.rows.find((r) => r.employeeCode === '9901')!;
    expect(newRowAfterLeave.cells[0]!.effectiveValue).toBe('NP');

    const exportedWs = await ctx.container.services.workSchedules.exportWeekExcel({
      department: 'BD',
      weekKey: '2026-W52',
    });
    const wbWs = new ExcelJS.Workbook();
    await wbWs.xlsx.load(exportedWs.buffer as unknown as ExcelJS.Buffer);
    const sheetWs = wbWs.worksheets[0]!;
    let foundNewExcelRow = 0;
    sheetWs.eachRow((row, rNum) => {
      if (String(row.getCell(4).value ?? '').trim() === '9901') {
        foundNewExcelRow = rNum;
      }
    });
    expect(foundNewExcelRow).toBeGreaterThan(0);
    expect(sheetWs.getCell(foundNewExcelRow, 3).value).toBe('Trần Văn Mới');
    expect(sheetWs.getCell(foundNewExcelRow, 6).value).toBe('NP');
    expect((sheetWs.getCell(foundNewExcelRow, 6).fill as ExcelJS.FillPattern).fgColor?.argb).toBe(
      'FFF5B7C0',
    );

    // Timesheet includes 9901 with canonical O (sourceCode: NT) from rotated WorkSchedule
    const tsView = await ctx.container.services.timesheets.getPeriodView({
      department: 'BD',
      year: 2027,
      month: 1,
    });
    const tsNewRow = tsView.rows.find((r) => r.employeeCode === '9901');
    expect(tsNewRow).toBeDefined();
    expect(tsNewRow!.cells.find((c) => c.date === '2026-12-27')).toMatchObject({
      value: 'O',
      sourceCode: 'NT',
    });
    expect(tsNewRow!.cells.find((c) => c.date === '2027-01-02')).toMatchObject({
      value: 'O',
      sourceCode: 'NT',
    });

    // Daily Plan layout includes 9901 in TỔ CẢNH QUAN
    const dailyView = await ctx.container.services.workReports.getDailyView('2026-12-21');
    const cqBlock = dailyView.nextDayPlan.layout.blocks.find((b) => b.teamKey === 'TO_CANH_QUAN');
    expect(cqBlock?.rows.some((r) => r.employeeCode === '9901')).toBe(true);
    const cqHc = dailyView.headcounts.find((h) => h.teamKey === 'TO_CANH_QUAN');
    expect(cqHc?.totalEmployees).toBeGreaterThanOrEqual(1);

    // 2. Edit name of existing template employee -> syncs to both WorkSchedule and Timesheet
    await ctx.container.services.employees.update(
      empThuy.id,
      { fullName: 'Nguyễn Xuân Thuỷ Đã Sửa' },
      ctx.adminActor,
    );
    const w52Renamed = await ctx.container.services.workSchedules.getWeekView({
      department: 'BD',
      weekKey: '2026-W52',
    });
    expect(w52Renamed.rows.find((r) => r.employeeCode === '2002')?.fullName).toBe(
      'Nguyễn Xuân Thuỷ Đã Sửa',
    );
    const tsRenamed = await ctx.container.services.timesheets.getPeriodView({
      department: 'BD',
      year: 2027,
      month: 1,
    });
    expect(tsRenamed.rows.find((r) => r.employeeCode === '2002')?.fullName).toBe(
      'Nguyễn Xuân Thuỷ Đã Sửa',
    );

    // 3. Deactivate template employee -> hidden from both WorkSchedule and Timesheet
    await ctx.container.services.employees.update(empThuy.id, { isActive: false }, ctx.adminActor);
    const w52Deactivated = await ctx.container.services.workSchedules.getWeekView({
      department: 'BD',
      weekKey: '2026-W52',
    });
    expect(w52Deactivated.rows.some((r) => r.employeeCode === '2002')).toBe(false);
    const tsDeactivated = await ctx.container.services.timesheets.getPeriodView({
      department: 'BD',
      year: 2027,
      month: 1,
    });
    expect(tsDeactivated.rows.some((r) => r.employeeCode === '2002')).toBe(false);
  });

  it('never assigns Nguyễn Thị Lê (2035) leave on 2026-12-22 to Nguyễn Thị Lệ (2021) in Daily Plan Excel', async () => {
    const wrDir = makeStorageDir('hrmb-le-plan-');
    const clock = fixedClock('2026-12-21T02:00:00.000Z');
    ctx = await createTestContext({
      clock,
      configOverrides: { workReport: { storageDir: wrDir } },
    });
    ctx.container = createContainer(ctx.container.db, ctx.container.config, clock);

    const empLe = await ctx.container.services.employees.create(
      {
        employeeCode: '2035',
        fullName: 'Nguyễn Thị Lê',
        department: 'BD',
        position: 'Lái máy',
        teamName: 'Tổ Máy',
      },
      ctx.adminActor,
    );
    await ctx.container.services.employees.create(
      {
        employeeCode: '2021',
        fullName: 'Nguyễn Thị Lệ',
        department: 'BD',
        position: 'Cảnh quan',
        teamName: 'Tổ Cảnh quan',
      },
      ctx.adminActor,
    );
    await ctx.container.services.balances.postManualTransaction(
      empLe.id,
      2026,
      { type: 'ADJUSTMENT', amountDays: 10, notes: 'Seed balance' },
      ctx.adminActor,
    );

    const lv = await ctx.container.services.leaveRequests.create(
      {
        employeeCode: '2035',
        leaveType: 'ANNUAL',
        session: 'FULL_DAY',
        startDate: '2026-12-22',
        reason: 'Việc gia đình',
      },
      ctx.adminActor,
    );
    await ctx.container.services.approvals.approve(lv.request.id, ctx.adminActor);

    const planPath = await ctx.container.services.workReports.syncDailyPlanExcel('2026-12-22');
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(planPath);
    const ws = wb.worksheets[0]!;

    const tasksByName = new Map<string, string>();
    ws.eachRow((row) => {
      const name = String(row.getCell(3).value ?? '').trim();
      const task1 = String(row.getCell(4).value ?? '').trim();
      if (name === 'Nguyễn Thị Lê' || name === 'Nguyễn Thị Lệ') {
        tasksByName.set(name, task1);
      }
    });

    expect(tasksByName.get('Nguyễn Thị Lê')).toBe('Nghỉ phép');
    expect(tasksByName.get('Nguyễn Thị Lệ')).toBe('');
  });
});
