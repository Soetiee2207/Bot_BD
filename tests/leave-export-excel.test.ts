import ExcelJS from 'exceljs';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config/env.js';
import { createContainer } from '../src/container.js';
import { openDatabase } from '../src/database/connection.js';
import { runMigrations } from '../src/database/migrations/index.js';
import { buildApprovedLeaveExcelBuffer } from '../src/integrations/leave/leave-requests.excel.js';
import { SESSION_COOKIE_NAME } from '../src/security/http-auth.js';
import { fixedClock } from '../src/shared/clock.js';
import { DEFAULT_TEST_NOW } from './helpers.js';

describe('Approved Leave Requests Excel Export (buildApprovedLeaveExcelBuffer & GET /api/leave-requests/export)', () => {
  let app: FastifyInstance | null = null;
  let dbClose: (() => void) | null = null;

  afterEach(async () => {
    if (app) {
      await app.close();
      app = null;
    }
    if (dbClose) {
      dbClose();
      dbClose = null;
    }
  });

  it('builds an Excel workbook with required columns, leave reasons, and summary row', async () => {
    const buffer = await buildApprovedLeaveExcelBuffer({
      departmentLabel: 'BD',
      fromDate: '2026-12-01',
      toDate: '2026-12-10',
      generatedDateIso: '2026-12-10',
      timezone: 'Asia/Ho_Chi_Minh',
      rows: [
        {
          employeeCode: '2026',
          fullName: 'Lưu Văn Công',
          position: 'TP.Lái máy',
          teamName: 'Tổ Máy',
          leaveType: 'ANNUAL',
          startDate: '2026-12-05',
          endDate: '2026-12-05',
          session: 'FULL_DAY',
          dayCount: 1,
          durationUnits: 2,
          compHours: null,
          reason: 'Giải quyết việc gia đình tại quê',
          decidedByName: 'Trưởng phòng HCNS',
          decidedAt: '2026-12-04T08:30:00.000Z',
        },
      ],
    });

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as unknown as ExcelJS.Buffer);
    const ws = wb.worksheets[0]!;
    expect(ws.name).toBe('Don_Xin_Nghi_Da_Duyet');

    const headerValues = Array.from({ length: 13 }, (_, idx) => String(ws.getCell(5, idx + 1).value));
    expect(headerValues).toEqual([
      'STT',
      'Mã NV',
      'Họ và tên',
      'Chức vụ',
      'Tổ',
      'Loại nghỉ',
      'Từ ngày',
      'Đến ngày',
      'Buổi nghỉ',
      'Số ngày / Buổi',
      'Lý do xin nghỉ',
      'Người duyệt',
      'Thời gian duyệt',
    ]);

    expect(ws.getCell(6, 1).value).toBe(1);
    expect(ws.getCell(6, 2).value).toBe('2026');
    expect(ws.getCell(6, 3).value).toBe('Lưu Văn Công');
    expect(ws.getCell(6, 6).value).toBe('Nghỉ phép (NP)');
    expect(ws.getCell(6, 7).value).toBe('05/12/2026');
    expect(ws.getCell(6, 10).value).toBe('1 ngày');
    expect(ws.getCell(6, 11).value).toBe('Giải quyết việc gia đình tại quê');
    expect(ws.getCell(6, 12).value).toBe('Trưởng phòng HCNS');

    expect(ws.getCell(7, 1).value).toBe('TỔNG CỘNG');
    expect(ws.getCell(7, 10).value).toBe('1 ngày');
    expect(ws.getCell(7, 11).value).toBe('Tổng: 1 đơn đã duyệt');
  });

  it('exports only APPROVED leave requests with reason and enforces department scoping', async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      DATABASE_PATH: ':memory:',
      ZALO_MODE: 'disabled',
    });
    const db = openDatabase(':memory:');
    runMigrations(db);
    dbClose = () => db.close();

    const container = createContainer(db, config, fixedClock(DEFAULT_TEST_NOW));
    const superAdmin = await container.services.auth.initializeAdmin({
      username: 'hcns_admin',
      password: 'StrongPassword123',
      fullName: 'Trưởng phòng HCNS',
    });
    const superActor = {
      actorType: 'ADMIN' as const,
      adminId: superAdmin.id,
      ipAddress: '127.0.0.1',
    };

    const deptAdmin = await container.services.adminUsers.create(
      {
        username: 'bd_admin',
        password: 'StrongPassword123',
        fullName: 'Quản lý Bảo dưỡng',
        role: 'DEPARTMENT_MANAGER',
        department: 'BD',
      },
      superActor,
    );

    const empBd = await container.services.employees.create(
      {
        employeeCode: '2026',
        fullName: 'Lưu Văn Công',
        department: 'BD',
        position: 'TP.Lái máy',
        teamName: 'Tổ Máy',
      },
      superActor,
    );
    const empOther = await container.services.employees.create(
      {
        employeeCode: '3001',
        fullName: 'Trần Thị B',
        department: 'HCNS',
        position: 'Nhân viên',
      },
      superActor,
    );

    await container.services.balances.postManualTransaction(
      empBd.id,
      2026,
      { type: 'ADJUSTMENT', amountDays: 12, notes: 'Seed balance' },
      superActor,
    );
    await container.services.balances.postManualTransaction(
      empOther.id,
      2026,
      { type: 'ADJUSTMENT', amountDays: 12, notes: 'Seed balance' },
      superActor,
    );

    // 1. Approved BD request
    const approvedBd = await container.services.leaveRequests.create(
      {
        employeeCode: '2026',
        leaveType: 'ANNUAL',
        session: 'FULL_DAY',
        startDate: '2026-04-20',
        endDate: '2026-04-20',
        reason: 'Đi khám sức khỏe định kỳ',
        source: 'ADMIN',
      },
      superActor,
    );
    await container.services.approvals.approve(approvedBd.request.id, superActor);

    // 2. Pending BD request (must NOT be exported)
    await container.services.leaveRequests.create(
      {
        employeeCode: '2026',
        leaveType: 'UNPAID',
        session: 'FULL_DAY',
        startDate: '2026-04-22',
        endDate: '2026-04-22',
        reason: 'Đơn chờ duyệt không được xuất',
        source: 'ADMIN',
      },
      superActor,
    );

    // 3. Rejected BD request (must NOT be exported)
    const rejectedBd = await container.services.leaveRequests.create(
      {
        employeeCode: '2026',
        leaveType: 'UNPAID',
        session: 'FULL_DAY',
        startDate: '2026-04-23',
        endDate: '2026-04-23',
        reason: 'Đơn từ chối không được xuất',
        source: 'ADMIN',
      },
      superActor,
    );
    await container.services.approvals.reject(
      rejectedBd.request.id,
      { rejectionReason: 'Thiếu nhân sự' },
      superActor,
    );

    // 4. Approved HCNS request (must NOT appear when DEPT_ADMIN of BD exports)
    const approvedOther = await container.services.leaveRequests.create(
      {
        employeeCode: '3001',
        leaveType: 'ANNUAL',
        session: 'MORNING',
        startDate: '2026-04-21',
        endDate: '2026-04-21',
        reason: 'Việc riêng phòng HCNS',
        source: 'ADMIN',
      },
      superActor,
    );
    await container.services.approvals.approve(approvedOther.request.id, superActor);

    const server = await buildApp(container);
    app = server;

    const deptLoginRes = await server.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: deptAdmin.username, password: 'StrongPassword123' },
    });
    expect(deptLoginRes.statusCode).toBe(200);
    const deptCookie = deptLoginRes.cookies.find((c) => c.name === SESSION_COOKIE_NAME)!.value;

    // Invalid range check
    const badRangeRes = await server.inject({
      method: 'GET',
      url: '/api/leave-requests/export?from=2026-04-25&to=2026-04-20',
      cookies: { [SESSION_COOKIE_NAME]: deptCookie },
    });
    expect(badRangeRes.statusCode).toBe(400);

    // Valid scoped export
    const exportRes = await server.inject({
      method: 'GET',
      url: '/api/leave-requests/export?from=2026-04-15&to=2026-04-30',
      cookies: { [SESSION_COOKIE_NAME]: deptCookie },
    });
    expect(exportRes.statusCode).toBe(200);
    expect(exportRes.headers['content-type']).toContain(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    expect(exportRes.headers['content-disposition']).toContain(
      'Don_Xin_Nghi_Da_Duyet_2026-04-15_den_2026-04-30.xlsx',
    );

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(exportRes.rawPayload as unknown as ExcelJS.Buffer);
    const ws = wb.worksheets[0]!;
    expect(ws.getCell(6, 2).value).toBe('2026');
    expect(ws.getCell(6, 3).value).toBe('Lưu Văn Công');
    expect(ws.getCell(6, 11).value).toBe('Đi khám sức khỏe định kỳ');
    expect(ws.getCell(6, 12).value).toBe('Trưởng phòng HCNS');
    // Row 7 must already be the total row (only 1 approved BD request)
    expect(ws.getCell(7, 1).value).toBe('TỔNG CỘNG');
    expect(ws.getCell(7, 11).value).toBe('Tổng: 1 đơn đã duyệt');
  });

  it('prints 0.5 ngày and sums 0.5 days accurately for half-day leaves', async () => {
    const buffer = await buildApprovedLeaveExcelBuffer({
      departmentLabel: 'BD',
      fromDate: '2026-12-01',
      toDate: '2026-12-10',
      generatedDateIso: '2026-12-10',
      timezone: 'Asia/Ho_Chi_Minh',
      rows: [
        {
          employeeCode: '2026',
          fullName: 'Lưu Văn Công',
          position: 'TP.Lái máy',
          teamName: 'Tổ Máy',
          leaveType: 'ANNUAL',
          startDate: '2026-12-05',
          endDate: '2026-12-05',
          session: 'MORNING',
          dayCount: 1,
          durationUnits: 1,
          compHours: null,
          reason: 'Nghỉ phép sáng',
          decidedByName: 'Trưởng phòng HCNS',
          decidedAt: '2026-12-04T08:30:00.000Z',
        },
        {
          employeeCode: '2027',
          fullName: 'Nguyễn Văn Cảnh',
          position: 'TT. Cảnh quan',
          teamName: 'Tổ Cảnh quan',
          leaveType: 'COMPENSATORY',
          startDate: '2026-12-06',
          endDate: '2026-12-06',
          session: 'AFTERNOON',
          dayCount: 1,
          durationUnits: 1,
          compHours: 4,
          reason: 'Nghỉ bù chiều',
          decidedByName: 'Trưởng phòng HCNS',
          decidedAt: '2026-12-05T08:30:00.000Z',
        },
      ],
    });

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as unknown as ExcelJS.Buffer);
    const ws = wb.worksheets[0]!;
    expect(ws.getCell(6, 10).value).toBe('0.5 ngày');
    expect(ws.getCell(7, 10).value).toBe('0.5 ngày (4h)');
    expect(ws.getCell(8, 1).value).toBe('TỔNG CỘNG');
    expect(ws.getCell(8, 10).value).toBe('1 ngày');
  });

  it('tracks exported leave requests so subsequent exports include only newly approved records, supports reset-export, and resets on edit', async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      DATABASE_PATH: ':memory:',
      ZALO_MODE: 'disabled',
    });
    const db = openDatabase(':memory:');
    runMigrations(db);
    dbClose = () => db.close();

    const container = createContainer(db, config, fixedClock(DEFAULT_TEST_NOW));
    const superAdmin = await container.services.auth.initializeAdmin({
      username: 'hcns_admin',
      password: 'StrongPassword123',
      fullName: 'Trưởng phòng HCNS',
    });
    const superActor = {
      actorType: 'ADMIN' as const,
      adminId: superAdmin.id,
      ipAddress: '127.0.0.1',
    };

    const emp = await container.services.employees.create(
      {
        employeeCode: '2026',
        fullName: 'Lưu Văn Công',
        department: 'BD',
        position: 'TP.Lái máy',
        teamName: 'Tổ Máy',
      },
      superActor,
    );
    await container.services.balances.postManualTransaction(
      emp.id,
      2026,
      { type: 'ADJUSTMENT', amountDays: 12, notes: 'Seed balance' },
      superActor,
    );

    const server = await buildApp(container);
    app = server;

    const loginRes = await server.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'hcns_admin', password: 'StrongPassword123' },
    });
    expect(loginRes.statusCode).toBe(200);
    const sessionCookie = loginRes.cookies.find((c) => c.name === SESSION_COOKIE_NAME)!.value;
    const csrfCookie = loginRes.cookies.find((c) => c.name === 'hrmb_csrf')!.value;
    const cookies = { [SESSION_COOKIE_NAME]: sessionCookie, hrmb_csrf: csrfCookie };

    // 1. Approve request on 25/12
    const r25 = await container.services.leaveRequests.create(
      {
        employeeCode: '2026',
        leaveType: 'ANNUAL',
        session: 'FULL_DAY',
        startDate: '2026-12-25',
        reason: 'Nghỉ ngày 25/12',
        source: 'ADMIN',
      },
      superActor,
    );
    await container.services.approvals.approve(r25.request.id, superActor);

    // Export onlyUnexported=true -> contains 25/12 only and marks exported_at
    const exp1 = await server.inject({
      method: 'GET',
      url: '/api/leave-requests/export?onlyUnexported=true',
      cookies,
    });
    expect(exp1.statusCode).toBe(200);
    expect(exp1.headers['x-exported-count']).toBe('1');
    const wb1 = new ExcelJS.Workbook();
    await wb1.xlsx.load(exp1.rawPayload as unknown as ExcelJS.Buffer);
    const ws1 = wb1.worksheets[0]!;
    expect(ws1.getCell(6, 7).value).toBe('25/12/2026');
    expect(ws1.getCell(7, 1).value).toBe('TỔNG CỘNG');
    expect((await container.services.leaveRequests.getById(r25.request.id)).exportedAt).toBeTruthy();

    // 2. Approve another request on 22/12
    const r22 = await container.services.leaveRequests.create(
      {
        employeeCode: '2026',
        leaveType: 'ANNUAL',
        session: 'FULL_DAY',
        startDate: '2026-12-22',
        reason: 'Nghỉ ngày 22/12',
        source: 'ADMIN',
      },
      superActor,
    );
    await container.services.approvals.approve(r22.request.id, superActor);

    // Export onlyUnexported=true -> MUST contain ONLY 22/12 (no duplicate 25/12!)
    const exp2 = await server.inject({
      method: 'GET',
      url: '/api/leave-requests/export?onlyUnexported=true',
      cookies,
    });
    expect(exp2.statusCode).toBe(200);
    expect(exp2.headers['x-exported-count']).toBe('1');
    const wb2 = new ExcelJS.Workbook();
    await wb2.xlsx.load(exp2.rawPayload as unknown as ExcelJS.Buffer);
    const ws2 = wb2.worksheets[0]!;
    expect(ws2.getCell(6, 7).value).toBe('22/12/2026');
    expect(ws2.getCell(7, 1).value).toBe('TỔNG CỘNG');

    // 3. Export again with onlyUnexported=true -> HTTP 400 NO_UNEXPORTED_RECORDS
    const expEmpty = await server.inject({
      method: 'GET',
      url: '/api/leave-requests/export?onlyUnexported=true',
      cookies,
    });
    expect(expEmpty.statusCode).toBe(400);
    expect(expEmpty.json().error.code).toBe('NO_UNEXPORTED_RECORDS');

    // 4. Export all (onlyUnexported=false) -> returns both 22/12 and 25/12
    const expAll = await server.inject({
      method: 'GET',
      url: '/api/leave-requests/export?onlyUnexported=false',
      cookies,
    });
    expect(expAll.statusCode).toBe(200);
    expect(expAll.headers['x-exported-count']).toBe('2');

    // 5. Reset export status for 25/12 -> exportedAt becomes null, next unexported export includes 25/12
    const resetRes = await server.inject({
      method: 'POST',
      url: '/api/leave-requests/reset-export',
      cookies,
      headers: { 'x-csrf-token': csrfCookie },
      payload: { ids: [r25.request.id] },
    });
    expect(resetRes.statusCode).toBe(200);
    expect(resetRes.json().data.resetCount).toBe(1);
    expect((await container.services.leaveRequests.getById(r25.request.id)).exportedAt).toBeNull();

    const expAfterReset = await server.inject({
      method: 'GET',
      url: '/api/leave-requests/export?onlyUnexported=true',
      cookies,
    });
    expect(expAfterReset.statusCode).toBe(200);
    expect(expAfterReset.headers['x-exported-count']).toBe('1');
    const wbReset = new ExcelJS.Workbook();
    await wbReset.xlsx.load(expAfterReset.rawPayload as unknown as ExcelJS.Buffer);
    expect(wbReset.worksheets[0]!.getCell(6, 7).value).toBe('25/12/2026');

    // 6. Editing an approved & exported leave request automatically resets exportedAt
    await container.services.leaveRequests.updateByAdmin(
      r22.request.id,
      { reason: 'Cập nhật lý do nghỉ 22/12' },
      superActor,
    );
    expect((await container.services.leaveRequests.getById(r22.request.id)).exportedAt).toBeNull();
  });
});
