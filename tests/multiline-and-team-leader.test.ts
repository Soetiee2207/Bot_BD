import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config/env.js';
import { createContainer } from '../src/container.js';
import { openDatabase } from '../src/database/connection.js';
import { runMigrations } from '../src/database/migrations/index.js';
import { parseZaloMultiLineMessage } from '../src/integrations/zalo/zalo.parser.js';
import type { ZaloClientPort, ZaloWebhookEvent } from '../src/integrations/zalo/zalo.types.js';
import { fixedClock } from '../src/shared/clock.js';
import { CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from '../src/security/http-auth.js';
import type { FastifyInstance } from 'fastify';
import { DEFAULT_TEST_NOW } from './helpers.js';

function makeGroupMsg(opts: { messageId: string; userId: string; groupId: string; text: string }): ZaloWebhookEvent {
  return {
    event_name: 'message.text.received',
    message: {
      message_id: opts.messageId,
      date: 1794992113433,
      message_type: 'CHAT_TEXT',
      chat: { id: opts.groupId, chat_type: 'GROUP' },
      from: { id: opts.userId, is_bot: false, display_name: 'Người dùng' },
      text: opts.text,
    },
  };
}

describe('Task 02 & 03 – Multi-Line Batch Commands, Team Leader Authorization & Pending Approval', () => {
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

  const parserOpts = {
    botNames: ['Bot Bảo Dưỡng'],
    businessTimezone: 'Asia/Ho_Chi_Minh',
    now: new Date(DEFAULT_TEST_NOW),
  };

  it('parses multi-line leave/overtime batch under single @Bot mention while keeping bc/kh as single block', async () => {
    const batch = parseZaloMultiLineMessage(
      `@Bot Bảo Dưỡng\nxnt 3012 29/11/26\nxnp 3004 29/11/26 0,5 sáng Lý do: Nhà có tang\n\ntc 3012, 3004 29/11/26 17:00-19:00 Cắt cỏ sân green`,
      parserOpts,
    );
    expect(batch.kind).toBe('BATCH');
    if (batch.kind === 'BATCH') {
      expect(batch.items).toHaveLength(3);
      expect(batch.items[0]!.parsed).toMatchObject({
        kind: 'PARSED',
        command: 'xnt',
        employeeRef: '3012',
        startDate: '2026-11-29',
      });
      expect(batch.items[1]!.parsed).toMatchObject({
        kind: 'PARSED',
        command: 'xnp',
        employeeRef: '3004',
        session: 'MORNING',
        reason: 'Nhà có tang',
      });
      expect(batch.items[2]!.parsed).toMatchObject({
        kind: 'OVERTIME',
        command: 'tc',
        employeeRefs: ['3012', '3004'],
        startTime: '17:00',
        endTime: '19:00',
        hours: 2,
      });
    }

    const workReportSingle = parseZaloMultiLineMessage(
      `@Bot Bảo Dưỡng bc Tổ Máy 18/11/26\n- Bảo dưỡng xe cắt cỏ (100%)\nkh:\n- Thay nhớt xe số 2`,
      parserOpts,
    );
    expect(workReportSingle.kind).toBe('SINGLE');
    if (workReportSingle.kind === 'SINGLE') {
      expect(workReportSingle.result.kind).toBe('WORK_REPORT');
    }
  });

  it('enforces canRegisterZalo on dk & commands, allows team leader to act for other employees & batch partial success, and keeps Zalo xnt in PENDING until manager approves', async () => {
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

    const config = loadConfig({
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      DATABASE_PATH: ':memory:',
      ZALO_MODE: 'disabled',
      ZALO_BOT_NAME: 'Bot Bảo Dưỡng',
    });
    const db = openDatabase(':memory:');
    runMigrations(db);
    dbClose = () => db.close();

    const container = createContainer(db, config, fixedClock(DEFAULT_TEST_NOW), { zaloClient: mockClient });
    const admin = await container.services.auth.initializeAdmin({
      username: 'admin',
      password: 'StrongPassword123',
      fullName: 'Quản trị viên',
    });
    const adminActor = { actorType: 'ADMIN' as const, adminId: admin.id, ipAddress: '127.0.0.1' };

    const bdManager = await container.services.adminUsers.create(
      {
        username: 'baoduong',
        password: 'BdPassword123!',
        fullName: 'Kim Ngân',
        role: 'DEPARTMENT_MANAGER',
        department: 'BD',
      },
      adminActor,
    );
    expect(bdManager.department).toBe('BD');

    await container.services.zaloGroups.create(
      { zaloGroupId: 'grp-bd-leave', name: 'Nhóm Lịch Nghỉ BD', groupType: 'LEAVE', isActive: true },
      adminActor,
    );

    // Regular employee (NOT team leader) vs Team leader (canRegisterZalo = true) vs 2 target workers
    await container.services.employees.create(
      { employeeCode: '3001', fullName: 'Nguyễn Văn Thường', department: 'BD', canRegisterZalo: false },
      adminActor,
    );
    await container.services.employees.create(
      {
        employeeCode: '3002',
        fullName: 'Lê Đã Liên Kết Nhưng Không Quyền',
        department: 'BD',
        zaloUserId: 'zalo-nonleader',
        canRegisterZalo: false,
      },
      adminActor,
    );
    const leader = await container.services.employees.create(
      { employeeCode: '2003', fullName: 'Nguyễn Thị Kim Ngân', department: 'BD', canRegisterZalo: true },
      adminActor,
    );
    const worker1 = await container.services.employees.create(
      {
        employeeCode: '3012',
        fullName: 'Nguyễn Nhật Minh',
        department: 'BD',
        canRegisterZalo: false,
        leaveBalance: { year: 2026, annualLimitDays: 15, monthlyLimitDays: 2, openingBalanceDays: 15 },
      },
      adminActor,
    );
    const worker2 = await container.services.employees.create(
      {
        employeeCode: '3004',
        fullName: 'Phạm Văn Bốn',
        department: 'BD',
        canRegisterZalo: false,
        leaveBalance: { year: 2026, annualLimitDays: 15, monthlyLimitDays: 2, openingBalanceDays: 15 },
      },
      adminActor,
    );

    const { zaloInbox } = container.repositories;
    const { zaloWorker } = container.integrations;

    // 1. Non-leader attempts `dk` -> blocked with ZALO_REGISTER_NOT_ALLOWED message
    await zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-dk-deny',
      zaloChatId: 'grp-bd-leave',
      zaloUserId: 'zalo-3001',
      payload: makeGroupMsg({ messageId: 'msg-dk-deny', userId: 'zalo-3001', groupId: 'grp-bd-leave', text: 'dk 3001 Nguyễn Văn Thường' }),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });

    // 2. Linked employee with canRegisterZalo=false attempts command -> blocked ("Chỉ Tổ trưởng...")
    await zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-cmd-deny',
      zaloChatId: 'grp-bd-leave',
      zaloUserId: 'zalo-nonleader',
      payload: makeGroupMsg({ messageId: 'msg-cmd-deny', userId: 'zalo-nonleader', groupId: 'grp-bd-leave', text: 'xnt 3002 20/11/26' }),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });

    // 3. Team leader calls `dk` -> succeeds
    await zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-dk-leader',
      zaloChatId: 'grp-bd-leave',
      zaloUserId: 'zalo-leader-2003',
      payload: makeGroupMsg({ messageId: 'msg-dk-leader', userId: 'zalo-leader-2003', groupId: 'grp-bd-leave', text: 'dk 2003 Nguyễn Thị Kim Ngân' }),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });

    await zaloWorker.drainAvailable();
    expect(sentMessages[0]!.text).toContain('Tổ trưởng');
    expect(sentMessages[1]!.text).toContain('Chỉ Tổ trưởng');
    expect(sentMessages[2]!.text).toContain('Định danh thành công');
    expect((await container.services.employees.getById(leader.id))!.zaloUserId).toBe('zalo-leader-2003');

    // 4. Team leader submits multi-line batch for OTHER workers (3012, unknown 9999, 3004)
    await zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-batch-1',
      zaloChatId: 'grp-bd-leave',
      zaloUserId: 'zalo-leader-2003',
      payload: makeGroupMsg({
        messageId: 'msg-batch-1',
        userId: 'zalo-leader-2003',
        groupId: 'grp-bd-leave',
        text: `@Bot Bảo Dưỡng\nxnt 3012 20/11/26\nxnp 9999 21/11/26 Lý do: Lỗi mã\nxnp 3004 22/11/26 0,5 sáng Lý do: Việc gia đình`,
      }),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });
    await zaloWorker.drainAvailable();

    const batchReply = sentMessages[3]!.text;
    expect(batchReply).toContain('📋 KẾT QUẢ GHI NHẬN');
    expect(batchReply).toContain('3012 - Nguyễn Nhật Minh');
    expect(batchReply).toContain('❌');
    expect(batchReply).toContain('9999');
    expect(batchReply).toContain('3004 - Phạm Văn Bốn');

    // Verify Zalo `xnt` stays PENDING (NOT auto-approved) until manager `baoduong` approves
    const w3012 = ((await container.services.leaveRequests.list({ employeeId: worker1.id, page: 1, limit: 10 }))).items[0]!;
    const a3004 = ((await container.services.leaveRequests.list({ employeeId: worker2.id, page: 1, limit: 10 }))).items[0]!;
    expect(w3012.leaveType).toBe('WEEKLY');
    expect(w3012.status).toBe('PENDING');
    expect(a3004.status).toBe('PENDING');

    // Manager `baoduong` logs in and approves `w3012` via HTTP API
    app = await buildApp(container);
    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'baoduong', password: 'BdPassword123!' },
    });
    expect(loginRes.statusCode).toBe(200);
    const cookieVal = loginRes.cookies.find((c) => c.name === SESSION_COOKIE_NAME)!.value;
    const csrfToken = loginRes.json().data.csrfToken as string;

    const approveRes = await app.inject({
      method: 'POST',
      url: `/api/leave-requests/${w3012.id}/approve`,
      headers: {
        cookie: `${SESSION_COOKIE_NAME}=${cookieVal}`,
        [CSRF_HEADER_NAME]: csrfToken,
      },
    });
    expect(approveRes.statusCode).toBe(200);
    expect((await container.services.leaveRequests.getById(w3012.id))!.status).toBe('APPROVED');
  });

  it('supports name-only dk, unaccented/fuzzy/short-name commands, team disambiguation, and immediate error on ambiguous or unknown names', async () => {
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

    const config = loadConfig({ NODE_ENV: 'test', LOG_LEVEL: 'silent', DATABASE_PATH: ':memory:', ZALO_MODE: 'disabled' });
    const db = openDatabase(':memory:');
    runMigrations(db);
    dbClose = () => db.close();

    const container = createContainer(db, config, fixedClock(DEFAULT_TEST_NOW), { zaloClient: mockClient });
    const admin = await container.services.auth.initializeAdmin({
      username: 'admin',
      password: 'StrongPassword123',
      fullName: 'Admin',
    });
    const adminActor = { actorType: 'ADMIN' as const, adminId: admin.id, ipAddress: '127.0.0.1' };
    await container.services.zaloGroups.create(
      { zaloGroupId: 'grp-bd-names', name: 'Nhóm Lịch Nghỉ', groupType: 'LEAVE', isActive: true },
      adminActor,
    );

    const leaderMay = await container.services.employees.create(
      { employeeCode: '2025', fullName: 'Lưu Văn Công', department: 'BD', teamName: 'Tổ Máy', canRegisterZalo: true },
      adminActor,
    );
    await container.services.employees.create(
      { employeeCode: '2028', fullName: 'Bùi Thị Hương', department: 'BD', teamName: 'Tổ Máy', leaveBalance: { year: 2026, annualLimitDays: 15, monthlyLimitDays: 2, openingBalanceDays: 15 } },
      adminActor,
    );
    await container.services.employees.create(
      { employeeCode: '2045', fullName: 'Hoàng Thị Mai Hương', department: 'BD', teamName: 'Tổ Máy', leaveBalance: { year: 2026, annualLimitDays: 15, monthlyLimitDays: 2, openingBalanceDays: 15 } },
      adminActor,
    );
    const huongPhunTuoi = await container.services.employees.create(
      { employeeCode: '2006', fullName: 'Lê Thị Hương', department: 'BD', teamName: 'Tổ Phun tưới & BVTV', canRegisterZalo: true },
      adminActor,
    );
    const thiet = await container.services.employees.create(
      { employeeCode: '2030', fullName: 'Hoàng Văn Thiết', department: 'BD', teamName: 'Tổ Máy', leaveBalance: { year: 2026, annualLimitDays: 15, monthlyLimitDays: 2, openingBalanceDays: 15 } },
      adminActor,
    );
    await container.services.employees.create(
      { employeeCode: '2021', fullName: 'Nguyễn Thị Nga', department: 'BD', teamName: 'Tổ Máy' },
      adminActor,
    );
    await container.services.employees.create(
      { employeeCode: '2022', fullName: 'Trần Thị Nga', department: 'BD', teamName: 'Tổ Máy' },
      adminActor,
    );

    const { zaloInbox } = container.repositories;
    const { zaloWorker } = container.integrations;

    // 1. Name-only `dk` with full accented name for leaderMay (unaccented must be rejected)
    await zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-dk-unaccented-reject',
      zaloChatId: 'grp-bd-names',
      zaloUserId: 'z-luu-cong-bad',
      payload: makeGroupMsg({ messageId: 'msg-dk-unaccented-reject', userId: 'z-luu-cong-bad', groupId: 'grp-bd-names', text: 'dk luu van cong' }),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });
    await zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-dk-name-only',
      zaloChatId: 'grp-bd-names',
      zaloUserId: 'z-luu-cong',
      payload: makeGroupMsg({ messageId: 'msg-dk-name-only', userId: 'z-luu-cong', groupId: 'grp-bd-names', text: 'dk Lưu Văn Công' }),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });
    // 2. Team leader Tổ Phun tưới registers with full accented name (short name rejected)
    await zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-dk-le-huong',
      zaloChatId: 'grp-bd-names',
      zaloUserId: 'z-le-huong',
      payload: makeGroupMsg({ messageId: 'msg-dk-le-huong', userId: 'z-le-huong', groupId: 'grp-bd-names', text: 'dk Lê Thị Hương' }),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });
    await zaloWorker.drainAvailable();
    expect((await container.services.employees.getById(leaderMay.id))!.zaloUserId).toBe('z-luu-cong');
    expect((await container.services.employees.getById(huongPhunTuoi.id))!.zaloUserId).toBe('z-le-huong');
    expect(sentMessages[0]!.text).toContain('HỌ VÀ TÊN CÓ DẤU');

    // 3. Strict validation:
    //    - abbreviated "Nga" -> NOT_FOUND with full accented suggestions
    //    - unknown "Tran Van Khong Co" -> NOT_FOUND
    //    - batch with full accented names succeeds; unaccented/fuzzy rejected
    await zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-ambig-single',
      zaloChatId: 'grp-bd-names',
      zaloUserId: 'z-luu-cong',
      payload: makeGroupMsg({ messageId: 'msg-ambig-single', userId: 'z-luu-cong', groupId: 'grp-bd-names', text: 'xnt Nga 22/11/26' }),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });
    await zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-unknown-single',
      zaloChatId: 'grp-bd-names',
      zaloUserId: 'z-luu-cong',
      payload: makeGroupMsg({ messageId: 'msg-unknown-single', userId: 'z-luu-cong', groupId: 'grp-bd-names', text: 'xnp Tran Van Khong Co 22/11/26 Lý do: Test' }),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });
    await zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-batch-strict',
      zaloChatId: 'grp-bd-names',
      zaloUserId: 'z-luu-cong',
      payload: makeGroupMsg({
        messageId: 'msg-batch-strict',
        userId: 'z-luu-cong',
        groupId: 'grp-bd-names',
        text: `@Bot Bảo Dưỡng\nxnt Bùi Thị Hương 23/11/26\nxnp Hoàng Văn Thiết 24/11/26 0,5 sang Ly do: viec nha\nxnt bui huong 25/11/26`,
      }),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });
    // 4. Leader Tổ Phun tưới submits full accented name "xnt Lê Thị Hương 25/11"
    await zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-team-huong',
      zaloChatId: 'grp-bd-names',
      zaloUserId: 'z-le-huong',
      payload: makeGroupMsg({ messageId: 'msg-team-huong', userId: 'z-le-huong', groupId: 'grp-bd-names', text: 'xnt Lê Thị Hương 25/11/26' }),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });
    await zaloWorker.drainAvailable();

    expect(sentMessages[3]!.text).toContain('Không được viết tắt tên "Nga"');
    expect(sentMessages[3]!.text).toContain('Nguyễn Thị Nga (2021)');
    expect(sentMessages[3]!.text).toContain('Trần Thị Nga (2022)');

    expect(sentMessages[4]!.text).toContain('Không nhận dạng được');
    expect(sentMessages[4]!.text).toContain('Tran Van Khong Co');

    expect(sentMessages[5]!.text).toContain('2028 - Bùi Thị Hương');
    expect(sentMessages[5]!.text).toContain('2030 - Hoàng Văn Thiết');
    expect(sentMessages[5]!.text).toContain('bui huong');

    expect(sentMessages[6]!.text).toContain('2006 - Lê Thị Hương');
    expect((await container.services.leaveRequests.list({ employeeId: thiet.id, page: 1, limit: 10 })).items).toHaveLength(1);
    expect((await container.services.leaveRequests.list({ employeeId: huongPhunTuoi.id, page: 1, limit: 10 })).items).toHaveLength(1);
  });
});
