import ExcelJS from 'exceljs';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config/env.js';
import { createContainer } from '../src/container.js';
import { openDatabase } from '../src/database/connection.js';
import { runMigrations } from '../src/database/migrations/index.js';
import { buildOvertimeExcelBuffer } from '../src/integrations/overtime/overtime.excel.js';
import { SESSION_COOKIE_NAME } from '../src/security/http-auth.js';
import { fixedClock } from '../src/shared/clock.js';
import { DEFAULT_TEST_NOW } from './helpers.js';

describe('Overtime Excel Export (buildOvertimeExcelBuffer & GET /api/overtime/export)', () => {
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

  it('builds an Excel workbook with required columns, formatted values, and total hours formula', async () => {
    const buffer = await buildOvertimeExcelBuffer({
      departmentLabel: 'Bộ phận Bảo dưỡng',
      fromDate: '2026-12-01',
      toDate: '2026-12-09',
      generatedDateIso: '2026-12-09',
      rows: [
        {
          workDate: '2026-12-06',
          fullName: 'Lưu Văn Công',
          position: 'TP.Lái máy',
          teamName: 'Tổ Máy',
          startTime: '17:00',
          endTime: '20:30',
          hours: 3.5,
          workDescription: 'Sửa máy cắt green hố 7',
        },
        {
          workDate: '2026-12-08',
          fullName: 'Nguyễn Xuân Thuỷ',
          position: 'TT. Phun tưới & BVTV',
          teamName: 'Tổ Phun tưới & BVTV',
          startTime: null,
          endTime: null,
          hours: 2,
          workDescription: 'Rắc phân trên green',
        },
      ],
    });

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as unknown as ExcelJS.Buffer);
    const ws = wb.worksheets[0]!;
    expect(ws.name).toBe('Bang_Tang_Ca');

    const headerValues = [1, 2, 3, 4, 5, 6, 7, 8].map((c) => String(ws.getCell(5, c).value));
    expect(headerValues).toEqual([
      'STT',
      'Họ và tên',
      'Chức vụ',
      'Tổ',
      'Ngày',
      'Khung giờ',
      'Số giờ',
      'Nội dung công việc tăng ca',
    ]);

    expect(ws.getCell(6, 1).value).toBe(1);
    expect(ws.getCell(6, 2).value).toBe('Lưu Văn Công');
    expect(ws.getCell(6, 3).value).toBe('TP.Lái máy');
    expect(ws.getCell(6, 4).value).toBe('Tổ Máy');
    expect(ws.getCell(6, 5).value).toBe('06/12/2026');
    expect(ws.getCell(6, 6).value).toBe('17:00-20:30');
    expect(ws.getCell(6, 7).value).toBe(3.5);
    expect(ws.getCell(6, 8).value).toBe('Sửa máy cắt green hố 7');

    expect(ws.getCell(7, 1).value).toBe(2);
    expect(ws.getCell(7, 6).value).toBe('—');
    expect(ws.getCell(7, 7).value).toBe(2);

    expect(ws.getCell(8, 1).value).toBe('TỔNG CỘNG');
    expect(ws.getCell(8, 7).value).toEqual({ formula: 'SUM(G6:G7)', result: 5.5 });
  });

  it('serves GET /api/overtime/export with scoped records and valid xlsx response headers', async () => {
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
    const admin = await container.services.auth.initializeAdmin({
      username: 'admin',
      password: 'StrongPassword123',
      fullName: 'Admin BD',
    });
    const adminActor = { actorType: 'ADMIN' as const, adminId: admin.id, ipAddress: '127.0.0.1' };

    await container.services.employees.create(
      {
        employeeCode: '2026',
        fullName: 'Lưu Văn Công',
        department: 'BD',
        position: 'TP.Lái máy',
        teamName: 'Tổ Máy',
      },
      adminActor,
    );
    await container.services.employees.create(
      {
        employeeCode: '2047',
        fullName: 'Nguyễn Văn Tùng',
        department: 'BD',
        position: 'Lái máy',
        teamName: 'Tổ Máy',
      },
      adminActor,
    );

    await container.services.overtime.recordBatch(
      {
        employeeCodes: ['2026', '2047'],
        workDate: '2026-12-06',
        startTime: '17:00',
        endTime: '20:00',
        workDescription: 'Lu fairway',
        source: 'ADMIN',
      },
      adminActor,
    );

    const server = await buildApp(container);
    app = server;
    const loginRes = await server.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'admin', password: 'StrongPassword123' },
    });
    expect(loginRes.statusCode).toBe(200);
    const sessionCookie = loginRes.cookies.find((c) => c.name === SESSION_COOKIE_NAME);
    expect(sessionCookie).toBeTruthy();

    const exportRes = await server.inject({
      method: 'GET',
      url: '/api/overtime/export?from=2026-12-01&to=2026-12-10',
      cookies: { [SESSION_COOKIE_NAME]: sessionCookie!.value },
    });

    expect(exportRes.statusCode).toBe(200);
    expect(exportRes.headers['content-type']).toContain(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    expect(exportRes.headers['content-disposition']).toContain(
      'Bang_Tang_Ca_BD_2026-12-01_den_2026-12-10.xlsx',
    );

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(exportRes.rawPayload as unknown as ExcelJS.Buffer);
    const ws = wb.worksheets[0]!;
    expect(ws.getCell(6, 2).value).toBe('Lưu Văn Công');
    expect(ws.getCell(6, 3).value).toBe('TP.Lái máy');
    expect(ws.getCell(6, 4).value).toBe('Tổ Máy');
    expect(ws.getCell(6, 6).value).toBe('17:00-20:00');
    expect(ws.getCell(6, 7).value).toBe(3);
    expect(ws.getCell(6, 8).value).toBe('Lu fairway');

    expect(ws.getCell(7, 2).value).toBe('Nguyễn Văn Tùng');
    expect(ws.getCell(8, 7).value).toEqual({ formula: 'SUM(G6:G7)', result: 6 });
  });

  it('tracks exported overtime records, prevents duplicates on subsequent exports, and supports reset-export & edit auto-reset', async () => {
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
    const admin = await container.services.auth.initializeAdmin({
      username: 'admin',
      password: 'StrongPassword123',
      fullName: 'Admin BD',
    });
    const adminActor = { actorType: 'ADMIN' as const, adminId: admin.id, ipAddress: '127.0.0.1' };

    await container.services.employees.create(
      {
        employeeCode: '2026',
        fullName: 'Lưu Văn Công',
        department: 'BD',
        position: 'TP.Lái máy',
        teamName: 'Tổ Máy',
      },
      adminActor,
    );

    const server = await buildApp(container);
    app = server;
    const loginRes = await server.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'admin', password: 'StrongPassword123' },
    });
    expect(loginRes.statusCode).toBe(200);
    const sessionCookie = loginRes.cookies.find((c) => c.name === SESSION_COOKIE_NAME)!.value;
    const csrfCookie = loginRes.cookies.find((c) => c.name === 'hrmb_csrf')!.value;
    const cookies = { [SESSION_COOKIE_NAME]: sessionCookie, hrmb_csrf: csrfCookie };

    // Record 1: 25/12
    const ot1 = (
      await container.services.overtime.recordBatch(
        {
          employeeCodes: ['2026'],
          workDate: '2026-12-25',
          startTime: '17:00',
          endTime: '20:00',
          workDescription: 'Tăng ca 25/12',
          source: 'ADMIN',
        },
        adminActor,
      )
    ).succeeded[0]!.record;

    const exp1 = await server.inject({
      method: 'GET',
      url: '/api/overtime/export?onlyUnexported=true',
      cookies,
    });
    expect(exp1.statusCode).toBe(200);
    expect(exp1.headers['x-exported-count']).toBe('1');
    expect((await container.services.overtime.getById(ot1.id)).exportedAt).toBeTruthy();

    // Record 2: 22/12
    const ot2 = (
      await container.services.overtime.recordBatch(
        {
          employeeCodes: ['2026'],
          workDate: '2026-12-22',
          startTime: '17:00',
          endTime: '19:00',
          workDescription: 'Tăng ca 22/12',
          source: 'ADMIN',
        },
        adminActor,
      )
    ).succeeded[0]!.record;

    // Next unexported export MUST only contain 22/12
    const exp2 = await server.inject({
      method: 'GET',
      url: '/api/overtime/export?onlyUnexported=true',
      cookies,
    });
    expect(exp2.statusCode).toBe(200);
    expect(exp2.headers['x-exported-count']).toBe('1');
    const wb2 = new ExcelJS.Workbook();
    await wb2.xlsx.load(exp2.rawPayload as unknown as ExcelJS.Buffer);
    expect(wb2.worksheets[0]!.getCell(6, 5).value).toBe('22/12/2026');
    expect(wb2.worksheets[0]!.getCell(7, 1).value).toBe('TỔNG CỘNG');

    // No unexported left -> 400 NO_UNEXPORTED_RECORDS
    const expEmpty = await server.inject({
      method: 'GET',
      url: '/api/overtime/export?onlyUnexported=true',
      cookies,
    });
    expect(expEmpty.statusCode).toBe(400);
    expect(expEmpty.json().error.code).toBe('NO_UNEXPORTED_RECORDS');

    // Reset export for ot1 -> exported again
    const resetRes = await server.inject({
      method: 'POST',
      url: '/api/overtime/reset-export',
      cookies,
      headers: { 'x-csrf-token': csrfCookie },
      payload: { ids: [ot1.id] },
    });
    expect(resetRes.statusCode).toBe(200);
    expect(resetRes.json().data.resetCount).toBe(1);
    expect((await container.services.overtime.getById(ot1.id)).exportedAt).toBeNull();

    // Editing approved overtime ot2 resets exportedAt
    await container.services.overtime.updateRecord(
      ot2.id,
      { workDescription: 'Tăng ca 22/12 (cập nhật)' },
      adminActor,
    );
    expect((await container.services.overtime.getById(ot2.id)).exportedAt).toBeNull();
  });
});
