import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config/env.js';
import { createContainer } from '../src/container.js';
import { openDatabase } from '../src/database/connection.js';
import { runMigrations } from '../src/database/migrations/index.js';
import {
  computeLateSeconds,
  formatLateDurationVn,
  zonedWallTimeToUtcMs,
} from '../src/domain/work-report-deadline.js';
import type { ZaloClientPort, ZaloWebhookEvent } from '../src/integrations/zalo/zalo.types.js';
import { CSRF_HEADER_NAME, SESSION_COOKIE_NAME } from '../src/security/http-auth.js';

function makeGroupMsg(
  messageId: string,
  userId: string,
  groupId: string,
  text: string,
): ZaloWebhookEvent {
  return {
    event_name: 'message.text.received',
    message: {
      message_id: messageId,
      date: 1796889600000,
      message_type: 'CHAT_TEXT',
      chat: { id: groupId, chat_type: 'GROUP' },
      from: { id: userId, is_bot: false, display_name: 'Tổ trưởng' },
      text,
    },
  };
}

describe('Work Report Deadline Alert & Late Submission Tracking', () => {
  const tempDirs: string[] = [];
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
    while (tempDirs.length > 0) {
      fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  it('computes exact late seconds and formats minutes and seconds clearly in Vietnamese', () => {
    const deadlineMs = zonedWallTimeToUtcMs('2026-12-10', '16:00', 'Asia/Ho_Chi_Minh');
    expect(new Date(deadlineMs).toISOString()).toBe('2026-12-10T09:00:00.000Z');

    // On time (15:59:59 VN)
    expect(
      computeLateSeconds(new Date('2026-12-10T08:59:59.000Z'), '2026-12-10', '16:00', 'Asia/Ho_Chi_Minh'),
    ).toBe(0);

    // Exact deadline (16:00:00 VN) -> on time
    expect(
      computeLateSeconds(new Date('2026-12-10T09:00:00.000Z'), '2026-12-10', '16:00', 'Asia/Ho_Chi_Minh'),
    ).toBe(0);

    // 5m 17s late (16:05:17 VN)
    const late317 = computeLateSeconds(
      new Date('2026-12-10T09:05:17.000Z'),
      '2026-12-10',
      '16:00',
      'Asia/Ho_Chi_Minh',
    );
    expect(late317).toBe(317);
    expect(formatLateDurationVn(late317)).toBe('5 phút 17 giây');

    // >= 60m late (17:14:20 VN -> 74m 20s)
    const late4460 = computeLateSeconds(
      new Date('2026-12-10T10:14:20.000Z'),
      '2026-12-10',
      '16:00',
      'Asia/Ho_Chi_Minh',
    );
    expect(late4460).toBe(4460);
    expect(formatLateDurationVn(late4460)).toBe('74 phút 20 giây (1 giờ 14 phút 20 giây)');
  });

  it('alerts incomplete teams on WORK_REPORT Zalo group at deadline, tracks late minutes/seconds on late submissions, and supports admin config', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'hrmb-deadline-'));
    tempDirs.push(tmpRoot);

    let currentNow = new Date('2026-12-10T08:50:00.000Z'); // 15:50:00 VN
    const clock = { now: () => new Date(currentNow.getTime()) };

    const sentMessages: Array<{ chatId: string; text: string }> = [];
    const mockZaloClient: ZaloClientPort = {
      getMe: vi.fn(async () => ({
        id: 'bot-wr',
        account_name: 'bot.wr',
        account_type: 'BASIC',
        can_join_groups: true,
      })),
      getUpdates: vi.fn(async () => null),
      sendMessage: vi.fn(async (params) => {
        sentMessages.push({ chatId: params.chat_id, text: params.text });
        return { message_id: `sent-${sentMessages.length}`, date: Date.now() };
      }),
      setWebhook: vi.fn(async () => true),
      deleteWebhook: vi.fn(async () => ({ url: '', updated_at: Date.now() })),
    };

    const config = loadConfig({
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      DATABASE_PATH: ':memory:',
      ZALO_MODE: 'polling',
      ZALO_BOT_TOKEN: '123456:mock-token',
      WORK_REPORT_STORAGE_DIR: path.join(tmpRoot, 'work-reports'),
      WORK_SCHEDULE_STORAGE_DIR: path.join(tmpRoot, 'schedules'),
      TIMESHEET_STORAGE_DIR: path.join(tmpRoot, 'timesheets'),
      BACKUP_STORAGE_DIR: path.join(tmpRoot, 'backups'),
      BACKUP_ENABLED: 'false',
    });

    const db = openDatabase(':memory:');
    runMigrations(db);
    dbClose = () => db.close();

    const container = createContainer(db, config, clock, {
      zaloClient: mockZaloClient,
      zaloClientFactory: () => mockZaloClient,
    });

    const admin = await container.services.auth.initializeAdmin({
      username: 'hcns_admin',
      password: 'StrongPassword123',
      fullName: 'Trưởng phòng HCNS',
    });
    const adminActor = { actorType: 'ADMIN' as const, adminId: admin.id, ipAddress: '127.0.0.1' };

    const workBot = await container.services.zaloBots.create(
      {
        code: 'wr-bot',
        name: 'Bot Làm Việc',
        department: 'BD',
        mode: 'polling',
        botScope: 'WORK_REPORT',
        botToken: '123456:work-bot-token',
        isActive: true,
      },
      adminActor,
    );
    container.integrations.zaloBotManager.syncLoadedBots();

    await container.services.zaloGroups.create(
      {
        zaloGroupId: 'grp-work-1',
        name: 'Nhóm Làm Việc',
        botId: workBot.id,
        groupType: 'WORK_REPORT',
        isActive: true,
      },
      adminActor,
    );
    await container.services.zaloGroups.create(
      {
        zaloGroupId: 'grp-leave-1',
        name: 'Nhóm Nghỉ Phép',
        botId: workBot.id,
        groupType: 'LEAVE',
        isActive: true,
      },
      adminActor,
    );

    const empMay = await container.services.employees.create(
      {
        employeeCode: '2026',
        fullName: 'Lưu Văn Công',
        department: 'BD',
        teamName: 'Tổ Máy',
        position: 'TT. Lái máy',
        zaloUserId: 'z-user-may',
        canRegisterZalo: true,
      },
      adminActor,
    );
    const empCq = await container.services.employees.create(
      {
        employeeCode: '2027',
        fullName: 'Nguyễn Văn Cảnh',
        department: 'BD',
        teamName: 'Tổ Cảnh quan',
        position: 'TT. Cảnh quan',
        zaloUserId: 'z-user-cq',
        canRegisterZalo: true,
      },
      adminActor,
    );

    await container.repositories.employees.upsertZaloBotLink({
      id: 'link-may-1',
      employeeId: empMay.id,
      botId: workBot.id,
      zaloUserId: empMay.zaloUserId!,
      now: clock.now().toISOString(),
    });
    await container.repositories.employees.upsertZaloBotLink({
      id: 'link-cq-1',
      employeeId: empCq.id,
      botId: workBot.id,
      zaloUserId: empCq.zaloUserId!,
      now: clock.now().toISOString(),
    });

    const enqueueAndDrain = async (messageId: string, userId: string, text: string) => {
      await container.repositories.zaloInbox.enqueue({
        botId: workBot.id,
        source: 'POLLING',
        eventName: 'message.text.received',
        sourceMessageId: messageId,
        zaloChatId: 'grp-work-1',
        zaloUserId: userId,
        payload: makeGroupMsg(messageId, userId, 'grp-work-1', text),
        maxAttempts: 5,
        nowIso: clock.now().toISOString(),
      });
      await container.integrations.zaloWorker.drainAvailable();
    };

    // 1. At 15:50 VN, Tổ Máy submits BOTH Báo cáo ngày 10/12 and Kế hoạch ngày 11/12 (on time)
    await enqueueAndDrain(
      'msg-may-bc-1',
      empMay.zaloUserId!,
      'baocaongay Tổ Máy 10/12/26:\n- Cắt green 18 hố, 100%',
    );
    await enqueueAndDrain(
      'msg-may-kh-1',
      empMay.zaloUserId!,
      'kehoachngay Tổ Máy 11/12/26:\nLưu Văn Công: Kiểm tra máy cắt',
    );

    // Replies for Tổ Máy on-time submissions must succeed and NOT mention late
    expect(sentMessages[0]!.text).toContain('Đã ghi nhận Báo cáo ngày');
    expect(sentMessages[0]!.text).not.toContain('Nộp muộn');
    expect(sentMessages[1]!.text).toContain('Đã ghi nhận Kế hoạch ngày');
    expect(sentMessages[1]!.text).not.toContain('Nộp muộn');

    // 2. At 15:59:50 VN -> before 16:00 deadline -> scheduler does NOT alert
    currentNow = new Date('2026-12-10T08:59:50.000Z');
    const beforeCheck = await container.integrations.workReportDeadlineScheduler.checkAndSendAlert();
    expect(beforeCheck.triggered).toBe(false);
    expect(beforeCheck.skippedReason).toBe('BEFORE_DEADLINE');
    expect(sentMessages).toHaveLength(2);

    // 3. At 16:00:02 VN -> scheduler alerts incomplete teams to WORK_REPORT group ONLY
    currentNow = new Date('2026-12-10T09:00:02.000Z');
    await container.integrations.workReportDeadlineScheduler.tick();
    expect(sentMessages).toHaveLength(3);
    const alertMsg = sentMessages[2]!;
    expect(alertMsg.chatId).toBe('grp-work-1');
    expect(alertMsg.text).toContain('CẢNH BÁO ĐẾN HẠN NỘP BÁO CÁO & KẾ HOẠCH (16:00 - 10/12/2026)');
    expect(alertMsg.text).not.toContain('Tổ Máy:');
    expect(alertMsg.text).toContain('Tổ Cảnh quan');
    expect(alertMsg.text).toContain('Chưa nộp Báo cáo ngày');
    expect(alertMsg.text).toContain('Chưa nộp Kế hoạch ngày 11/12');
    expect(sentMessages.some((m) => m.chatId === 'grp-leave-1')).toBe(false);

    // Next tick must NOT resend duplicate alert
    const secondTick = await container.integrations.workReportDeadlineScheduler.checkAndSendAlert();
    expect(secondTick.skippedReason).toBe('ALREADY_SENT');
    expect(sentMessages).toHaveLength(3);

    // 4. At 16:05:17 VN -> Tổ Cảnh quan submits baocaongay (5 phút 17 giây late)
    currentNow = new Date('2026-12-10T09:05:17.000Z');
    await enqueueAndDrain(
      'msg-cq-bc-1',
      empCq.zaloUserId!,
      'baocaongay Tổ Cảnh quan 10/12/26:\n- Nhặt rác fairway, 100%',
    );
    expect(sentMessages[3]!.text).toContain('Nộp muộn 5 phút 17 giây');

    // 5. At 16:12:43 VN -> Tổ Cảnh quan submits kehoachngay (12 phút 43 giây late)
    currentNow = new Date('2026-12-10T09:12:43.000Z');
    await enqueueAndDrain(
      'msg-cq-kh-1',
      empCq.zaloUserId!,
      'kehoachngay Tổ Cảnh quan 11/12/26:\nNguyễn Văn Cảnh: Cào bunker',
    );
    expect(sentMessages[4]!.text).toContain('Nộp muộn 12 phút 43 giây');

    // 6. At 16:20:00 VN -> Tổ Máy (submitted on-time at 15:50) sends supplement baocaongaybs -> NOT marked late
    currentNow = new Date('2026-12-10T09:20:00.000Z');
    await enqueueAndDrain(
      'msg-may-bs-1',
      empMay.zaloUserId!,
      'baocaongaybs Tổ Máy 10/12/26:\n- Bổ sung kiểm tra xe chở cát, 100%',
    );
    expect(sentMessages[5]!.text).not.toContain('Nộp muộn');

    // 7. Admin API: verify teamStatuses & update deadline time to 16:30
    const server = await buildApp(container);
    app = server;

    const loginRes = await server.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'hcns_admin', password: 'StrongPassword123' },
    });
    expect(loginRes.statusCode).toBe(200);
    const cookieMap = Object.fromEntries(loginRes.cookies.map((c) => [c.name, c.value]));
    const sessionCookie = cookieMap[SESSION_COOKIE_NAME]!;
    const csrfToken = cookieMap['hrmb_csrf']!;

    const viewRes = await server.inject({
      method: 'GET',
      url: '/api/work-reports?date=2026-12-10',
      cookies: { [SESSION_COOKIE_NAME]: sessionCookie },
    });
    expect(viewRes.statusCode).toBe(200);
    const viewBody = viewRes.json().data;
    const mayStatus = viewBody.teamStatuses.find((t: { teamKey: string }) => t.teamKey === 'TO_MAY');
    const cqStatus = viewBody.teamStatuses.find(
      (t: { teamKey: string }) => t.teamKey === 'TO_CANH_QUAN',
    );
    expect(mayStatus.isComplete).toBe(true);
    expect(mayStatus.reportLateSeconds).toBe(0);
    expect(mayStatus.planLateSeconds).toBe(0);
    expect(cqStatus.isComplete).toBe(true);
    expect(cqStatus.reportLateSeconds).toBe(317);
    expect(cqStatus.planLateSeconds).toBe(763);

    // Invalid time rejected
    const badPut = await server.inject({
      method: 'PUT',
      url: '/api/work-reports/deadline-settings',
      cookies: { [SESSION_COOKIE_NAME]: sessionCookie, hrmb_csrf: csrfToken },
      headers: { [CSRF_HEADER_NAME]: csrfToken },
      payload: { enabled: true, deadlineTime: '25:99' },
    });
    expect(badPut.statusCode).toBe(400);

    // Valid update to 16:30
    const goodPut = await server.inject({
      method: 'PUT',
      url: '/api/work-reports/deadline-settings',
      cookies: { [SESSION_COOKIE_NAME]: sessionCookie, hrmb_csrf: csrfToken },
      headers: { [CSRF_HEADER_NAME]: csrfToken },
      payload: { enabled: true, deadlineTime: '16:30' },
    });
    expect(goodPut.statusCode).toBe(200);
    expect(goodPut.json().data).toEqual({ enabled: true, deadlineTime: '16:30' });

    const getSettingsRes = await server.inject({
      method: 'GET',
      url: '/api/work-reports/deadline-settings',
      cookies: { [SESSION_COOKIE_NAME]: sessionCookie },
    });
    expect(getSettingsRes.statusCode).toBe(200);
    expect(getSettingsRes.json().data).toEqual({ enabled: true, deadlineTime: '16:30' });
  });

  it('includes BOTH groups in deadline alerts and retries on subsequent ticks if Zalo send fails', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'hrmb-deadline-both-'));
    tempDirs.push(tmpRoot);

    const currentNow = new Date('2026-12-10T09:05:00.000Z'); // 16:05:00 VN
    const clock = { now: () => new Date(currentNow.getTime()) };
    let shouldFailSend = true;
    const sentMessages: Array<{ chatId: string; text: string }> = [];

    const mockZaloClient: ZaloClientPort = {
      getMe: vi.fn(async () => ({
        id: 'bot-both',
        account_name: 'bot.both',
        account_type: 'BASIC',
        can_join_groups: true,
      })),
      getUpdates: vi.fn(async () => null),
      sendMessage: vi.fn(async (params) => {
        if (shouldFailSend) {
          throw new Error('Zalo temporary timeout');
        }
        sentMessages.push({ chatId: params.chat_id, text: params.text });
        return { message_id: `sent-${sentMessages.length}`, date: Date.now() };
      }),
      setWebhook: vi.fn(async () => true),
      deleteWebhook: vi.fn(async () => ({ url: '', updated_at: Date.now() })),
    };

    const config = loadConfig({
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      DATABASE_PATH: ':memory:',
      ZALO_MODE: 'polling',
      ZALO_BOT_TOKEN: '123456:mock-token',
      WORK_REPORT_STORAGE_DIR: path.join(tmpRoot, 'work-reports'),
      WORK_SCHEDULE_STORAGE_DIR: path.join(tmpRoot, 'schedules'),
      TIMESHEET_STORAGE_DIR: path.join(tmpRoot, 'timesheets'),
      BACKUP_STORAGE_DIR: path.join(tmpRoot, 'backups'),
      BACKUP_ENABLED: 'false',
    });

    const db = openDatabase(':memory:');
    runMigrations(db);
    dbClose = () => db.close();

    const container = createContainer(db, config, clock, {
      zaloClient: mockZaloClient,
      zaloClientFactory: () => mockZaloClient,
    });
    const admin = await container.services.auth.initializeAdmin({
      username: 'hcns_admin',
      password: 'StrongPassword123',
      fullName: 'Admin',
    });
    const adminActor = { actorType: 'ADMIN' as const, adminId: admin.id, ipAddress: '127.0.0.1' };
    const bot = await container.services.zaloBots.create(
      {
        code: 'both-bot',
        name: 'Bot Tổng Hợp',
        department: 'BD',
        mode: 'polling',
        botScope: 'BOTH',
        botToken: '123456:both-token',
        isActive: true,
      },
      adminActor,
    );
    container.integrations.zaloBotManager.syncLoadedBots();
    await container.services.zaloGroups.create(
      {
        zaloGroupId: 'grp-both-1',
        name: 'Nhóm Chung',
        botId: bot.id,
        groupType: 'BOTH',
        isActive: true,
      },
      adminActor,
    );

    // First tick fails to send -> must NOT lock the day
    const firstTry = await container.integrations.workReportDeadlineScheduler.checkAndSendAlert();
    expect(firstTry.triggered).toBe(false);
    expect(firstTry.sentGroupCount).toBe(0);
    expect(await container.repositories.workReports.findDeadlineAlert('2026-12-10', '16:00')).toBeNull();

    // Second tick recovers and sends to groupType='BOTH'
    shouldFailSend = false;
    const retryTry = await container.integrations.workReportDeadlineScheduler.checkAndSendAlert();
    expect(retryTry.triggered).toBe(true);
    expect(retryTry.sentGroupCount).toBe(1);
    expect(sentMessages).toHaveLength(1);
    expect(sentMessages[0]!.chatId).toBe('grp-both-1');
  });
});
