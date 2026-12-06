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

  async function setupContext() {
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

    const config = loadConfig({
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      DATABASE_PATH: ':memory:',
      ZALO_MODE: 'disabled',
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

    container.services.zaloGroups.create(
      { zaloGroupId: 'grp-bd-1', name: 'Nhóm Bảo Dưỡng', groupType: 'LEAVE', isActive: true },
      adminActor,
    );

    const empLeader = container.services.employees.create(
      { employeeCode: '2003', fullName: 'Nguyễn Thị Kim Ngân', department: 'BD', zaloUserId: 'z-2003', canRegisterZalo: true },
      adminActor,
    );
    const empWorker = container.services.employees.create(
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
    zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-tc-1',
      zaloChatId: 'grp-bd-1',
      zaloUserId: 'z-2003',
      payload: makeGroupMsg('msg-tc-1', 'z-2003', 'grp-bd-1', 'tc 2003, 3012 18/11 17:00-21:00 Sửa hệ thống tưới'),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });
    await zaloWorker.drainAvailable();

    expect(sentMessages[0]!.text).toContain('TĂNG CA');
    expect(sentMessages[0]!.text).toContain('17:00-21:00');
    expect(sentMessages[0]!.text).toContain('+4h');

    const savedOt = container.services.overtime.listRecords({ employeeId: empWorker.id, page: 1, limit: 10 }).items[0]!;
    expect(savedOt.startTime).toBe('17:00');
    expect(savedOt.endTime).toBe('21:00');
    expect(savedOt.hours).toBe(4);

    expect(container.services.overtime.getBalance(empLeader.id)).toMatchObject({
      availableHours: 4,
      pendingHours: 0,
      usableHours: 4,
    });
    expect(container.services.overtime.getBalance(empWorker.id)).toMatchObject({
      availableHours: 4,
      pendingHours: 0,
      usableHours: 4,
    });

    // 2. Requesting 6h xnb for 3012 fails (exceeds 4h usableHours)
    zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-xnb-over',
      zaloChatId: 'grp-bd-1',
      zaloUserId: 'z-2003',
      payload: makeGroupMsg('msg-xnb-over', 'z-2003', 'grp-bd-1', 'xnb 3012 6 20/11 Lý do: Quá quỹ'),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });
    await zaloWorker.drainAvailable();
    expect(sentMessages[1]!.text).toContain('không đủ giờ nghỉ bù');

    // 3. Valid `xnb 3012 2.5 20/11` -> PENDING, pendingHours=2.5, usableHours=1.5, availableHours still 4
    zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-xnb-ok',
      zaloChatId: 'grp-bd-1',
      zaloUserId: 'z-2003',
      payload: makeGroupMsg('msg-xnb-ok', 'z-2003', 'grp-bd-1', 'xnb 3012 2.5 20/11 Lý do: Bù giờ'),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });
    await zaloWorker.drainAvailable();
    expect(sentMessages[2]!.text).toContain('NB-2.5');
    expect(container.services.overtime.getBalance(empWorker.id)).toMatchObject({
      availableHours: 4,
      pendingHours: 2.5,
      usableHours: 1.5,
    });

    // 4. Approve 2.5h xnb -> availableHours becomes 1.5, pendingHours 0
    const req3012 = container.services.leaveRequests.list({ employeeId: empWorker.id, page: 1, limit: 10 }).items[0]!;
    container.services.approvals.approve(req3012.id, adminActor);
    expect(container.services.overtime.getBalance(empWorker.id)).toMatchObject({
      availableHours: 1.5,
      pendingHours: 0,
      usableHours: 1.5,
    });

    // 5. Cancel approved `xnb` via `huy 3012 xnb 20/11` -> REFUND_CANCEL (+2.5h) restores 4h!
    zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-xnb-cancel',
      zaloChatId: 'grp-bd-1',
      zaloUserId: 'z-2003',
      payload: makeGroupMsg('msg-xnb-cancel', 'z-2003', 'grp-bd-1', 'huy 3012 xnb 20/11'),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });
    await zaloWorker.drainAvailable();
    expect(container.services.overtime.getBalance(empWorker.id).availableHours).toBe(4);
    expect(sentMessages.at(-1)!.text).toContain('Đã hoàn 2.5h nghỉ bù');

    // 6. Verify NB-4 symbol formatting and real weekly schedule Excel sync if Book1.xlsx exists
    expect(formatLeaveExcelSymbol('COMPENSATORY', 'FULL_DAY', 4)).toBe('NB-4');

    zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-xnb-2003',
      zaloChatId: 'grp-bd-1',
      zaloUserId: 'z-2003',
      payload: makeGroupMsg('msg-xnb-2003', 'z-2003', 'grp-bd-1', 'xnb 2003 4 20/11 Lý do: Nghỉ bù 4h'),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });
    await zaloWorker.drainAvailable();
    const req2003 = container.services.leaveRequests.list({ employeeId: empLeader.id, page: 1, limit: 10 }).items[0]!;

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
      container.services.approvals.approve(req2003.id, adminActor);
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
    expect(container.services.overtime.getBalance(empWorker.id).availableHours).toBe(6.5);

    const deleteOt = await app.inject({
      method: 'DELETE',
      url: `/api/overtime/${recId}`,
      headers,
    });
    expect(deleteOt.statusCode).toBe(200);
    expect(container.services.overtime.getBalance(empWorker.id).availableHours).toBe(1.5);

    const listOtAfterDel = await app.inject({
      method: 'GET',
      url: '/api/overtime?from=2026-11-18&to=2026-11-18',
      headers: { cookie: `${SESSION_COOKIE_NAME}=${cookieVal}` },
    });
    expect(listOtAfterDel.statusCode).toBe(200);
    expect(listOtAfterDel.json().meta.total).toBe(0);
  });

  it('handles tc and xnb with Vietnamese full/unaccented/typo names and reports unrecognized/ambiguous names immediately', async () => {
    const { container, empLeader, empWorker, sentMessages } = await setupContext();
    const { zaloInbox } = container.repositories;
    const { zaloWorker } = container.integrations;

    // 1. `tc` with unaccented name + unknown name mixed on same line -> valid employee still recorded, unknown reported immediately
    zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-tc-names',
      zaloChatId: 'grp-bd-1',
      zaloUserId: 'z-2003',
      payload: makeGroupMsg(
        'msg-tc-names',
        'z-2003',
        'grp-bd-1',
        'tc nguyen nhat minh, Ten Khong Ton Tai 18/11 17h-20h Sửa hệ thống bơm',
      ),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });
    await zaloWorker.drainAvailable();

    const tcReply = sentMessages[0]!.text;
    expect(tcReply).toContain('3012 - Nguyễn Nhật Minh');
    expect(tcReply).toContain('17:00-20:00');
    expect(tcReply).toContain('+3h');
    expect(tcReply).toContain('Không nhận dạng được nhân viên "Ten Khong Ton Tai"');
    expect(container.services.overtime.getBalance(empWorker.id).availableHours).toBe(3);

    // 2. `xnb` using fuzzy/unaccented names for multiple employees (empLeader has 0h, empWorker has 3h)
    zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-xnb-names',
      zaloChatId: 'grp-bd-1',
      zaloUserId: 'z-2003',
      payload: makeGroupMsg(
        'msg-xnb-names',
        'z-2003',
        'grp-bd-1',
        'xnb nguyen nhat minh, kim ngan 2.5 20/11 Lý do: Nghỉ bù tăng ca',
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
});
