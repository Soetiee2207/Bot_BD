import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config/env.js';
import { createContainer } from '../src/container.js';
import { openDatabase } from '../src/database/connection.js';
import { unitsToDays } from '../src/domain/leave.js';
import { fixedClock } from '../src/shared/clock.js';
import { DEFAULT_TEST_NOW, createTestContext, type TestContext } from './helpers.js';

describe('Task 03 – Business Rules & Domain Services (Tests #1–#12)', () => {
  let ctx: TestContext | null = null;

  afterEach(() => {
    ctx?.cleanup();
    ctx = null;
  });

  it('1. Tạo nhân viên và khởi tạo quỹ phép (hỗ trợ đa năm & phép tồn cộng dồn)', async () => {
    ctx = await createTestContext();
    const { employees, balances } = ctx.container.services;

    const emp = await employees.create(
      {
        employeeCode: 'NV001',
        fullName: 'Nguyễn Thị Thu Huyền',
        phone: '0912345678',
        zaloUserId: 'zalo_u_001',
        leaveBalance: {
          year: 2026,
          annualLimitDays: 14,
          monthlyLimitDays: 1.5,
          openingBalanceDays: 10,
        },
      },
      ctx.adminActor,
    );

    expect(emp.employeeCode).toBe('NV001');
    const summary2026 = (await balances.getSummary(emp.id, 2026)!)!;
    expect(unitsToDays(summary2026.annualLimitUnits)).toBe(14);
    expect(unitsToDays(summary2026.monthlyLimitUnits)).toBe(1.5);
    expect(unitsToDays(summary2026.remainingAnnualUnits)).toBe(10);
    expect(unitsToDays(summary2026.usedAnnualUnits)).toBe(0);

    // Post carry-over from previous month/period
    const afterCarry = await balances.postManualTransaction(
      emp.id,
      2026,
      { type: 'CARRY_OVER', amountDays: 2.5, notes: 'Phép tồn cộng dồn tháng trước' },
      ctx.adminActor,
    );
    expect(unitsToDays(afterCarry.summary.carriedOverUnits)).toBe(2.5);
    expect(unitsToDays(afterCarry.summary.remainingAnnualUnits)).toBe(12.5);

    // Multi-year support on (employee_id, year)
    const summary2027 = await balances.createYear(
      emp.id,
      { year: 2027, annualLimitDays: 15, monthlyLimitDays: 1.5, openingBalanceDays: 15 },
      ctx.adminActor,
    );
    expect(summary2027.year).toBe(2027);
    expect(unitsToDays(summary2027.remainingAnnualUnits)).toBe(15);
    expect(await balances.listSummaries(emp.id)).toHaveLength(2);
  });

  it('2. Nghỉ tuần hợp lệ được tự động APPROVED và không quy đổi thành ngày phép', async () => {
    ctx = await createTestContext();
    const { employees, balances, leaveRequests } = ctx.container.services;

    const emp = await employees.create(
      {
        employeeCode: 'NV002',
        fullName: 'Đào Thị Nụ',
        leaveBalance: { year: 2026, annualLimitDays: 12, monthlyLimitDays: 1, openingBalanceDays: 12 },
      },
      ctx.adminActor,
    );

    // 2026-11-20 is Friday of week 2026-W47 (test clock is 2026-11-18 Wednesday)
    const res = await leaveRequests.create(
      {
        employeeCode: 'NV002',
        leaveType: 'WEEKLY',
        session: 'MORNING',
        startDate: '2026-11-20',
      },
      ctx.adminActor,
    );

    expect(res.outcome).toBe('WEEKLY_AUTO_APPROVED');
    expect(res.request.status).toBe('APPROVED');
    expect(res.request.session).toBe('MORNING');
    expect(res.request.weekKey).toBe('2026-W47');
    expect(res.request.decidedAt).toBeTruthy();

    // Annual leave balance must remain untouched; weekly session count increments by 1
    const summary = (await balances.getSummary(emp.id, 2026))!;
    expect(unitsToDays(summary.remainingAnnualUnits)).toBe(12);
    expect(unitsToDays(summary.usedAnnualUnits)).toBe(0);
    expect(summary.usedWeeklySessions).toBe(1);
    expect(await balances.listTransactions(emp.id, 2026)).toHaveLength(1); // Only opening balance
  });

  it('3. Nghỉ tuần vượt giới hạn 1 buổi/tuần bị tự động REJECTED', async () => {
    ctx = await createTestContext();
    const { employees, leaveRequests } = ctx.container.services;

    await employees.create({ employeeCode: 'NV003', fullName: 'Hoàng Trung' }, ctx.adminActor);

    // Monday 2026-11-16..Sunday 2026-11-22 is ISO week 2026-W47.
    // First weekly leave on Thursday 2026-11-19 (future relative to 2026-11-18): APPROVED
    const first = await leaveRequests.create(
      {
        employeeCode: 'NV003',
        leaveType: 'WEEKLY',
        session: 'MORNING',
        startDate: '2026-11-19',
      },
      ctx.adminActor,
    );
    expect(first.outcome).toBe('WEEKLY_AUTO_APPROVED');
    expect(first.request.status).toBe('APPROVED');

    // Second half-day weekly leave in the same week (Saturday 2026-11-21 Afternoon): APPROVED (total 2 units = 1 day)
    const second = await leaveRequests.create(
      {
        employeeCode: 'NV003',
        leaveType: 'WEEKLY',
        session: 'AFTERNOON',
        startDate: '2026-11-21',
      },
      ctx.adminActor,
    );
    expect(second.outcome).toBe('WEEKLY_AUTO_APPROVED');
    expect(second.request.status).toBe('APPROVED');

    // Third weekly leave in the same week (Sunday 2026-11-22 Morning): REJECTED (exceeds 1 day = 2 units)
    const third = await leaveRequests.create(
      {
        employeeCode: 'NV003',
        leaveType: 'WEEKLY',
        session: 'MORNING',
        startDate: '2026-11-22',
      },
      ctx.adminActor,
    );
    expect(third.outcome).toBe('WEEKLY_AUTO_REJECTED');
    expect(third.request.status).toBe('REJECTED');
    expect(third.request.rejectionReason).toContain('từ 16/11 đến 22/11/2026');

    // Next week (Monday 2026-11-23 -> 2026-W48): APPROVED again
    const nextWeek = await leaveRequests.create(
      {
        employeeCode: 'NV003',
        leaveType: 'WEEKLY',
        session: 'AFTERNOON',
        startDate: '2026-11-23',
      },
      ctx.adminActor,
    );
    expect(nextWeek.outcome).toBe('WEEKLY_AUTO_APPROVED');
    expect(nextWeek.request.status).toBe('APPROVED');
    expect(nextWeek.request.weekKey).toBe('2026-W48');
  });

  it('4. Hai đơn nghỉ tuần gửi đồng thời không thể cùng được duyệt (serialised across connections & DB partial unique index)', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hrmb-concurrency-'));
    const dbPath = path.join(tmpDir, 'concurrent.db');
    ctx = await createTestContext({ dbPath });

    await ctx.container.services.employees.create(
      { employeeCode: 'NV004', fullName: 'Phạm Thị Thùy Ninh' },
      ctx.adminActor,
    );

    // Open a second independent SQLite connection to the same WAL database file
    const config2 = loadConfig({ NODE_ENV: 'test', LOG_LEVEL: 'silent', DATABASE_PATH: dbPath });
    const db2 = openDatabase(dbPath, { busyTimeoutMs: 5000 });
    const container2 = createContainer(db2, config2, fixedClock(DEFAULT_TEST_NOW));

    try {
      const [r1, r2] = await Promise.all([
        Promise.resolve().then(() =>
          ctx!.container.services.leaveRequests.create(
            {
              employeeCode: 'NV004',
              leaveType: 'WEEKLY',
              session: 'FULL_DAY',
              startDate: '2026-11-20',
            },
            ctx!.adminActor,
          ),
        ),
        Promise.resolve().then(() =>
          container2.services.leaveRequests.create(
            {
              employeeCode: 'NV004',
              leaveType: 'WEEKLY',
              session: 'FULL_DAY',
              startDate: '2026-11-21',
            },
            ctx!.adminActor,
          ),
        ),
      ]);

      const statuses = [r1.request.status, r2.request.status].sort();
      expect(statuses).toEqual(['APPROVED', 'REJECTED']);

      // Furthermore, verify the DB trigger directly blocks exceeding 2 units/week
      const emp = (await ctx.container.services.employees.findByCode('NV004'))!;
      expect(() =>
        ctx!.container.db.rawSqlite!
          .prepare(
            `INSERT INTO leave_requests (
               id, employee_id, zalo_group_id, source, source_message_id, raw_message, leave_type, session,
               start_date, end_date, day_count, duration_units, week_key, reason, status,
               decided_by, decided_at, rejection_reason, created_at, updated_at)
             VALUES (
               'force_dup', ?, NULL, 'ADMIN', NULL, NULL, 'WEEKLY', 'MORNING',
               '2026-11-22', '2026-11-22', 1, 1, '2026-W47', NULL, 'APPROVED',
               NULL, '2026-11-18T00:00:00Z', NULL, '2026-11-18T00:00:00Z', '2026-11-18T00:00:00Z')`,
          )
          .run(emp.id),
      ).toThrow(/WEEKLY_LIMIT_EXCEEDED/);
    } finally {
      db2.close();
      ctx.cleanup();
      ctx = null;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('5. Đơn nghỉ phép / không lương / nghỉ bù thiếu lý do bị validation từ chối', async () => {
    ctx = await createTestContext();
    const { employees, leaveRequests } = ctx.container.services;
    await employees.create({ employeeCode: 'NV005', fullName: 'Đỗ Văn Thắng' }, ctx.adminActor);

    for (const leaveType of ['ANNUAL', 'UNPAID', 'COMPENSATORY'] as const) {
      await expect(
        leaveRequests.create(
          {
            employeeCode: 'NV005',
            leaveType,
            session: 'FULL_DAY',
            startDate: '2026-11-25',
            reason: '   ',
          },
          ctx!.adminActor,
        ),
      ).rejects.toThrow(/Dữ liệu không hợp lệ/);
    }
  });

  it('6. Nghỉ phép nửa ngày (Sáng/Chiều) trừ đúng 0.5 ngày khi được duyệt', async () => {
    ctx = await createTestContext();
    const { employees, balances, leaveRequests, approvals } = ctx.container.services;

    const emp = await employees.create(
      {
        employeeCode: 'NV006',
        fullName: 'Nguyễn Nhật Minh',
        leaveBalance: { year: 2026, annualLimitDays: 12, monthlyLimitDays: 1, openingBalanceDays: 5 },
      },
      ctx.adminActor,
    );

    const created = await leaveRequests.create(
      {
        employeeCode: 'NV006',
        leaveType: 'ANNUAL',
        session: 'MORNING',
        startDate: '2026-11-25',
        reason: 'Khám sức khỏe buổi sáng',
      },
      ctx.adminActor,
    );
    expect(created.request.status).toBe('PENDING');
    expect(unitsToDays(created.request.durationUnits)).toBe(0.5);

    const approved = await approvals.approve(created.request.id, ctx.adminActor);
    expect(approved.request.status).toBe('APPROVED');
    expect(approved.transactions).toHaveLength(1);
    expect(unitsToDays(approved.transactions[0]!.amountUnits)).toBe(-0.5);
    expect(unitsToDays(approved.transactions[0]!.balanceAfterUnits)).toBe(4.5);

    const summary = (await balances.getSummary(emp.id, 2026))!;
    expect(unitsToDays(summary.usedAnnualUnits)).toBe(0.5);
    expect(unitsToDays(summary.remainingAnnualUnits)).toBe(4.5);
  });

  it('7. Đơn nghỉ nhiều ngày tính đúng thời lượng theo buổi đã chọn (Cả ngày vs Nửa ngày)', async () => {
    ctx = await createTestContext();
    const { employees, balances, leaveRequests, approvals } = ctx.container.services;

    const emp = await employees.create(
      {
        employeeCode: 'NV007',
        fullName: 'Lê Hoàng Nam',
        leaveBalance: { year: 2026, annualLimitDays: 12, monthlyLimitDays: 1, openingBalanceDays: 10 },
      },
      ctx.adminActor,
    );

    // 3 days FULL_DAY (2026-11-25 .. 2026-11-27) = 3.0 days
    const fullRange = await leaveRequests.create(
      {
        employeeCode: 'NV007',
        leaveType: 'ANNUAL',
        session: 'FULL_DAY',
        startDate: '2026-11-25',
        endDate: '2026-11-27',
        reason: 'Về quê việc gia đình',
      },
      ctx.adminActor,
    );
    expect(fullRange.request.dayCount).toBe(3);
    expect(unitsToDays(fullRange.request.durationUnits)).toBe(3);

    // 4 days AFTERNOON (2026-12-01 .. 2026-12-04) = 4 * 0.5 = 2.0 days
    const halfRange = await leaveRequests.create(
      {
        employeeCode: 'NV007',
        leaveType: 'ANNUAL',
        session: 'AFTERNOON',
        startDate: '2026-12-01',
        endDate: '2026-12-04',
        reason: 'Học bổ túc buổi chiều',
      },
      ctx.adminActor,
    );
    expect(halfRange.request.dayCount).toBe(4);
    expect(unitsToDays(halfRange.request.durationUnits)).toBe(2);

    await approvals.approve(fullRange.request.id, ctx.adminActor);
    await approvals.approve(halfRange.request.id, ctx.adminActor);

    const summary = (await balances.getSummary(emp.id, 2026))!;
    expect(unitsToDays(summary.usedAnnualUnits)).toBe(5);
    expect(unitsToDays(summary.remainingAnnualUnits)).toBe(5);
  });

  it('8. Đơn nghỉ phép PENDING không làm giảm số dư', async () => {
    ctx = await createTestContext();
    const { employees, balances, leaveRequests } = ctx.container.services;

    const emp = await employees.create(
      {
        employeeCode: 'NV008',
        fullName: 'Vũ Thị Mai',
        leaveBalance: { year: 2026, annualLimitDays: 12, monthlyLimitDays: 1, openingBalanceDays: 8 },
      },
      ctx.adminActor,
    );

    const pending = await leaveRequests.create(
      {
        employeeCode: 'NV008',
        leaveType: 'ANNUAL',
        session: 'FULL_DAY',
        startDate: '2026-11-26',
        endDate: '2026-11-27',
        reason: 'Đi công việc gia đình',
      },
      ctx.adminActor,
    );
    expect(pending.request.status).toBe('PENDING');

    const summary = (await balances.getSummary(emp.id, 2026))!;
    expect(unitsToDays(summary.remainingAnnualUnits)).toBe(8);
    expect(unitsToDays(summary.usedAnnualUnits)).toBe(0);
    expect(await balances.listTransactions(emp.id, 2026)).toHaveLength(1); // Only opening balance
  });

  it('9. Đơn nghỉ phép REJECTED không làm giảm số dư', async () => {
    ctx = await createTestContext();
    const { employees, balances, leaveRequests, approvals } = ctx.container.services;

    const emp = await employees.create(
      {
        employeeCode: 'NV009',
        fullName: 'Phan Văn Đức',
        leaveBalance: { year: 2026, annualLimitDays: 12, monthlyLimitDays: 1, openingBalanceDays: 8 },
      },
      ctx.adminActor,
    );

    const pending = await leaveRequests.create(
      {
        employeeCode: 'NV009',
        leaveType: 'ANNUAL',
        session: 'FULL_DAY',
        startDate: '2026-11-26',
        reason: 'Xin nghỉ phép cá nhân',
      },
      ctx.adminActor,
    );

    const rejected = await approvals.reject(
      pending.request.id,
      { rejectionReason: 'Phòng đang cao điểm chốt công tháng 11' },
      ctx.adminActor,
    );
    expect(rejected.status).toBe('REJECTED');
    expect(rejected.decidedBy).toBe(ctx.adminActor.adminId);
    expect(rejected.rejectionReason).toBe('Phòng đang cao điểm chốt công tháng 11');

    const summary = (await balances.getSummary(emp.id, 2026))!;
    expect(unitsToDays(summary.remainingAnnualUnits)).toBe(8);
    expect(unitsToDays(summary.usedAnnualUnits)).toBe(0);
  });

  it('10. Đơn nghỉ quá khứ được tạo ở trạng thái PENDING (vẫn phải chờ HCNS duyệt)', async () => {
    ctx = await createTestContext(); // Today in test clock is 2026-11-18
    const { employees, leaveRequests } = ctx.container.services;

    await employees.create(
      {
        employeeCode: 'NV010',
        fullName: 'Trịnh Công Sơn',
        leaveBalance: { year: 2026, annualLimitDays: 12, monthlyLimitDays: 1, openingBalanceDays: 12 },
      },
      ctx.adminActor,
    );

    // Past-dated annual leave (yesterday 2026-11-17)
    const pastAnnual = await leaveRequests.create(
      {
        employeeCode: 'NV010',
        leaveType: 'ANNUAL',
        session: 'FULL_DAY',
        startDate: '2026-11-17',
        reason: 'Sốt cao đột xuất hôm qua',
      },
      ctx.adminActor,
    );
    expect(pastAnnual.outcome).toBe('PENDING_APPROVAL');
    expect(pastAnnual.request.status).toBe('PENDING');

    // Past-dated weekly leave (Monday 2026-11-16) also waits for HCNS approval (rule #6)
    const pastWeekly = await leaveRequests.create(
      {
        employeeCode: 'NV010',
        leaveType: 'WEEKLY',
        session: 'MORNING',
        startDate: '2026-11-16',
      },
      ctx.adminActor,
    );
    expect(pastWeekly.outcome).toBe('PENDING_APPROVAL');
    expect(pastWeekly.request.status).toBe('PENDING');
  });

  it('11. Duyệt đơn không làm phát sinh giao dịch trừ phép trùng lặp và đảm bảo nguyên tử khi thiếu số dư', async () => {
    ctx = await createTestContext();
    const { employees, balances, leaveRequests, approvals } = ctx.container.services;

    const emp = await employees.create(
      {
        employeeCode: 'NV011',
        fullName: 'Bùi Thị Lan',
        leaveBalance: { year: 2026, annualLimitDays: 12, monthlyLimitDays: 1, openingBalanceDays: 2 },
      },
      ctx.adminActor,
    );

    const req1 = await leaveRequests.create(
      {
        employeeCode: 'NV011',
        leaveType: 'ANNUAL',
        session: 'FULL_DAY',
        startDate: '2026-11-24',
        reason: 'Việc riêng 1 ngày',
      },
      ctx.adminActor,
    );

    await approvals.approve(req1.request.id, ctx.adminActor);

    // Attempting to approve a second time fails and does NOT create a duplicate transaction
    await expect(approvals.approve(req1.request.id, ctx!.adminActor)).rejects.toThrow(
      /không thể xử lý lại/i,
    );
    const txsForReq1 = await ctx.container.repositories.balances.listTransactionsForRequest(
      req1.request.id,
    );
    expect(txsForReq1).toHaveLength(1);

    // Direct DB attempt to insert a second DEDUCT_ANNUAL for the same (leave_request_id, year) is blocked by unique index
    expect(() =>
      ctx!.container.db.rawSqlite!
        .prepare(
          `INSERT INTO leave_transactions
             (id, employee_id, year, leave_request_id, transaction_type, amount_units, balance_after_units, notes, created_by, created_at)
           VALUES ('dup_deduct', ?, 2026, ?, 'DEDUCT_ANNUAL', -2, 0, 'dup', ?, '2026-11-18T00:00:00Z')`,
        )
        .run(emp.id, req1.request.id, ctx!.adminActor.adminId),
    ).toThrow(/UNIQUE constraint failed/);

    // Request exceeding remaining balance (remaining = 1.0 day, requesting = 2.0 days):
    // Approval must roll back completely so status stays PENDING and balance stays 1.0 day.
    const reqTooBig = await leaveRequests.create(
      {
        employeeCode: 'NV011',
        leaveType: 'ANNUAL',
        session: 'FULL_DAY',
        startDate: '2026-11-26',
        endDate: '2026-11-27',
        reason: 'Xin nghỉ 2 ngày',
      },
      ctx.adminActor,
    );

    await expect(approvals.approve(reqTooBig.request.id, ctx!.adminActor)).rejects.toThrow(
      /Số dư phép năm không đủ/,
    );
    expect((await leaveRequests.getById(reqTooBig.request.id))!.status).toBe('PENDING');
    expect(unitsToDays((await balances.getSummary(emp.id, 2026))!.remainingAnnualUnits)).toBe(1);
  });

  it('12. Không cho phép duyệt lại hoặc từ chối lại đơn đã xử lý (APPROVED / REJECTED)', async () => {
    ctx = await createTestContext();
    const { employees, leaveRequests, approvals } = ctx.container.services;

    await employees.create(
      {
        employeeCode: 'NV012',
        fullName: 'Đặng Quốc Khánh',
        leaveBalance: { year: 2026, annualLimitDays: 12, monthlyLimitDays: 1, openingBalanceDays: 12 },
      },
      ctx.adminActor,
    );

    const r1 = await leaveRequests.create(
      {
        employeeCode: 'NV012',
        leaveType: 'COMPENSATORY',
        session: 'FULL_DAY',
        startDate: '2026-11-25',
        reason: 'Nghỉ bù trực sự kiện chủ nhật',
      },
      ctx.adminActor,
    );

    await approvals.approve(r1.request.id, ctx.adminActor);
    await expect(approvals.approve(r1.request.id, ctx!.adminActor)).rejects.toThrow(/không thể xử lý lại/);
    await expect(
      approvals.reject(r1.request.id, { rejectionReason: 'Đổi ý' }, ctx!.adminActor),
    ).rejects.toThrow(/không thể xử lý lại/);

    // DB trigger also prevents any direct SQL from reverting an APPROVED/REJECTED status
    expect(() =>
      ctx!.container.db.rawSqlite!
        .prepare("UPDATE leave_requests SET status = 'PENDING' WHERE id = ?")
        .run(r1.request.id),
    ).toThrow(/LEAVE_REQUEST_ALREADY_DECIDED/);
  });

  it('13b. Kiểm tra nhân viên không hoạt động, đơn trùng lịch theo buổi, chống trùng message_id và đơn vắt qua 2 năm', async () => {
    ctx = await createTestContext();
    const { employees, balances, leaveRequests, approvals } = ctx.container.services;

    const inactive = await employees.create(
      { employeeCode: 'NV_INACTIVE', fullName: 'Nhân viên nghỉ việc', isActive: false },
      ctx.adminActor,
    );
    expect(inactive.isActive).toBe(false);
    await expect(
      leaveRequests.create(
        {
          employeeCode: 'NV_INACTIVE',
          leaveType: 'WEEKLY',
          session: 'MORNING',
          startDate: '2026-11-20',
        },
        ctx!.adminActor,
      ),
    ).rejects.toThrow(/không hoạt động/);

    const emp = await employees.create(
      {
        employeeCode: 'NV013',
        fullName: 'Trương Văn Hùng',
        leaveBalance: { year: 2026, annualLimitDays: 12, monthlyLimitDays: 1, openingBalanceDays: 5 },
      },
      ctx.adminActor,
    );
    await balances.createYear(
      emp.id,
      { year: 2027, annualLimitDays: 15, monthlyLimitDays: 2, openingBalanceDays: 5 },
      ctx.adminActor,
    );

    // Morning request on 2026-11-25
    const morning = await leaveRequests.create(
      {
        employeeCode: 'NV013',
        leaveType: 'ANNUAL',
        session: 'MORNING',
        startDate: '2026-11-25',
        reason: 'Việc buổi sáng',
        source: 'ZALO',
        sourceMessageId: 'zalo_msg_001',
      },
      ctx.adminActor,
    );
    expect(morning.outcome).toBe('PENDING_APPROVAL');

    // Duplicate message_id returns the existing request without creating a new row
    const retry = await leaveRequests.create(
      {
        employeeCode: 'NV013',
        leaveType: 'ANNUAL',
        session: 'MORNING',
        startDate: '2026-11-25',
        reason: 'Việc buổi sáng',
        source: 'ZALO',
        sourceMessageId: 'zalo_msg_001',
      },
      ctx.adminActor,
    );
    expect(retry.outcome).toBe('DUPLICATE_MESSAGE');
    expect(retry.request.id).toBe(morning.request.id);

    // Same day AFTERNOON is allowed (different session)
    const afternoon = await leaveRequests.create(
      {
        employeeCode: 'NV013',
        leaveType: 'UNPAID',
        session: 'AFTERNOON',
        startDate: '2026-11-25',
        reason: 'Việc buổi chiều',
      },
      ctx.adminActor,
    );
    expect(afternoon.outcome).toBe('PENDING_APPROVAL');

    // Same day FULL_DAY overlaps with both MORNING and AFTERNOON -> rejected with LEAVE_OVERLAP
    await expect(
      leaveRequests.create(
        {
          employeeCode: 'NV013',
          leaveType: 'ANNUAL',
          session: 'FULL_DAY',
          startDate: '2026-11-25',
          reason: 'Trùng cả ngày',
        },
        ctx!.adminActor,
      ),
    ).rejects.toThrow(/trùng lịch/);

    // Cross-year annual leave (2026-12-30 .. 2027-01-02 FULL_DAY = 2 days in 2026 + 2 days in 2027)
    const crossYear = await leaveRequests.create(
      {
        employeeCode: 'NV013',
        leaveType: 'ANNUAL',
        session: 'FULL_DAY',
        startDate: '2026-12-30',
        endDate: '2027-01-02',
        reason: 'Nghỉ Tết Dương lịch',
      },
      ctx.adminActor,
    );
    const approvedCross = await approvals.approve(crossYear.request.id, ctx.adminActor);
    expect(approvedCross.transactions).toHaveLength(2);
    expect(unitsToDays((await balances.getSummary(emp.id, 2026))!.remainingAnnualUnits)).toBe(3);
    expect(unitsToDays((await balances.getSummary(emp.id, 2027))!.remainingAnnualUnits)).toBe(3);
  });

  it('14. Hai request duyệt cùng một đơn đồng thời (multi-connection) chỉ trừ phép đúng 1 lần', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hrmb-approve-race-'));
    const dbPath = path.join(tmpDir, 'approve-race.db');
    ctx = await createTestContext({ dbPath });

    const emp = await ctx.container.services.employees.create(
      {
        employeeCode: 'NV014',
        fullName: 'Ngô Tất Tố',
        leaveBalance: { year: 2026, annualLimitDays: 12, monthlyLimitDays: 1, openingBalanceDays: 10 },
      },
      ctx.adminActor,
    );

    const pending = await ctx.container.services.leaveRequests.create(
      {
        employeeCode: 'NV014',
        leaveType: 'ANNUAL',
        session: 'FULL_DAY',
        startDate: '2026-11-25',
        endDate: '2026-11-26',
        reason: 'Nghỉ phép 2 ngày',
      },
      ctx.adminActor,
    );

    const config2 = loadConfig({ NODE_ENV: 'test', LOG_LEVEL: 'silent', DATABASE_PATH: dbPath });
    const db2 = openDatabase(dbPath, { busyTimeoutMs: 5000 });
    const container2 = createContainer(db2, config2, fixedClock(DEFAULT_TEST_NOW));

    try {
      const results = await Promise.allSettled([
        Promise.resolve().then(() =>
          ctx!.container.services.approvals.approve(pending.request.id, ctx!.adminActor),
        ),
        Promise.resolve().then(() =>
          container2.services.approvals.approve(pending.request.id, ctx!.adminActor),
        ),
      ]);

      const fulfilled = results.filter((r) => r.status === 'fulfilled');
      const rejected = results.filter((r) => r.status === 'rejected');
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);

      // Balance must be deducted ONCE (10 - 2 = 8 days), and only 1 DEDUCT_ANNUAL transaction exists
      const summary = (await ctx.container.services.balances.getSummary(emp.id, 2026)!)!;
      expect(unitsToDays(summary.usedAnnualUnits)).toBe(2);
      expect(unitsToDays(summary.remainingAnnualUnits)).toBe(8);
      const deductTxs = await ctx.container.repositories.balances.listTransactionsForRequest(
        pending.request.id,
      );
      expect(deductTxs).toHaveLength(1);
    } finally {
      db2.close();
      ctx.cleanup();
      ctx = null;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('15. Transaction rollback toàn phần khi đơn nghỉ phép vắt qua năm mới bị thiếu số dư ở năm thứ hai', async () => {
    ctx = await createTestContext();
    const { employees, balances, leaveRequests, approvals } = ctx.container.services;

    // 2026 has 5 days (enough for 2 days Dec 30–31), but 2027 only has 1 day (insufficient for 2 days Jan 1–2)
    const emp = await employees.create(
      {
        employeeCode: 'NV015',
        fullName: 'Vũ Trọng Phụng',
        leaveBalance: { year: 2026, annualLimitDays: 12, monthlyLimitDays: 1, openingBalanceDays: 5 },
      },
      ctx.adminActor,
    );
    await balances.createYear(
      emp.id,
      { year: 2027, annualLimitDays: 12, monthlyLimitDays: 1, openingBalanceDays: 1 },
      ctx.adminActor,
    );

    const crossYear = await leaveRequests.create(
      {
        employeeCode: 'NV015',
        leaveType: 'ANNUAL',
        session: 'FULL_DAY',
        startDate: '2026-12-30',
        endDate: '2027-01-02',
        reason: 'Nghỉ vắt qua 2 năm nhưng năm 2027 thiếu phép',
      },
      ctx.adminActor,
    );

    await expect(approvals.approve(crossYear.request.id, ctx!.adminActor)).rejects.toThrow(
      /Số dư phép năm không đủ/,
    );

    // Atomicity check: 2026 deduction MUST be rolled back, request stays PENDING
    expect((await leaveRequests.getById(crossYear.request.id))!.status).toBe('PENDING');
    expect(unitsToDays((await balances.getSummary(emp.id, 2026))!.remainingAnnualUnits)).toBe(5);
    expect(unitsToDays((await balances.getSummary(emp.id, 2026))!.usedAnnualUnits)).toBe(0);
    expect(unitsToDays((await balances.getSummary(emp.id, 2027))!.remainingAnnualUnits)).toBe(1);
    expect(await ctx.container.repositories.balances.listTransactionsForRequest(crossYear.request.id)).toHaveLength(0);
  });

  it('16. WEEKLY quá khứ chuyển PENDING và khi HCNS duyệt vẫn kiểm tra nghiêm ngặt hạn mức 1 buổi/tuần', async () => {
    ctx = await createTestContext(); // Today is Wednesday 2026-11-18 (week 2026-W47: Mon 16/11 .. Sun 22/11)
    const { employees, leaveRequests, approvals } = ctx.container.services;

    await employees.create({ employeeCode: 'NV016', fullName: 'Nam Cao' }, ctx.adminActor);

    // 1. Submit two past-dated WEEKLY requests in week 2026-W47 (Monday 16/11 & Tuesday 17/11)
    const pastMon = await leaveRequests.create(
      {
        employeeCode: 'NV016',
        leaveType: 'WEEKLY',
        session: 'FULL_DAY',
        startDate: '2026-11-16',
      },
      ctx.adminActor,
    );
    const pastTue = await leaveRequests.create(
      {
        employeeCode: 'NV016',
        leaveType: 'WEEKLY',
        session: 'AFTERNOON',
        startDate: '2026-11-17',
      },
      ctx.adminActor,
    );
    expect(pastMon.request.status).toBe('PENDING');
    expect(pastTue.request.status).toBe('PENDING');

    // 2. HCNS approves Monday's full-day weekly leave -> succeeds (uses 2/2 units in 2026-W47)
    const approvedMon = await approvals.approve(pastMon.request.id, ctx.adminActor);
    expect(approvedMon.request.status).toBe('APPROVED');

    // 3. HCNS tries to approve Tuesday's weekly leave in the same week -> rejected with WEEKLY_LIMIT_EXCEEDED
    await expect(approvals.approve(pastTue.request.id, ctx!.adminActor)).rejects.toThrow(
      /đã sử dụng hết hạn mức nghỉ tuần/i,
    );
    // Request remains PENDING so HCNS can reject it with an explanation
    expect((await leaveRequests.getById(pastTue.request.id))!.status).toBe('PENDING');
  });

  it('17. Tự động khởi tạo quỹ phép mặc định (15 ngày/năm, 2 ngày/tháng, cộng dồn tháng sau) và trường phòng ban', async () => {
    ctx = await createTestContext({ clock: fixedClock('2026-02-05T02:00:00.000Z') });
    const { employees, balances, leaveRequests, approvals } = ctx.container.services;

    // Create employee without explicit leaveBalance -> auto-creates 15d/yr, 2d/mo, 15 opening
    const emp = await employees.create(
      { employeeCode: 'NV017', fullName: 'Lê Thị Phép Mới', department: 'HCNS' },
      ctx.adminActor,
    );
    expect(emp.department).toBe('HCNS');

    const summary = (await balances.getSummary(emp.id, 2026))!;
    expect(summary).not.toBeNull();
    expect(summary.annualLimitUnits).toBe(30); // 15 days
    expect(summary.monthlyLimitUnits).toBe(4); // 2 days/month
    expect(summary.remainingAnnualUnits).toBe(30);

    // Month 1 (Jan 2026): max 2 days (4 units). 3 days in Jan fails!
    const jan3Days = await leaveRequests.create(
      {
        employeeCode: 'NV017',
        leaveType: 'ANNUAL',
        session: 'FULL_DAY',
        startDate: '2026-01-10',
        endDate: '2026-01-12',
        reason: 'Test vượt hạn mức tháng 1',
      },
      ctx.adminActor,
    );
    await expect(approvals.approve(jan3Days.request.id, ctx!.adminActor)).rejects.toThrow(
      /Số dư phép năm không đủ/,
    );

    // Month 2 (Feb 2026): 0 used in Jan -> carried over 2 days + Feb 2 days = 4 days available!
    const feb4Days = await leaveRequests.create(
      {
        employeeCode: 'NV017',
        leaveType: 'ANNUAL',
        session: 'FULL_DAY',
        startDate: '2026-02-10',
        endDate: '2026-02-13',
        reason: 'Cộng dồn tháng 1 + tháng 2',
      },
      ctx.adminActor,
    );
    const approvedFeb = await approvals.approve(feb4Days.request.id, ctx.adminActor);
    expect(approvedFeb.request.status).toBe('APPROVED');
    expect((await balances.getSummary(emp.id, 2026))!.remainingAnnualUnits).toBe(22); // 15 - 4 = 11 days (22 units)
  });
});
