import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { createContainer } from '../src/container.js';
import { parseWorkScheduleTemplate } from '../src/integrations/work-schedules/work-schedule.excel.js';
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
  throw new Error('Book1.xlsx sample file not found for work-schedule fidelity test.');
}

function sha256File(filePath: string): string {
  return createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

async function loginAs(
  app: FastifyInstance,
  username: string,
  password: string,
): Promise<{ cookie: string; csrf: string }> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { username, password },
  });
  expect(res.statusCode).toBe(200);
  const rawSetCookie = res.headers['set-cookie'];
  const cookies = Array.isArray(rawSetCookie) ? rawSetCookie : [rawSetCookie!];
  const sessionCookie = cookies.find((c) => c.startsWith('hrmb_session='))!.split(';')[0]!;
  const csrfCookie = cookies.find((c) => c.startsWith('hrmb_csrf='))!.split(';')[0]!;
  const csrf = csrfCookie.split('=')[1]!;
  return { cookie: `${sessionCookie}; ${csrfCookie}`, csrf };
}

describe('Task 08.3 – Work Schedule Excel Engine, Auto-Sync & RBAC API', () => {
  let ctx: TestContext | null = null;
  let app: FastifyInstance | null = null;
  const tmpDirs: string[] = [];

  function makeStorageDir(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hrmb-ws-test-'));
    tmpDirs.push(dir);
    return dir;
  }

  afterEach(async () => {
    if (app) {
      await app.close();
      app = null;
    }
    ctx?.cleanup();
    ctx = null;
    while (tmpDirs.length > 0) {
      fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
    }
  });

  it('parses Book1.xlsx accurately, preserves 100% Excel formatting on weekly copies, applies only APPROVED leaves, and restores on cancel', async () => {
    const book1Path = resolveBook1Path();
    const book1Buffer = fs.readFileSync(book1Path);
    const parsed = await parseWorkScheduleTemplate(book1Buffer);

    expect(parsed.rows.length).toBeGreaterThanOrEqual(51);
    expect(parsed.rows[0]!.fullName).toBe('Bùi Văn Tiền');
    expect(parsed.rows[0]!.position).toBe('TBP');
    expect(parsed.rows[1]!.employeeCode).toBe('2003');
    expect(parsed.rows[1]!.fullName).toBe('Nguyễn Thị Kim Ngân');
    expect(parsed.rows[1]!.defaultShifts[6]!.value).toBe('NT');
    expect(parsed.legend.items.length).toBeGreaterThan(5);
    expect(parsed.legend.notes.length).toBeGreaterThan(0);

    const storageDir = makeStorageDir();
    const clock = fixedClock('2026-11-23T02:00:00.000Z'); // 2026-W48 (2026-11-23..2026-11-29)
    ctx = await createTestContext({
      clock,
      configOverrides: {
        workSchedule: { storageDir },
      },
    });
    ctx.container = createContainer(ctx.container.db, ctx.container.config, clock);

    // Upload Book1.xlsx as master template for BD
    const tplSummary = await ctx.container.services.workSchedules.uploadTemplate(
      {
        department: 'BD',
        fileName: 'Book1.xlsx',
        contentBase64: book1Buffer.toString('base64'),
      },
      ctx.adminActor,
    );
    expect(tplSummary.employeeCount).toBe(parsed.rows.length);

    const savedTemplateRecord =
      (await ctx.container.repositories.workSchedules.findActiveTemplateByDepartment('BD'))!;
    const masterHashBefore = sha256File(savedTemplateRecord.filePath);

    // Create employees matching Book1.xlsx (by code and by name for blank code)
    ctx.container.services.employees.create(
      {
        employeeCode: '2003',
        fullName: 'Nguyễn Thị Kim Ngân',
        department: 'BD',
        position: 'AD',
        leaveBalance: { year: 2026, annualLimitDays: 15, monthlyLimitDays: 2, openingBalanceDays: 15 },
      },
      ctx.adminActor,
    );
    ctx.container.services.employees.create(
      {
        employeeCode: 'BD_NEW_01',
        fullName: 'Bùi Văn Tiền',
        department: 'BD',
        position: 'TBP',
        leaveBalance: { year: 2026, annualLimitDays: 15, monthlyLimitDays: 2, openingBalanceDays: 15 },
      },
      ctx.adminActor,
    );
    ctx.container.services.employees.create(
      {
        employeeCode: '2002',
        fullName: 'Nguyễn Xuân Thuỷ',
        department: 'BD',
        position: 'TT. Phun tưới & BVTV',
        leaveBalance: { year: 2026, annualLimitDays: 15, monthlyLimitDays: 2, openingBalanceDays: 15 },
      },
      ctx.adminActor,
    );

    // 1. Half-day ANNUAL approved -> '1/2NP' on Tue 2026-11-24 (row 11, col G)
    const rAnnualHalf = await ctx.container.services.leaveRequests.create(
      {
        employeeCode: '2003',
        leaveType: 'ANNUAL',
        session: 'MORNING',
        startDate: '2026-11-24',
        reason: 'Việc gia đình',
      },
      ctx.adminActor,
    );
    await ctx.container.services.approvals.approve(rAnnualHalf.request.id, ctx.adminActor);

    // 2. Full-day UNPAID approved -> 'OL' on Mon 2026-11-23 for Bùi Văn Tiền (matched by name!)
    const rUnpaid = await ctx.container.services.leaveRequests.create(
      {
        employeeCode: 'BD_NEW_01',
        leaveType: 'UNPAID',
        session: 'FULL_DAY',
        startDate: '2026-11-23',
        reason: 'Việc riêng',
      },
      ctx.adminActor,
    );
    await ctx.container.services.approvals.approve(rUnpaid.request.id, ctx.adminActor);

    // 3. Half-day HOLIDAY approved -> '1/2L' on Wed 2026-11-25 for 2003
    const rHolidayHalf = await ctx.container.services.leaveRequests.create(
      {
        employeeCode: '2003',
        leaveType: 'HOLIDAY',
        session: 'AFTERNOON',
        startDate: '2026-11-25',
        reason: 'Nghỉ nửa lễ',
      },
      ctx.adminActor,
    );
    await ctx.container.services.approvals.approve(rHolidayHalf.request.id, ctx.adminActor);

    // 4. Full-day COMPENSATORY approved -> 'NB' on Thu 2026-11-26 for 2003
    const rComp = await ctx.container.services.leaveRequests.create(
      {
        employeeCode: '2003',
        leaveType: 'COMPENSATORY',
        session: 'FULL_DAY',
        startDate: '2026-11-26',
        reason: 'Nghỉ bù',
      },
      ctx.adminActor,
    );
    await ctx.container.services.approvals.approve(rComp.request.id, ctx.adminActor);

    // 5. PENDING request -> MUST NOT appear on web view or exported Excel!
    await ctx.container.services.leaveRequests.create(
      {
        employeeCode: '2002',
        leaveType: 'ANNUAL',
        session: 'FULL_DAY',
        startDate: '2026-11-23',
        reason: 'Chờ duyệt không được hiện',
      },
      ctx.adminActor,
    );

    const view = await ctx.container.services.workSchedules.getWeekView({
      department: 'BD',
      weekKey: '2026-W48',
    });
    expect(view.hasTemplate).toBe(true);
    expect(view.rows).toHaveLength(parsed.rows.length);

    const tienRow = view.rows[0]!;
    expect(tienRow.cells[0]!.effectiveValue).toBe('OL');
    expect(tienRow.cells[0]!.isOverridden).toBe(true);
    expect(tienRow.cells[6]!.effectiveValue).toBe('NT'); // Default NT preserved

    const nganRow = view.rows[1]!;
    expect(nganRow.cells[1]!.effectiveValue).toBe('1/2NP');
    expect(nganRow.cells[2]!.effectiveValue).toBe('1/2L');
    expect(nganRow.cells[3]!.effectiveValue).toBe('NB');
    expect(nganRow.totalNp).toBe(0.5);
    expect(nganRow.totalNb).toBe(1);

    const thuyRow = view.rows[2]!;
    // PENDING request must NOT override default G4.5
    expect(thuyRow.cells[0]!.effectiveValue).toBe('G4.5');
    expect(thuyRow.cells[0]!.isOverridden).toBe(false);

    // Export Excel and verify 100% original format fidelity
    const exported = await ctx.container.services.workSchedules.exportWeekExcel({
      department: 'BD',
      weekKey: '2026-W48',
    });

    const origWb = new ExcelJS.Workbook();
    await origWb.xlsx.load(book1Buffer as unknown as ExcelJS.Buffer);
    const origWs = origWb.worksheets[0]!;

    const outWb = new ExcelJS.Workbook();
    await outWb.xlsx.load(exported.buffer as unknown as ExcelJS.Buffer);
    const outWs = outWb.worksheets[0]!;

    // Image logo, merged cells, legend, font preserved
    expect(outWs.getImages().length).toBe(origWs.getImages().length);
    expect([...outWs.model.merges].sort()).toEqual([...origWs.model.merges].sort());
    expect(outWs.getCell('F2').value).toBe(origWs.getCell('F2').value);
    expect(outWs.getCell('F2').font?.name).toBe('Times New Roman');
    expect(outWs.getCell('Q9').value).toBe('KÝ HIỆU:');
    expect(outWs.getCell('T11').value).toBe('NP');
    expect(outWs.getCell('B10').value).toEqual(origWs.getCell('B10').value);

    // Updated cell values & totals
    expect(outWs.getCell('F10').value).toBe('OL');
    expect(outWs.getCell('F10').font?.name).toBe('Times New Roman');
    expect(outWs.getCell('G11').value).toBe('1/2NP');
    expect(outWs.getCell('H11').value).toBe('1/2L');
    expect(outWs.getCell('I11').value).toBe('NB');
    expect(outWs.getCell('M11').value).toBe(1);
    expect(outWs.getCell('N11').value).toBe(0.5);
    expect(outWs.getCell('F12').value).toBe('G4.5'); // PENDING excluded

    // Master template file must NEVER be modified
    expect(sha256File(savedTemplateRecord.filePath)).toBe(masterHashBefore);

    // Cancel approved leave -> auto-sync restores default shift
    await ctx.container.services.leaveRequests.cancelRequest(
      {
        employeeCode: '2003',
        leaveType: 'ANNUAL',
        startDate: '2026-11-24',
        endDate: '2026-11-24',
        session: 'MORNING',
      },
      { actorType: 'BOT', adminId: null, ipAddress: null },
    );

    const viewAfterCancel = await ctx.container.services.workSchedules.getWeekView({
      department: 'BD',
      weekKey: '2026-W48',
    });
    expect(viewAfterCancel.rows[1]!.cells[1]!.effectiveValue).toBe('HC');
    expect(viewAfterCancel.rows[1]!.cells[1]!.isOverridden).toBe(false);
    expect(viewAfterCancel.rows[1]!.totalNp).toBe(0);
  });

  it('enforces RBAC & anti-IDOR on /api/work-schedules endpoints', async () => {
    const book1Buffer = fs.readFileSync(resolveBook1Path());
    const storageDir = makeStorageDir();
    const clock = fixedClock('2026-11-23T02:00:00.000Z');
    ctx = await createTestContext({
      clock,
      configOverrides: { workSchedule: { storageDir } },
    });
    ctx.container = createContainer(ctx.container.db, ctx.container.config, clock);
    app = await buildApp(ctx.container);

    await ctx.container.services.adminUsers.create(
      {
        username: 'hcns',
        password: 'Password123456',
        fullName: 'Quản lý HCNS',
        role: 'DEPARTMENT_MANAGER',
        department: 'HCNS',
      },
      ctx.adminActor,
    );

    const adminAuth = await loginAs(app, ctx.adminCredentials.username, ctx.adminCredentials.password);
    const hcnsAuth = await loginAs(app, 'hcns', 'Password123456');

    // SUPER_ADMIN uploads template for BD
    const uploadBd = await app.inject({
      method: 'POST',
      url: '/api/work-schedules/templates/upload',
      headers: { cookie: adminAuth.cookie, 'x-csrf-token': adminAuth.csrf },
      payload: {
        department: 'BD',
        fileName: 'Book1.xlsx',
        contentBase64: book1Buffer.toString('base64'),
      },
    });
    expect(uploadBd.statusCode).toBe(201);

    // HCNS manager blocked from uploading, viewing, syncing, or exporting BD schedule
    const hcnsUploadBd = await app.inject({
      method: 'POST',
      url: '/api/work-schedules/templates/upload',
      headers: { cookie: hcnsAuth.cookie, 'x-csrf-token': hcnsAuth.csrf },
      payload: {
        department: 'BD',
        fileName: 'Book1.xlsx',
        contentBase64: book1Buffer.toString('base64'),
      },
    });
    expect(hcnsUploadBd.statusCode).toBe(403);

    const hcnsViewBd = await app.inject({
      method: 'GET',
      url: '/api/work-schedules/week?department=BD&weekKey=2026-W48',
      headers: { cookie: hcnsAuth.cookie },
    });
    expect(hcnsViewBd.statusCode).toBe(403);

    const hcnsExportBd = await app.inject({
      method: 'GET',
      url: '/api/work-schedules/week/export?department=BD&weekKey=2026-W48',
      headers: { cookie: hcnsAuth.cookie },
    });
    expect(hcnsExportBd.statusCode).toBe(403);

    // HCNS manager can view own department (returns hasTemplate: false cleanly) and upload own template
    const hcnsViewOwn = await app.inject({
      method: 'GET',
      url: '/api/work-schedules/week?weekKey=2026-W48',
      headers: { cookie: hcnsAuth.cookie },
    });
    expect(hcnsViewOwn.statusCode).toBe(200);
    expect(hcnsViewOwn.json().data.hasTemplate).toBe(false);
    expect(hcnsViewOwn.json().data.department).toBe('HCNS');

    const hcnsUploadOwn = await app.inject({
      method: 'POST',
      url: '/api/work-schedules/templates/upload',
      headers: { cookie: hcnsAuth.cookie, 'x-csrf-token': hcnsAuth.csrf },
      payload: {
        fileName: 'Lich_HCNS.xlsx',
        contentBase64: book1Buffer.toString('base64'),
      },
    });
    expect(hcnsUploadOwn.statusCode).toBe(201);
    expect(hcnsUploadOwn.json().data.department).toBe('HCNS');

    // SUPER_ADMIN can export BD Excel
    const adminExportBd = await app.inject({
      method: 'GET',
      url: '/api/work-schedules/week/export?department=BD&weekKey=2026-W48',
      headers: { cookie: adminAuth.cookie },
    });
    expect(adminExportBd.statusCode).toBe(200);
    expect(adminExportBd.headers['content-type']).toBe(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
  });
});
