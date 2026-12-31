import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import type { HrmSyncClient } from '../src/integrations/hrm-sync/hrm-sync.client.js';
import { createTestContext, DEFAULT_TEST_NOW, type TestContext } from './helpers.js';

const SYNC_SECRET = 'test-shared-sync-secret-at-least-32-characters-long';

describe('Phase 2: Bidirectional HRM Sync (LOCKS, WORK_SCHEDULE, TIMESHEET)', () => {
  let ctx: TestContext | null = null;

  afterEach(() => {
    ctx?.cleanup();
    ctx = null;
  });

  it('rejects missing or invalid X-Sync-Secret with 401', async () => {
    ctx = await createTestContext({
      configOverrides: {
        hrmSync: {
          enabled: true,
          baseUrl: 'https://hrm-system-golf.vercel.app',
          secret: SYNC_SECRET,
          departmentCode: 'BD',
        },
      },
    });
    // Admin employee mutation MUST NOT enqueue outbox; clear setup EMPLOYEES event for emp 2056 first
    await ctx.container.db.execute("DELETE FROM sync_outbox_events WHERE topic = 'EMPLOYEES'");
    const app = await buildApp(ctx.container);
    try {
      const noHeader = await app.inject({
        method: 'POST',
        url: '/api/integrations/hrm/sync',
        payload: {
          events: [
            {
              eventId: 'hrm:evt-unauth',
              origin: 'HRM_SYSTEM',
              topic: 'LOCKS',
              occurredAt: DEFAULT_TEST_NOW,
              payload: {},
            },
          ],
        },
      });
      expect(noHeader.statusCode).toBe(401);

      const badHeader = await app.inject({
        method: 'POST',
        url: '/api/integrations/hrm/sync',
        headers: { 'x-sync-secret': 'wrong-secret' },
        payload: {
          events: [
            {
              eventId: 'hrm:evt-bad',
              origin: 'HRM_SYSTEM',
              topic: 'LOCKS',
              occurredAt: DEFAULT_TEST_NOW,
              payload: {},
            },
          ],
        },
      });
      expect(badHeader.statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });

  it('applies inbound LOCKS/WORK_SCHEDULE/TIMESHEET without sync loops and deduplicates retries', async () => {
    ctx = await createTestContext({
      configOverrides: {
        hrmSync: {
          enabled: true,
          baseUrl: 'https://hrm-system-golf.vercel.app',
          secret: SYNC_SECRET,
          departmentCode: 'BD',
        },
      },
    });
    const superAdmin = { ...ctx.adminActor, role: 'SUPER_ADMIN' as const };
    const emp = await ctx.container.services.employees.create(
      { employeeCode: '2056', fullName: 'Kim Việt Hùng', department: 'BD', position: 'Nhân viên' },
      superAdmin,
    );
    await ctx.container.services.employees.create(
      { employeeCode: 'Admin', fullName: 'Nguyễn Nhật Minh', department: 'BD', position: 'Admin' },
      superAdmin,
    );

    // Admin employee mutation MUST NOT enqueue outbox; clear setup EMPLOYEES event for emp 2056 first
    await ctx.container.db.execute("DELETE FROM sync_outbox_events WHERE topic = 'EMPLOYEES'");
    const app = await buildApp(ctx.container);
    try {
      // 1. Inbound WEEK lock from HRM (using weekStart='2026-12-28' which HRM calls 2027 W1 and ISO calls 2026-W53)
      const lockResp = await app.inject({
        method: 'POST',
        url: '/api/integrations/hrm/sync',
        headers: { 'x-sync-secret': SYNC_SECRET },
        payload: {
          events: [
            {
              eventId: 'hrm:lock-w1',
              origin: 'HRM_SYSTEM',
              topic: 'LOCKS',
              occurredAt: DEFAULT_TEST_NOW,
              payload: {
                lockType: 'WEEK',
                departmentCode: 'BP.Bảo dưỡng',
                weekStart: '2026-12-28',
                status: 'LOCKED',
                reason: 'Khóa từ HRM',
                updatedAt: DEFAULT_TEST_NOW,
              },
            },
          ],
        },
      });
      expect(lockResp.statusCode).toBe(200);
      expect(lockResp.json().data.results[0].status).toBe('APPLIED');

      // Duplicate delivery returns duplicate: true
      const dupResp = await app.inject({
        method: 'POST',
        url: '/api/integrations/hrm/sync',
        headers: { 'x-sync-secret': SYNC_SECRET },
        payload: {
          events: [
            {
              eventId: 'hrm:lock-w1',
              origin: 'HRM_SYSTEM',
              topic: 'LOCKS',
              occurredAt: DEFAULT_TEST_NOW,
              payload: {
                lockType: 'WEEK',
                departmentCode: 'BP.Bảo dưỡng',
                weekStart: '2026-12-28',
                status: 'LOCKED',
                updatedAt: DEFAULT_TEST_NOW,
              },
            },
          ],
        },
      });
      expect(dupResp.statusCode).toBe(200);
      expect(dupResp.json().duplicate).toBe(true);

      // No sync loop: applying inbound lock MUST NOT enqueue outbound outbox event!
      const statsAfterInbound = await ctx.container.repositories.sync.getOutboxStats();
      expect(statsAfterInbound.PENDING).toBe(0);

      // 2. Inbound schedule edit into locked week is rejected with 423 LOCKED
      const blockedResp = await app.inject({
        method: 'POST',
        url: '/api/integrations/hrm/sync',
        headers: { 'x-sync-secret': SYNC_SECRET },
        payload: {
          events: [
            {
              eventId: 'hrm:sched-locked',
              origin: 'HRM_SYSTEM',
              topic: 'WORK_SCHEDULE',
              occurredAt: DEFAULT_TEST_NOW,
              payload: {
                items: [
                  {
                    employeeCode: '2056',
                    workDate: '2026-12-29',
                    shiftCode: 'HC',
                    updatedAt: DEFAULT_TEST_NOW,
                  },
                ],
              },
            },
          ],
        },
      });
      expect(blockedResp.statusCode).toBe(423);
      expect(blockedResp.json().data.results[0].status).toBe('LOCKED');

      // 3. Unlock week from HRM, then apply schedule + timesheet edits (including Admin skip)
      await app.inject({
        method: 'POST',
        url: '/api/integrations/hrm/sync',
        headers: { 'x-sync-secret': SYNC_SECRET },
        payload: {
          events: [
            {
              eventId: 'hrm:unlock-w1',
              origin: 'HRM_SYSTEM',
              topic: 'LOCKS',
              occurredAt: DEFAULT_TEST_NOW,
              payload: {
                lockType: 'WEEK',
                departmentCode: 'BP.Bảo dưỡng',
                weekStart: '2026-12-28',
                status: 'UNLOCKED',
                updatedAt: DEFAULT_TEST_NOW,
              },
            },
          ],
        },
      });

      const applyResp = await app.inject({
        method: 'POST',
        url: '/api/integrations/hrm/sync',
        headers: { 'x-sync-secret': SYNC_SECRET },
        payload: {
          events: [
            {
              eventId: 'hrm:sched-open',
              origin: 'HRM_SYSTEM',
              topic: 'WORK_SCHEDULE',
              occurredAt: DEFAULT_TEST_NOW,
              payload: {
                items: [
                  { employeeCode: '2056', workDate: '2026-12-29', shiftCode: 'HC', updatedAt: DEFAULT_TEST_NOW },
                  { employeeCode: 'Admin', workDate: '2026-12-29', shiftCode: 'HC', updatedAt: DEFAULT_TEST_NOW },
                ],
              },
            },
            {
              eventId: 'hrm:ts-open',
              origin: 'HRM_SYSTEM',
              topic: 'TIMESHEET',
              occurredAt: DEFAULT_TEST_NOW,
              payload: {
                items: [
                  { employeeCode: '2056', workDate: '2026-12-29', symbol: '+', updatedAt: DEFAULT_TEST_NOW },
                ],
              },
            },
          ],
        },
      });
      expect(applyResp.statusCode).toBe(200);
      const results = applyResp.json().data.results;
      expect(results[0].appliedCount).toBe(1); // Admin skipped!
      expect(results[1].status).toBe('APPLIED');
      expect(results[1].appliedCount).toBe(1);

      const wsOverrides = await ctx.container.repositories.workSchedules.listCellOverridesForRange(
        'BD',
        '2026-12-29',
        '2026-12-29',
      );
      expect(wsOverrides).toHaveLength(1);
      expect(wsOverrides[0]!.employeeId).toBe(emp.id);
      expect(wsOverrides[0]!.shiftCode).toBe('HC');

      // Still zero outbound events!
      expect((await ctx.container.repositories.sync.getOutboxStats()).PENDING).toBe(0);
    } finally {
      await app.close();
    }
  });

  it('enqueues outbound events on local mutations (skipping Admin) and flushes via client', async () => {
    const pushBatch = vi.fn(async (events: Array<{ eventId: string }>) => ({
      ok: true,
      status: 200,
      results: events.map((e) => ({ eventId: e.eventId, status: 'APPLIED' })),
    }));
    ctx = await createTestContext({
      configOverrides: {
        hrmSync: {
          enabled: true,
          baseUrl: 'https://hrm-system-golf.vercel.app',
          secret: SYNC_SECRET,
          departmentCode: 'BD',
        },
      },
    });
    const fakeClient = { pushBatch, fetchSnapshot: vi.fn() } as unknown as HrmSyncClient;
    // Rewire client via container sync service test using direct enqueue/flush
    const superAdmin = { ...ctx.adminActor, role: 'SUPER_ADMIN' as const };
    const emp = await ctx.container.services.employees.create(
      { employeeCode: '2057', fullName: 'Lương Thị Nga', department: 'BD', position: 'Nhân viên' },
      superAdmin,
    );
    const adminEmp = await ctx.container.services.employees.create(
      { employeeCode: 'Admin', fullName: 'Nguyễn Nhật Minh', department: 'BD', position: 'Admin' },
      superAdmin,
    );
    // Clear the setup EMPLOYEES event for regular employee 2057 so we strictly assert Admin is ignored
    await new Promise((r) => setTimeout(r, 20));
    await ctx.container.db.execute("DELETE FROM sync_outbox_events WHERE topic = 'EMPLOYEES'");

    await ctx.container.services.workSchedules.setCellOverride(
      { department: 'BD', employeeId: adminEmp.id, workDate: '2026-11-25', shiftCode: 'HC' },
      superAdmin,
    );
    // Admin employee mutation MUST NOT enqueue outbox
    expect((await ctx.container.repositories.sync.getOutboxStats()).PENDING).toBe(0);

    await ctx.container.services.workSchedules.setCellOverride(
      { department: 'BD', employeeId: emp.id, workDate: '2026-11-25', shiftCode: 'NT' },
      superAdmin,
    );
    expect((await ctx.container.repositories.sync.getOutboxStats()).PENDING).toBe(1);

    await ctx.container.services.timesheets.setCellOverride(
      { department: 'BD', employeeId: emp.id, workDate: '2026-11-25', overrideValue: 'P' },
      superAdmin,
    );
    expect((await ctx.container.repositories.sync.getOutboxStats()).PENDING).toBe(2);

    // Replace client on a fresh service instance sharing syncRepo to verify flush
    const flushRes = await new (ctx.container.integrations.hrmSync.constructor as any)(
      ctx.container.repositories.sync,
      ctx.container.repositories.employees,
      ctx.container.services.hrmLocks,
      ctx.container.services.workSchedules,
      ctx.container.services.timesheets,
      ctx.container.services.realtime,
      ctx.container.clock,
      { enabled: true, baseUrl: 'https://hrm-system-golf.vercel.app', secret: SYNC_SECRET, departmentCode: 'BD' },
      fakeClient,
    ).flushOutbox(10);

    expect(pushBatch).toHaveBeenCalledTimes(1);
    expect(flushRes.sent).toBe(2);
    expect((await ctx.container.repositories.sync.getOutboxStats()).SENT).toBe(2);
  });
});
