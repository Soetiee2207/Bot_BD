import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { createContainer } from '../src/container.js';
import {
  getIsoWeekRange,
  isWeeklyReportDue,
} from '../src/integrations/weekly-reports/weekly-report.calendar.js';
import { WeeklyReportService } from '../src/integrations/weekly-reports/weekly-report.service.js';
import { fixedClock } from '../src/shared/clock.js';
import { createTestContext, type TestContext } from './helpers.js';

describe('Task 05.8 – Automated Weekly Excel Report', () => {
  let ctx: TestContext | null = null;
  let app: FastifyInstance | null = null;
  const tmpDirs: string[] = [];

  function makeStorageDir(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hrmb-weekly-test-'));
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
      const dir = tmpDirs.pop()!;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('evaluates Friday 16:00 Asia/Ho_Chi_Minh schedule and Monday-Sunday week bounds accurately', () => {
    // 2026-11-20 is Friday. 08:59Z = 15:59 ICT (not due); 09:00Z = 16:00 ICT (due)
    const fri1559 = isWeeklyReportDue('Asia/Ho_Chi_Minh', new Date('2026-11-20T08:59:00.000Z'));
    expect(fri1559.due).toBe(false);
    expect(fri1559.currentWeek).toEqual({
      weekKey: '2026-W47',
      weekStart: '2026-11-16',
      weekEnd: '2026-11-22',
    });

    const fri1600 = isWeeklyReportDue('Asia/Ho_Chi_Minh', new Date('2026-11-20T09:00:00.000Z'));
    expect(fri1600.due).toBe(true);
    expect(fri1600.currentWeek.weekKey).toBe('2026-W47');

    // Monday 2026-11-23 09:00 ICT -> not due for W48 yet
    const mon = isWeeklyReportDue('Asia/Ho_Chi_Minh', new Date('2026-11-23T02:00:00.000Z'));
    expect(mon.due).toBe(false);
    expect(mon.currentWeek.weekKey).toBe('2026-W48');
  });

  it('generates 4-sheet Vietnamese Excel with weekend + multi-day clipping, >200 requests, idempotency, and catch-up', async () => {
    const storageDir = makeStorageDir();
    // Friday 2026-11-20 16:05 ICT = 09:05Z
    const clock = fixedClock('2026-11-20T09:05:00.000Z');
    ctx = await createTestContext({ clock });

    const emp = await ctx.container.services.employees.create(
      {
        employeeCode: 'NV901',
        fullName: 'Nguyễn Thị Báo Cáo',
        position: 'Chuyên viên',
        leaveBalance: { year: 2026, annualLimitDays: 12, monthlyLimitDays: 1, openingBalanceDays: 10 },
      },
      ctx.adminActor,
    );

    // 1. WEEKLY on Saturday 2026-11-21 (auto-APPROVED by LeaveRequestService)
    const rWeekly = await ctx.container.services.leaveRequests.create(
      { employeeCode: 'NV901', leaveType: 'WEEKLY', session: 'MORNING', startDate: '2026-11-21' },
      ctx.adminActor,
    );
    expect(rWeekly.request.status).toBe('APPROVED');

    // 2. Multi-day ANNUAL spanning 2026-11-22 (Sun) -> 2026-11-23 (Mon next week) => 1 day in W47!
    const rAnnualMulti = await ctx.container.services.leaveRequests.create(
      {
        employeeCode: 'NV901',
        leaveType: 'ANNUAL',
        session: 'FULL_DAY',
        startDate: '2026-11-22',
        endDate: '2026-11-23',
        reason: 'Nghỉ cuối tuần dài ngày',
      },
      ctx.adminActor,
    );
    await ctx.container.services.approvals.approve(rAnnualMulti.request.id, ctx.adminActor);

    // 3. UNPAID PENDING (must NOT count in Sheet 2 / Sheet 3, MUST appear in Sheet 4)
    await ctx.container.services.leaveRequests.create(
      {
        employeeCode: 'NV901',
        leaveType: 'UNPAID',
        session: 'AFTERNOON',
        startDate: '2026-11-18',
        reason: 'Đơn đang chờ',
      },
      ctx.adminActor,
    );

    // 4. Bulk 205 COMPENSATORY APPROVED requests on 2026-11-16..2026-11-17 to verify >200 records
    const insertStmt = ctx.container.db.rawSqlite!.prepare(
      `INSERT INTO leave_requests (id, employee_id, source, leave_type, session, start_date, end_date, day_count, duration_units, reason, status, decided_by, decided_at, created_at, updated_at)
       VALUES (?, ?, 'ADMIN', 'COMPENSATORY', 'MORNING', '2026-11-17', '2026-11-17', 1, 1, 'Bù trực', 'APPROVED', ?, ?, ?, ?)`,
    );
    for (let i = 0; i < 205; i += 1) {
      insertStmt.run(
        `bulk-w-${i}`,
        emp.id,
        ctx.adminActor.adminId,
        '2026-11-17T02:00:00.000Z',
        '2026-11-17T01:00:00.000Z',
        '2026-11-17T02:00:00.000Z',
      );
    }

    const svc = new WeeklyReportService(
      ctx.container.db,
      ctx.container.repositories.weeklyReports,
      ctx.container.repositories.employees,
      ctx.container.repositories.leaveRequests,
      ctx.container.services.audit,
      clock,
      {
        enabled: true,
        storageDir,
        retentionMonths: 12,
        businessTimezone: 'Asia/Ho_Chi_Minh',
      },
    );

    // Run scheduled check -> generates 2026-W46 (prev week catch-up) + 2026-W47 (current week Fri 16:05)
    const run1 = await svc.runScheduledCheck();
    expect(run1.generated.map((r) => r.weekKey).sort()).toEqual(['2026-W46', '2026-W47']);

    // Run scheduled check a second time -> idempotent, generates 0 new reports
    const run2 = await svc.runScheduledCheck();
    expect(run2.generated.length).toBe(0);

    // Inspect generated W47 Excel workbook
    const w47 = (await ctx.container.repositories.weeklyReports.findByWeekKey('2026-W47'))!;
    expect(w47.fileName).toBe('Bao_cao_lich_nghi_2026-W47.xlsx');
    expect(fs.existsSync(w47.storagePath)).toBe(true);

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(w47.storagePath);
    expect(wb.worksheets.map((ws) => ws.name)).toEqual([
      'Tổng quan',
      'Lịch nghỉ',
      'Thống kê nhân viên',
      'Chi tiết đơn',
    ]);

    const scheduleSheet = wb.getWorksheet('Lịch nghỉ')!;
    // 1 header + 1 WEEKLY + 1 ANNUAL + 205 COMPENSATORY = 208 rows (PENDING excluded!)
    expect(scheduleSheet.rowCount).toBe(208);

    const empSheet = wb.getWorksheet('Thống kê nhân viên')!;
    const empRow = empSheet.getRow(2);
    expect(empRow.getCell(1).value).toBe('NV901');
    expect(empRow.getCell(2).value).toBe('Nguyễn Thị Báo Cáo');
    expect(empRow.getCell(3).value).toBe('Chuyên viên');
    expect(empRow.getCell(4).value).toBe(1); // 1 weekly session
    expect(empRow.getCell(5).value).toBe(1); // 1 clipped annual day (Sun 2026-11-22)
    expect(empRow.getCell(6).value).toBe(0); // PENDING unpaid excluded
    expect(empRow.getCell(7).value).toBe(102.5); // 205 * 0.5 compensatory days

    const detailSheet = wb.getWorksheet('Chi tiết đơn')!;
    // 1 header + 208 requests (including the PENDING request!)
    expect(detailSheet.rowCount).toBe(209);
  });

  it('handles generation failures, retry recovery, retention safety, auth, and safe download API', async () => {
    const storageDir = makeStorageDir();
    const outsideDir = makeStorageDir();
    const outsideFile = path.join(outsideDir, 'do-not-delete.xlsx');
    fs.writeFileSync(outsideFile, 'keep-me');

    const clock = fixedClock('2026-11-20T09:05:00.000Z');
    ctx = await createTestContext({
      clock,
      configOverrides: {
        weeklyReport: {
          enabled: true,
          storageDir,
          retentionMonths: 12,
          schedulerPollMs: 60000,
        },
      },
    });
    ctx.container = createContainer(ctx.container.db, ctx.container.config, clock);
    app = await buildApp(ctx.container);

    // Unauthenticated API -> 401
    const unauth = await app.inject({ method: 'GET', url: '/api/reports/weekly' });
    expect(unauth.statusCode).toBe(401);

    // 13. Failure & retry recovery
    let shouldFail = true;
    const flakySvc = new WeeklyReportService(
      ctx.container.db,
      ctx.container.repositories.weeklyReports,
      ctx.container.repositories.employees,
      ctx.container.repositories.leaveRequests,
      ctx.container.services.audit,
      clock,
      {
        enabled: true,
        storageDir,
        retentionMonths: 12,
        businessTimezone: 'Asia/Ho_Chi_Minh',
        excelBuilder: async (input) => {
          if (shouldFail) throw new Error('Simulated disk/excel error');
          const { buildWeeklyExcelBuffer } = await import(
            '../src/integrations/weekly-reports/weekly-report.excel.js'
          );
          return buildWeeklyExcelBuffer(input);
        },
      },
    );

    const w47 = getIsoWeekRange('2026-11-20');
    await expect(flakySvc.generateForWeek(w47, ctx.adminActor)).rejects.toThrow(
      'Simulated disk/excel error',
    );
    const failedRec = (await ctx.container.repositories.weeklyReports.findByWeekKey('2026-W47'))!;
    expect(failedRec.status).toBe('FAILED');
    // No leftover temp files
    expect(fs.readdirSync(storageDir).filter((f) => f.startsWith('.tmp-'))).toEqual([]);

    // Retry succeeds without creating a duplicate row
    shouldFail = false;
    const recovered = await flakySvc.generateForWeek(w47, ctx.adminActor);
    expect(recovered.id).toBe(failedRec.id);
    expect(recovered.status).toBe('COMPLETED');

    // Admin login & verify list/detail/download API
    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: ctx.adminCredentials,
    });
    const cookie = (
      Array.isArray(loginRes.headers['set-cookie'])
        ? loginRes.headers['set-cookie'][0]
        : loginRes.headers['set-cookie']
    )!
      .split(';')[0]!;

    const listRes = await app.inject({
      method: 'GET',
      url: '/api/reports/weekly',
      headers: { cookie },
    });
    expect(listRes.statusCode).toBe(200);
    // Must NEVER expose internal storagePath
    expect(listRes.body).not.toContain(storageDir);

    const dlRes = await app.inject({
      method: 'GET',
      url: `/api/reports/weekly/${recovered.id}/download`,
      headers: { cookie },
    });
    expect(dlRes.statusCode).toBe(200);
    expect(dlRes.headers['content-type']).toBe(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    expect(dlRes.headers['content-disposition']).toContain('Bao_cao_lich_nghi_2026-W47.xlsx');

    // 14. Retention safety: an expired row pointing outside storageDir must NOT delete outsideFile
    await ctx.container.db.execute(
      `INSERT INTO weekly_reports (id, week_key, week_start, week_end, file_name, storage_path, status, file_size_bytes, created_at, updated_at)
       VALUES ('old-outside', '2024-W01', '2024-01-01', '2024-01-07', 'Bao_cao_lich_nghi_2024-W01.xlsx', ?, 'COMPLETED', 100, '2024-01-05T09:00:00.000Z', '2024-01-05T09:00:00.000Z')`,
      [outsideFile],
    );
    await flakySvc.cleanupExpiredReports(new Date('2026-11-20T09:05:00.000Z'));
    expect(fs.existsSync(outsideFile)).toBe(true);
    expect(await ctx.container.repositories.weeklyReports.findById('old-outside')).toBeNull();
  });
});
