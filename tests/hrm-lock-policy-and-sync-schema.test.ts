import { afterEach, describe, expect, it } from 'vitest';
import {
  resolveOvertimePeriodKeyForDate,
  resolveTimesheetPeriodKeyForDate,
  resolveWeekLock,
} from '../src/domain/hrm-lock-policy.js';
import { ForbiddenError, LockedError } from '../src/shared/errors.js';
import { DEFAULT_TEST_NOW, createTestContext, type TestContext } from './helpers.js';

describe('Phase 1: HRM Lock Policy, Sync Schema & Hard 423 Guards', () => {
  let ctx: TestContext | null = null;

  afterEach(() => {
    ctx?.cleanup();
    ctx = null;
  });

  describe('resolveWeekLock (HRM_System parity)', () => {
    const todayIso = '2026-11-18'; // Wednesday of 2026-W47 (Nov 16..22)

    it('resolves OPEN for current/future weeks without record', () => {
      const r = resolveWeekLock({
        weekKey: '2026-W47',
        todayIso,
        actor: { actorType: 'ADMIN', role: 'DEPARTMENT_MANAGER' },
      });
      expect(r.lockMode).toBe('OPEN');
      expect(r.isPast).toBe(false);
      expect(r.isHardLocked).toBe(false);
      expect(r.canEdit).toBe(true);
    });

    it('resolves AUTO_PAST for past weeks and blocks DEPARTMENT_MANAGER and BOT', () => {
      const mgr = resolveWeekLock({
        weekKey: '2026-W46',
        todayIso,
        actor: { actorType: 'ADMIN', role: 'DEPARTMENT_MANAGER' },
      });
      expect(mgr.lockMode).toBe('AUTO_PAST');
      expect(mgr.isPast).toBe(true);
      expect(mgr.isLockedForManager).toBe(true);
      expect(mgr.isHardLocked).toBe(false);
      expect(mgr.canEdit).toBe(false);

      const bot = resolveWeekLock({
        weekKey: '2026-W46',
        todayIso,
        actor: { actorType: 'BOT' },
      });
      expect(bot.canEdit).toBe(false);

      const superAdmin = resolveWeekLock({
        weekKey: '2026-W46',
        todayIso,
        actor: { actorType: 'ADMIN', role: 'SUPER_ADMIN' },
      });
      expect(superAdmin.canEdit).toBe(true);
    });

    it('resolves MANUAL_LOCKED and hard-blocks even SUPER_ADMIN until unlocked', () => {
      const r = resolveWeekLock({
        weekKey: '2026-W48',
        todayIso,
        actor: { actorType: 'ADMIN', role: 'SUPER_ADMIN' },
        lockRecord: { status: 'LOCKED', reason: 'Chốt lương tháng 11' },
      });
      expect(r.lockMode).toBe('MANUAL_LOCKED');
      expect(r.isHardLocked).toBe(true);
      expect(r.canEdit).toBe(false);
      expect(r.lockReason).toBe('Chốt lương tháng 11');
    });

    it('resolves MANUAL_UNLOCKED for past week explicitly unlocked by admin', () => {
      const r = resolveWeekLock({
        weekKey: '2026-W46',
        todayIso,
        actor: { actorType: 'ADMIN', role: 'DEPARTMENT_MANAGER' },
        lockRecord: { status: 'UNLOCKED', reason: 'Mở bổ sung' },
      });
      expect(r.lockMode).toBe('MANUAL_UNLOCKED');
      expect(r.isLockedForManager).toBe(false);
      expect(r.canEdit).toBe(true);
    });

    it('computes payroll timesheet period key (21 -> 20) and overtime month key', () => {
      expect(resolveTimesheetPeriodKeyForDate('2026-11-20')).toBe('2026-11');
      expect(resolveTimesheetPeriodKeyForDate('2026-11-21')).toBe('2026-12');
      expect(resolveTimesheetPeriodKeyForDate('2026-12-21')).toBe('2027-01');
      expect(resolveOvertimePeriodKeyForDate('2026-12-25')).toEqual({ year: 2026, month: 12 });
    });
  });

  describe('Migration 031, sync_inbox_events & sync_outbox_events', () => {
    it('supports idempotent inbox dedup and outbox lifecycle', async () => {
      ctx = await createTestContext();
      const { sync } = ctx.container.repositories;

      const first = await sync.tryRecordInboxEvent({
        eventId: 'evt-001',
        origin: 'HRM_SYSTEM',
        topic: 'LOCKS',
        receivedAt: DEFAULT_TEST_NOW,
      });
      const dup = await sync.tryRecordInboxEvent({
        eventId: 'evt-001',
        origin: 'HRM_SYSTEM',
        topic: 'LOCKS',
        receivedAt: DEFAULT_TEST_NOW,
      });
      expect(first).toBe(true);
      expect(dup).toBe(false);

      const outbox = await sync.enqueueOutboxEvent({
        topic: 'WORK_SCHEDULE',
        payload: { department: 'BD', weekKey: '2026-W47' },
        createdAt: DEFAULT_TEST_NOW,
      });
      expect(outbox.status).toBe('PENDING');

      const ready = await sync.listReadyOutboxEvents(DEFAULT_TEST_NOW);
      expect(ready.some((e) => e.id === outbox.id)).toBe(true);

      const claimed = await sync.markOutboxProcessing(outbox.id);
      expect(claimed).toBe(true);

      await sync.markOutboxFailed({
        id: outbox.id,
        lastError: 'timeout',
        nextRetryAt: '2026-11-18T02:01:00.000Z',
        deadLetter: false,
      });
      await sync.markOutboxSent(outbox.id, '2026-11-18T02:02:00.000Z');

      const stats = await sync.getOutboxStats();
      expect(stats.SENT).toBe(1);
      expect(stats.PENDING).toBe(0);
    });
  });

  describe('Hard 423 guards and role enforcement across services', () => {
    it('prevents DEPARTMENT_MANAGER from locking/unlocking and blocks mutations with 423', async () => {
      ctx = await createTestContext();
      const superAdminActor = { ...ctx.adminActor, role: 'SUPER_ADMIN' as const };
      const deptMgrActor = { ...ctx.adminActor, role: 'DEPARTMENT_MANAGER' as const };

      const emp = await ctx.container.services.employees.create(
        {
          employeeCode: 'BD001',
          fullName: 'Nguyễn Văn A',
          department: 'BD',
          position: 'Nhân viên',
        },
        superAdminActor,
      );

      // DEPARTMENT_MANAGER cannot toggle week lock, timesheet lock, or overtime lock
      await expect(
        ctx.container.services.workSchedules.setWeekLock(
          { department: 'BD', weekKey: '2026-W47', isLocked: true },
          deptMgrActor,
        ),
      ).rejects.toBeInstanceOf(ForbiddenError);

      await expect(
        ctx.container.services.timesheets.setPeriodLock(
          { department: 'BD', periodKey: '2026-11', isLocked: true },
          deptMgrActor,
        ),
      ).rejects.toBeInstanceOf(ForbiddenError);

      await expect(
        ctx.container.services.hrmLocks.setOvertimePeriodLock(
          { department: 'BD', year: 2026, month: 11, isLocked: true },
          deptMgrActor,
        ),
      ).rejects.toBeInstanceOf(ForbiddenError);

      // Past week (2026-W46) AUTO_PAST blocks DEPARTMENT_MANAGER on work schedule edit
      await expect(
        ctx.container.services.workSchedules.setCellOverride(
          { department: 'BD', employeeId: emp.id, workDate: '2026-11-12', shiftCode: 'HC' },
          deptMgrActor,
        ),
      ).rejects.toMatchObject({ statusCode: 423, code: 'WEEK_AUTO_LOCKED_PAST' });

      // Explicit week lock blocks leave creation (even via Zalo) and work schedule edits
      await ctx.container.services.workSchedules.setWeekLock(
        { department: 'BD', weekKey: '2026-W48', isLocked: true, reason: 'Khóa từ HRM' },
        superAdminActor,
      );

      await expect(
        ctx.container.services.workSchedules.setCellOverride(
          { department: 'BD', employeeId: emp.id, workDate: '2026-11-25', shiftCode: 'NT' },
          superAdminActor,
        ),
      ).rejects.toMatchObject({ statusCode: 423, code: 'WEEK_LOCKED' });

      await expect(
        ctx.container.services.leaveRequests.create(
          {
            employeeCode: 'BD001',
            leaveType: 'ANNUAL',
            session: 'FULL_DAY',
            startDate: '2026-11-25',
            endDate: '2026-11-25',
            reason: 'Việc riêng',
            source: 'ZALO',
          },
          { actorType: 'BOT', adminId: null, ipAddress: null },
        ),
      ).rejects.toMatchObject({ statusCode: 423, code: 'WEEK_LOCKED' });

      // Unlocking allows edits again
      await ctx.container.services.workSchedules.setWeekLock(
        { department: 'BD', weekKey: '2026-W48', isLocked: false },
        superAdminActor,
      );
      const created = await ctx.container.services.leaveRequests.create(
        {
          employeeCode: 'BD001',
          leaveType: 'ANNUAL',
          session: 'FULL_DAY',
          startDate: '2026-11-25',
          endDate: '2026-11-25',
          reason: 'Việc riêng',
          source: 'ZALO',
        },
        { actorType: 'BOT', adminId: null, ipAddress: null },
      );
      expect(created.outcome).toBe('PENDING_APPROVAL');

      // Locking timesheet period 2026-12 (covers 2026-11-21..2026-12-20) blocks approving/cancelling
      await ctx.container.services.timesheets.setPeriodLock(
        { department: 'BD', periodKey: '2026-12', isLocked: true, note: 'Chốt bảng công' },
        superAdminActor,
      );
      await expect(
        ctx.container.services.approvals.approve(created.request.id, superAdminActor),
      ).rejects.toMatchObject({ statusCode: 423, code: 'TIMESHEET_PERIOD_LOCKED' });
      await expect(
        ctx.container.services.leaveRequests.cancelByAdmin(
          created.request.id,
          'Test hủy',
          superAdminActor,
        ),
      ).rejects.toMatchObject({ statusCode: 423, code: 'TIMESHEET_PERIOD_LOCKED' });

      // Overtime period lock blocks recording OT with 423
      await ctx.container.services.hrmLocks.setOvertimePeriodLock(
        { department: 'BD', year: 2027, month: 1, isLocked: true, note: 'Chốt OT T1' },
        superAdminActor,
      );
      await expect(
        ctx.container.services.overtime.recordBatch(
          {
            employeeCodes: ['BD001'],
            workDate: '2027-01-05',
            startTime: '17:00',
            endTime: '19:00',
            workDescription: 'Sửa máy cắt cỏ',
            source: 'ADMIN',
          },
          superAdminActor,
        ),
      ).rejects.toBeInstanceOf(LockedError);
    });
  });
});
