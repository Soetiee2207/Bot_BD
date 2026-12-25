import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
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
  throw new Error('Book1.xlsx sample file not found for tests.');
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

describe('Task 09.1 – Auto-Extracted Positions, Sync to Employees & Filter API', () => {
  let ctx: TestContext | null = null;
  let app: FastifyInstance | null = null;
  const tmpDirs: string[] = [];

  function makeStorageDir(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hrmb-pos-test-'));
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

  it('auto-extracts positions on template upload, syncs employees.position, enforces RBAC on /api/positions, and filters employees + leave requests by position', async () => {
    const book1Buffer = fs.readFileSync(resolveBook1Path());
    const storageDir = makeStorageDir();
    const clock = fixedClock('2026-11-23T02:00:00.000Z');
    ctx = await createTestContext({
      clock,
      configOverrides: { workSchedule: { storageDir } },
    });
    ctx.container = createContainer(ctx.container.db, ctx.container.config, clock);
    app = await buildApp(ctx.container);

    // Create BD & HCNS managers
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

    // Create BD employees without position yet, plus one HCNS employee with a distinct position
    const empNgan = await ctx.container.services.employees.create(
      {
        employeeCode: '2003',
        fullName: 'Nguyễn Thị Kim Ngân',
        department: 'BD',
      },
      ctx.adminActor,
    );
    const empThuy = await ctx.container.services.employees.create(
      {
        employeeCode: '2002',
        fullName: 'Nguyễn Xuân Thuỷ',
        department: 'BD',
      },
      ctx.adminActor,
    );
    await ctx.container.services.employees.create(
      {
        employeeCode: '9001',
        fullName: 'Nhân viên HCNS',
        department: 'HCNS',
        position: 'Chuyên viên Nhân sự',
      },
      ctx.adminActor,
    );

    const adminAuth = await loginAs(app, ctx.adminCredentials.username, ctx.adminCredentials.password);
    const hcnsAuth = await loginAs(app, 'hcns', 'Password123456');

    // Upload Book1.xlsx for BD
    const uploadRes = await app.inject({
      method: 'POST',
      url: '/api/work-schedules/templates/upload',
      headers: { cookie: adminAuth.cookie, 'x-csrf-token': adminAuth.csrf },
      payload: {
        department: 'BD',
        fileName: 'Book1.xlsx',
        contentBase64: book1Buffer.toString('base64'),
      },
    });
    expect(uploadRes.statusCode).toBe(201);

    // Employees in BD should now have synced positions
    expect((await ctx.container.services.employees.getById(empNgan.id)).position).toBe('AD');
    expect((await ctx.container.services.employees.getById(empThuy.id)).position).toBe(
      'TT. Phun tưới & BVTV',
    );

    // GET /api/positions?department=BD returns extracted positions in order
    const posBdRes = await app.inject({
      method: 'GET',
      url: '/api/positions?department=BD',
      headers: { cookie: adminAuth.cookie },
    });
    expect(posBdRes.statusCode).toBe(200);
    const bdPositions = posBdRes.json().data as string[];
    expect(bdPositions).toContain('TBP');
    expect(bdPositions).toContain('AD');
    expect(bdPositions).toContain('Lái máy');
    expect(bdPositions).toContain('Cảnh quan');
    expect(bdPositions).not.toContain('Chuyên viên Nhân sự');

    // HCNS manager sees only HCNS positions and is blocked from querying BD positions
    const hcnsPosRes = await app.inject({
      method: 'GET',
      url: '/api/positions',
      headers: { cookie: hcnsAuth.cookie },
    });
    expect(hcnsPosRes.statusCode).toBe(200);
    expect(hcnsPosRes.json().data).toEqual(['Chuyên viên Nhân sự']);

    const hcnsForbiddenPos = await app.inject({
      method: 'GET',
      url: '/api/positions?department=BD',
      headers: { cookie: hcnsAuth.cookie },
    });
    expect(hcnsForbiddenPos.statusCode).toBe(403);

    // Filter employees by position
    const empFilterRes = await app.inject({
      method: 'GET',
      url: '/api/employees?position=AD',
      headers: { cookie: adminAuth.cookie },
    });
    expect(empFilterRes.statusCode).toBe(200);
    expect(empFilterRes.json().data.map((e: { employeeCode: string }) => e.employeeCode)).toEqual([
      '2003',
    ]);

    // Create leave requests for both BD employees and filter leave-requests by position
    await ctx.container.services.leaveRequests.create(
      {
        employeeCode: '2003',
        leaveType: 'ANNUAL',
        session: 'FULL_DAY',
        startDate: '2026-11-24',
        reason: 'Việc riêng',
      },
      ctx.adminActor,
    );
    await ctx.container.services.leaveRequests.create(
      {
        employeeCode: '2002',
        leaveType: 'ANNUAL',
        session: 'FULL_DAY',
        startDate: '2026-11-25',
        reason: 'Việc nhà',
      },
      ctx.adminActor,
    );

    const lrFilterRes = await app.inject({
      method: 'GET',
      url: '/api/leave-requests?position=AD',
      headers: { cookie: adminAuth.cookie },
    });
    expect(lrFilterRes.statusCode).toBe(200);
    expect(lrFilterRes.json().data).toHaveLength(1);
    expect(lrFilterRes.json().data[0].employee.employeeCode).toBe('2003');
  });
});

describe('Task 09.2 – Weekly NT Swap Logic (Preserve Default NT vs Swap Weekend NT)', () => {
  let ctx: TestContext | null = null;
  const tmpDirs: string[] = [];

  function makeStorageDir(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hrmb-nt-swap-'));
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

  it('keeps default NT when no WEEKLY leave exists, swaps weekend NT to sibling weekend shift when WEEKLY is approved, and restores on cancel', async () => {
    const book1Buffer = fs.readFileSync(resolveBook1Path());
    const storageDir = makeStorageDir();
    // Mon 2026-11-23 (2026-W48: 2026-11-23 .. 2026-11-29)
    const clock = fixedClock('2026-11-23T02:00:00.000Z');
    ctx = await createTestContext({
      clock,
      configOverrides: { workSchedule: { storageDir } },
    });
    ctx.container = createContainer(ctx.container.db, ctx.container.config, clock);

    await ctx.container.services.workSchedules.uploadTemplate(
      {
        department: 'BD',
        fileName: 'Book1.xlsx',
        contentBase64: book1Buffer.toString('base64'),
      },
      ctx.adminActor,
    );

    // 2002 Nguyễn Xuân Thuỷ: default T2-T6=G4.5, T7=NT, CN=G3
    await ctx.container.services.employees.create(
      {
        employeeCode: '2002',
        fullName: 'Nguyễn Xuân Thuỷ',
        department: 'BD',
        position: 'TT. Phun tưới & BVTV',
      },
      ctx.adminActor,
    );
    // BD_NEW_01 Bùi Văn Tiền: default T2-T7=HC, CN=NT
    await ctx.container.services.employees.create(
      {
        employeeCode: 'BD_NEW_01',
        fullName: 'Bùi Văn Tiền',
        department: 'BD',
        position: 'TBP',
      },
      ctx.adminActor,
    );

    // 1. Before any WEEKLY leave: default NT stays untouched
    const initialView = await ctx.container.services.workSchedules.getWeekView({
      department: 'BD',
      weekKey: '2026-W48',
    });
    const thuyInit = initialView.rows.find((r) => r.employeeCode === '2002')!;
    expect(thuyInit.cells[5]!.effectiveValue).toBe('NT'); // Sat
    expect(thuyInit.cells[6]!.effectiveValue).toBe('G3'); // Sun
    const tienInit = initialView.rows.find((r) => r.fullName === 'Bùi Văn Tiền')!;
    expect(tienInit.cells[5]!.effectiveValue).toBe('HC'); // Sat
    expect(tienInit.cells[6]!.effectiveValue).toBe('NT'); // Sun

    // 2. Thuỷ takes WEEKLY leave on Wed 2026-11-25 (auto-APPROVED) -> Sat swaps NT -> G3!
    await ctx.container.services.leaveRequests.create(
      {
        employeeCode: '2002',
        leaveType: 'WEEKLY',
        session: 'FULL_DAY',
        startDate: '2026-11-25',
      },
      ctx.adminActor,
    );
    // Tiền takes WEEKLY leave on Tue 2026-11-24 (auto-APPROVED) -> Sun swaps NT -> HC!
    await ctx.container.services.leaveRequests.create(
      {
        employeeCode: 'BD_NEW_01',
        leaveType: 'WEEKLY',
        session: 'FULL_DAY',
        startDate: '2026-11-24',
      },
      ctx.adminActor,
    );

    const swappedView = await ctx.container.services.workSchedules.getWeekView({
      department: 'BD',
      weekKey: '2026-W48',
    });
    const thuySwapped = swappedView.rows.find((r) => r.employeeCode === '2002')!;
    expect(thuySwapped.cells[2]!.effectiveValue).toBe('NT'); // Wed
    expect(thuySwapped.cells[2]!.isOverridden).toBe(true);
    expect(thuySwapped.cells[5]!.effectiveValue).toBe('G3'); // Sat swapped from NT to Sun's G3
    expect(thuySwapped.cells[5]!.isWeeklySwapped).toBe(true);
    expect(thuySwapped.cells[6]!.effectiveValue).toBe('G3'); // Sun unchanged

    const tienSwapped = swappedView.rows.find((r) => r.fullName === 'Bùi Văn Tiền')!;
    expect(tienSwapped.cells[1]!.effectiveValue).toBe('NT'); // Tue
    expect(tienSwapped.cells[1]!.isOverridden).toBe(true);
    expect(tienSwapped.cells[6]!.effectiveValue).toBe('HC'); // Sun swapped from NT to Sat's HC
    expect(tienSwapped.cells[6]!.isWeeklySwapped).toBe(true);

    // Check exported Excel file reflects the swap & removes old green NT fill
    const exported = await ctx.container.services.workSchedules.exportWeekExcel({
      department: 'BD',
      weekKey: '2026-W48',
    });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(exported.buffer as unknown as ExcelJS.Buffer);
    const ws = wb.worksheets[0]!;

    // Row 12 is Nguyễn Xuân Thuỷ (F=Mon..L=Sun)
    expect(ws.getCell('H12').value).toBe('NT'); // Wed
    expect((ws.getCell('H12').fill as ExcelJS.FillPattern).fgColor?.argb).toBe('FFA8DFBA');
    expect(ws.getCell('K12').value).toBe('G3'); // Sat swapped to G3
    expect((ws.getCell('K12').fill as ExcelJS.FillPattern).fgColor?.argb).not.toBe('FFA8DFBA');

    // Row 10 is Bùi Văn Tiền
    expect(ws.getCell('G10').value).toBe('NT'); // Tue
    expect(ws.getCell('L10').value).toBe('HC'); // Sun swapped to HC
    expect((ws.getCell('L10').fill as ExcelJS.FillPattern).fgColor?.argb).not.toBe('FFA8DFBA');

    // 3. Cancel Thuỷ's WEEKLY leave -> Wed back to G4.5, Sat back to NT
    await ctx.container.services.leaveRequests.cancelRequest(
      {
        employeeCode: '2002',
        leaveType: 'WEEKLY',
        startDate: '2026-11-25',
        endDate: '2026-11-25',
        session: 'FULL_DAY',
      },
      { actorType: 'BOT', adminId: null, ipAddress: null },
    );

    const restoredView = await ctx.container.services.workSchedules.getWeekView({
      department: 'BD',
      weekKey: '2026-W48',
    });
    const thuyRestored = restoredView.rows.find((r) => r.employeeCode === '2002')!;
    expect(thuyRestored.cells[2]!.effectiveValue).toBe('G4.5');
    expect(thuyRestored.cells[5]!.effectiveValue).toBe('NT');
    expect(thuyRestored.cells[5]!.isWeeklySwapped).toBeUndefined();
  });

  it('alternates weekend NT (T7 <-> CN) relative to 2026-12-21, excludes Bùi Văn Tiền & Nguyễn Thị Kim Ngân, leaves non-weekend NT unchanged, and applies reference cell colors', async () => {
    const book1Buffer = fs.readFileSync(resolveBook1Path());
    const storageDir = makeStorageDir();
    const clock = fixedClock('2026-12-21T02:00:00.000Z'); // 2026-W52 (anchor week)
    ctx = await createTestContext({
      clock,
      configOverrides: { workSchedule: { storageDir } },
    });
    ctx.container = createContainer(ctx.container.db, ctx.container.config, clock);

    await ctx.container.services.workSchedules.uploadTemplate(
      {
        department: 'BD',
        fileName: 'Book1.xlsx',
        contentBase64: book1Buffer.toString('base64'),
      },
      ctx.adminActor,
    );

    const empThuy = await ctx.container.services.employees.create(
      {
        employeeCode: '2002',
        fullName: 'Nguyễn Xuân Thuỷ',
        department: 'BD',
        position: 'TT. Phun tưới & BVTV',
      },
      ctx.adminActor,
    );
    await ctx.container.services.balances.postManualTransaction(
      empThuy.id,
      2026,
      { type: 'ADJUSTMENT', amountDays: 10, notes: 'Seed balance' },
      ctx.adminActor,
    );
    const empTue = await ctx.container.services.employees.create(
      {
        employeeCode: '2005',
        fullName: 'Đỗ Trọng Tuệ',
        department: 'BD',
        position: 'TP. Phun tưới',
      },
      ctx.adminActor,
    );
    await ctx.container.services.balances.postManualTransaction(
      empTue.id,
      2026,
      { type: 'ADJUSTMENT', amountDays: 10, notes: 'Seed balance' },
      ctx.adminActor,
    );

    // Anchor week 2026-W52 (21/12 - 27/12): matches template
    const w52 = await ctx.container.services.workSchedules.getWeekView({
      department: 'BD',
      weekKey: '2026-W52',
    });
    const thuyW52 = w52.rows.find((r) => r.employeeCode === '2002')!;
    const tueW52 = w52.rows.find((r) => r.employeeCode === '2005')!;
    const tienW52 = w52.rows.find((r) => r.fullName === 'Bùi Văn Tiền')!;
    const nganW52 = w52.rows.find((r) => r.fullName === 'Nguyễn Thị Kim Ngân')!;
    const chinhW52 = w52.rows.find((r) => r.employeeCode === '2025')!;

    expect(thuyW52.cells[5]!.effectiveValue).toBe('NT');
    expect(thuyW52.cells[6]!.effectiveValue).toBe('G3');
    expect(tueW52.cells[5]!.effectiveValue).toBe('G3');
    expect(tueW52.cells[6]!.effectiveValue).toBe('NT');
    expect(tienW52.cells[5]!.effectiveValue).toBe('HC');
    expect(tienW52.cells[6]!.effectiveValue).toBe('NT');
    expect(nganW52.cells[5]!.effectiveValue).toBe('HC');
    expect(nganW52.cells[6]!.effectiveValue).toBe('NT');
    expect(chinhW52.cells[5]!.effectiveValue).toBe('1/2A');
    expect(chinhW52.cells[6]!.effectiveValue).toBe('1/2A');

    // Odd week 2026-W53 (28/12 - 03/01): weekend NT MUST rotate for Thuỷ & Tuệ, NOT for Tiền, Ngân, or Chinh!
    const w53 = await ctx.container.services.workSchedules.getWeekView({
      department: 'BD',
      weekKey: '2026-W53',
    });
    const thuyW53 = w53.rows.find((r) => r.employeeCode === '2002')!;
    const tueW53 = w53.rows.find((r) => r.employeeCode === '2005')!;
    const tienW53 = w53.rows.find((r) => r.fullName === 'Bùi Văn Tiền')!;
    const nganW53 = w53.rows.find((r) => r.fullName === 'Nguyễn Thị Kim Ngân')!;
    const chinhW53 = w53.rows.find((r) => r.employeeCode === '2025')!;

    expect(thuyW53.cells[5]!.effectiveValue).toBe('G3');
    expect(thuyW53.cells[6]!.effectiveValue).toBe('NT');
    expect(thuyW53.cells[5]!.isWeekendRotated).toBe(true);
    expect(tueW53.cells[5]!.effectiveValue).toBe('NT');
    expect(tueW53.cells[6]!.effectiveValue).toBe('G3');
    // Excluded exceptions remain unchanged
    expect(tienW53.cells[5]!.effectiveValue).toBe('HC');
    expect(tienW53.cells[6]!.effectiveValue).toBe('NT');
    expect(tienW53.cells[6]!.isWeekendRotated).toBeUndefined();
    expect(nganW53.cells[5]!.effectiveValue).toBe('HC');
    expect(nganW53.cells[6]!.effectiveValue).toBe('NT');
    expect(nganW53.cells[6]!.isWeekendRotated).toBeUndefined();
    // Non-weekend NT driver stays 1/2A both days
    expect(chinhW53.cells[5]!.effectiveValue).toBe('1/2A');
    expect(chinhW53.cells[6]!.effectiveValue).toBe('1/2A');

    // Even week 2027-W01 (04/01 - 10/01): rotates back to template parity
    const w01 = await ctx.container.services.workSchedules.getWeekView({
      department: 'BD',
      weekKey: '2027-W01',
    });
    const thuyW01 = w01.rows.find((r) => r.employeeCode === '2002')!;
    expect(thuyW01.cells[5]!.effectiveValue).toBe('NT');
    expect(thuyW01.cells[6]!.effectiveValue).toBe('G3');

    // Combine odd week rotation + approved WEEKLY leave on Wed (2026-12-30) for Thuỷ:
    // Rotated Sun NT MUST swap to G3 (Sat already G3!)
    await ctx.container.services.leaveRequests.create(
      {
        employeeCode: '2002',
        leaveType: 'WEEKLY',
        session: 'FULL_DAY',
        startDate: '2026-12-30',
      },
      ctx.adminActor,
    );
    // Approve NP (pink #F5B7C0) on Mon (2026-12-28) & NB-5 (cream #FFF2CC) on Tue (2026-12-29) for Tuệ
    const rNp = await ctx.container.services.leaveRequests.create(
      {
        employeeCode: '2005',
        leaveType: 'ANNUAL',
        session: 'FULL_DAY',
        startDate: '2026-12-28',
        reason: 'Nghỉ phép',
      },
      ctx.adminActor,
    );
    await ctx.container.services.approvals.approve(rNp.request.id, ctx.adminActor);

    const rNb = await ctx.container.services.leaveRequests.create(
      {
        employeeCode: '2005',
        leaveType: 'COMPENSATORY',
        session: 'FULL_DAY',
        startDate: '2026-12-29',
        compHours: 5,
        reason: 'Nghỉ bù',
      },
      ctx.adminActor,
    );
    await ctx.container.services.approvals.approve(rNb.request.id, ctx.adminActor);

    const exported = await ctx.container.services.workSchedules.exportWeekExcel({
      department: 'BD',
      weekKey: '2026-W53',
    });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(exported.buffer as unknown as ExcelJS.Buffer);
    const ws = wb.worksheets[0]!;

    // Row 12 = Nguyễn Xuân Thuỷ (H=Wed, K=Sat, L=Sun)
    expect(ws.getCell('H12').value).toBe('NT');
    expect((ws.getCell('H12').fill as ExcelJS.FillPattern).fgColor?.argb).toBe('FFA8DFBA');
    expect(ws.getCell('K12').value).toBe('G3');
    expect(ws.getCell('L12').value).toBe('G3');
    expect((ws.getCell('L12').fill as ExcelJS.FillPattern).fgColor?.argb).not.toBe('FFA8DFBA');

    // Row 13 = Đỗ Trọng Tuệ (F=Mon NP, G=Tue NB-5, K=Sat rotated NT, L=Sun rotated G3)
    expect(ws.getCell('F13').value).toBe('NP');
    expect((ws.getCell('F13').fill as ExcelJS.FillPattern).fgColor?.argb).toBe('FFF5B7C0');
    expect(ws.getCell('G13').value).toBe('NB-5');
    expect((ws.getCell('G13').fill as ExcelJS.FillPattern).fgColor?.argb).toBe('FFFFF2CC');
    expect(ws.getCell('K13').value).toBe('NT');
    expect((ws.getCell('K13').fill as ExcelJS.FillPattern).fgColor?.argb).toBe('FFA8DFBA');
    expect(ws.getCell('L13').value).toBe('G3');

    // Row 10 = Bùi Văn Tiền (exception - NOT rotated on odd week)
    expect(ws.getCell('K10').value).toBe('HC');
    expect(ws.getCell('L10').value).toBe('NT');
    expect((ws.getCell('L10').fill as ExcelJS.FillPattern).fgColor?.argb).toBe('FFA8DFBA');
  });
});
