import type { ZaloClientPort, ZaloWebhookEvent } from '../src/integrations/zalo/zalo.types.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../src/config/env.js';
import { createContainer } from '../src/container.js';
import { openDatabase } from '../src/database/connection.js';
import { runMigrations } from '../src/database/migrations/index.js';
import { COMP_HOURS_ENFORCEMENT_START_DATE, isCompHoursEnforced } from '../src/domain/comp-hours-policy.js';
import { parseZaloLeaveCommand } from '../src/integrations/zalo/zalo.parser.js';
import { leaveRequestAdminUpdateSchema, leaveRequestCreateSchema } from '../src/validators/leave.validators.js';
import { fixedClock } from '../src/shared/clock.js';
import { DEFAULT_TEST_NOW } from './helpers.js';

function makeGroupMsg(messageId: string, text: string): ZaloWebhookEvent {
  return {
    event_name: 'message.text.received',
    message: {
      message_id: messageId,
      date: 1794992113433,
      message_type: 'CHAT_TEXT',
      chat: { id: 'grp-bd-1', chat_type: 'GROUP' },
      from: { id: 'z-2003', is_bot: false, display_name: 'Tổ trưởng' },
      text,
    },
  };
}

describe('Tạm hoãn quỹ giờ nghỉ bù (xnb) trước 2027-01-01', () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()!();
  });

  async function setup() {
    const sentMessages: string[] = [];
    const mockClient: ZaloClientPort = {
      getMe: vi.fn(async () => ({ id: '1906', account_name: 'bot.bd', account_type: 'BASIC', can_join_groups: true })),
      getUpdates: vi.fn(async () => null),
      sendMessage: vi.fn(async (params) => {
        sentMessages.push(params.text);
        return { message_id: `sent-${sentMessages.length}`, date: Date.now() };
      }),
      setWebhook: vi.fn(async () => true),
      deleteWebhook: vi.fn(async () => ({ url: '', updated_at: Date.now() })),
    };
    const storageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hrmb-nb-defer-'));
    const config = loadConfig({
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      DATABASE_PATH: ':memory:',
      ZALO_MODE: 'disabled',
      WORK_SCHEDULE_STORAGE_DIR: storageDir,
    });
    const db = openDatabase(':memory:');
    runMigrations(db);
    cleanups.push(() => {
      db.close();
      fs.rmSync(storageDir, { recursive: true, force: true });
    });
    const container = createContainer(db, config, fixedClock(DEFAULT_TEST_NOW), { zaloClient: mockClient });
    const admin = await container.services.auth.initializeAdmin({
      username: 'admin',
      password: 'StrongPassword123',
      fullName: 'Admin BD',
    });
    const adminActor = { actorType: 'ADMIN' as const, adminId: admin.id, ipAddress: '127.0.0.1' };
    await container.services.zaloGroups.create(
      { zaloGroupId: 'grp-bd-1', name: 'Nhóm Bảo Dưỡng', groupType: 'LEAVE', isActive: true },
      adminActor,
    );
    await container.services.employees.create(
      { employeeCode: '2003', fullName: 'Nguyễn Thị Kim Ngân', department: 'BD', zaloUserId: 'z-2003', canRegisterZalo: true },
      adminActor,
    );
    const worker = await container.services.employees.create(
      { employeeCode: '3012', fullName: 'Nguyễn Nhật Minh', department: 'BD' },
      adminActor,
    );
    return { container, adminActor, worker, sentMessages };
  }

  it('policy: chỉ áp dụng quỹ giờ từ 2027-01-01', () => {
    expect(COMP_HOURS_ENFORCEMENT_START_DATE).toBe('2027-01-01');
    expect(isCompHoursEnforced('2026-12-31')).toBe(false);
    expect(isCompHoursEnforced('2027-01-01')).toBe(true);
  });

  it('xnb trước 2027 không cần quỹ giờ, không giữ chỗ và không trừ giờ khi duyệt', async () => {
    const { container, adminActor, worker, sentMessages } = await setup();
    const { zaloInbox } = container.repositories;

    // Nhân viên có 0h nghỉ bù vẫn tạo được đơn xnb 4h ngày 20/11/2026.
    await zaloInbox.enqueue({
      source: 'WEBHOOK',
      eventName: 'message.text.received',
      sourceMessageId: 'msg-xnb-defer',
      zaloChatId: 'grp-bd-1',
      zaloUserId: 'z-2003',
      payload: makeGroupMsg('msg-xnb-defer', 'xnb 3012 4 20/11/26 Lý do: Nghỉ bù'),
      maxAttempts: 5,
      nowIso: DEFAULT_TEST_NOW,
    });
    await container.integrations.zaloWorker.drainAvailable();
    expect(sentMessages[0]).toContain('NB-4');
    expect(sentMessages[0]).not.toContain('không đủ giờ nghỉ bù');
    expect(await container.services.overtime.getBalance(worker.id)).toMatchObject({
      availableHours: 0,
      pendingHours: 0,
      usableHours: 0,
    });

    const req = (await container.services.leaveRequests.list({ employeeId: worker.id, page: 1, limit: 10 })).items[0]!;
    expect(req.status).toBe('PENDING');
    await container.services.approvals.approve(req.id, adminActor);
    expect((await container.services.overtime.getBalance(worker.id)).availableHours).toBe(0);
    expect((await container.services.overtime.getEmployeeCompHourDetail(worker.id)).transactions).toHaveLength(0);
  });

  it('xnb từ 2027-01-01 vẫn kiểm tra quỹ giờ nghỉ bù như cũ', async () => {
    const { container, adminActor } = await setup();
    await expect(
      container.services.leaveRequests.create(
        {
          employeeCode: '3012',
          leaveType: 'COMPENSATORY',
          session: 'FULL_DAY',
          startDate: '2027-01-05',
          compHours: 4,
          reason: 'Nghỉ bù',
          source: 'ADMIN',
        },
        adminActor,
      ),
    ).rejects.toThrow(/không đủ giờ nghỉ bù/);
  });

  it('hỗ trợ xnb [Tên] [Ngày] [Số giờ] và giới hạn giờ hợp lệ 0.5 <= giờ < 24', () => {
    const parserOpts = {
      businessTimezone: 'Asia/Ho_Chi_Minh',
      now: new Date(DEFAULT_TEST_NOW),
      botNames: ['Bot Nghỉ phép'],
    };

    expect(
      parseZaloLeaveCommand('@Bot Nghỉ phép xnb Nguyễn Thị Yến 07/12/26 0.5 Lý Do: Ăn cưới cháu', parserOpts),
    ).toEqual({
      kind: 'COMP_LEAVE',
      command: 'xnb',
      employeeRefs: ['Nguyễn Thị Yến'],
      compHours: 0.5,
      startDate: '2026-12-07',
      endDate: '2026-12-07',
      session: 'MORNING',
      reason: 'Ăn cưới cháu',
    });

    expect(
      parseZaloLeaveCommand('xnb Nguyễn Thị Lê 6/10/26 2.5, 12/10/26 2,5, 3/11/26 3h', parserOpts),
    ).toMatchObject({
      kind: 'COMP_LEAVE',
      employeeRefs: ['Nguyễn Thị Lê'],
      compHours: 2.5,
      reason: 'Nghỉ bù 8h',
      entries: [
        { compHours: 2.5, startDate: '2026-10-06', session: 'MORNING' },
        { compHours: 2.5, startDate: '2026-10-12', session: 'MORNING' },
        { compHours: 3, startDate: '2026-11-03', session: 'MORNING' },
      ],
    });

    expect(parseZaloLeaveCommand('xnb Nguyễn Thị Yến 07/12/26 23.5 Lý do: Bù', parserOpts)).toMatchObject({
      kind: 'COMP_LEAVE',
      compHours: 23.5,
      session: 'FULL_DAY',
    });
    expect(parseZaloLeaveCommand('xnb Nguyễn Thị Yến 23.5 07/12/26 Lý do: Bù', parserOpts)).toMatchObject({
      kind: 'COMP_LEAVE',
      compHours: 23.5,
      session: 'FULL_DAY',
    });

    for (const bad of [
      'xnb Nguyễn Thị Yến 07/12/26 0.4 Lý do: Test',
      'xnb Nguyễn Thị Yến 0.4 07/12/26 Lý do: Test',
      'xnb Nguyễn Thị Yến 07/12/26 24 Lý do: Test',
      'xnb Nguyễn Thị Yến 24 07/12/26 Lý do: Test',
      'xnb Nguyễn Thị Yến 07/12/26 0 Lý do: Test',
    ]) {
      const parsed = parseZaloLeaveCommand(bad, parserOpts);
      expect(parsed.kind).toBe('INVALID_SYNTAX');
    }

    const basePayload = {
      employeeCode: '3012',
      leaveType: 'COMPENSATORY',
      session: 'MORNING',
      startDate: '2026-12-07',
      reason: 'Nghỉ bù',
    };
    expect(leaveRequestCreateSchema.safeParse({ ...basePayload, compHours: 0.5 }).success).toBe(true);
    expect(leaveRequestCreateSchema.safeParse({ ...basePayload, compHours: 23.5 }).success).toBe(true);
    expect(leaveRequestCreateSchema.safeParse({ ...basePayload, compHours: 0.4 }).success).toBe(false);
    expect(leaveRequestCreateSchema.safeParse({ ...basePayload, compHours: 24 }).success).toBe(false);
    expect(leaveRequestAdminUpdateSchema.safeParse({ compHours: 0.5 }).success).toBe(true);
    expect(leaveRequestAdminUpdateSchema.safeParse({ compHours: 24 }).success).toBe(false);
  });
});
