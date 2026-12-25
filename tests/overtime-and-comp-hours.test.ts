import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config/env.js';
import { createContainer } from '../src/container.js';
import { openDatabase } from '../src/database/connection.js';
import { runMigrations } from '../src/database/migrations/index.js';
import { formatLeaveExcelSymbol } from '../src/domain/leave.js';
import type { ZaloClientPort, ZaloWebhookEvent } from '../src/integrations/zalo/zalo.types.js';
import { fixedClock } from '../src/shared/clock.js';
import { CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from '../src/security/http-auth.js';
import { DEFAULT_TEST_NOW } from './helpers.js';

// These scenarios exercise the full comp-hours pool, so enforce it regardless of
// the temporary deferral (before 2027-01-01) defined in comp-hours-policy.ts.
vi.mock('../src/domain/comp-hours-policy.js', () => ({
  COMP_HOURS_ENFORCEMENT_START_DATE: '2000-01-01',
  isCompHoursEnforced: () => true,
}));

function makeGroupMsg(messageId: string, userId: string, groupId: string, text: string): ZaloWebhookEvent {
  return {
    event_name: 'message.text.received',
    message: {
      message_id: messageId,
      date: 1794992113433,
      message_type: 'CHAT_TEXT',
      chat: { id: groupId, chat_type: 'GROUP' },
      from: { id: userId, is_bot: false, display_name: 'Tổ trưởng' },
      text,
    },
  };
}

function findBook1Sample(): string | null {
  for (const p of [
    'C:\\Users\\HRL.IT02\\Downloads\\Book1.xlsx',
    '/mnt/c/Users/HRL.IT02/Downloads/Book1.xlsx',
  ]) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

describe('Task 04 – Overtime (tc), Compensatory Hours Pool (xnb), NB-<hours> Excel & API', () => {
  let app: FastifyInstance | null = null;
  let dbClose: (() => void) | null = null;
  const tmpDirs: string[] = [];

  afterEach(async () => {
    if (app) {
      await app.close();
      app = null;
    }
    if (dbClose) {
      dbClose();
      dbClose = null;
    }
    while (tmpDirs.length > 0) {
      fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
    }
  });

  async function setupContext(opts?: { zaloMode?: 'disabled' | 'polling' }) {
    const sentMessages: Array<{ chat_id: string; text: string }> = [];
    const mockClient: ZaloClientPort = {
      getMe: vi.fn(async () => ({ id: '1906', account_name: 'bot.bd', account_type: 'BASIC', can_join_groups: true })),
      getUpdates: vi.fn(async () => null),
      sendMessage: vi.fn(async (params) => {
        sentMessages.push({ chat_id: params.chat_id, text: params.text });
        return { message_id: `sent-${sentMessages.length}`, date: Date.now() };
      }),
      setWebhook: vi.fn(async () => true),
      deleteWebhook: vi.fn(async () => ({ url: '', updated_at: Date.now() })),
    };

    const storageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hrmb-ot-ws-'));
    tmpDirs.push(storageDir);

    const zaloMode = opts?.zaloMode ?? 'disabled';
    const config = loadConfig({
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      DATABASE_PATH: ':memory:',
      ZALO_MODE: zaloMode,
      ...(zaloMode !== 'disabled' ? { ZALO_BOT_TOKEN: 'test-ot-bot-token' } : {}),
      WORK_SCHEDULE_STORAGE_DIR: storageDir,
    });
    const db = openDatabase(':memory:');
    runMigrations(db);
    dbClose = () => db.close();

    const container = createContainer(db, config, fixedClock(DEFAULT_TEST_NOW), { zaloClient: mockClient });
    const admin = await container.services.auth.initializeAdmin({
      username: 'admin',
      password: 'StrongPassword123',
      fullName: 'Admin BD',
    });
    const adminActor = { actorType: 'ADMIN' as const, adminId: admin.id, ipAddress: '127.0.0.1' };
    await container.services.adminUsers.create(
      {
        username: 'baoduong',
        password: 'BdPassword123!',
        fullName: 'Kim Ngân',
        role: 'DEPARTMENT_MANAGER',
        department: 'BD',
      },
      adminActor,
    );

    await container.services.zaloGroups.create(
      { zaloGroupId: 'grp-bd-1', name: 'Nhóm Bảo Dưỡng', groupType: 'LEAVE', isActive: true },
      adminActor,
    );

    const empLeader = await container.services.employees.create(
      { employeeCode: '2003', fullName: 'Nguyễn Thị Kim Ngân', department: 'BD', zaloUserId: 'z-2003', canRegisterZalo: true },
      adminActor,
    );
    const empWorker = await container.services.employees.create(
      { employeeCode: '3012', fullName: 'Nguyễn Nhật Minh', department: 'BD' },
      adminActor,
    );

    return { container, adminActor, empLeader, empWorker, sentMessages };
  }

  it('tracks tc overtime hours, enforces usableHours on xnb, deducts on approval, refunds on cancel, and formats NB-4', async () => {
    const { container, adminActor, empLeader, empWorker, sentMessages } = await setupContext();
    const { zaloInbox } = container.repositories;
    const { zaloWorker } = container.integrations;

    // 1. Team leader sends batch `tc` for 2003 and 3012 (17:00-21:00 -> auto +4h each)
    await zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-tc-1',
      zaloChatId: 'grp-bd-1',
      zaloUserId: 'z-2003',
      payload: makeGroupMsg('msg-tc-1', 'z-2003', 'grp-bd-1', 'tc 2003, 3012 18/11/26 17:00-21:00 Sửa hệ thống tưới'),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });
    await zaloWorker.drainAvailable();

    expect(sentMessages[0]!.text).toContain('TĂNG CA');
    expect(sentMessages[0]!.text).toContain('17:00-21:00');
    expect(sentMessages[0]!.text).toContain('+4h');
    expect(sentMessages[0]!.text).toContain('Chờ duyệt');

    const savedOtLeader = ((await container.services.overtime.listRecords({ employeeId: empLeader.id, page: 1, limit: 10 }))).items[0]!;
    const savedOt = ((await container.services.overtime.listRecords({ employeeId: empWorker.id, page: 1, limit: 10 }))).items[0]!;
    expect(savedOt.status).toBe('PENDING');
    expect(savedOt.startTime).toBe('17:00');
    expect(savedOt.endTime).toBe('21:00');
    expect(savedOt.hours).toBe(4);

    // Before manager approval, comp hours must remain 0h
    expect((await container.services.overtime.getBalance(empLeader.id))).toMatchObject({
      availableHours: 0,
      pendingHours: 0,
      usableHours: 0,
    });
    expect((await container.services.overtime.getBalance(empWorker.id))).toMatchObject({
      availableHours: 0,
      pendingHours: 0,
      usableHours: 0,
    });

    // Manager approves both pending overtime records -> comp hours credited
    await container.services.overtime.approveRecord(savedOtLeader.id, adminActor);
    await container.services.overtime.approveRecord(savedOt.id, adminActor);

    expect((await container.services.overtime.getBalance(empLeader.id))).toMatchObject({
      availableHours: 4,
      pendingHours: 0,
      usableHours: 4,
    });
    expect((await container.services.overtime.getBalance(empWorker.id))).toMatchObject({
      availableHours: 4,
      pendingHours: 0,
      usableHours: 4,
    });

    // 2. Requesting 6h xnb for 3012 fails (exceeds 4h usableHours)
    await zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-xnb-over',
      zaloChatId: 'grp-bd-1',
      zaloUserId: 'z-2003',
      payload: makeGroupMsg('msg-xnb-over', 'z-2003', 'grp-bd-1', 'xnb 3012 6 20/11/26 Lý do: Quá quỹ'),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });
    await zaloWorker.drainAvailable();
    expect(sentMessages[1]!.text).toContain('không đủ giờ nghỉ bù');

    // 3. Valid `xnb 3012 2.5 20/11` -> PENDING, pendingHours=2.5, usableHours=1.5, availableHours still 4
    await zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-xnb-ok',
      zaloChatId: 'grp-bd-1',
      zaloUserId: 'z-2003',
      payload: makeGroupMsg('msg-xnb-ok', 'z-2003', 'grp-bd-1', 'xnb 3012 2.5 20/11/26 Lý do: Bù giờ'),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });
    await zaloWorker.drainAvailable();
    expect(sentMessages[2]!.text).toContain('NB-2.5');
    expect((await container.services.overtime.getBalance(empWorker.id))).toMatchObject({
      availableHours: 4,
      pendingHours: 2.5,
      usableHours: 1.5,
    });

    // 4. Approve 2.5h xnb -> availableHours becomes 1.5, pendingHours 0
    const req3012 = ((await container.services.leaveRequests.list({ employeeId: empWorker.id, page: 1, limit: 10 }))).items[0]!;
    await container.services.approvals.approve(req3012.id, adminActor);
    expect((await container.services.overtime.getBalance(empWorker.id))).toMatchObject({
      availableHours: 1.5,
      pendingHours: 0,
      usableHours: 1.5,
    });

    // 5. Cancel approved `xnb` via `huy 3012 xnb 20/11` -> REFUND_CANCEL (+2.5h) restores 4h!
    await zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-xnb-cancel',
      zaloChatId: 'grp-bd-1',
      zaloUserId: 'z-2003',
      payload: makeGroupMsg('msg-xnb-cancel', 'z-2003', 'grp-bd-1', 'huy 3012 xnb 20/11/26'),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });
    await zaloWorker.drainAvailable();
    expect((await container.services.overtime.getBalance(empWorker.id)).availableHours).toBe(4);
    expect(sentMessages.at(-1)!.text).toContain('Đã hoàn 2.5h nghỉ bù');

    // 6. Verify NB-4 symbol formatting and real weekly schedule Excel sync if Book1.xlsx exists
    expect(formatLeaveExcelSymbol('COMPENSATORY', 'FULL_DAY', 4)).toBe('NB-4');

    await zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-xnb-2003',
      zaloChatId: 'grp-bd-1',
      zaloUserId: 'z-2003',
      payload: makeGroupMsg('msg-xnb-2003', 'z-2003', 'grp-bd-1', 'xnb 2003 4 20/11/26 Lý do: Nghỉ bù 4h'),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });
    await zaloWorker.drainAvailable();
    const req2003 = ((await container.services.leaveRequests.list({ employeeId: empLeader.id, page: 1, limit: 10 }))).items[0]!;

    const book1Path = findBook1Sample();
    if (book1Path) {
      await container.services.workSchedules.uploadTemplate(
        {
          department: 'BD',
          fileName: 'Book1.xlsx',
          contentBase64: fs.readFileSync(book1Path).toString('base64'),
        },
        adminActor,
      );
      await container.services.approvals.approve(req2003.id, adminActor);
      const { buffer } = await container.services.workSchedules.exportWeekExcel({
        department: 'BD',
        weekKey: '2026-W47',
      });
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(buffer as unknown as ArrayBuffer);
      const ws = wb.worksheets[0]!;
      let foundNb4 = false;
      ws.eachRow((row) => {
        row.eachCell((cell) => {
          if (String(cell.value ?? '') === 'NB-4') foundNb4 = true;
        });
      });
      expect(foundNb4).toBe(true);
    }
  });

  it('supports /api/overtime and /api/employees/:id/comp-hours/adjust HTTP endpoints with auth & CSRF', async () => {
    const { container, empWorker } = await setupContext();
    app = await buildApp(container);

    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'baoduong', password: 'BdPassword123!' },
    });
    expect(loginRes.statusCode).toBe(200);
    const cookieVal = loginRes.cookies.find((c) => c.name === SESSION_COOKIE_NAME)!.value;
    const csrf = loginRes.json().data.csrfToken as string;
    const headers = { cookie: `${SESSION_COOKIE_NAME}=${cookieVal}`, [CSRF_HEADER_NAME]: csrf };

    // Record overtime via POST /api/overtime using startTime & endTime (auto-calculates 3.5h)
    const otCreate = await app.inject({
      method: 'POST',
      url: '/api/overtime',
      headers,
      payload: {
        employeeCodes: ['3012'],
        workDate: '2026-11-18',
        startTime: '17:30',
        endTime: '21:00',
        workDescription: 'Trực máy bơm tối',
      },
    });
    expect(otCreate.statusCode).toBe(201);
    expect(otCreate.json().data.succeeded[0].record.startTime).toBe('17:30');
    expect(otCreate.json().data.succeeded[0].record.endTime).toBe('21:00');
    expect(otCreate.json().data.succeeded[0].record.hours).toBe(3.5);
    expect(otCreate.json().data.succeeded[0].balance.availableHours).toBe(3.5);

    // Adjust comp hours via POST /api/employees/:id/comp-hours/adjust
    const adjustRes = await app.inject({
      method: 'POST',
      url: `/api/employees/${empWorker.id}/comp-hours/adjust`,
      headers,
      payload: { deltaHours: 1.5, reason: 'Bù thêm trực lễ' },
    });
    expect(adjustRes.statusCode).toBe(201);
    expect(adjustRes.json().data.summary.availableHours).toBe(5);

    const detailRes = await app.inject({
      method: 'GET',
      url: `/api/employees/${empWorker.id}/comp-hours`,
      headers: { cookie: `${SESSION_COOKIE_NAME}=${cookieVal}` },
    });
    expect(detailRes.statusCode).toBe(200);
    expect(detailRes.json().data.summary.availableHours).toBe(5);
    expect(detailRes.json().data.transactions).toHaveLength(2);

    const listOt = await app.inject({
      method: 'GET',
      url: '/api/overtime?from=2026-11-18&to=2026-11-18',
      headers: { cookie: `${SESSION_COOKIE_NAME}=${cookieVal}` },
    });
    expect(listOt.statusCode).toBe(200);
    expect(listOt.json().meta.total).toBe(1);
    expect(listOt.json().data[0].startTime).toBe('17:30');
    expect(listOt.json().data[0].endTime).toBe('21:00');

    const recId = listOt.json().data[0].id as string;
    const updateOt = await app.inject({
      method: 'PATCH',
      url: `/api/overtime/${recId}`,
      headers,
      payload: { startTime: '17:00', endTime: '22:00', workDescription: 'Trực máy bơm tối (sửa)' },
    });
    expect(updateOt.statusCode).toBe(200);
    expect(updateOt.json().data.startTime).toBe('17:00');
    expect(updateOt.json().data.endTime).toBe('22:00');
    expect(updateOt.json().data.hours).toBe(5);
    expect((await container.services.overtime.getBalance(empWorker.id)).availableHours).toBe(6.5);

    const deleteOt = await app.inject({
      method: 'DELETE',
      url: `/api/overtime/${recId}`,
      headers,
    });
    expect(deleteOt.statusCode).toBe(200);
    expect((await container.services.overtime.getBalance(empWorker.id)).availableHours).toBe(1.5);

    const listOtAfterDel = await app.inject({
      method: 'GET',
      url: '/api/overtime?from=2026-11-18&to=2026-11-18',
      headers: { cookie: `${SESSION_COOKIE_NAME}=${cookieVal}` },
    });
    expect(listOtAfterDel.statusCode).toBe(200);
    expect(listOtAfterDel.json().meta.total).toBe(0);
  });

  it('handles tc and xnb with Vietnamese full/unaccented/typo names and reports unrecognized/ambiguous names immediately', async () => {
    const { container, adminActor, empLeader, empWorker, sentMessages } = await setupContext();
    const { zaloInbox } = container.repositories;
    const { zaloWorker } = container.integrations;

    // 1. `tc` with full accented name + unknown name + unaccented name mixed on same line -> valid employee still recorded, invalid reported immediately
    await zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-tc-names',
      zaloChatId: 'grp-bd-1',
      zaloUserId: 'z-2003',
      payload: makeGroupMsg(
        'msg-tc-names',
        'z-2003',
        'grp-bd-1',
        'tc Nguyễn Nhật Minh, nguyen nhat minh, Ten Khong Ton Tai 18/11/26 17h-20h Sửa hệ thống bơm',
      ),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });
    await zaloWorker.drainAvailable();

    const tcReply = sentMessages[0]!.text;
    expect(tcReply).toContain('3012 - Nguyễn Nhật Minh');
    expect(tcReply).toContain('17:00-20:00');
    expect(tcReply).toContain('+3h');
    expect(tcReply).toContain('Chờ duyệt');
    expect(tcReply).toContain('HỌ VÀ TÊN CÓ DẤU');
    expect(tcReply).toContain('Ten Khong Ton Tai');
    expect((await container.services.overtime.getBalance(empWorker.id)).availableHours).toBe(0);

    const pending3012 = ((await container.services.overtime.listRecords({ employeeId: empWorker.id, status: 'PENDING', page: 1, limit: 10 }))).items[0]!;
    await container.services.overtime.approveRecord(pending3012.id, adminActor);
    expect((await container.services.overtime.getBalance(empWorker.id)).availableHours).toBe(3);

    // 2. `xnb` using exact full accented names for multiple employees
    await zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-xnb-names',
      zaloChatId: 'grp-bd-1',
      zaloUserId: 'z-2003',
      payload: makeGroupMsg(
        'msg-xnb-names',
        'z-2003',
        'grp-bd-1',
        `xnb Nguyễn Nhật Minh, ${empLeader.fullName} 2.5 20/11/26 Lý do: Nghỉ bù tăng ca`,
      ),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });
    await zaloWorker.drainAvailable();

    const xnbReply = sentMessages[1]!.text;
    expect(xnbReply).toContain('3012 - Nguyễn Nhật Minh');
    expect(xnbReply).toContain('NB-2.5');
    expect(xnbReply).toContain(empLeader.fullName);
  });

  it('enforces PENDING -> APPROVED/REJECTED workflow, 3-way sync, Zalo notifications, batch approve, rich filters, summary & Excel export', async () => {
    const { container, adminActor, empLeader, empWorker, sentMessages } = await setupContext({
      zaloMode: 'polling',
    });
    const { zaloInbox } = container.repositories;
    const { zaloWorker } = container.integrations;

    // Assign teams & positions for filtering tests
    await container.services.employees.update(
      empLeader.id,
      { teamName: 'Tổ Cảnh quan', position: 'Tổ trưởng' },
      adminActor,
    );
    await container.services.employees.update(
      empWorker.id,
      { teamName: 'Tổ Máy', position: 'Kỹ thuật viên' },
      adminActor,
    );

    // 1. Zalo `tc` creates PENDING records without crediting comp hours or syncing Timesheet
    await zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-ot-flow-1',
      zaloChatId: 'grp-bd-1',
      zaloUserId: 'z-2003',
      payload: makeGroupMsg(
        'msg-ot-flow-1',
        'z-2003',
        'grp-bd-1',
        'tc 2003, 3012 18/11/26 17:00-20:00 Bảo trì hệ thống điện',
      ),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });
    await zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-ot-flow-2',
      zaloChatId: 'grp-bd-1',
      zaloUserId: 'z-2003',
      payload: makeGroupMsg(
        'msg-ot-flow-2',
        'z-2003',
        'grp-bd-1',
        'tc 3012 19/11/26 18:00-20:00 Cắt cỏ bổ sung',
      ),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });
    await zaloWorker.drainAvailable();

    expect(sentMessages[0]!.text).toContain('Chờ duyệt');
    expect(sentMessages[0]!.text).toContain('Giờ nghỉ bù sẽ được cộng sau khi Quản lý duyệt');
    expect((await container.services.overtime.getBalance(empWorker.id)).availableHours).toBe(0);
    expect((await container.services.overtime.getBalance(empLeader.id)).availableHours).toBe(0);

    // Timesheet view before approval must NOT show +3 overtime (2026-11-18 belongs to period 2026-11: 2026-10-21..2026-11-21)
    const tsBefore = await container.services.timesheets.getPeriodView({
      department: 'BD',
      year: 2026,
      month: 11,
    });
    const workerRowBefore = tsBefore.rows.find((r) => r.employeeCode === '3012')!;
    expect(workerRowBefore.cells.find((c) => c.date === '2026-11-18')?.overtimeHours).toBe(0);

    // Login as BD manager
    app = await buildApp(container);
    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'baoduong', password: 'BdPassword123!' },
    });
    expect(loginRes.statusCode).toBe(200);
    const cookieVal = loginRes.cookies.find((c) => c.name === SESSION_COOKIE_NAME)!.value;
    const csrf = loginRes.json().data.csrfToken as string;
    const headers = { cookie: `${SESSION_COOKIE_NAME}=${cookieVal}`, [CSRF_HEADER_NAME]: csrf };

    // Create 1 ADMIN overtime record directly -> auto APPROVED
    const adminCreateRes = await app.inject({
      method: 'POST',
      url: '/api/overtime',
      headers,
      payload: {
        employeeCodes: ['2003'],
        workDate: '2026-11-17',
        startTime: '17:00',
        endTime: '19:00',
        workDescription: 'Kiểm tra thiết bị định kỳ',
      },
    });
    expect(adminCreateRes.statusCode).toBe(201);
    expect(adminCreateRes.json().data.succeeded[0].record.status).toBe('APPROVED');
    expect((await container.services.overtime.getBalance(empLeader.id)).availableHours).toBe(2);

    // List pending records (should have 3: 2003 & 3012 on 18/11, 3012 on 19/11)
    const pendingRes = await app.inject({
      method: 'GET',
      url: '/api/overtime?status=PENDING',
      headers: { cookie: `${SESSION_COOKIE_NAME}=${cookieVal}` },
    });
    expect(pendingRes.statusCode).toBe(200);
    const pendingBody = pendingRes.json();
    expect(pendingBody.meta.total).toBe(3);
    expect(pendingBody.meta.pendingTotal).toBe(3);
    expect(pendingBody.meta.summary).toMatchObject({
      totalRecords: 4,
      approvedHours: 2,
      pendingHours: 8,
      employeeCount: 2,
    });

    const recWorker18 = (pendingBody.data as Array<{ id: string; employeeId: string; workDate: string }>).find(
      (r) => r.employeeId === empWorker.id && r.workDate === '2026-11-18',
    )!;
    const recWorker19 = (pendingBody.data as Array<{ id: string; employeeId: string; workDate: string }>).find(
      (r) => r.employeeId === empWorker.id && r.workDate === '2026-11-19',
    )!;
    const recLeader18 = (pendingBody.data as Array<{ id: string; employeeId: string; workDate: string }>).find(
      (r) => r.employeeId === empLeader.id && r.workDate === '2026-11-18',
    )!;

    // 2. Approve recWorker18 -> credits +3h, syncs Timesheet, notifies Zalo
    const approveRes = await app.inject({
      method: 'POST',
      url: `/api/overtime/${recWorker18.id}/approve`,
      headers,
    });
    expect(approveRes.statusCode).toBe(200);
    expect(approveRes.json().data.status).toBe('APPROVED');
    expect(approveRes.json().data.balance.availableHours).toBe(3);
    expect(sentMessages.some((m) => m.text.includes('TĂNG CA ĐÃ ĐƯỢC DUYỆT') && m.text.includes('3012'))).toBe(true);

    const tsAfter = await container.services.timesheets.getPeriodView({
      department: 'BD',
      year: 2026,
      month: 11,
    });
    const workerRowAfter = tsAfter.rows.find((r) => r.employeeCode === '3012')!;
    expect(workerRowAfter.cells.find((c) => c.date === '2026-11-18')?.overtimeHours).toBe(3);

    // 3. Re-approve same record -> 409 Conflict, no double credit
    const dupApproveRes = await app.inject({
      method: 'POST',
      url: `/api/overtime/${recWorker18.id}/approve`,
      headers,
    });
    expect(dupApproveRes.statusCode).toBe(409);
    expect(dupApproveRes.json().error.code).toBe('OVERTIME_ALREADY_DECIDED');
    expect((await container.services.overtime.getBalance(empWorker.id)).availableHours).toBe(3);

    // 4. Reject recWorker19: missing reason -> 400; valid reason -> REJECTED, 0h added, Zalo notified, PATCH blocked (409)
    const badReject = await app.inject({
      method: 'POST',
      url: `/api/overtime/${recWorker19.id}/reject`,
      headers,
      payload: { rejectionReason: '   ' },
    });
    expect(badReject.statusCode).toBe(400);

    const rejectRes = await app.inject({
      method: 'POST',
      url: `/api/overtime/${recWorker19.id}/reject`,
      headers,
      payload: { rejectionReason: 'Không có kế hoạch tăng ca' },
    });
    expect(rejectRes.statusCode).toBe(200);
    expect(rejectRes.json().data.status).toBe('REJECTED');
    expect(rejectRes.json().data.rejectionReason).toBe('Không có kế hoạch tăng ca');
    expect((await container.services.overtime.getBalance(empWorker.id)).availableHours).toBe(3);
    expect(sentMessages.some((m) => m.text.includes('TĂNG CA BỊ TỪ CHỐI') && m.text.includes('Không có kế hoạch tăng ca'))).toBe(true);

    const editRejectedRes = await app.inject({
      method: 'PATCH',
      url: `/api/overtime/${recWorker19.id}`,
      headers,
      payload: { workDescription: 'Cố sửa đơn từ chối' },
    });
    expect(editRejectedRes.statusCode).toBe(409);
    expect(editRejectedRes.json().error.code).toBe('OVERTIME_REJECTED_IMMUTABLE');

    // 5. Batch approve mixed [recLeader18 (PENDING), recWorker18 (already APPROVED)]
    const batchRes = await app.inject({
      method: 'POST',
      url: '/api/overtime/batch-approve',
      headers,
      payload: { ids: [recLeader18.id, recWorker18.id] },
    });
    expect(batchRes.statusCode).toBe(200);
    expect(batchRes.json().data.approvedCount).toBe(1);
    expect(batchRes.json().data.failedCount).toBe(1);
    expect((await container.services.overtime.getBalance(empLeader.id)).availableHours).toBe(5);

    // 6. Test rich filters (search unaccented, teamName, position, source, status=PROCESSED, sortBy/sortDir, pagination)
    const searchFiltered = await app.inject({
      method: 'GET',
      url: `/api/overtime?status=PROCESSED&search=${encodeURIComponent('nhat minh')}&teamName=${encodeURIComponent('Tổ Máy')}&position=${encodeURIComponent('Kỹ thuật viên')}&source=ZALO&sortBy=workDate&sortDir=asc&page=1&limit=1`,
      headers: { cookie: `${SESSION_COOKIE_NAME}=${cookieVal}` },
    });
    expect(searchFiltered.statusCode).toBe(200);
    const sfBody = searchFiltered.json();
    expect(sfBody.meta.total).toBe(2);
    expect(sfBody.data).toHaveLength(1);
    expect(sfBody.data[0].workDate).toBe('2026-11-18');
    expect(sfBody.meta.pendingTotal).toBe(0);
    expect(sfBody.meta.summary).toMatchObject({
      totalRecords: 2,
      approvedHours: 3,
      pendingHours: 0,
      employeeCount: 1,
    });

    // 7. Export Excel only includes APPROVED records matching filters
    const exportRes = await app.inject({
      method: 'GET',
      url: `/api/overtime/export?teamName=${encodeURIComponent('Tổ Máy')}`,
      headers: { cookie: `${SESSION_COOKIE_NAME}=${cookieVal}` },
    });
    expect(exportRes.statusCode).toBe(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(exportRes.rawPayload as unknown as ArrayBuffer);
    const ws = wb.worksheets[0]!;
    const exportedText: string[] = [];
    ws.eachRow((row) => {
      row.eachCell((cell) => {
        exportedText.push(String(cell.value ?? ''));
      });
    });
    expect(exportedText.join(' | ')).toContain('Bảo trì hệ thống điện');
    expect(exportedText.join(' | ')).not.toContain('Cắt cỏ bổ sung');
  });

  it('prevents comp-hour ledger leak/SQLITE_CONSTRAINT_UNIQUE on approved leave edits, enforces bot department restriction on tc, and clears stale time range when editing hours', async () => {
    const { container, adminActor, empLeader, empWorker, sentMessages } = await setupContext();

    // Seed +8h comp hours for empWorker via ADMIN overtime
    const otSeed = await container.services.overtime.recordBatch(
      {
        employeeCodes: ['3012'],
        workDate: '2026-11-15',
        startTime: '17:00',
        endTime: '21:00',
        workDescription: 'Tăng ca buổi 1',
        source: 'ADMIN',
      },
      adminActor,
    );
    await container.services.overtime.recordBatch(
      {
        employeeCodes: ['3012'],
        workDate: '2026-11-16',
        startTime: '17:00',
        endTime: '21:00',
        workDescription: 'Tăng ca buổi 2',
        source: 'ADMIN',
      },
      adminActor,
    );
    expect((await container.services.overtime.getBalance(empWorker.id)).availableHours).toBe(8);

    // Editing hours without startTime/endTime clears stale startTime/endTime
    const otRecId = otSeed.succeeded[0]!.record.id;
    const patchedOt = await container.services.overtime.updateRecord(otRecId, { hours: 5 }, adminActor);
    expect(patchedOt.hours).toBe(5);
    expect(patchedOt.startTime).toBeNull();
    expect(patchedOt.endTime).toBeNull();
    expect((await container.services.overtime.getBalance(empWorker.id)).availableHours).toBe(9);

    // 1. Create & approve 4h COMPENSATORY leave -> balance = 5h
    const createdLeave = await container.services.leaveRequests.create(
      {
        employeeCode: '3012',
        leaveType: 'COMPENSATORY',
        session: 'MORNING',
        startDate: '2026-11-20',
        endDate: '2026-11-20',
        compHours: 4,
        reason: 'Nghỉ bù lần 1',
        source: 'ADMIN',
      },
      adminActor,
    );
    const leaveId = createdLeave.request.id;
    await container.services.approvals.approve(leaveId, adminActor);
    expect((await container.services.overtime.getBalance(empWorker.id)).availableHours).toBe(5);

    // Increase compHours 4h -> 6h -> balance = 3h
    await container.services.leaveRequests.updateByAdmin(
      leaveId,
      { session: 'FULL_DAY', compHours: 6 },
      adminActor,
    );
    expect((await container.services.overtime.getBalance(empWorker.id)).availableHours).toBe(3);

    // Switch COMPENSATORY -> UNPAID (+6h refunded) -> balance = 9h
    await container.services.leaveRequests.updateByAdmin(
      leaveId,
      { leaveType: 'UNPAID', session: 'FULL_DAY' },
      adminActor,
    );
    expect((await container.services.overtime.getBalance(empWorker.id)).availableHours).toBe(9);

    // Switch back UNPAID -> COMPENSATORY (6h) -> must NOT throw SQLITE_CONSTRAINT_UNIQUE
    await container.services.leaveRequests.updateByAdmin(
      leaveId,
      { leaveType: 'COMPENSATORY', session: 'FULL_DAY', compHours: 6 },
      adminActor,
    );
    expect((await container.services.overtime.getBalance(empWorker.id)).availableHours).toBe(3);

    // Cancel/delete approved leave -> full 6h refunded (balance restored to 9h, zero leak)
    await container.services.leaveRequests.deleteByAdmin(leaveId, adminActor);
    expect((await container.services.overtime.getBalance(empWorker.id)).availableHours).toBe(9);

    // 2. Department-restricted bot rejects Zalo `tc` for employee in another department
    const otherEmp = await container.services.employees.create(
      { employeeCode: '9001', fullName: 'Nhân Sự Ngoài Bộ Phận', department: 'HCNS' },
      adminActor,
    );
    const restrictedBot = await container.services.zaloBots.create(
      {
        code: 'bd-restricted',
        name: 'Bot BD Restricted',
        department: 'BD',
        mode: 'webhook',
        botScope: 'LEAVE',
        botToken: '123456:restricted-token',
        webhookSecret: 'secret-12345678',
        restrictToDepartment: true,
        isActive: true,
      },
      adminActor,
    );
    container.integrations.zaloBotManager.syncLoadedBots();
    await container.services.zaloGroups.create(
      {
        zaloGroupId: 'grp-bd-restricted',
        name: 'Nhóm BD Restricted',
        botId: restrictedBot.id,
        groupType: 'LEAVE',
        isActive: true,
      },
      adminActor,
    );
    await container.repositories.employees.upsertZaloBotLink({
      id: 'link-leader-restricted',
      employeeId: empLeader.id,
      botId: restrictedBot.id,
      zaloUserId: 'z-2003',
      now: DEFAULT_TEST_NOW,
    });

    const msgBefore = sentMessages.length;
    await container.repositories.zaloInbox.enqueue({
      botId: restrictedBot.id,
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-tc-cross-dept',
      zaloChatId: 'grp-bd-restricted',
      zaloUserId: 'z-2003',
      payload: makeGroupMsg(
        'msg-tc-cross-dept',
        'z-2003',
        'grp-bd-restricted',
        'tc 9001 18/11/26 17:00-19:00 Tăng ca ngoài bộ phận',
      ),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });
    await container.integrations.zaloWorker.drainAvailable();

    expect(sentMessages[msgBefore]!.text).toContain('Không thuộc phòng BD');
    expect((await container.services.overtime.listRecords({ employeeId: otherEmp.id, page: 1, limit: 10 })).total).toBe(0);
  });
});
