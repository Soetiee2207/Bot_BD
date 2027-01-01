import { createHash } from 'node:crypto';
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
import { parseZaloLeaveCommand } from '../src/integrations/zalo/zalo.parser.js';
import {
  buildDailyPlanExcelCopy,
  extractDailyPlanLayout,
  filterEffectiveLeavesForPlanRow,
  isLeaveOnlyPlanText,
  planItemHasActualWork,
} from '../src/integrations/work-reports/daily-plan.excel.js';
import type { ZaloClientPort, ZaloWebhookEvent } from '../src/integrations/zalo/zalo.types.js';
import { fixedClock } from '../src/shared/clock.js';
import { CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from '../src/security/http-auth.js';
import { DEFAULT_TEST_NOW } from './helpers.js';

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

function sha256File(filePath: string): string {
  return createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

async function createMinimalDailyReportTemplateBuffer(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Template');
  ws.mergeCells('A1:F1');
  ws.getCell('A1').value = 'BÁO CÁO CÔNG VIỆC HẰNG NGÀY – BỘ PHẬN BẢO DƯỠNG';
  ws.getCell('A3').value = 'Ngày báo cáo';
  ws.getCell('E3').value = 'Ngày kế hoạch';
  ws.getCell('A5').value = 'Nhân sự';
  ws.getCell('B5').value = 'Tổ Máy:';
  ws.getCell('A6').value = 'Nhân sự';
  ws.getCell('B6').value = 'Tổ Cảnh quan:';
  ws.getCell('A7').value = 'Nhân sự';
  ws.getCell('B7').value = 'Tổ Phun tưới:';
  ws.getCell('A9').value = '1. TỔ MÁY';
  ws.getCell('A10').value = 'STT';
  ws.getCell('A12').value = 'Nghỉ';
  ws.getCell('A14').value = '2. TỔ CẢNH QUAN';
  ws.getCell('A15').value = 'STT';
  ws.getCell('A17').value = 'Nghỉ';
  ws.getCell('A19').value = '3. TỔ PHUN TƯỚI';
  ws.getCell('A20').value = 'STT';
  ws.getCell('A22').value = 'Nghỉ';
  return Buffer.from(await wb.xlsx.writeBuffer());
}

async function createMinimalDailyPlanTemplateBuffer(): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('PlanTemplate');
  ws.getCell('A1').value = 'KẾ HOẠCH CÔNG VIỆC';
  ws.getRow(3).values = ['TỔ', 'TIME', 'Nhân viên', 'CV1', '%', 'CV2', '%', 'CV3', '%', 'Ghi chú'];
  return Buffer.from(await wb.xlsx.writeBuffer());
}

describe('Task 06 – Daily Work Reports (bc), Daily Plans (kh), Group Type & Excel Export', () => {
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

  const parserOpts = {
    botNames: ['Bot Bảo Dưỡng'],
    businessTimezone: 'Asia/Ho_Chi_Minh',
    now: new Date(DEFAULT_TEST_NOW),
  };

  it('parses bc, baocaongay, baocaongaybs, kh, and kehoachngay commands accurately', () => {
    const bc = parseZaloLeaveCommand(
      `@Bot Bảo Dưỡng bc Tổ Máy 18/11/26\n- Bảo dưỡng xe cắt cỏ | 80% | thiếu lọc dầu\n- Sửa máy bơm | 100%\nkh:\n- Thay nhớt xe số 2`,
      parserOpts,
    );
    expect(bc).toEqual({
      kind: 'WORK_REPORT',
      command: 'bc',
      isSupplement: false,
      teamHint: 'Tổ Máy',
      reportDate: '2026-11-18',
      doneItems: [
        { employeeRefs: [], content: 'Bảo dưỡng xe cắt cỏ', timeRange: null, completionPct: '80%', adjustmentNote: 'thiếu lọc dầu' },
        { employeeRefs: [], content: 'Sửa máy bơm', timeRange: null, completionPct: '100%', adjustmentNote: null },
      ],
      nextPlanItems: [{ content: 'Thay nhớt xe số 2' }],
    });

    const kh = parseZaloLeaveCommand(
      `kh 19/11/26\n2003 | Kiểm tra kho | Bảo dưỡng quạt | Chỉnh van\nNguyễn Nhật Minh | Cắt cỏ khu A | Dọn cỏ`,
      parserOpts,
    );
    expect(kh).toEqual({
      kind: 'DAILY_PLAN',
      command: 'kh',
      teamHint: null,
      planDate: '2026-11-19',
      rows: [
        { employeeRef: '2003', task1: 'Kiểm tra kho', task2: 'Bảo dưỡng quạt', task3: 'Chỉnh van', note: null },
        { employeeRef: 'Nguyễn Nhật Minh', task1: 'Cắt cỏ khu A', task2: 'Dọn cỏ', task3: 'Dọn cỏ', note: null },
      ],
    });

    const baocaongay = parseZaloLeaveCommand(
      `@Bot bao duong  baocaongay  18/11/26:\n1. Cắt green 1-9, 80%\n2. Bảo dưỡng xe cắt cỏ`,
      parserOpts,
    );
    expect(baocaongay).toEqual({
      kind: 'WORK_REPORT',
      command: 'baocaongay',
      isSupplement: false,
      teamHint: null,
      reportDate: '2026-11-18',
      doneItems: [
        { employeeRefs: [], content: 'Cắt green 1-9', timeRange: null, completionPct: '80%', adjustmentNote: null },
        { employeeRefs: [], content: 'Bảo dưỡng xe cắt cỏ', timeRange: null, completionPct: '100%', adjustmentNote: null },
      ],
      nextPlanItems: [],
    });

    const baocaongayByName = parseZaloLeaveCommand(
      `baocaongay 18/11/26:\n1. Cắt green 1-9 4h30 - 9h30, 100%\n2. Bảo dưỡng 14:30 - 17:30`,
      parserOpts,
    );
    expect(baocaongayByName).toEqual({
      kind: 'WORK_REPORT',
      command: 'baocaongay',
      isSupplement: false,
      teamHint: null,
      reportDate: '2026-11-18',
      doneItems: [
        { employeeRefs: [], content: 'Cắt green 1-9 4h30 - 9h30', timeRange: null, completionPct: '100%', adjustmentNote: null },
        { employeeRefs: [], content: 'Bảo dưỡng 14:30 - 17:30', timeRange: null, completionPct: '100%', adjustmentNote: null },
      ],
      nextPlanItems: [],
    });

    const baocaongaybs = parseZaloLeaveCommand(
      `@Bot bao duong baocaongaybs 18/11/26\n1. Sửa máy phát điện 17h30 - 19h00, 90%`,
      parserOpts,
    );
    expect(baocaongaybs).toEqual({
      kind: 'WORK_REPORT',
      command: 'baocaongaybs',
      isSupplement: true,
      teamHint: null,
      reportDate: '2026-11-18',
      doneItems: [
        { employeeRefs: [], content: 'Sửa máy phát điện 17h30 - 19h00', timeRange: null, completionPct: '90%', adjustmentNote: null },
      ],
      nextPlanItems: [],
    });

    const kehoachngay = parseZaloLeaveCommand(
      `@Bot bao duong kehoachngay 19/11/26:\nViệc chung: Tưới green\nViệc chung: Thay cát bunker\nĐỗ Thị Thủy: Cào mép băng cờ | Trồng hoa`,
      parserOpts,
    );
    expect(kehoachngay).toEqual({
      kind: 'DAILY_PLAN',
      command: 'kehoachngay',
      teamHint: null,
      planDate: '2026-11-19',
      rows: [
        { employeeRef: '', task1: 'Tưới green', task2: null, task3: null, note: null },
        { employeeRef: '', task1: 'Thay cát bunker', task2: null, task3: null, note: null },
        { employeeRef: 'Đỗ Thị Thủy', task1: 'Cào mép băng cờ', task2: 'Trồng hoa', task3: 'Trồng hoa', note: null },
      ],
    });
  });

  it('enforces groupType routing, preserves base templates immutably, calculates headcounts, injects approved leaves in KH Excel, and serves /api/work-reports', async () => {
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

    const storageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hrmb-wr-'));
    tmpDirs.push(storageDir);

    const config = loadConfig({
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      DATABASE_PATH: ':memory:',
      ZALO_MODE: 'disabled',
      WORK_REPORT_STORAGE_DIR: storageDir,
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

    // Register groups with distinct groupType
    await container.services.zaloGroups.create(
      { zaloGroupId: 'grp-leave-only', name: 'Nhóm Lịch Nghỉ', groupType: 'LEAVE', isActive: true },
      adminActor,
    );
    await container.services.zaloGroups.create(
      { zaloGroupId: 'grp-work-only', name: 'Nhóm Làm Việc', groupType: 'WORK_REPORT', isActive: true },
      adminActor,
    );

    // Create team employees & leader
    await container.services.employees.create(
      {
        employeeCode: '2003',
        fullName: 'Nguyễn Thị Kim Ngân',
        department: 'BD',
        teamName: 'Tổ Máy',
        zaloUserId: 'z-leader-may',
        canRegisterZalo: true,
      },
      adminActor,
    );
    await container.services.employees.create(
      {
        employeeCode: '3001',
        fullName: 'Trần Máy 2',
        department: 'BD',
        teamName: 'Tổ Máy',
      },
      adminActor,
    );
    await container.services.employees.create(
      {
        employeeCode: '3012',
        fullName: 'Nguyễn Nhật Minh',
        department: 'BD',
        teamName: 'Tổ Cảnh quan',
        leaveBalance: { year: 2026, annualLimitDays: 15, monthlyLimitDays: 2, openingBalanceDays: 15 },
      },
      adminActor,
    );

    // Create & approve full-day leave on 2026-11-18 and morning leave on 2026-11-19 for 3012
    const lv18 = await container.services.leaveRequests.create(
      {
        employeeCode: '3012',
        leaveType: 'WEEKLY',
        session: 'FULL_DAY',
        startDate: '2026-11-18',
      },
      adminActor,
    );
    expect(lv18.request.status).toBe('APPROVED');

    // Upload base templates & protect them against deletion
    const reportTplBuf = await createMinimalDailyReportTemplateBuffer();
    const planTplBuf = await createMinimalDailyPlanTemplateBuffer();
    const reportTpl = await container.services.workReports.uploadTemplate(
      { templateKind: 'DAILY_REPORT', name: 'Mẫu BC 2026', fileName: 'bc_base.xlsx', contentBase64: reportTplBuf.toString('base64') },
      adminActor,
    );
    await container.services.workReports.uploadTemplate(
      { templateKind: 'DAILY_PLAN', name: 'Mẫu KH 2026', fileName: 'kh_base.xlsx', contentBase64: planTplBuf.toString('base64') },
      adminActor,
    );
    const baseReportHash = sha256File(reportTpl.filePath);

    await expect(container.services.workReports.deleteTemplate(reportTpl.id)).rejects.toThrow(/Không thể xóa file Excel mẫu gốc/i);

    const { zaloInbox } = container.repositories;
    const { zaloWorker } = container.integrations;

    // Group type enforcement: bc inside LEAVE rejected; xnt inside WORK_REPORT rejected
    zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-wrong-grp-bc',
      zaloChatId: 'grp-leave-only',
      zaloUserId: 'z-leader-may',
      payload: makeGroupMsg('msg-wrong-grp-bc', 'z-leader-may', 'grp-leave-only', 'bc Tổ Máy 18/11/26\n- Test'),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });
    zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-wrong-grp-xnt',
      zaloChatId: 'grp-work-only',
      zaloUserId: 'z-leader-may',
      payload: makeGroupMsg('msg-wrong-grp-xnt', 'z-leader-may', 'grp-work-only', 'xnt 3001 20/11/26'),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });

    // Valid bc & kh inside WORK_REPORT group
    zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-bc-ok',
      zaloChatId: 'grp-work-only',
      zaloUserId: 'z-leader-may',
      payload: makeGroupMsg(
        'msg-bc-ok',
        'z-leader-may',
        'grp-work-only',
        `bc Tổ Máy 18/11/26\n- Bảo dưỡng xe cắt cỏ | 90% | chờ lọc dầu\nkh:\n- Rà soát máy phát điện`,
      ),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });
    zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-kh-ok',
      zaloChatId: 'grp-work-only',
      zaloUserId: 'z-leader-may',
      payload: makeGroupMsg(
        'msg-kh-ok',
        'z-leader-may',
        'grp-work-only',
        `kh 18/11/26\n2003 | Kiểm tra hệ thống | Bảo dưỡng bơm | Chốt báo cáo\n3012 | Cắt cỏ | Tỉa cây | Dọn vệ sinh`,
      ),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });

    await zaloWorker.drainAvailable();

    expect(sentMessages[0]!.text).toContain('Nhóm Lịch Nghỉ không nhận báo cáo');
    expect(sentMessages[1]!.text).toContain('Nhóm Làm Việc chỉ nhận lệnh baocaongay');
    expect(sentMessages[2]!.text).toContain('Đã ghi nhận Báo cáo ngày 18/11/2026 — Tổ Máy');
    expect(sentMessages[2]!.text).toContain('1. Bảo dưỡng xe cắt cỏ');
    expect(sentMessages[3]!.text).toContain('Đã ghi nhận Kế hoạch ngày 18/11/2026 — Tổ Máy');
    expect(sentMessages[3]!.text).toContain('2003 - Nguyễn Thị Kim Ngân');

    // Also test `@Bot bao duong baocaongay`, `baocaongaybs`, and `kehoachngay`
    zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-baocaongay-ok',
      zaloChatId: 'grp-work-only',
      zaloUserId: 'z-leader-may',
      payload: makeGroupMsg(
        'msg-baocaongay-ok',
        'z-leader-may',
        'grp-work-only',
        `@Bot bao duong  baocaongay  18/11/26:\n1. Cắt green 18 hố 4h30 - 9h30`,
      ),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });
    zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-baocaongaybs-ok',
      zaloChatId: 'grp-work-only',
      zaloUserId: 'z-leader-may',
      payload: makeGroupMsg(
        'msg-baocaongaybs-ok',
        'z-leader-may',
        'grp-work-only',
        `@Bot bao duong baocaongaybs 18/11/26\n1. Sửa máy phát điện 17h30 - 19h00`,
      ),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });
    zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-kehoachngay-ok',
      zaloChatId: 'grp-work-only',
      zaloUserId: 'z-leader-may',
      payload: makeGroupMsg(
        'msg-kehoachngay-ok',
        'z-leader-may',
        'grp-work-only',
        `@Bot bao duong kehoachngay 19/11/26:\nViệc chung: Tưới green 4h30\nViệc chung: Thay cát fairway`,
      ),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });
    await zaloWorker.drainAvailable();

    expect(sentMessages[4]!.text).toContain('Đã ghi nhận Báo cáo ngày 18/11/2026 — Tổ Máy');
    expect(sentMessages[4]!.text).toContain('Cắt green 18 hố');
    expect(sentMessages[4]!.text).toContain('4h30 - 9h30');
    expect(sentMessages[4]!.text).toContain('(100%)');

    expect(sentMessages[5]!.text).toContain('Đã ghi nhận Báo cáo bổ sung ngày 18/11/2026 — Tổ Máy');
    expect(sentMessages[5]!.text).toContain('Sửa máy phát điện');
    expect(sentMessages[5]!.text).toContain('(100%)');

    expect(sentMessages[6]!.text).toContain('Đã ghi nhận Kế hoạch ngày 19/11/2026 — Tổ Máy');
    expect(sentMessages[6]!.text).toContain('1. Tưới green 4h30');
    expect(sentMessages[6]!.text).toContain('2. Thay cát fairway');

    // Base template must remain untouched on disk!
    expect(sha256File(reportTpl.filePath)).toBe(baseReportHash);

    // HTTP API verification: GET /api/work-reports?date=2026-11-18 returns report 18/11 + nextDayPlan 19/11
    app = await buildApp(container);
    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'baoduong', password: 'BdPassword123!' },
    });
    expect(loginRes.statusCode).toBe(200);
    const cookieVal = loginRes.cookies.find((c) => c.name === SESSION_COOKIE_NAME)!.value;
    const csrf = loginRes.json().data.csrfToken as string;
    const authHeaders = { cookie: `${SESSION_COOKIE_NAME}=${cookieVal}`, [CSRF_HEADER_NAME]: csrf };

    await container.services.workReports.flushPendingSyncs();

    const dailyRes = await app.inject({
      method: 'GET',
      url: '/api/work-reports?date=2026-11-18',
      headers: { cookie: `${SESSION_COOKIE_NAME}=${cookieVal}` },
    });
    expect(dailyRes.statusCode).toBe(200);
    const dailyData = dailyRes.json().data;
    expect(dailyData.report.reportCopyPath).toContain('BC_BD_2026-11-18.xlsx');
    expect(dailyData.report.planCopyPath).toContain('KH_BD_2026-11-18.xlsx');
    expect(dailyData.nextDate).toBe('2026-11-19');
    expect(dailyData.nextDayPlan.date).toBe('2026-11-19');
    expect(dailyData.nextDayPlan.planItems.some((p: { task1: string | null }) => p.task1 === 'Tưới green 4h30')).toBe(true);
    expect(
      dailyData.nextDayPlan.layout.blocks.some((b: { teamDisplayName: string; rows: Array<{ employeeDisplayName: string }> }) =>
        b.teamDisplayName === 'TỔ LÁI MÁY' && b.rows.some((r) => r.employeeDisplayName.includes('Trần Máy 2')),
      ),
    ).toBe(true);

    // Blank future date (no plan items saved yet) still returns pre-populated Excel block layout
    const emptyRes = await app.inject({
      method: 'GET',
      url: '/api/work-reports?date=2026-11-25',
      headers: { cookie: `${SESSION_COOKIE_NAME}=${cookieVal}` },
    });
    expect(emptyRes.statusCode).toBe(200);
    const emptyData = emptyRes.json().data;
    expect(emptyData.nextDayPlan.planItems).toEqual([]);
    expect(emptyData.nextDayPlan.layout.blocks.length).toBeGreaterThanOrEqual(2);
    expect(emptyData.nextDayPlan.layout.blocks[0].rows.length).toBeGreaterThanOrEqual(1);
    // Supplemental report entry is appended without erasing earlier items on 2026-11-18
    expect(dailyData.entries.some((e: { content: string }) => e.content === 'Bảo dưỡng xe cắt cỏ')).toBe(true);
    expect(
      dailyData.entries.some(
        (e: { content: string; adjustmentNote: string | null }) =>
          e.content.includes('Sửa máy phát điện') && e.adjustmentNote === 'Bổ sung',
      ),
    ).toBe(true);
    expect(dailyData.entries.some((e: { content: string }) => e.content === 'Tưới green 4h30')).toBe(true);
    // Headcount: Tổ Máy 2/2 present, Tổ Cảnh quan 0/1 present because 3012 has approved FULL_DAY WEEKLY leave
    const cqHc = dailyData.headcounts.find((h: { teamKey: string }) => h.teamKey === 'TO_CANH_QUAN');
    expect(cqHc).toMatchObject({ totalEmployees: 1, morningPresent: 0, afternoonPresent: 0 });
    expect(cqHc.leaveNamesText).toContain('Nghỉ tuần');
    expect(cqHc.leaveNamesText).not.toContain('WEEKLY');

    // Download generated DAILY_PLAN Excel and verify 3012's row shows approved leave override ("Nghỉ tuần")
    // as well as full original template styling (#1F4E8C banner, #9DC3E6 headers, merged TỔ/TIME)
    const dlPlan = await app.inject({
      method: 'GET',
      url: '/api/work-reports/download?date=2026-11-18&kind=DAILY_PLAN',
      headers: { cookie: `${SESSION_COOKIE_NAME}=${cookieVal}` },
    });
    expect(dlPlan.statusCode).toBe(200);
    const planWb = new ExcelJS.Workbook();
    await planWb.xlsx.load(dlPlan.rawPayload as unknown as ArrayBuffer);
    const planWs = planWb.worksheets[0]!;
    const titleFill = planWs.getCell('A1').fill;
    expect(titleFill && titleFill.type === 'pattern' ? titleFill.fgColor?.argb : null).toBe('FF1F4E8C');
    const hdrFill = planWs.getCell('A3').fill;
    expect(hdrFill && hdrFill.type === 'pattern' ? hdrFill.fgColor?.argb : null).toBe('FF9DC3E6');
    let foundLeaveOverride = false;
    planWs.eachRow((row) => {
      if (String(row.getCell(3).value ?? '').includes('Nguyễn Nhật Minh')) {
        if (String(row.getCell(4).value ?? '').includes('Nghỉ tuần')) {
          foundLeaveOverride = true;
        }
      }
    });
    expect(foundLeaveOverride).toBe(true);

    // Download DAILY_REPORT Excel cleanly and verify Ngày báo cáo = 18/11/2026 & Ngày kế hoạch = 19/11/2026
    const dlReport = await app.inject({
      method: 'GET',
      url: '/api/work-reports/download?date=2026-11-18&kind=DAILY_REPORT',
      headers: { cookie: `${SESSION_COOKIE_NAME}=${cookieVal}` },
    });
    expect(dlReport.statusCode).toBe(200);
    const repWb = new ExcelJS.Workbook();
    await repWb.xlsx.load(dlReport.rawPayload as unknown as ArrayBuffer);
    const repWs = repWb.worksheets[0]!;
    expect(repWs.getCell('A1').value).toBe('BÁO CÁO CÔNG VIỆC HẰNG NGÀY – BỘ PHẬN BẢO DƯỠNG');
    expect(repWs.getCell('A3').value).toBe('Ngày báo cáo');
    expect(repWs.getCell('B3').value).toBe('18/11/2026');
    expect(repWs.getCell('E3').value).toBe('Ngày kế hoạch');
    expect(repWs.getCell('F3').value).toBe('19/11/2026');
    expect(repWs.getCell('B9').value !== undefined).toBe(true);

    // Task 05 E2E: Name-based kehoachngay fills employee row in Excel & rejects unknown/ambiguous names immediately
    zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-kh-by-name-bad',
      zaloChatId: 'grp-work-only',
      zaloUserId: 'z-leader-may',
      payload: makeGroupMsg(
        'msg-kh-by-name-bad',
        'z-leader-may',
        'grp-work-only',
        `kehoachngay 20/11/26:\n1. Người Không Tồn Tại: Cắt cỏ`,
      ),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });
    zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-kh-by-name-ok',
      zaloChatId: 'grp-work-only',
      zaloUserId: 'z-leader-may',
      payload: makeGroupMsg(
        'msg-kh-by-name-ok',
        'z-leader-may',
        'grp-work-only',
        `kehoachngay 20/11/26:\n1. Trần Máy 2: Cào mép hố 5 | Bơm nước`,
      ),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });
    await zaloWorker.drainAvailable();

    expect(sentMessages[7]!.text).toContain('Không nhận dạng được nhân viên');
    expect(sentMessages[8]!.text).toContain('3001 - Trần Máy 2');

    // baocaongay records team-level items directly without per-person name resolution (since commit 87dfbce)
    const entriesBeforeTeamBc = (await container.services.workReports.getDailyView('2026-11-20')).entries.length;
    zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-bc-team-line',
      zaloChatId: 'grp-work-only',
      zaloUserId: 'z-leader-may',
      payload: makeGroupMsg(
        'msg-bc-team-line',
        'z-leader-may',
        'grp-work-only',
        `baocaongay 20/11/26:\n1. Cắt cỏ khu vực sân tập 4h30 - 9h30`,
      ),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });
    await zaloWorker.drainAvailable();
    expect(sentMessages[9]!.text).toContain('Đã ghi nhận Báo cáo ngày 20/11/2026 — Tổ Máy');
    expect(sentMessages[9]!.text).toContain('Cắt cỏ khu vực sân tập 4h30 - 9h30 (100%)');
    expect((await container.services.workReports.getDailyView('2026-11-20')).entries.length).toBe(entriesBeforeTeamBc + 1);

    const dlPlan20 = await app.inject({
      method: 'GET',
      url: '/api/work-reports/download?date=2026-11-20&kind=DAILY_PLAN',
      headers: { cookie: `${SESSION_COOKIE_NAME}=${cookieVal}` },
    });
    expect(dlPlan20.statusCode).toBe(200);
    const planWb20 = new ExcelJS.Workbook();
    await planWb20.xlsx.load(dlPlan20.rawPayload as unknown as ArrayBuffer);
    const planWs20 = planWb20.worksheets[0]!;
    let foundMatchedByNameTask = false;
    planWs20.eachRow((row) => {
      if (
        String(row.getCell(3).value ?? '').includes('Trần Máy 2') &&
        String(row.getCell(4).value ?? '').includes('Cào mép hố 5')
      ) {
        foundMatchedByNameTask = true;
      }
    });
    expect(foundMatchedByNameTask).toBe(true);

    // Admin DELETE active template returns 409 CONFLICT
    const delTpl = await app.inject({
      method: 'DELETE',
      url: `/api/work-reports/templates/${reportTpl.id}`,
      headers: authHeaders,
    });
    expect(delTpl.statusCode).toBe(409);
  });

  it('merges multi-slot tasks for the same employee, resolves (bunker)/(green) hints, appends kehoachngaybs, and chunks replies > 2000 chars', async () => {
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

    const storageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hrmb-wr-long-'));
    tmpDirs.push(storageDir);

    const config = loadConfig({
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      DATABASE_PATH: ':memory:',
      ZALO_MODE: 'disabled',
      WORK_REPORT_STORAGE_DIR: storageDir,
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
    await container.services.zaloGroups.create(
      { zaloGroupId: 'grp-work-long', name: 'Nhóm Làm Việc', groupType: 'WORK_REPORT', isActive: true },
      adminActor,
    );

    await container.services.employees.create(
      {
        employeeCode: '2001',
        fullName: 'Nguyễn Thị Chinh',
        department: 'BD',
        teamName: 'Tổ Lái Máy',
        zaloUserId: 'z-chinh',
        canRegisterZalo: true,
      },
      adminActor,
    );
    await container.services.employees.create(
      { employeeCode: '3001', fullName: 'Nguyễn Thị Hằng', department: 'BD', teamName: 'Tổ Lái Máy' },
      adminActor,
    );
    await container.services.employees.create(
      { employeeCode: '3002', fullName: 'Bùi Thị Hương', department: 'BD', teamName: 'Tổ Lái Máy' },
      adminActor,
    );
    await container.services.employees.create(
      { employeeCode: '3003', fullName: 'Mai Thị Hương', department: 'BD', teamName: 'Tổ Lái Máy' },
      adminActor,
    );

    const { zaloInbox } = container.repositories;
    const { zaloWorker } = container.integrations;

    const longTasks = Array.from({ length: 32 }, (_, i) => `- Việc chung: Công việc chung chi tiết số ${i + 1} - kiểm tra khu vực sân golf và vệ sinh tuyến đường ${i + 1}`).join('\n');
    zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-long-kh',
      zaloChatId: 'grp-work-long',
      zaloUserId: 'z-chinh',
      payload: makeGroupMsg(
        'msg-long-kh',
        'z-chinh',
        'grp-work-long',
        [
          'kehoachngay 02/12/26:',
          '- Tổ Lái Máy',
          '- Nguyễn Thị Hằng : Cắt green : 3,4,5',
          '- Bùi Thị Hương : Cắt green : 10,15,17',
          '- Mai Thị Hương : Cào vết bunker',
          'Cắt green xong :',
          'Nguyễn Thị Hằng : Cắt vòng collar 18 hố',
          'Buổi chiều : Nguyễn Thị Hằng : Vệ sinh máy cắt',
          longTasks,
        ].join('\n'),
      ),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });

    await zaloWorker.drainAvailable();

    // Long reply should be chunked across >= 2 Zalo messages, each <= 2000 chars
    expect(sentMessages.length).toBeGreaterThanOrEqual(2);
    for (const m of sentMessages) {
      expect(m.text.length).toBeLessThanOrEqual(2000);
    }
    const combinedReply = sentMessages.map((m) => m.text).join('\n');
    expect(combinedReply).toContain('3001 - Nguyễn Thị Hằng: Cắt green : 3,4,5 | Cắt vòng collar 18 hố | Vệ sinh máy cắt');
    expect(combinedReply).toContain('3002 - Bùi Thị Hương: Cắt green : 10,15,17');
    expect(combinedReply).toContain('3003 - Mai Thị Hương: Cào vết bunker');

    // Supplemental plan (`kehoachngaybs`) merges into task2 without erasing task1
    const beforeSupCount = sentMessages.length;
    zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-long-khbs',
      zaloChatId: 'grp-work-long',
      zaloUserId: 'z-chinh',
      payload: makeGroupMsg(
        'msg-long-khbs',
        'z-chinh',
        'grp-work-long',
        'kehoachngaybs 02/12/26:\nCắt green xong :\nBùi Thị Hương, Mai Thị Hương : Cắt bc35 gốc cây',
      ),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });

    await zaloWorker.drainAvailable();
    expect(sentMessages[beforeSupCount]!.text).toContain('Đã bổ sung Kế hoạch ngày 02/12');

    const view = await container.services.workReports.getDailyView('2026-12-01');
    const buiHuong = view.nextDayPlan.planItems.find((p) => p.employeeDisplayName.includes('Bùi Thị Hương'));
    const maiHuong = view.nextDayPlan.planItems.find((p) => p.employeeDisplayName.includes('Mai Thị Hương'));
    const hang = view.nextDayPlan.planItems.find((p) => p.employeeDisplayName.includes('Nguyễn Thị Hằng'));
    expect(hang?.task1).toBe('Cắt green : 3,4,5');
    expect(hang?.task2).toBe('Cắt vòng collar 18 hố');
    expect(hang?.task3).toBe('Vệ sinh máy cắt');
    expect(buiHuong?.task1).toBe('Cắt green : 10,15,17');
    expect(buiHuong?.task2).toBe('Cắt bc35 gốc cây');
    expect(maiHuong?.task1).toBe('Cào vết bunker');
    expect(maiHuong?.task2).toBe('Cắt bc35 gốc cây');

    // Team hint in command ("Tổ Lái Máy") disambiguates duplicate names even when sender has no teamName
    await container.services.employees.create(
      {
        employeeCode: '2000',
        fullName: 'Quản Lý Chung',
        department: 'BD',
        teamName: null,
        zaloUserId: 'z-manager-noteam',
        canRegisterZalo: true,
      },
      adminActor,
    );
    await container.services.employees.create(
      { employeeCode: '2044', fullName: 'Lương Thị Lý', department: 'BD', teamName: 'Tổ Máy' },
      adminActor,
    );
    await container.services.employees.create(
      { employeeCode: '2010', fullName: 'Nguyễn Thị Lý', department: 'BD', teamName: 'Tổ Phun tưới & BVTV' },
      adminActor,
    );

    const beforeTeamHintCount = sentMessages.length;
    zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-kh-team-hint-disambig',
      zaloChatId: 'grp-work-long',
      zaloUserId: 'z-manager-noteam',
      payload: makeGroupMsg(
        'msg-kh-team-hint-disambig',
        'z-manager-noteam',
        'grp-work-long',
        'kehoachngay Tổ Lái Máy 03/12/26:\n- Lương Thị Lý : Vệ sinh green, cỏ cắt rough',
      ),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });
    await zaloWorker.drainAvailable();
    expect(sentMessages[beforeTeamHintCount]!.text).toContain('2044 - Lương Thị Lý');
  });

  it('isolates LEAVE bot and WORK_REPORT bot commands, hd/intro replies, and rejections', async () => {
    const leaveReplies: string[] = [];
    const reportReplies: string[] = [];
    const makeMockClient = (bucket: string[]): ZaloClientPort => ({
      getMe: vi.fn(async () => ({ id: '1906', account_name: 'bot.bd', account_type: 'BASIC', can_join_groups: true })),
      getUpdates: vi.fn(async () => null),
      sendMessage: vi.fn(async (params) => {
        bucket.push(params.text);
        return { message_id: `sent-${bucket.length}`, date: Date.now() };
      }),
      setWebhook: vi.fn(async () => true),
      deleteWebhook: vi.fn(async () => ({ url: '', updated_at: Date.now() })),
    });

    const storageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hrmb-bot-scope-'));
    tmpDirs.push(storageDir);

    const config = loadConfig({
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      DATABASE_PATH: ':memory:',
      ZALO_MODE: 'disabled',
      WORK_REPORT_STORAGE_DIR: storageDir,
    });
    const db = openDatabase(':memory:');
    runMigrations(db);
    dbClose = () => db.close();

    const leaveClient = makeMockClient(leaveReplies);
    const reportClient = makeMockClient(reportReplies);
    const container = createContainer(db, config, fixedClock(DEFAULT_TEST_NOW), {
      zaloClient: leaveClient,
      zaloClientFactory: (bot) => (bot.botScope === 'WORK_REPORT' ? reportClient : leaveClient),
    });

    const admin = await container.services.auth.initializeAdmin({
      username: 'admin',
      password: 'StrongPassword123',
      fullName: 'Admin BD',
    });
    const adminActor = { actorType: 'ADMIN' as const, adminId: admin.id, ipAddress: '127.0.0.1' };

    const leaveBot = await container.services.zaloBots.create(
      {
        code: 'bd-nghi-phep',
        name: 'Bot Nghỉ phép BD',
        department: 'BD',
        botName: 'Bot Nghỉ phép',
        mode: 'polling',
        botScope: 'LEAVE',
        botToken: '111111:leave-token-secret',
        senderTitle: 'Phòng Bảo Dưỡng',
      },
      adminActor,
    );
    const workBot = await container.services.zaloBots.create(
      {
        code: 'bd-bao-cao',
        name: 'Bot Báo cáo công việc BD',
        department: 'BD',
        botName: 'Bot Báo cáo',
        mode: 'polling',
        botScope: 'WORK_REPORT',
        botToken: '222222:work-token-secret',
        senderTitle: 'Phòng Bảo Dưỡng',
      },
      adminActor,
    );

    await container.services.zaloGroups.create(
      { zaloGroupId: 'grp-shared-1', name: 'Nhóm Chung 1', botId: leaveBot.id, groupType: 'BOTH', isActive: true },
      adminActor,
    );
    await container.services.zaloGroups.create(
      { zaloGroupId: 'grp-shared-2', name: 'Nhóm Chung 2', botId: workBot.id, groupType: 'BOTH', isActive: true },
      adminActor,
    );

    await container.services.employees.create(
      {
        employeeCode: '2025',
        fullName: 'Nguyễn Thị Chinh',
        department: 'BD',
        teamName: 'Tổ Máy',
        zaloUserId: 'z-chinh-scope',
        canRegisterZalo: true,
      },
      adminActor,
    );

    const { zaloInbox } = container.repositories;
    const { zaloWorker } = container.integrations;

    // 1. LEAVE bot: hd & intro must NOT mention baocaongay/kehoachngay; baocaongay/kehoachngay rejected; xnt accepted
    zaloInbox.enqueue({
      botId: leaveBot.id,
      source: 'POLLING',
      eventName: 'message.text.received',
      sourceMessageId: 'scope-l-1',
      zaloChatId: 'grp-shared-1',
      zaloUserId: 'z-chinh-scope',
      payload: makeGroupMsg('scope-l-1', 'z-chinh-scope', 'grp-shared-1', 'hd'),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });
    zaloInbox.enqueue({
      botId: leaveBot.id,
      source: 'POLLING',
      eventName: 'message.text.received',
      sourceMessageId: 'scope-l-2',
      zaloChatId: 'grp-shared-1',
      zaloUserId: 'z-chinh-scope',
      payload: makeGroupMsg('scope-l-2', 'z-chinh-scope', 'grp-shared-1', 'baocaongay Tổ Máy 01/12/26:\n- Vệ sinh green'),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });

    // 2. WORK_REPORT bot: hd must ONLY mention baocaongay/kehoachngay; xnt & tracuu rejected; baocaongay accepted
    zaloInbox.enqueue({
      botId: workBot.id,
      source: 'POLLING',
      eventName: 'message.text.received',
      sourceMessageId: 'scope-w-1',
      zaloChatId: 'grp-shared-2',
      zaloUserId: 'z-chinh-scope',
      payload: makeGroupMsg('scope-w-1', 'z-chinh-scope', 'grp-shared-2', 'hd'),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });
    zaloInbox.enqueue({
      botId: workBot.id,
      source: 'POLLING',
      eventName: 'message.text.received',
      sourceMessageId: 'scope-w-2',
      zaloChatId: 'grp-shared-2',
      zaloUserId: 'z-chinh-scope',
      payload: makeGroupMsg('scope-w-2', 'z-chinh-scope', 'grp-shared-2', 'xnt Nguyễn Thị Chinh 20/11/26'),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });
    zaloInbox.enqueue({
      botId: workBot.id,
      source: 'POLLING',
      eventName: 'message.text.received',
      sourceMessageId: 'scope-w-3',
      zaloChatId: 'grp-shared-2',
      zaloUserId: 'z-chinh-scope',
      payload: makeGroupMsg('scope-w-3', 'z-chinh-scope', 'grp-shared-2', 'tracuu'),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });

    await zaloWorker.drainAvailable();

    expect(leaveReplies[0]).toContain('xnt');
    expect(leaveReplies[0]).not.toContain('baocaongay');
    expect(leaveReplies[0]).not.toContain('kehoachngay');
    expect(leaveReplies[1]).toContain('Bot Nghỉ phép');

    expect(reportReplies[0]).toContain('baocaongay');
    expect(reportReplies[0]).toContain('kehoachngay');
    expect(reportReplies[0]).not.toContain('xnt');
    expect(reportReplies[0]).not.toContain('xnp');
    expect(reportReplies[1]).toContain('Bot Báo cáo công việc');
    expect(reportReplies[2]).toContain('Bot Báo cáo công việc');
  });

  it('cascades empty task2 <- task1 and task3 <- task2 on Excel export without mutating leaves', async () => {
    const makeEmp = (id: string, employeeCode: string, fullName: string) => ({
      id,
      employeeCode,
      fullName,
      department: 'BD',
      teamName: 'Tổ Máy',
      position: 'Công nhân',
      canRegisterZalo: true,
      phone: null,
      zaloUserId: null,
      isActive: true,
      createdAt: DEFAULT_TEST_NOW,
      updatedAt: DEFAULT_TEST_NOW,
    });
    const makeItem = (
      id: string,
      employeeId: string,
      employeeDisplayName: string,
      task1: string | null,
      task2: string | null,
      task3: string | null,
    ) => ({
      id,
      reportId: 'r1',
      planDate: '2026-12-05',
      teamKey: 'TO_MAY' as const,
      employeeId,
      employeeDisplayName,
      shiftTime: null,
      task1,
      task1Pct: null,
      task2,
      task2Pct: null,
      task3,
      task3Pct: null,
      note: null,
      submittedByEmployeeId: null,
      sourceMessageId: null,
      createdAt: DEFAULT_TEST_NOW,
      updatedAt: DEFAULT_TEST_NOW,
    });
    const makeLeave = (
      id: string,
      employeeId: string,
      employeeCode: string,
      fullName: string,
      session: 'MORNING' | 'AFTERNOON',
    ) => ({
      employeeCode,
      fullName,
      teamName: 'Tổ Máy',
      request: {
        id,
        employeeId,
        zaloGroupId: null,
        zaloBotId: null,
        source: 'ADMIN' as const,
        sourceMessageId: null,
        rawMessage: null,
        leaveType: 'ANNUAL' as const,
        session,
        startDate: '2026-12-05',
        endDate: '2026-12-05',
        dayCount: 0.5,
        durationUnits: 1,
        compHours: null,
        weekKey: '2026-W49',
        reason: 'Việc riêng',
        status: 'APPROVED' as const,
        decidedBy: null,
        decidedAt: null,
        rejectionReason: null,
        createdAt: DEFAULT_TEST_NOW,
        updatedAt: DEFAULT_TEST_NOW,
      },
    });

    const buffer = await buildDailyPlanExcelCopy({
      templateFilePath: null,
      planDate: '2026-12-05',
      employees: [
        makeEmp('e1', '2025', 'Nguyễn Thị Chinh'),
        makeEmp('e2', '2031', 'Phùng Thị Lâm'),
        makeEmp('e3', '2034', 'Hoàng Văn Thiết'),
        makeEmp('e4', '2035', 'Nguyễn Thị Lê'),
      ],
      items: [
        makeItem('i1', 'e1', '2025 - Nguyễn Thị Chinh', 'Kiểm tra máy, hỗ trợ CV', null, null),
        makeItem('i2', 'e2', '2031 - Phùng Thị Lâm', 'Cắt green : 1,8,11', 'Vệ sinh thiết bị máy', null),
        makeItem('i3', 'e3', '2034 - Hoàng Văn Thiết', 'Cắt cỏ hố 1', null, null),
      ],
      approvedLeaves: [
        makeLeave('lv1', 'e3', '2034', 'Hoàng Văn Thiết', 'AFTERNOON'),
        makeLeave('lv2', 'e4', '2035', 'Nguyễn Thị Lê', 'MORNING'),
      ],
    });

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as unknown as ArrayBuffer);
    const ws = wb.worksheets[0]!;

    const rowsByEmp = new Map<string, { t1: string; t2: string; t3: string }>();
    ws.eachRow((row) => {
      const name = String(row.getCell(3).value ?? '');
      if (name) {
        rowsByEmp.set(name, {
          t1: String(row.getCell(4).value ?? ''),
          t2: String(row.getCell(6).value ?? ''),
          t3: String(row.getCell(8).value ?? ''),
        });
      }
    });

    expect(rowsByEmp.get('Nguyễn Thị Chinh')).toEqual({
      t1: 'Kiểm tra máy, hỗ trợ CV',
      t2: 'Kiểm tra máy, hỗ trợ CV',
      t3: 'Kiểm tra máy, hỗ trợ CV',
    });
    expect(rowsByEmp.get('Phùng Thị Lâm')).toEqual({
      t1: 'Cắt green : 1,8,11',
      t2: 'Vệ sinh thiết bị máy',
      t3: 'Vệ sinh thiết bị máy',
    });
    expect(rowsByEmp.get('Hoàng Văn Thiết')).toEqual({
      t1: 'Cắt cỏ hố 1',
      t2: 'Cắt cỏ hố 1',
      t3: 'Nghỉ phép (Chiều)',
    });
    expect(rowsByEmp.get('Nguyễn Thị Lê')).toEqual({
      t1: 'Nghỉ phép (Sáng)',
      t2: 'Nghỉ phép (Sáng)',
      t3: '',
    });
  });

  it('normalizes "Công việc 4" header to "Công việc 3" and applies fixed NT weekly off from work schedule', async () => {
    // 1. Verify "Công việc 4 (14h30-17h30)" header in template is normalized to "Công việc 3 (14h30-17h30)"
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hrmb-plan-hdr-'));
    const tplPath = path.join(tmpDir, 'plan-tpl.xlsx');
    const tplWb = new ExcelJS.Workbook();
    const tplWs = tplWb.addWorksheet('KH');
    tplWs.getCell(1, 1).value = 'KẾ HOẠCH CÔNG VIỆC';
    tplWs.getCell(2, 3).value = 'BÙI VĂN TIỀN';
    tplWs.getRow(3).values = [
      'TỔ',
      'TIME',
      'Nhân viên',
      'Công việc 1 (4h30-7h30)',
      '%',
      'Công việc 2 (7h30-9h30)',
      '%',
      'Công việc 4 (14h30-17h30)',
      '%',
      'Ghi chú',
    ];
    tplWs.getRow(4).values = ['TỔ LÁI MÁY', '4h30-9h30', 'C. Chinh'];
    await tplWb.xlsx.writeFile(tplPath);

    const layout = await extractDailyPlanLayout(tplPath, []);
    expect(layout.blocks[0]?.task3Header).toBe('Công việc 3 (14h30-17h30)');
    fs.rmSync(tmpDir, { recursive: true, force: true });

    // 2. Verify fixed NT weekly off from active WorkScheduleTemplate is applied to Daily Plan (and respects WEEKLY swap)
    const db = openDatabase(':memory:');
    runMigrations(db);
    const config = loadConfig({ DATABASE_PATH: ':memory:' });
    const container = createContainer(db, config, fixedClock(DEFAULT_TEST_NOW));
    const admin = await container.services.auth.initializeAdmin({
      username: 'admin',
      password: 'StrongPassword123',
      fullName: 'Admin BD',
    });
    const adminActor = { actorType: 'ADMIN' as const, adminId: admin.id, ipAddress: '127.0.0.1' };

    const emp1 = await container.services.employees.create(
      { employeeCode: '2025', fullName: 'Nguyễn Thị Chinh', department: 'BD', teamName: 'Tổ Máy' },
      adminActor,
    );
    const emp2 = await container.services.employees.create(
      { employeeCode: '2031', fullName: 'Phùng Thị Lâm', department: 'BD', teamName: 'Tổ Máy' },
      adminActor,
    );

    // 2026-12-07 is Monday (dayIdx 0), 2026-12-08 is Tuesday (dayIdx 1)
    // emp1 has fixed NT on Monday (dayIdx 0); emp2 has fixed NT on Monday (dayIdx 0) but swaps to Tuesday (dayIdx 1)
    await container.repositories.workSchedules.insertTemplate({
      id: 'ws-tpl-1',
      department: 'BD',
      name: 'Lịch BD',
      originalFileName: 'lich.xlsx',
      filePath: 'lich.xlsx',
      sheetName: 'Sheet1',
      parsedGridJson: JSON.stringify({
        companyName: 'Test',
        scheduleTitle: 'LỊCH',
        headerRows: [],
        legend: null,
        layout: {
          sttCol: 1,
          nameCol: 2,
          codeCol: 3,
          positionCol: 4,
          dayCols: [5, 6, 7, 8, 9, 10, 11],
          totalNbCol: null,
          totalNpCol: null,
          noteCol: null,
          headerRowIndex: 3,
          dataStartRowIndex: 4,
          dataEndRowIndex: 5,
        },
        rows: [
          {
            rowNumber: 4,
            stt: '1',
            fullName: 'Nguyễn Thị Chinh',
            employeeCode: '2025',
            position: 'Lái máy',
            defaultNote: '',
            defaultShifts: [
              { value: 'NT', bgColor: null, textColor: null, bold: false },
              { value: 'Ca 1', bgColor: null, textColor: null, bold: false },
              { value: 'Ca 1', bgColor: null, textColor: null, bold: false },
              { value: 'Ca 1', bgColor: null, textColor: null, bold: false },
              { value: 'Ca 1', bgColor: null, textColor: null, bold: false },
              { value: 'Ca 1', bgColor: null, textColor: null, bold: false },
              { value: 'Ca 1', bgColor: null, textColor: null, bold: false },
            ],
          },
          {
            rowNumber: 5,
            stt: '2',
            fullName: 'Phùng Thị Lâm',
            employeeCode: '2031',
            position: 'Lái máy',
            defaultNote: '',
            defaultShifts: [
              { value: 'NT', bgColor: null, textColor: null, bold: false },
              { value: 'Ca 1', bgColor: null, textColor: null, bold: false },
              { value: 'Ca 1', bgColor: null, textColor: null, bold: false },
              { value: 'Ca 1', bgColor: null, textColor: null, bold: false },
              { value: 'Ca 1', bgColor: null, textColor: null, bold: false },
              { value: 'Ca 1', bgColor: null, textColor: null, bold: false },
              { value: 'Ca 1', bgColor: null, textColor: null, bold: false },
            ],
          },
        ],
      }),
      isActive: true,
      uploadedBy: admin.id,
      createdAt: DEFAULT_TEST_NOW,
      updatedAt: DEFAULT_TEST_NOW,
    });

    // emp2 swaps NT to Tuesday 2026-12-08
    await container.repositories.leaveRequests.insert({
      id: 'lv-swap-1',
      employeeId: emp2.id,
      zaloGroupId: null,
      zaloBotId: null,
      source: 'ADMIN',
      sourceMessageId: null,
      rawMessage: null,
      leaveType: 'WEEKLY',
      session: 'FULL_DAY',
      startDate: '2026-12-08',
      endDate: '2026-12-08',
      dayCount: 1,
      durationUnits: 2,
      compHours: null,
      weekKey: '2026-W50',
      reason: null,
      status: 'APPROVED',
      decidedBy: admin.id,
      decidedAt: DEFAULT_TEST_NOW,
      rejectionReason: null,
      createdAt: DEFAULT_TEST_NOW,
      updatedAt: DEFAULT_TEST_NOW,
    });

    const monView = await container.services.workReports.getDailyView('2026-12-07');
    expect(monView.approvedLeaves.map((l) => l.employeeCode)).toEqual(['2025']);
    expect(monView.approvedLeaves[0]?.leaveType).toBe('WEEKLY');

    const tueView = await container.services.workReports.getDailyView('2026-12-08');
    expect(tueView.approvedLeaves.map((l) => l.employeeCode)).toEqual(['2031']);
    expect(tueView.approvedLeaves[0]?.leaveType).toBe('WEEKLY');
  });

  it('syncs BVTV/Phun tuoi teams, disambiguates diacritics & A./C. names, handles multi-session leaves, and re-syncs swapped weekend NT', async () => {
    const storageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hrmb-sync-fix-'));
    tmpDirs.push(storageDir);
    const db = openDatabase(':memory:');
    runMigrations(db);
    dbClose = () => db.close();

    const config = loadConfig({
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      DATABASE_PATH: ':memory:',
      ZALO_MODE: 'disabled',
      WORK_REPORT_STORAGE_DIR: storageDir,
      WORK_SCHEDULE_STORAGE_DIR: path.join(storageDir, 'schedules'),
    });
    const container = createContainer(db, config, fixedClock('2026-12-01T02:00:00.000Z'));
    const admin = await container.services.auth.initializeAdmin({
      username: 'admin',
      password: 'StrongPassword123',
      fullName: 'Admin BD',
    });
    const adminActor = { actorType: 'ADMIN' as const, adminId: admin.id, ipAddress: '127.0.0.1' };

    const hung = await container.services.employees.create(
      { employeeCode: 'BD_NEW_03', fullName: 'Kim Việt Hùng', department: 'BD', position: 'Lái máy', teamName: 'Tổ Máy' },
      adminActor,
    );
    const hungFemale = await container.services.employees.create(
      { employeeCode: '2040', fullName: 'Chu Thị Hưng', department: 'BD', position: 'Lái máy', teamName: 'Tổ Máy' },
      adminActor,
    );
    const nga1 = await container.services.employees.create(
      { employeeCode: '2029', fullName: 'Phạm Thị Nga', department: 'BD', position: 'Lái máy', teamName: 'Tổ Máy' },
      adminActor,
    );
    const nga2 = await container.services.employees.create(
      { employeeCode: 'BD_NEW_04', fullName: 'Lương Thị Nga', department: 'BD', position: 'Lái máy', teamName: 'Tổ Máy' },
      adminActor,
    );
    const lyFemale = await container.services.employees.create(
      { employeeCode: '2010', fullName: 'Nguyễn Thị Lý', department: 'BD', position: 'Phun tưới, BVTV', teamName: 'Tổ Phun tưới & BVTV' },
      adminActor,
    );
    const lyMale = await container.services.employees.create(
      { employeeCode: '2012', fullName: 'Nguyễn Văn Lý', department: 'BD', position: 'Phun tưới, BVTV', teamName: 'Tổ Phun tưới & BVTV' },
      adminActor,
    );
    const luyen = await container.services.employees.create(
      { employeeCode: '2013', fullName: 'Bùi Thị Luyến', department: 'BD', position: 'Phun tưới, BVTV', teamName: 'Tổ Phun tưới & BVTV' },
      adminActor,
    );

    // Build a realistic Daily Plan template with short names
    const tplWb = new ExcelJS.Workbook();
    const tplWs = tplWb.addWorksheet('KH');
    tplWs.getCell(1, 1).value = 'KẾ HOẠCH CÔNG VIỆC';
    tplWs.getCell(2, 3).value = 'BÙI VĂN TIỀN';
    tplWs.getRow(3).values = ['TỔ', 'TIME', 'Nhân viên', 'CV1', '%', 'CV2', '%', 'CV3', '%', 'Ghi chú'];
    tplWs.getRow(4).values = ['TỔ LÁI MÁY', '4h30-9h30', 'C. Hưng'];
    tplWs.getRow(5).values = ['', '', 'A. Hùng'];
    tplWs.getRow(6).values = ['', '', 'C. Nga'];
    tplWs.getRow(7).values = ['', '', 'C. Lương Nga'];
    tplWs.getRow(8).values = ['TỔ', 'TIME', 'Nhân viên', 'CV1', '%', 'CV2', '%', 'CV3', '%', 'Ghi chú'];
    tplWs.getRow(9).values = ['TỔ PHUN TƯỚI', '4h30-9h30', 'A. Lý'];
    tplWs.getRow(10).values = ['', '', 'C. Lý'];
    tplWs.getRow(11).values = ['TỔ', 'TIME', 'Nhân viên', 'CV1', '%', 'CV2', '%', 'CV3', '%', 'Ghi chú'];
    tplWs.getRow(12).values = ['BẢO VỆ THỰC VẬT', '5h00-9h00', 'C. Luyến'];
    const tplBuf = Buffer.from(await tplWb.xlsx.writeBuffer());

    await container.services.workReports.uploadTemplate(
      { templateKind: 'DAILY_PLAN', name: 'KH Test', fileName: 'kh_test.xlsx', contentBase64: tplBuf.toString('base64') },
      adminActor,
    );

    // Insert WorkSchedule template: Sat (idx 5) = NT for Hùng, Lý (F), Lý (M); Sun (idx 6) = NT for Luyến
    await container.repositories.workSchedules.insertTemplate({
      id: 'ws-sync-tpl',
      department: 'BD',
      name: 'Lịch BD',
      originalFileName: 'lich.xlsx',
      filePath: 'lich.xlsx',
      sheetName: 'Sheet1',
      parsedGridJson: JSON.stringify({
        companyName: 'Test',
        scheduleTitle: 'LỊCH',
        legend: { items: [], notes: [] },
        layout: {
          headerStartRow: 1,
          dayHeaderRow: 2,
          dateRow: 3,
          dataStartRow: 4,
          dataEndRow: 8,
          sttCol: 1,
          fullNameCol: 2,
          employeeCodeCol: 3,
          positionCol: 4,
          dayCols: [5, 6, 7, 8, 9, 10, 11],
          totalNbCol: null,
          totalNpCol: null,
          noteCol: null,
          titleCellAddr: null,
          monthCellAddr: null,
        },
        rows: [
          {
            rowNumber: 4,
            stt: '1',
            fullName: 'Kim Việt Hùng',
            employeeCode: 'NV mới',
            position: 'Lái máy',
            defaultNote: '',
            defaultShifts: ['G4.5', 'G4.5', 'G4.5', 'G4.5', 'G4.5', 'G3', 'NT'].map((value) => ({
              value, bgColor: null, textColor: null, bold: false,
            })),
          },
          {
            rowNumber: 5,
            stt: '2',
            fullName: 'Nguyễn Thị Lý',
            employeeCode: '2010',
            position: 'Phun tưới, BVTV',
            defaultNote: '',
            defaultShifts: ['G4.5', 'G4.5', 'G4.5', 'G4.5', 'G4.5', 'G3', 'NT'].map((value) => ({
              value, bgColor: null, textColor: null, bold: false,
            })),
          },
          {
            rowNumber: 6,
            stt: '3',
            fullName: 'Nguyễn Văn Lý',
            employeeCode: '2012',
            position: 'Phun tưới, BVTV',
            defaultNote: '',
            defaultShifts: ['G4.5', 'G4.5', 'G4.5', 'G4.5', 'G4.5', 'G3', 'NT'].map((value) => ({
              value, bgColor: null, textColor: null, bold: false,
            })),
          },
          {
            rowNumber: 7,
            stt: '4',
            fullName: 'Bùi Thị Luyến',
            employeeCode: '2013',
            position: 'Phun tưới, BVTV',
            defaultNote: '',
            defaultShifts: ['G5-9', 'G5-9', 'G5-9', 'G5-9', 'G5-9', 'NT', 'G3'].map((value) => ({
              value, bgColor: null, textColor: null, bold: false,
            })),
          },
        ],
      }),
      isActive: true,
      uploadedBy: admin.id,
      createdAt: DEFAULT_TEST_NOW,
      updatedAt: DEFAULT_TEST_NOW,
    });

    // Give Chu Thị Hưng TWO half-day leaves (MORNING UNPAID + AFTERNOON ANNUAL) on Saturday 2026-12-05
    const lvM = await container.services.leaveRequests.create(
      { employeeCode: '2040', leaveType: 'UNPAID', session: 'MORNING', startDate: '2026-12-05', reason: 'Bận sáng' },
      adminActor,
    );
    await container.services.approvals.approve(lvM.request.id, adminActor);
    const lvA = await container.services.leaveRequests.create(
      { employeeCode: '2040', leaveType: 'ANNUAL', session: 'AFTERNOON', startDate: '2026-12-05', reason: 'Bận chiều' },
      adminActor,
    );
    await container.services.approvals.approve(lvA.request.id, adminActor);

    // Inspect Daily View for Saturday 2026-12-05 (nextDayPlan = Sunday 2026-12-06)
    const satView = await container.services.workReports.getDailyView('2026-12-05');

    // 1. Verify Daily Plan layout employee matching (zero wrong/duplicate matches)
    const mayBlock = satView.nextDayPlan.layout.blocks.find((b) => b.teamKey === 'TO_MAY')!;
    expect(mayBlock.rows.find((r) => r.employeeDisplayName === 'C. Hưng')?.employeeId).toBe(hungFemale.id);
    expect(mayBlock.rows.find((r) => r.employeeDisplayName === 'A. Hùng')?.employeeId).toBe(hung.id);
    expect(mayBlock.rows.find((r) => r.employeeDisplayName === 'C. Nga')?.employeeId).toBe(nga1.id);
    expect(mayBlock.rows.find((r) => r.employeeDisplayName === 'C. Lương Nga')?.employeeId).toBe(nga2.id);

    const ptBlock = satView.nextDayPlan.layout.blocks.find((b) => b.teamKey === 'TO_PHUN_TUOI')!;
    expect(ptBlock.rows.find((r) => r.employeeDisplayName === 'A. Lý')?.employeeId).toBe(lyMale.id);
    expect(ptBlock.rows.find((r) => r.employeeDisplayName === 'C. Lý')?.employeeId).toBe(lyFemale.id);

    const bvtvBlock = satView.nextDayPlan.layout.blocks.find((b) => b.teamKey === 'TO_BVTV')!;
    expect(bvtvBlock.rows.find((r) => r.employeeDisplayName === 'C. Luyến')?.employeeId).toBe(luyen.id);

    // 2. Verify headcounts split BVTV (1 member) vs Phun tưới (2 members), disambiguate Lý, and count both half-day leaves for Hưng
    const satMayHc = satView.headcounts.find((h) => h.teamKey === 'TO_MAY')!;
    expect(satMayHc).toMatchObject({ totalEmployees: 4, morningPresent: 2, afternoonPresent: 2 });
    expect(satMayHc.leaveNamesText).toContain('Hùng (Nghỉ tuần)');
    expect(satMayHc.leaveNamesText).toContain('Hưng (Sáng - Nghỉ không lương, Chiều - Nghỉ phép)');

    const satPtHc = satView.headcounts.find((h) => h.teamKey === 'TO_PHUN_TUOI')!;
    expect(satPtHc).toMatchObject({ totalEmployees: 2, morningPresent: 0, afternoonPresent: 0 });
    expect(satPtHc.leaveNamesText).toContain('Thị Lý (Nghỉ tuần)');
    expect(satPtHc.leaveNamesText).toContain('Văn Lý (Nghỉ tuần)');

    const satBvtvHc = satView.headcounts.find((h) => h.teamKey === 'TO_BVTV')!;
    expect(satBvtvHc).toMatchObject({ totalEmployees: 1, morningPresent: 1, afternoonPresent: 1 });

    // Sunday 2026-12-06: Luyến has fixed NT in BVTV!
    const sunBvtvHc = satView.nextDateHeadcounts.find((h) => h.teamKey === 'TO_BVTV')!;
    expect(sunBvtvHc).toMatchObject({ totalEmployees: 1, morningPresent: 0, afternoonPresent: 0 });
    expect(sunBvtvHc.leaveNamesText).toContain('Luyến (Nghỉ tuần)');

    // 3. Verify Daily Plan Excel preserves template short names ("C. Nga") even when plan item uses "2029 - Phạm Thị Nga",
    // formats extra rows as "A. Toan", and renders multi-session leaves accurately (morning in CV1/CV2, afternoon in CV3)
    await container.services.workReports.createPlanItem(
      {
        planDate: '2026-12-05',
        teamKey: 'TO_MAY',
        employeeCode: '2029',
        employeeDisplayName: '2029 - Phạm Thị Nga',
        task1: 'Cắt cỏ rough',
      },
      adminActor,
    );
    await container.services.workReports.createPlanItem(
      {
        planDate: '2026-12-05',
        teamKey: 'TO_MAY',
        employeeDisplayName: 'New1 - Nguyễn Văn Toan',
        task1: 'Cào mép bunker',
      },
      adminActor,
    );

    const satPlanPath = await container.services.workReports.syncDailyPlanExcel('2026-12-05');
    const satPlanWb = new ExcelJS.Workbook();
    await satPlanWb.xlsx.readFile(satPlanPath);
    const satPlanWs = satPlanWb.worksheets[0]!;
    let hungRowTasks: string[] = [];
    let hungFemaleRowTasks: string[] = [];
    const renderedNames: string[] = [];
    satPlanWs.eachRow((row) => {
      const name = String(row.getCell(3).value ?? '');
      if (name) renderedNames.push(name);
      if (name === 'A. Hùng') {
        hungRowTasks = [String(row.getCell(4).value ?? ''), String(row.getCell(6).value ?? ''), String(row.getCell(8).value ?? '')];
      }
      if (name === 'C. Hưng') {
        hungFemaleRowTasks = [String(row.getCell(4).value ?? ''), String(row.getCell(6).value ?? ''), String(row.getCell(8).value ?? '')];
      }
    });
    expect(renderedNames).toContain('C. Nga');
    expect(renderedNames).not.toContain('2029 - Phạm Thị Nga');
    expect(renderedNames).toContain('A. Toan');
    expect(hungRowTasks).toEqual(['Nghỉ tuần', 'Nghỉ tuần', 'Nghỉ tuần']);
    expect(hungFemaleRowTasks).toEqual([
      'Nghỉ không lương (Sáng)',
      'Nghỉ không lương (Sáng)',
      'Nghỉ phép (Chiều)',
    ]);

    // 4. Verify WEEKLY swap on Wednesday 2026-12-02 auto-resyncs Saturday 2026-12-05 plan Excel!
    await container.services.leaveRequests.create(
      { employeeCode: 'BD_NEW_03', leaveType: 'WEEKLY', session: 'FULL_DAY', startDate: '2026-12-02' },
      adminActor,
    );
    await container.services.workReports.flushPendingSyncs();

    const satPlanWbAfter = new ExcelJS.Workbook();
    await satPlanWbAfter.xlsx.readFile(satPlanPath);
    const satPlanWsAfter = satPlanWbAfter.worksheets[0]!;
    let hungRowAfter: string[] = [];
    satPlanWsAfter.eachRow((row) => {
      if (String(row.getCell(3).value ?? '') === 'A. Hùng') {
        hungRowAfter = [String(row.getCell(4).value ?? ''), String(row.getCell(6).value ?? ''), String(row.getCell(8).value ?? '')];
      }
    });
    // Swapped to Wednesday -> Saturday is now a normal workday!
    expect(hungRowAfter).toEqual(['', '', '']);
  });

  it('lets actual daily plan work override schedule-default NT (weekly off) in Excel and Zalo reply, preserves explicit approved leaves, and excludes Admin', async () => {
    expect(isLeaveOnlyPlanText('nghỉ lễ.')).toBe(true);
    expect(isLeaveOnlyPlanText('Nghỉ tuần')).toBe(true);
    expect(isLeaveOnlyPlanText('NT')).toBe(true);
    expect(isLeaveOnlyPlanText('Bắt dế thủ công trên green, phun phân')).toBe(false);
    expect(
      planItemHasActualWork({ task1: 'nghỉ lễ.', task2: 'nghỉ lễ.', task3: 'nghỉ lễ.' }),
    ).toBe(false);
    expect(
      planItemHasActualWork({
        task1: 'Bắt dế thủ công trên green',
        task2: 'Bắt dế thủ công trên green',
        task3: 'Bắt dế thủ công trên green',
      }),
    ).toBe(true);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hrmb-plan-weekly-override-'));
    tmpDirs.push(tmpDir);
    const dbPath = path.join(tmpDir, 'test.db');
    const db = openDatabase(dbPath);
    dbClose = () => db.close();
    runMigrations(db);

    const config = loadConfig({
      DB_PATH: dbPath,
      LOG_LEVEL: 'silent',
      WORK_REPORT_STORAGE_DIR: path.join(tmpDir, 'work-reports'),
      WORK_SCHEDULE_STORAGE_DIR: path.join(tmpDir, 'work-schedules'),
    });
    const container = createContainer(db, config, fixedClock(new Date('2027-01-01T04:12:00.000Z')));
    const admin = await container.services.auth.initializeAdmin({
      username: 'admin',
      password: 'StrongPassword123',
      fullName: 'Quản trị',
    });
    const adminActor = { actorType: 'ADMIN' as const, adminId: admin.id, ipAddress: '127.0.0.1' };

    await container.services.employees.create(
      { employeeCode: 'Admin', fullName: 'Nguyễn Nhật Minh', position: 'AD', department: 'BD' },
      adminActor,
    );
    const thuy = await container.services.employees.create(
      {
        employeeCode: '2002',
        fullName: 'Nguyễn Xuân Thuỷ',
        position: 'BVTV',
        teamName: 'Tổ Phun tưới',
        department: 'BD',
      },
      adminActor,
    );
    const luyen = await container.services.employees.create(
      {
        employeeCode: '2013',
        fullName: 'Bùi Thị Luyến',
        position: 'BVTV',
        teamName: 'Tổ Phun tưới',
        department: 'BD',
      },
      adminActor,
    );

    // Seed work-schedule template with default NT on Saturday 2027-01-02 (index 5) for Luyến (2013)
    const wsTplDir = path.join(tmpDir, 'work-schedules');
    fs.mkdirSync(wsTplDir, { recursive: true });
    const wsTplPath = path.join(wsTplDir, 'ws-base.xlsx');
    fs.writeFileSync(wsTplPath, 'dummy');
    await container.repositories.workSchedules.insertTemplate({
      id: 'ws-tpl-nt-override',
      department: 'BD',
      name: 'Mẫu BD NT',
      originalFileName: 'ws-base.xlsx',
      filePath: wsTplPath,
      sheetName: 'T1',
      parsedGridJson: JSON.stringify({
        companyName: 'Test',
        scheduleTitle: 'LỊCH',
        legend: { items: [], notes: [] },
        layout: {
          headerStartRow: 1,
          dayHeaderRow: 2,
          dateRow: 3,
          dataStartRow: 4,
          dataEndRow: 4,
          sttCol: 1,
          fullNameCol: 2,
          employeeCodeCol: 3,
          positionCol: 4,
          dayCols: [5, 6, 7, 8, 9, 10, 11],
          totalNbCol: null,
          totalNpCol: null,
          noteCol: null,
          titleCellAddr: null,
          monthCellAddr: null,
        },
        rows: [
          {
            rowNumber: 4,
            stt: '1',
            fullName: 'Bùi Thị Luyến',
            employeeCode: '2013',
            position: 'BVTV',
            defaultNote: '',
            defaultShifts: ['G5-9', 'G5-9', 'G5-9', 'G5-9', 'G5-9', 'G5-9', 'NT'].map((value) => ({
              value,
              bgColor: null,
              textColor: null,
              bold: false,
            })),
          },
        ],
      }),
      isActive: true,
      uploadedBy: admin.id,
      createdAt: '2027-01-01T00:00:00.000Z',
      updatedAt: '2027-01-01T00:00:00.000Z',
    });

    // Seed Admin leave on 2027-01-02 (must NEVER leak into BVTV approvedLeaveSummary)
    const lvAdmin = await container.services.leaveRequests.create(
      { employeeCode: 'Admin', leaveType: 'WEEKLY', session: 'FULL_DAY', startDate: '2027-01-02' },
      adminActor,
    );
    expect(lvAdmin.request.status).toBe('APPROVED');

    // Submit kehoachngay assigning real work to Luyến (2013) and "nghỉ lễ." to Thủy (2002)
    const res = await container.services.workReports.submitDailyPlanFromZalo(
      {
        planDate: '2027-01-02',
        defaultTeamKey: 'TO_BVTV',
        rows: [
          {
            employeeRef: '2002',
            task1: 'nghỉ lễ.',
            task2: 'nghỉ lễ.',
            task3: 'nghỉ lễ.',
            note: null,
          },
          {
            employeeRef: '2013',
            task1: 'Bắt dế thủ công trên green 18 hố',
            task2: 'Bắt dế thủ công trên green 18 hố',
            task3: 'Bắt dế thủ công trên green 18 hố',
            note: null,
          },
        ],
        submittedByEmployeeId: thuy.id,
        sourceMessageId: 'msg-override-weekly-1',
      },
      { actorType: 'BOT', adminId: null, ipAddress: null },
    );

    expect(res.approvedLeaveSummary).not.toContain('Admin - Nguyễn Nhật Minh');
    expect(res.approvedLeaveSummary).not.toContain('2013 - Bùi Thị Luyến');
    expect(res.weeklyScheduleMismatchSummary).toContain('2013 - Bùi Thị Luyến');

    // Verify Excel keeps Luyến's actual task, adds discrepancy note, and does not emit duplicate Nghỉ tuần row
    const planPath = await container.services.workReports.syncDailyPlanExcel('2027-01-02');
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(planPath);
    const ws = wb.worksheets[0]!;
    const luyenRows: Array<{ task1: string; note: string }> = [];
    ws.eachRow((row) => {
      const name = String(row.getCell(3).value ?? '');
      if (name.includes('Luyến')) {
        luyenRows.push({
          task1: String(row.getCell(4).value ?? ''),
          note: String(row.getCell(10).value ?? ''),
        });
      }
    });
    expect(luyenRows).toHaveLength(1);
    expect(luyenRows[0]!.task1).toBe('Bắt dế thủ công trên green 18 hố');
    expect(luyenRows[0]!.note).toContain('Lịch đang để NT');

    // Sanity-check filterEffectiveLeavesForPlanRow keeps explicit approved leave requests locked
    const explicitWeekly = {
      employeeCode: '2013',
      fullName: 'Bùi Thị Luyến',
      teamName: 'Tổ Phun tưới',
      request: { ...lvAdmin.request, id: 'real-req-uuid', employeeId: luyen.id, leaveType: 'WEEKLY' as const },
    };
    const filtered = filterEffectiveLeavesForPlanRow([explicitWeekly], {
      task1: 'Phun phân',
      task2: null,
      task3: null,
    });
    expect(filtered.effectiveLeaves).toHaveLength(1);
    expect(filtered.overriddenWeeklyLeaves).toHaveLength(0);

    // Admin must NOT appear in getDailyView().nextDayPlan.approvedLeaves either
    const viewBeforeOverride = await container.services.workReports.getDailyView('2027-01-01');
    expect(
      viewBeforeOverride.nextDayPlan.approvedLeaves.some((l) => l.employeeCode === 'Admin'),
    ).toBe(false);

    // Now simulate updating Work Schedule cell directly (e.g. Web edit or HRM sync) from NT -> G5-9
    // for Luyến on 2027-01-02: getWeeklyOffEmployeesForDate must respect the actual schedule grid!
    await container.repositories.workSchedules.upsertCellOverride({
      id: 'ov-luyen-work',
      department: 'BD',
      employeeId: luyen.id,
      workDate: '2027-01-02',
      shiftCode: 'G5-9',
      cellNote: null,
      updatedBy: admin.id,
      createdAt: '2027-01-01T05:00:00.000Z',
      updatedAt: '2027-01-01T05:00:00.000Z',
    });
    const offAfterManualWork = await container.services.workSchedules.getWeeklyOffEmployeesForDate('2027-01-02');
    expect(offAfterManualWork.some((e) => e.employeeId === luyen.id)).toBe(false);

    const viewAfterManualWork = await container.services.workReports.getDailyView('2027-01-01');
    expect(
      viewAfterManualWork.nextDayPlan.approvedLeaves.some((l) => l.employeeId === luyen.id),
    ).toBe(false);

    // Re-submit plan -> no weeklyScheduleMismatchSummary, no "Lịch đang để NT" note in Excel
    const resAfter = await container.services.workReports.submitDailyPlanFromZalo(
      {
        planDate: '2027-01-02',
        defaultTeamKey: 'TO_BVTV',
        rows: [
          {
            employeeRef: '2013',
            task1: 'Bắt dế thủ công trên green 18 hố',
            task2: 'Bắt dế thủ công trên green 18 hố',
            task3: 'Bắt dế thủ công trên green 18 hố',
            note: null,
          },
        ],
        submittedByEmployeeId: thuy.id,
        sourceMessageId: 'msg-override-weekly-2',
      },
      { actorType: 'BOT', adminId: null, ipAddress: null },
    );
    expect(resAfter.weeklyScheduleMismatchSummary).toEqual([]);
    expect(resAfter.approvedLeaveSummary).not.toContain('2013 - Bùi Thị Luyến');
    expect(resAfter.approvedLeaveSummary).not.toContain('Admin - Nguyễn Nhật Minh');

    const planPathAfter = await container.services.workReports.syncDailyPlanExcel('2027-01-02');
    const wbAfter = new ExcelJS.Workbook();
    await wbAfter.xlsx.readFile(planPathAfter);
    const wsAfter = wbAfter.worksheets[0]!;
    let luyenNoteAfter = 'MISSING';
    wsAfter.eachRow((row) => {
      if (String(row.getCell(3).value ?? '').includes('Luyến')) {
        luyenNoteAfter = String(row.getCell(10).value ?? '');
      }
    });
    expect(luyenNoteAfter).toBe('');

    // Verify manual override to G5-9 also supersedes an older APPROVED WEEKLY leave request
    const luat = await container.services.employees.create(
      {
        employeeCode: '2058',
        fullName: 'Lỗ Bá Luật',
        position: 'BVTV',
        teamName: 'Tổ Phun tưới',
        department: 'BD',
      },
      adminActor,
    );
    await container.services.leaveRequests.create(
      { employeeCode: '2058', leaveType: 'WEEKLY', session: 'FULL_DAY', startDate: '2027-01-02' },
      adminActor,
    );
    await container.repositories.workSchedules.upsertCellOverride({
      id: 'ov-luat-holiday',
      department: 'BD',
      employeeId: luat.id,
      workDate: '2027-01-02',
      shiftCode: 'L',
      cellNote: null,
      updatedBy: admin.id,
      createdAt: '2027-01-01T06:00:00.000Z',
      updatedAt: '2027-01-01T06:00:00.000Z',
    });
    const viewAfterLuatOverride = await container.services.workReports.getDailyView('2027-01-01');
    expect(
      viewAfterLuatOverride.nextDayPlan.approvedLeaves.some((l) => l.employeeId === luat.id),
    ).toBe(false);

    // Verify manual override changing a workday -> NT is picked up by getWeeklyOffEmployeesForDate
    await container.repositories.workSchedules.upsertCellOverride({
      id: 'ov-luyen-nt',
      department: 'BD',
      employeeId: luyen.id,
      workDate: '2027-01-02',
      shiftCode: 'NT',
      cellNote: null,
      updatedBy: admin.id,
      createdAt: '2027-01-01T07:00:00.000Z',
      updatedAt: '2027-01-01T07:00:00.000Z',
    });
    const offAfterManualNt = await container.services.workSchedules.getWeeklyOffEmployeesForDate('2027-01-02');
    expect(offAfterManualNt.some((e) => e.employeeId === luyen.id)).toBe(true);

    await container.services.workReports.flushPendingSyncs();
  });
});
