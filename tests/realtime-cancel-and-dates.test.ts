import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { inAsyncTransaction } from '../src/database/async-db.js';
import type { Employee, LeaveRequest } from '../src/domain/entities.js';
import { AUDIT_ACTIONS } from '../src/services/audit.service.js';
import { topicsForAuditAction } from '../src/services/realtime.service.js';
import {
  formatApprovalDecisionMessage,
  formatLeaveCreatedReply,
  formatZaloAmendReply,
  formatZaloAnnualExhaustedReject,
  formatZaloCancelReply,
} from '../src/integrations/zalo/zalo.formatter.js';
import { createTestContext, type TestContext } from './helpers.js';

describe('Full DD/MM/YYYY Zalo replies, cancel re-request, override sync, and realtime version bus', () => {
  let ctx: TestContext | null = null;

  afterEach(async () => {
    await ctx?.container.services.workSchedules.flushPendingSyncs();
    ctx?.cleanup();
    ctx = null;
  });

  it('formats all Zalo leave replies with full DD/MM/YYYY dates', () => {
    const emp: Employee = {
      id: 'emp-1',
      employeeCode: 'BD001',
      fullName: 'Nguyễn Minh',
      phone: null,
      department: 'BD',
      position: 'Kỹ thuật',
      teamName: 'Tổ Máy',
      zaloUserId: null,
      canRegisterZalo: false,
      isActive: true,
      createdAt: '2026-11-01T00:00:00.000Z',
      updatedAt: '2026-11-01T00:00:00.000Z',
    };
    const baseReq: LeaveRequest = {
      id: 'req-1',
      employeeId: emp.id,
      zaloGroupId: null,
      zaloBotId: null,
      source: 'ZALO',
      sourceMessageId: 'm1',
      rawMessage: null,
      leaveType: 'ANNUAL',
      session: 'FULL_DAY',
      startDate: '2026-12-28',
      endDate: '2026-12-30',
      dayCount: 3,
      durationUnits: 6,
      compHours: null,
      weekKey: null,
      reason: 'Việc gia đình',
      status: 'PENDING',
      decidedBy: null,
      decidedAt: null,
      rejectionReason: null,
      createdAt: '2026-12-26T00:00:00.000Z',
      updatedAt: '2026-12-26T00:00:00.000Z',
    };

    const createdText = formatLeaveCreatedReply(emp, {
      request: baseReq,
      outcome: 'PENDING_APPROVAL',
    });
    expect(createdText).toContain('28/12/2026 - 30/12/2026');

    const rejectedWeeklyText = formatLeaveCreatedReply(
      emp,
      {
        request: {
          ...baseReq,
          leaveType: 'WEEKLY',
          startDate: '2026-12-28',
          endDate: '2026-12-28',
          dayCount: 1,
          durationUnits: 2,
          weekKey: '2026-W53',
          status: 'REJECTED',
          rejectionReason: 'Hết hạn mức nghỉ tuần',
        },
        outcome: 'WEEKLY_AUTO_REJECTED',
      },
      { annualRemainingUnits: 0 },
    );
    expect(rejectedWeeklyText).toContain('28/12/2026');
    expect(rejectedWeeklyText).toContain('xnol Nguyễn Minh 28/12/2026');

    const amendText = formatZaloAmendReply(emp, {
      previous: baseReq,
      updated: {
        ...baseReq,
        startDate: '2027-01-02',
        endDate: '2027-01-03',
        dayCount: 2,
        durationUnits: 4,
      },
    });
    expect(amendText).toContain('28/12/2026 - 30/12/2026');
    expect(amendText).toContain('02/01/2027 - 03/01/2027');

    const exhaustedText = formatZaloAnnualExhaustedReject(emp, {
      startDate: '2027-01-05',
      endDate: '2027-01-05',
      session: 'FULL_DAY',
      availableUnits: 0,
      requestedUnits: 2,
      weeklyExhausted: true,
    });
    expect(exhaustedText).toContain('05/01/2027');

    const cancelText = formatZaloCancelReply(emp, {
      previous: { ...baseReq, status: 'APPROVED' },
      cancelled: { ...baseReq, status: 'CANCELLED' },
    });
    expect(cancelText).toContain('28/12/2026 - 30/12/2026');

    const decisionText = formatApprovalDecisionMessage(emp, {
      ...baseReq,
      status: 'APPROVED',
    });
    expect(decisionText).toContain('28/12/2026 - 30/12/2026');
  });

  it('clears manual schedule overrides on approve and allows re-requesting after cancel', async () => {
    ctx = await createTestContext();
    const { employees, leaveRequests, approvals, workSchedules } = ctx.container.services;
    const emp = await employees.create(
      {
        employeeCode: 'BD101',
        fullName: 'Trần Văn A',
        department: 'BD',
        position: 'Kỹ thuật',
      },
      ctx.adminActor,
    );

    // Seed an older manual cell override (like imported W53 Excel)
    await ctx.container.repositories.workSchedules.upsertCellOverride({
      id: 'ov-1',
      department: 'BD',
      employeeId: emp.id,
      workDate: '2026-11-20',
      shiftCode: 'HC',
      cellNote: null,
      updatedBy: ctx.adminActor.adminId,
      createdAt: '2026-11-10T00:00:00.000Z',
      updatedAt: '2026-11-10T00:00:00.000Z',
    });

    // Create & approve ANNUAL leave on 2026-11-20
    const created = await leaveRequests.create(
      {
        employeeCode: emp.employeeCode,
        leaveType: 'ANNUAL',
        session: 'FULL_DAY',
        startDate: '2026-11-20',
        endDate: '2026-11-20',
        reason: 'Việc gia đình',
        source: 'ZALO',
        sourceMessageId: 'msg-leave-1',
      },
      { actorType: 'BOT', adminId: null, ipAddress: null },
    );
    const approved = await approvals.approve(created.request.id, ctx.adminActor);
    expect(approved.request.status).toBe('APPROVED');

    // Override on 2026-11-20 must be cleared so approved leave is visible on Web/Excel
    const overridesAfterApprove = await ctx.container.repositories.workSchedules.listCellOverridesForRange(
      'BD',
      '2026-11-20',
      '2026-11-20',
    );
    expect(overridesAfterApprove).toHaveLength(0);

    // Cancel via Zalo self-cancel
    const cancelled = await leaveRequests.cancelRequest(
      {
        employeeCode: emp.employeeCode,
        leaveType: 'ANNUAL',
        startDate: '2026-11-20',
        endDate: '2026-11-20',
        session: null,
      },
      { actorType: 'BOT', adminId: null, ipAddress: null },
    );
    expect(cancelled.cancelled.status).toBe('CANCELLED');
    expect(cancelled.cancelled.decidedBy).toBe(ctx.adminActor.adminId);

    // Cancelled leave must NOT appear in APPROVED list, and MUST appear in CANCELLED list
    const approvedList = await leaveRequests.list({ status: 'APPROVED', page: 1, limit: 20 });
    expect(approvedList.items.find((r) => r.id === created.request.id)).toBeUndefined();
    const cancelledList = await leaveRequests.list({ status: 'CANCELLED', page: 1, limit: 20 });
    expect(cancelledList.items.find((r) => r.id === created.request.id)).toBeDefined();

    // Re-requesting the exact same date must succeed (no LEAVE_OVERLAP)
    const recreated = await leaveRequests.create(
      {
        employeeCode: emp.employeeCode,
        leaveType: 'ANNUAL',
        session: 'FULL_DAY',
        startDate: '2026-11-20',
        endDate: '2026-11-20',
        reason: 'Xin nghỉ lại',
        source: 'ZALO',
        sourceMessageId: 'msg-leave-2',
      },
      { actorType: 'BOT', adminId: null, ipAddress: null },
    );
    expect(recreated.request.status).toBe('PENDING');
    await workSchedules.flushPendingSyncs();
  });

  it('exposes authenticated /api/realtime/version and increments topic versions on mutations', async () => {
    ctx = await createTestContext();
    const app = await buildApp(ctx.container);

    const unauth = await app.inject({ method: 'GET', url: '/api/realtime/version' });
    expect(unauth.statusCode).toBe(401);

    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: ctx.adminCredentials,
    });
    expect(loginRes.statusCode).toBe(200);
    const cookieHeader = loginRes.cookies.map((c) => `${c.name}=${c.value}`).join('; ');

    const beforeRes = await app.inject({
      method: 'GET',
      url: '/api/realtime/version',
      headers: { cookie: cookieHeader },
    });
    expect(beforeRes.statusCode).toBe(200);
    expect(beforeRes.headers['cache-control']).toContain('no-store');
    const before = beforeRes.json().data.versions;

    await ctx.container.services.employees.create(
      {
        employeeCode: 'BD202',
        fullName: 'Lê Thị B',
        department: 'BD',
      },
      ctx.adminActor,
    );

    const afterEmpRes = await app.inject({
      method: 'GET',
      url: '/api/realtime/version',
      headers: { cookie: cookieHeader },
    });
    const afterEmp = afterEmpRes.json().data.versions;
    expect(afterEmp.employees).toBeGreaterThan(before.employees);
    expect(afterEmp.work_schedules).toBeGreaterThan(before.work_schedules);

    await ctx.container.services.leaveRequests.create(
      {
        employeeCode: 'BD202',
        leaveType: 'UNPAID',
        session: 'FULL_DAY',
        startDate: '2026-11-25',
        endDate: '2026-11-25',
        reason: 'Việc riêng',
        source: 'ZALO',
        sourceMessageId: 'msg-rt-1',
      },
      { actorType: 'BOT', adminId: null, ipAddress: null },
    );

    const afterLeaveRes = await app.inject({
      method: 'GET',
      url: '/api/realtime/version',
      headers: { cookie: cookieHeader },
    });
    const afterLeave = afterLeaveRes.json().data.versions;
    expect(afterLeave.leave_requests).toBeGreaterThan(afterEmp.leave_requests);
    expect(afterLeave.timesheets).toBeGreaterThan(afterEmp.timesheets);

    // Every /api/* GET response should include no-store Cache-Control to avoid proxy/browser stale reads
    const otListRes = await app.inject({
      method: 'GET',
      url: '/api/overtime?status=PENDING',
      headers: { cookie: cookieHeader },
    });
    expect(otListRes.statusCode).toBe(200);
    expect(otListRes.headers['cache-control']).toContain('no-store');

    const leaveListRes = await app.inject({
      method: 'GET',
      url: '/api/leave-requests?status=PENDING',
      headers: { cookie: cookieHeader },
    });
    expect(leaveListRes.statusCode).toBe(200);
    expect(leaveListRes.headers['cache-control']).toContain('no-store');

    await app.close();
  });

  it('defers RealtimeBus publish until after DB commit and skips publish on rollback', async () => {
    ctx = await createTestContext();
    const { db, services } = ctx.container;
    const before = services.realtime.getSnapshot().versions;

    const events: string[] = [];
    await inAsyncTransaction(db, async () => {
      db.afterCommit(() => events.push('committed'));
      await services.audit.record(
        ctx!.adminActor,
        AUDIT_ACTIONS.OVERTIME_APPROVED,
        { type: 'overtime_record', id: 'ot-commit-test' },
      );
      // Must NOT have published yet while inside transaction
      expect(services.realtime.getSnapshot().versions.overtime).toBe(before.overtime);
      expect(events).toEqual([]);
    });

    expect(events).toEqual(['committed']);
    expect(services.realtime.getSnapshot().versions.overtime).toBe(before.overtime + 1);
    expect(services.realtime.getSnapshot().versions.employees).toBe(before.employees + 1);

    const afterCommit = services.realtime.getSnapshot().versions;

    // Rolled-back top-level transaction must NOT fire afterCommit or publish
    await expect(
      inAsyncTransaction(db, async () => {
        db.afterCommit(() => events.push('rolled-back'));
        await services.audit.record(
          ctx!.adminActor,
          AUDIT_ACTIONS.OVERTIME_APPROVED,
          { type: 'overtime_record', id: 'ot-rollback-test' },
        );
        throw new Error('force rollback');
      }),
    ).rejects.toThrow('force rollback');

    expect(events).toEqual(['committed']);
    expect(services.realtime.getSnapshot().versions.overtime).toBe(afterCommit.overtime);

    // Rolled-back inner savepoint must drop only its own afterCommit callbacks
    await inAsyncTransaction(db, async () => {
      db.afterCommit(() => events.push('outer-committed'));
      await expect(
        inAsyncTransaction(db, async () => {
          db.afterCommit(() => events.push('inner-rolled-back'));
          throw new Error('inner rollback');
        }),
      ).rejects.toThrow('inner rollback');
    });
    expect(events).toEqual(['committed', 'outer-committed']);
  });

  it('maps audit actions to expected realtime topics', () => {
    expect(topicsForAuditAction(AUDIT_ACTIONS.OVERTIME_APPROVED)).toEqual(
      expect.arrayContaining(['overtime', 'work_schedules', 'timesheets', 'employees']),
    );
    expect(topicsForAuditAction(AUDIT_ACTIONS.LEAVE_REQUEST_APPROVED)).toEqual(
      expect.arrayContaining(['leave_requests', 'work_schedules', 'timesheets', 'leave_ledger', 'work_reports', 'employees']),
    );
    expect(topicsForAuditAction(AUDIT_ACTIONS.ADMIN_USER_CREATED)).toEqual(['admin_users']);
    expect(topicsForAuditAction(AUDIT_ACTIONS.BACKUP_COMPLETED)).toEqual(['reports']);
    expect(topicsForAuditAction(AUDIT_ACTIONS.WEEKLY_REPORT_GENERATED)).toEqual(
      expect.arrayContaining(['work_reports', 'leave_requests', 'reports']),
    );
  });
});
