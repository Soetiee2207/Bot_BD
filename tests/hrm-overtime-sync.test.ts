import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { createTestContext, DEFAULT_TEST_NOW, type TestContext } from './helpers.js';

const SYNC_SECRET = 'phase3-overtime-sync-secret-at-least-32-chars-long';

describe('Phase 3: Bidirectional OVERTIME, COMP_OFF_DEDUCT & CARRYOVER Sync', () => {
  let ctx: TestContext | null = null;

  afterEach(() => {
    ctx?.cleanup();
    ctx = null;
  });

  it('syncs inbound OVERTIME_RECORD create/update/approve/reject/delete with exact comp-hour balance', async () => {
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
    const app = await buildApp(ctx.container);
    try {
      const send = (eventId: string, items: unknown[]) =>
        app.inject({
          method: 'POST',
          url: '/api/integrations/hrm/sync',
          headers: { 'x-sync-secret': SYNC_SECRET },
          payload: {
            events: [
              {
                eventId,
                origin: 'HRM_SYSTEM',
                topic: 'OVERTIME',
                occurredAt: DEFAULT_TEST_NOW,
                payload: { items },
              },
            ],
          },
        });

      // 1. Carryover = +5h
      const coRes = await send('hrm:co-1', [
        {
          kind: 'CARRYOVER',
          employeeCode: '2056',
          year: 2027,
          carryOverHours: 5,
          note: 'Tồn đầu năm 2027',
          updatedAt: DEFAULT_TEST_NOW,
        },
      ]);
      expect(coRes.statusCode).toBe(200);
      expect((await ctx.container.services.overtime.getBalance(emp.id)).availableHours).toBe(5);

      // Re-sending same carryover with new value = 8h adjusts ONLY delta +3h
      await send('hrm:co-2', [
        {
          kind: 'CARRYOVER',
          employeeCode: '2056',
          year: 2027,
          carryOverHours: 8,
          updatedAt: DEFAULT_TEST_NOW,
        },
      ]);
      expect((await ctx.container.services.overtime.getBalance(emp.id)).availableHours).toBe(8);

      // 2. Approved OT +3h -> total 11h
      await send('hrm:ot-1', [
        {
          kind: 'OVERTIME_RECORD',
          externalSyncId: 'hrm-ot:abc-1',
          employeeCode: '2056',
          workDate: '2027-02-03',
          startTime: '17:00',
          endTime: '20:00',
          hours: 3,
          workDescription: 'Tăng ca bảo dưỡng',
          status: 'APPROVED',
          updatedAt: DEFAULT_TEST_NOW,
        },
      ]);
      expect((await ctx.container.services.overtime.getBalance(emp.id)).availableHours).toBe(11);

      // 3. Update same OT from 3h -> 4.5h -> total 12.5h
      await send('hrm:ot-2', [
        {
          kind: 'OVERTIME_RECORD',
          externalSyncId: 'hrm-ot:abc-1',
          employeeCode: '2056',
          workDate: '2027-02-03',
          startTime: '17:00',
          endTime: '21:30',
          hours: 4.5,
          workDescription: 'Tăng ca bảo dưỡng (sửa giờ)',
          status: 'APPROVED',
          updatedAt: DEFAULT_TEST_NOW,
        },
      ]);
      expect((await ctx.container.services.overtime.getBalance(emp.id)).availableHours).toBe(12.5);

      // 4. Comp-off deduct -2h -> total 10.5h
      await send('hrm:ded-1', [
        {
          kind: 'COMP_OFF_DEDUCT',
          externalSyncId: 'hrm-ot:ded-1',
          employeeCode: '2056',
          workDate: '2027-02-04',
          hours: 2,
          reason: 'Nghỉ bù sớm',
          status: 'APPROVED',
          updatedAt: DEFAULT_TEST_NOW,
        },
      ]);
      expect((await ctx.container.services.overtime.getBalance(emp.id)).availableHours).toBe(10.5);

      // 5. Delete OT -> reverses +4.5h -> total 6h
      await send('hrm:ot-del', [
        {
          kind: 'OVERTIME_RECORD',
          externalSyncId: 'hrm-ot:abc-1',
          employeeCode: '2056',
          workDate: '2027-02-03',
          hours: 4.5,
          workDescription: 'Xóa',
          status: 'APPROVED',
          deleted: true,
          updatedAt: DEFAULT_TEST_NOW,
        },
      ]);
      expect((await ctx.container.services.overtime.getBalance(emp.id)).availableHours).toBe(6);

      // 6. Locked OT period rejects inbound OT with 423
      await ctx.container.services.hrmLocks.setOvertimePeriodLock(
        { department: 'BD', year: 2027, month: 3, isLocked: true, note: 'Chốt T3' },
        superAdmin,
        { fromExternalSync: true },
      );
      const lockedRes = await send('hrm:ot-locked', [
        {
          kind: 'OVERTIME_RECORD',
          externalSyncId: 'hrm-ot:locked-1',
          employeeCode: '2056',
          workDate: '2027-03-05',
          hours: 2,
          workDescription: 'Blocked',
          status: 'APPROVED',
          updatedAt: DEFAULT_TEST_NOW,
        },
      ]);
      expect(lockedRes.statusCode).toBe(423);

      // Zero outbound sync loop events (ignore setup EMPLOYEES event for emp 2056)!
      const nonEmpPending = (
        await ctx.container.db.queryOne<{ c: number }>(
          "SELECT COUNT(*) AS c FROM sync_outbox_events WHERE status = 'PENDING' AND topic <> 'EMPLOYEES'",
        )
      )?.c;
      expect(Number(nonEmpPending ?? 0)).toBe(0);
    } finally {
      await app.close();
    }
  });
});
