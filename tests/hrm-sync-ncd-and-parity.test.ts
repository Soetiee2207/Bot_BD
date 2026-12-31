import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../src/config/env.js';
import { createContainer } from '../src/container.js';
import { openDatabase } from '../src/database/connection.js';
import { runMigrations } from '../src/database/migrations/index.js';
import { calculateEmployeeLeaveLedger } from '../src/domain/leave-ledger.js';
import {
  deriveTimesheetCellFromEvaluation,
  evaluateShift,
} from '../src/domain/shift-formula.js';
import {
  computeTimesheetCell,
  evaluateManualTimesheetSymbol,
} from '../src/domain/timesheet.js';
import {
  areEquivalentShiftCodes,
  normalizeShiftCodeForHrm,
  normalizeTimesheetSymbolForHrm,
} from '../src/integrations/hrm-sync/hrm-sync.service.js';
import type { HrmSyncClient } from '../src/integrations/hrm-sync/hrm-sync.client.js';
import {
  mapBotLeaveToHrmShiftCode,
  mapHrmShiftCodeToBotLeaveType,
} from '../src/integrations/hrm-sync/hrm-sync.types.js';
import { fixedClock } from '../src/shared/clock.js';

describe('NCD, SHIFT_RULES, EMPLOYEES sync & full HRM parity', () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    while (cleanups.length > 0) cleanups.pop()!();
  });

  async function setup(mockClient?: Partial<HrmSyncClient>) {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hrmb-ncd-sync-'));
    const config = loadConfig({
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      DATABASE_PATH: ':memory:',
      ZALO_MODE: 'disabled',
      WORK_SCHEDULE_STORAGE_DIR: tmpDir,
      HRM_SYNC_ENABLED: 'true',
      HRM_SYNC_BASE_URL: 'https://hrm.example.com',
      HRM_SYNC_SECRET: 'test-secret-key-32-chars-minimum!!',
      HRM_SYNC_DEPARTMENT_CODE: 'BD',
    });
    const db = openDatabase(':memory:');
    runMigrations(db);
    cleanups.push(() => {
      db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    const client = {
      pushBatch: vi.fn(async () => ({ ok: true, status: 200, results: [] })),
      fetchSnapshot: vi.fn(),
      ...mockClient,
    } as unknown as HrmSyncClient;

    const container = createContainer(db, config, fixedClock('2026-12-31T04:00:00.000Z'), {
      hrmSyncClient: client,
    });
    const admin = await container.services.auth.initializeAdmin({
      username: 'admin',
      password: 'StrongPassword123',
      fullName: 'Admin BD',
    });
    const actor = {
      actorType: 'ADMIN' as const,
      adminId: admin.id,
      ipAddress: '127.0.0.1',
      role: 'SUPER_ADMIN' as const,
    };
    return { container, actor, client };
  }

  it('maps NCD safely to REGIME without deducting annual leave', () => {
    expect(mapHrmShiftCodeToBotLeaveType('NCD')).toEqual({
      leaveType: 'REGIME',
      session: 'FULL_DAY',
    });
    expect(mapHrmShiftCodeToBotLeaveType('1/2 NCD')).toEqual({
      leaveType: 'REGIME',
      session: 'MORNING',
    });
    expect(mapHrmShiftCodeToBotLeaveType('UNKNOWN_CUSTOM')).toEqual({
      leaveType: 'REGIME',
      session: 'FULL_DAY',
    });
    expect(mapBotLeaveToHrmShiftCode('REGIME', 'FULL_DAY')).toBe('NCD');
    expect(mapBotLeaveToHrmShiftCode('REGIME', 'MORNING')).toBe('1/2 NCD');
  });

  it('evaluates NCD, BL, 1/2BL, NBG, and normalizes OT/comp symbols consistently with HRM', () => {
    const ncdEv = evaluateShift({
      department: 'BD',
      rawShiftCode: 'NCD',
      rules: [
        {
          shiftCode: 'NCD',
          category: 'SICK_LEAVE',
          countsAsWork: false,
          workDaysWeight: 1.0,
          countsAsLunch: false,
          countsAsDinner: false,
          description: 'Nghỉ chế độ',
        },
      ],
    });
    expect(ncdEv.leaveLedgerBucket).toBeNull();
    expect(ncdEv.timesheetSymbol).toBe('NCD');
    expect(deriveTimesheetCellFromEvaluation(ncdEv, 0)).toMatchObject({
      symbol: 'NCD',
      workValue: 0,
      leaveValue: 1,
      holidayValue: 0,
    });

    const halfNcdEv = evaluateShift({
      department: 'BD',
      rawShiftCode: '1/2 NCD',
      rules: [
        {
          shiftCode: '1/2 NCD',
          category: 'SICK_LEAVE',
          countsAsWork: false,
          workDaysWeight: 1.0,
          countsAsLunch: false,
          countsAsDinner: false,
          description: 'Nửa ngày nghỉ chế độ',
        },
      ],
    });
    expect(deriveTimesheetCellFromEvaluation(halfNcdEv, 0)).toMatchObject({
      symbol: '1/2NCD',
      workValue: 0.5,
      leaveValue: 0.5,
      holidayValue: 0,
    });

    expect(evaluateManualTimesheetSymbol('BL')).toMatchObject({ holidayValue: 1, workValue: 0 });
    expect(evaluateManualTimesheetSymbol('1/2BL')).toMatchObject({ holidayValue: 0.5, workValue: 0.5 });
    expect(evaluateManualTimesheetSymbol('NBG')).toMatchObject({ symbol: 'NBG', workValue: 1 });
    expect(evaluateManualTimesheetSymbol('B')).toMatchObject({ symbol: 'NBG', workValue: 1 });
    expect(
      computeTimesheetCell({
        isPastOrToday: true,
        approvedLeaves: [{ leaveType: 'REGIME', session: 'FULL_DAY' }],
      }),
    ).toMatchObject({ symbol: 'NCD', sourceCode: 'NCD', workValue: 0, leaveValue: 1 });

    expect(normalizeTimesheetSymbolForHrm('+2')).toBe('+');
    expect(normalizeTimesheetSymbolForHrm('-4')).toBe('NBG');
    expect(normalizeTimesheetSymbolForHrm('-4 +2')).toBe('NBG');
    expect(normalizeTimesheetSymbolForHrm('1/2P +2')).toBe('1/2P');
    expect(normalizeTimesheetSymbolForHrm('P +2')).toBe('P');
    expect(normalizeTimesheetSymbolForHrm('O +1.5')).toBe('O');
    expect(normalizeTimesheetSymbolForHrm('CĐ')).toBe('NCD');
  });

  it('syncs SHIFT_RULES (including NCD) bidirectionally without sync loops', async () => {
    const { container, actor } = await setup();

    // Inbound from HRM adds NCD + meal config
    const results = await container.integrations.hrmSync.handleInboundEvents([
      {
        eventId: 'hrm:sr-1',
        origin: 'HRM_SYSTEM',
        topic: 'SHIFT_RULES',
        occurredAt: '2026-12-31T04:00:00.000Z',
        payload: {
          departmentCode: 'BP.Bảo dưỡng',
          mode: 'REPLACE_ALL',
          mealConfig: { extraLunchPerDay: 2, extraDinnerPerDay: 1 },
          rules: [
            {
              shiftCode: 'HC',
              category: 'WORK',
              countsAsWork: true,
              workDaysWeight: 1,
              countsAsLunch: true,
              countsAsDinner: false,
              description: 'Hành chính',
              sortOrder: 1,
            },
            {
              shiftCode: 'NCD',
              category: 'SICK_LEAVE',
              countsAsWork: false,
              workDaysWeight: 1,
              countsAsLunch: false,
              countsAsDinner: false,
              description: 'Nghỉ chế độ',
              sortOrder: 2,
            },
          ],
          updatedAt: '2026-12-31T04:00:00.000Z',
        },
      },
    ]);

    expect(results[0]).toMatchObject({ status: 'APPLIED', topic: 'SHIFT_RULES' });
    const bundle = await container.services.shiftRules.getBundle('BD');
    expect(bundle.config.extraLunchPerDay).toBe(2);
    expect(bundle.rules.find((r) => r.shiftCode === 'NCD')).toMatchObject({
      shiftCode: 'NCD',
      description: 'Nghỉ chế độ',
      workDaysWeight: 1,
    });
    // No outbound echo!
    expect((await container.repositories.sync.getOutboxStats()).PENDING).toBe(0);

    // Outbound from Bot queues SHIFT_RULES
    await container.services.shiftRules.createRule(
      {
        department: 'BD',
        shiftCode: 'G8',
        category: 'WORK',
        countsAsWork: true,
        workDaysWeight: 1,
        countsAsLunch: false,
        countsAsDinner: false,
        description: 'Ca gãy 8',
      },
      actor,
    );
    expect((await container.repositories.sync.getOutboxStats()).PENDING).toBe(1);
  });

  it('syncs EMPLOYEES preserving zaloUserId and supports NCD leave + NBG comp-hours sync', async () => {
    const { container, actor } = await setup();

    const emp = await container.services.employees.create(
      {
        employeeCode: 'BD01',
        fullName: 'Trần Văn Bảo',
        department: 'BD',
        zaloUserId: 'z-bd01',
        canRegisterZalo: true,
      },
      actor,
    );

    // Inbound employee rename & meal flag update preserves zaloUserId
    const empRes = await container.integrations.hrmSync.handleInboundEvents([
      {
        eventId: 'hrm:emp-1',
        origin: 'HRM_SYSTEM',
        topic: 'EMPLOYEES',
        occurredAt: '2026-12-31T04:01:00.000Z',
        payload: {
          items: [
            {
              employeeCode: 'BD001',
              previousEmployeeCode: 'BD01',
              fullName: 'Trần Văn Bảo',
              position: 'Tổ trưởng',
              includeInLunch: false,
              includeInDinner: false,
              isActive: true,
              updatedAt: '2026-12-31T04:01:00.000Z',
            },
          ],
        },
      },
    ]);
    expect(empRes[0]).toMatchObject({ status: 'APPLIED', appliedCount: 1 });
    const updatedEmp = await container.services.employees.getById(emp.id);
    expect(updatedEmp.employeeCode).toBe('BD001');
    expect(updatedEmp.zaloUserId).toBe('z-bd01');
    expect(updatedEmp.includeInLunch).toBe(false);

    // Credit 10h comp-off, then sync NBG 4h approved on 2027-01-05 -> deducts to 6h
    await container.repositories.overtime.insertTransaction({
      id: 'ot-seed-1',
      employeeId: emp.id,
      deltaHours: 10,
      reason: 'Seed OT',
      refOvertimeId: null,
      refLeaveRequestId: null,
      createdBy: actor.adminId,
      createdAt: '2026-12-31T00:00:00.000Z',
    });

    await container.integrations.hrmSync.handleInboundEvents([
      {
        eventId: 'hrm:lr-ncd-nbg',
        origin: 'HRM_SYSTEM',
        topic: 'LEAVE_REQUEST',
        occurredAt: '2026-12-31T04:02:00.000Z',
        payload: {
          items: [
            {
              externalSyncId: 'hrm-lr:ncd-1',
              employeeCode: 'BD001',
              workDate: '2027-01-04',
              requestedShiftCode: 'NCD',
              reason: 'Nghỉ chế độ cưới',
              status: 'APPROVED',
              updatedAt: '2026-12-31T04:02:00.000Z',
            },
            {
              externalSyncId: 'hrm-lr:nbg-1',
              employeeCode: 'BD001',
              workDate: '2027-01-05',
              requestedShiftCode: 'NBG',
              compOffHours: 4,
              reason: 'Nghỉ bù 4h',
              status: 'APPROVED',
              updatedAt: '2026-12-31T04:02:00.000Z',
            },
          ],
        },
      },
    ]);

    const annual2026 = await container.services.balances.getSummary(emp.id, 2026);
    expect(annual2026?.usedAnnualUnits).toBe(0); // NCD never deducts annual leave!
    const compAfterApprove = await container.repositories.overtime.getBalance(emp.id);
    expect(compAfterApprove.availableHours).toBe(6);

    // Same status update changing compOffHours 4h -> 6h adjusts delta accurately
    await container.integrations.hrmSync.handleInboundEvents([
      {
        eventId: 'hrm:lr-nbg-upd',
        origin: 'HRM_SYSTEM',
        topic: 'LEAVE_REQUEST',
        occurredAt: '2026-12-31T04:03:00.000Z',
        payload: {
          items: [
            {
              externalSyncId: 'hrm-lr:nbg-1',
              employeeCode: 'BD001',
              workDate: '2027-01-05',
              requestedShiftCode: 'NBG',
              compOffHours: 6,
              reason: 'Nghỉ bù 6h',
              status: 'APPROVED',
              updatedAt: '2026-12-31T04:03:00.000Z',
            },
          ],
        },
      },
    ]);
    expect((await container.repositories.overtime.getBalance(emp.id)).availableHours).toBe(4);
  });

  it('matches HRM leave-ledger carry-over expiry (31/03), deduction order, and pro-rating', () => {
    const calc = calculateEmployeeLeaveLedger(
      {
        year: 2027,
        contractDateYMD: '2020-01-01',
        annualEntitlement: 12,
        carryOverDays: 2,
        carryOverExpiryDateYMD: '2027-03-31',
      },
      [
        { workDate: '2027-02-10', shiftCode: 'NP' }, // uses 1 carry-over
        { workDate: '2027-04-05', shiftCode: 'NCD' }, // NCD excluded from TN & NO
      ],
    );
    expect(calc.seniorityDays).toBe(1);
    expect(calc.months[1]!.deductedCarryOver).toBe(1);
    expect(calc.months[2]!.expiredCarryOver).toBe(1); // remaining 1 expires after Mar 31
    expect(calc.ytdTotals.TN).toBe(1);
    expect(calc.ytdTotals.NO).toBe(0);

    const midYear = calculateEmployeeLeaveLedger(
      { year: 2027, contractDateYMD: '2027-05-10' },
      [],
    );
    expect(midYear.annualEntitlement).toBe(8); // 13 - 5 = 8
  });

  it('reconcileFromHrm pulls shiftRules and employees first and skips locked items individually', async () => {
    const { container } = await setup({
      fetchSnapshot: vi.fn(async () => ({
        departmentCode: 'BP.Bảo dưỡng',
        from: '2026-12-01',
        to: '2026-12-31',
        mealConfig: { extraLunchPerDay: 3, extraDinnerPerDay: 0, updatedAt: '2026-12-31T00:00:00.000Z' },
        shiftRules: [
          {
            shiftCode: 'NCD',
            category: 'SICK_LEAVE' as const,
            countsAsWork: false,
            workDaysWeight: 1,
            countsAsLunch: false,
            countsAsDinner: false,
            description: 'Nghỉ chế độ',
            sortOrder: 1,
          },
        ],
        employees: [
          {
            employeeCode: 'BD99',
            fullName: 'Nguyễn Mới',
            isActive: true,
            updatedAt: '2026-12-31T00:00:00.000Z',
          },
        ],
        weekLocks: [],
        timesheetLocks: [],
        overtimeLocks: [
          { year: 2026, month: 11, isLocked: true, note: 'Khóa T11', updatedAt: '2026-12-31T00:00:00.000Z' },
        ],
        schedules: [],
        timesheets: [],
        overtime: [
          {
            kind: 'OVERTIME_RECORD' as const,
            externalSyncId: 'ot-locked',
            employeeCode: 'BD99',
            workDate: '2026-11-15',
            hours: 2,
            workDescription: 'Bị khóa',
            status: 'APPROVED' as const,
            updatedAt: '2026-12-31T00:00:00.000Z',
          },
          {
            kind: 'OVERTIME_RECORD' as const,
            externalSyncId: 'ot-open',
            employeeCode: 'BD99',
            workDate: '2026-12-20',
            hours: 3,
            workDescription: 'Hợp lệ',
            status: 'APPROVED' as const,
            updatedAt: '2026-12-31T00:00:00.000Z',
          },
        ],
      })),
    });

    const summary = await container.integrations.hrmSync.reconcileFromHrm({
      from: '2026-12-01',
      to: '2026-12-31',
    });
    expect(summary.shiftRulesApplied).toBeGreaterThanOrEqual(2);
    expect(summary.employeesApplied).toBe(1);
    expect(summary.skippedLocked).toBe(1);
    expect(summary.overtimeApplied).toBe(1);
  });

  it('normalizes OL <-> NKL, L <-> NL, 1/2OL <-> 1/2 NKL, NB-8 <-> NBG bidirectionally', async () => {
    expect(normalizeShiftCodeForHrm('OL')).toBe('NKL');
    expect(normalizeShiftCodeForHrm('1/2OL')).toBe('1/2 NKL');
    expect(normalizeShiftCodeForHrm('L')).toBe('NL');
    expect(normalizeShiftCodeForHrm('1/2L')).toBe('1/2 NL');
    expect(normalizeShiftCodeForHrm('NB-8')).toBe('NBG');
    expect(normalizeShiftCodeForHrm('P')).toBe('NP');
    expect(normalizeShiftCodeForHrm('1/2P')).toBe('1/2 NP');
    expect(normalizeShiftCodeForHrm('CĐ')).toBe('NCD');
    expect(normalizeShiftCodeForHrm('HC')).toBe('HC');

    expect(areEquivalentShiftCodes('OL', 'NKL')).toBe(true);
    expect(areEquivalentShiftCodes('1/2OL', '1/2 NKL')).toBe(true);
    expect(areEquivalentShiftCodes('L', 'NL')).toBe(true);
    expect(areEquivalentShiftCodes('NB-8', 'NBG')).toBe(true);
    expect(areEquivalentShiftCodes('OL', 'NP')).toBe(false);

    const { container, actor } = await setup();
    const emp = await container.services.employees.create(
      {
        employeeCode: 'BD88',
        fullName: 'Nguyễn Văn Tương Đương',
        department: 'BD',
        position: 'Nhân viên',
      },
      actor,
    );

    // Outbound OL -> NKL in outbox payload
    await container.integrations.hrmSync.enqueueWorkScheduleChanges([
      {
        employeeCode: 'BD88',
        workDate: '2026-12-30',
        shiftCode: 'OL',
        updatedAt: '2026-12-31T00:00:00.000Z',
      },
    ]);
    const ready = await container.repositories.sync.listReadyOutboxEvents('2099-01-01T00:00:00.000Z', 50);
    const wsEvent = ready.find((e) => e.topic === 'WORK_SCHEDULE');
    expect(wsEvent).toBeTruthy();
    const payload = JSON.parse(wsEvent!.payloadJson) as { payload: { items: Array<{ shiftCode: string }> } };
    expect(payload.payload.items[0]?.shiftCode).toBe('NKL');

    // Inbound NKL preserves existing OL; inbound NBG preserves existing NB-8
    await container.services.workSchedules.setCellOverride(
      { department: 'BD', employeeId: emp.id, workDate: '2026-12-28', shiftCode: 'OL' },
      actor,
      { fromExternalSync: true },
    );
    await container.services.workSchedules.setCellOverride(
      { department: 'BD', employeeId: emp.id, workDate: '2026-12-29', shiftCode: 'NB-8' },
      actor,
      { fromExternalSync: true },
    );
    await container.integrations.hrmSync.handleInboundEvents([
      {
        eventId: 'hrm:equiv-test-1',
        origin: 'HRM_SYSTEM',
        topic: 'WORK_SCHEDULE',
        occurredAt: '2026-12-31T01:00:00.000Z',
        payload: {
          items: [
            { employeeCode: 'BD88', workDate: '2026-12-28', shiftCode: 'NKL', updatedAt: '2026-12-31T01:00:00.000Z' },
            { employeeCode: 'BD88', workDate: '2026-12-29', shiftCode: 'NBG', updatedAt: '2026-12-31T01:00:00.000Z' },
            { employeeCode: 'BD88', workDate: '2026-12-30', shiftCode: 'NKL', updatedAt: '2026-12-31T01:00:00.000Z' },
          ],
        },
      },
    ]);
    expect((await container.services.workSchedules.getCellOverride('BD', emp.id, '2026-12-28'))?.shiftCode).toBe('OL');
    expect((await container.services.workSchedules.getCellOverride('BD', emp.id, '2026-12-29'))?.shiftCode).toBe('NB-8');
    expect((await container.services.workSchedules.getCellOverride('BD', emp.id, '2026-12-30'))?.shiftCode).toBe('NKL');
  });
});
