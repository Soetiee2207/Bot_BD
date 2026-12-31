import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { createTestContext, DEFAULT_TEST_NOW, type TestContext } from './helpers.js';

const SYNC_SECRET = 'phase4-leave-sync-secret-at-least-32-chars-long!!';

describe('Phase 4: Bidirectional LEAVE_REQUEST & LEAVE_CONFIG Sync', () => {
  let ctx: TestContext | null = null;

  afterEach(() => {
    ctx?.cleanup();
    ctx = null;
  });

  it('syncs inbound LEAVE_REQUEST approve/cancel/delete with exact annual leave balance and LEAVE_CONFIG', async () => {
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
      {
        employeeCode: '2056',
        fullName: 'Kim Việt Hùng',
        department: 'BD',
        position: 'Nhân viên',
      },
      superAdmin,
    );
    await ctx.container.services.balances.createYear(
      emp.id,
      { year: 2027, annualLimitDays: 12, monthlyLimitDays: 1, openingBalanceDays: 12 },
      superAdmin,
    );

    const app = await buildApp(ctx.container);
    try {
      const send = (eventId: string, topic: string, items: unknown[]) =>
        app.inject({
          method: 'POST',
          url: '/api/integrations/hrm/sync',
          headers: { 'x-sync-secret': SYNC_SECRET },
          payload: {
            events: [
              {
                eventId,
                origin: 'HRM_SYSTEM',
                topic,
                occurredAt: DEFAULT_TEST_NOW,
                payload: { items },
              },
            ],
          },
        });

      // 1. Create APPROVED annual leave from HRM (1 full day = 2 units)
      const lrRes = await send('hrm:lr-1', 'LEAVE_REQUEST', [
        {
          externalSyncId: 'hrm-lr:uuid-1',
          employeeCode: '2056',
          workDate: '2027-02-03',
          requestedShiftCode: 'NP',
          reason: 'Nghỉ phép việc nhà',
          status: 'APPROVED',
          updatedAt: DEFAULT_TEST_NOW,
        },
      ]);
      expect(lrRes.statusCode).toBe(200);
      expect(lrRes.json().data.results[0].appliedCount).toBe(1);

      const balAfterApprove = await ctx.container.services.balances.getSummary(emp.id, 2027);
      expect(balAfterApprove?.remainingAnnualUnits).toBe(22);

      // 2. Cancel same leave from HRM -> refunds +2 units back to 24
      const cancelRes = await send('hrm:lr-cancel', 'LEAVE_REQUEST', [
        {
          externalSyncId: 'hrm-lr:uuid-1',
          employeeCode: '2056',
          workDate: '2027-02-03',
          requestedShiftCode: 'NP',
          reason: 'Nghỉ phép việc nhà',
          status: 'CANCELLED',
          reviewNote: 'NV hủy trên HRM',
          updatedAt: DEFAULT_TEST_NOW,
        },
      ]);
      expect(cancelRes.statusCode).toBe(200);
      const balAfterCancel = await ctx.container.services.balances.getSummary(emp.id, 2027);
      expect(balAfterCancel?.remainingAnnualUnits).toBe(24);

      // 3. Sync LEAVE_CONFIG from HRM
      const cfgRes = await send('hrm:cfg-1', 'LEAVE_CONFIG', [
        {
          employeeCode: '2056',
          year: 2027,
          contractDate: '2020-05-01',
          annualEntitlementDays: 14,
          seniorityDaysOverride: 1,
          carryOverDays: 2,
          carryOverExpiryDate: '2027-03-31',
          notes: 'Cấu hình phép 2027',
          updatedAt: DEFAULT_TEST_NOW,
        },
      ]);
      expect(cfgRes.statusCode).toBe(200);
      expect(cfgRes.json().data.results[0].appliedCount).toBe(1);

      const ledgerRow = await ctx.container.repositories.employees.findById(emp.id);
      expect(ledgerRow).not.toBeNull();
      const cfgRows = await ctx.container.db.query<{
        annual_entitlement_days: number;
        carry_over_days: number;
        notes: string;
      }>(
        'SELECT annual_entitlement_days, carry_over_days, notes FROM leave_ledger_configs WHERE employee_id = ? AND year = 2027',
        [emp.id],
      );
      expect(cfgRows).toHaveLength(1);
      expect(Number(cfgRows[0]!.annual_entitlement_days)).toBe(14);
      expect(Number(cfgRows[0]!.carry_over_days)).toBe(2);
      expect(cfgRows[0]!.notes).toBe('Cấu hình phép 2027');

      // Zero outbound echo / sync loop (ignore setup EMPLOYEES event for emp 2056)!
      const nonEmpPending = (
        await ctx.container.db.queryOne<{ c: number }>(
          "SELECT COUNT(*) AS c FROM sync_outbox_events WHERE status = 'PENDING' AND topic <> 'EMPLOYEES'",
        )
      )?.c;
      expect(Number(nonEmpPending ?? 0)).toBe(0);

      // 4. Outbound check: creating a local leave request enqueues LEAVE_REQUEST event
      await ctx.container.services.leaveRequests.create(
        {
          employeeCode: '2056',
          leaveType: 'ANNUAL',
          session: 'FULL_DAY',
          startDate: '2027-02-10',
          endDate: '2027-02-11',
          reason: 'Đi công tác gia đình',
          source: 'ADMIN',
        },
        superAdmin,
      );
      const lrPending = (
        await ctx.container.db.queryOne<{ c: number }>(
          "SELECT COUNT(*) AS c FROM sync_outbox_events WHERE status = 'PENDING' AND topic = 'LEAVE_REQUEST'",
        )
      )?.c;
      expect(Number(lrPending ?? 0)).toBe(1);
    } finally {
      await app.close();
    }
  });
});
