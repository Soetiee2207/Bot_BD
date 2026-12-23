import { describe, expect, it } from 'vitest';
import {
  computeEmployeeTimesheetTotals,
  computeTimesheetCell,
  evaluateManualTimesheetSymbol,
} from '../src/domain/timesheet.js';
import {
  listTimesheetPeriodKeysForRange,
  resolveTimesheetPeriod,
} from '../src/integrations/timesheets/timesheet.calendar.js';

describe('Timesheet period calendar (21 -> 20, HRM_System standard)', () => {
  it('computes 2027-01 as 2026-12-21..2027-01-20 with 31 days, 4 Sundays, 27 standard work days', () => {
    const p = resolveTimesheetPeriod({ year: 2027, month: 1 });
    expect(p.startDate).toBe('2026-12-21');
    expect(p.endDate).toBe('2027-01-20');
    expect(p.totalDays).toBe(31);
    expect(p.sundayCount).toBe(4);
    expect(p.standardWorkDays).toBe(27);
    expect(p.days).toHaveLength(31);
  });

  it('computes 2027-03 as 2027-02-21..2027-03-20 with 28 days, 4 Sundays, 24 standard work days', () => {
    const p = resolveTimesheetPeriod({ year: 2027, month: 3 });
    expect(p.startDate).toBe('2027-02-21');
    expect(p.endDate).toBe('2027-03-20');
    expect(p.totalDays).toBe(28);
    expect(p.sundayCount).toBe(4);
    expect(p.standardWorkDays).toBe(24);
  });

  it('handles leap year Feb 2028 (29 days in period 2028-03)', () => {
    const p = resolveTimesheetPeriod({ year: 2028, month: 3 });
    expect(p.startDate).toBe('2028-02-21');
    expect(p.endDate).toBe('2028-03-20');
    expect(p.totalDays).toBe(29);
    expect(p.standardWorkDays).toBe(29 - p.sundayCount);
  });

  it('assigns day 20 to current month and day 21 strictly to next month (no double counting)', () => {
    expect(listTimesheetPeriodKeysForRange('2026-12-20', '2026-12-20')).toEqual(['2026-12']);
    expect(listTimesheetPeriodKeysForRange('2026-12-21', '2026-12-21')).toEqual(['2027-01']);
    expect(listTimesheetPeriodKeysForRange('2026-12-20', '2026-12-21')).toEqual([
      '2026-12',
      '2027-01',
    ]);
    expect(resolveTimesheetPeriod({ referenceDate: '2026-12-20' }).periodKey).toBe('2026-12');
    expect(resolveTimesheetPeriod({ referenceDate: '2026-12-21' }).periodKey).toBe('2027-01');
  });
});

describe('Timesheet cell computation & manual override rules', () => {
  it('maps normal workdays, business trip CT, holiday L, annual leave P/1/2P, and unpaid O codes', () => {
    expect(
      computeTimesheetCell({ isPastOrToday: true, approvedLeaves: [] }),
    ).toEqual({ symbol: '+', sourceCode: '+', workValue: 1, leaveValue: 0, holidayValue: 0 });

    expect(
      computeTimesheetCell({ isPastOrToday: false, approvedLeaves: [] }),
    ).toEqual({ symbol: '', sourceCode: null, workValue: 0, leaveValue: 0, holidayValue: 0 });

    // Business trip counts as working `+`
    expect(
      computeTimesheetCell({
        isPastOrToday: true,
        approvedLeaves: [{ leaveType: 'BUSINESS_TRIP', session: 'FULL_DAY' }],
      }),
    ).toEqual({ symbol: '+', sourceCode: 'CT', workValue: 1, leaveValue: 0, holidayValue: 0 });

    // Holiday counts as holidayValue = 1
    expect(
      computeTimesheetCell({
        isPastOrToday: true,
        approvedLeaves: [{ leaveType: 'HOLIDAY', session: 'FULL_DAY' }],
      }),
    ).toEqual({ symbol: 'L', sourceCode: 'NL', workValue: 0, leaveValue: 0, holidayValue: 1 });

    // Annual leave full / half
    expect(
      computeTimesheetCell({
        isPastOrToday: true,
        approvedLeaves: [{ leaveType: 'ANNUAL', session: 'FULL_DAY' }],
      }),
    ).toEqual({ symbol: 'P', sourceCode: 'NP', workValue: 0, leaveValue: 1, holidayValue: 0 });

    expect(
      computeTimesheetCell({
        isPastOrToday: true,
        approvedLeaves: [{ leaveType: 'ANNUAL', session: 'MORNING' }],
      }),
    ).toEqual({ symbol: '1/2P', sourceCode: '1/2P', workValue: 0.5, leaveValue: 0.5, holidayValue: 0 });

    // Unpaid / Weekly / Insurance / Maternity map to `O` preserving sourceCode
    const offCases: Array<{ type: 'WEEKLY' | 'UNPAID' | 'INSURANCE' | 'MATERNITY'; code: string }> = [
      { type: 'WEEKLY', code: 'NT' },
      { type: 'UNPAID', code: 'OL' },
      { type: 'INSURANCE', code: 'BH' },
      { type: 'MATERNITY', code: 'TS' },
    ];
    for (const c of offCases) {
      expect(
        computeTimesheetCell({
          isPastOrToday: true,
          approvedLeaves: [{ leaveType: c.type, session: 'FULL_DAY' }],
        }),
      ).toEqual({ symbol: 'O', sourceCode: c.code, workValue: 0, leaveValue: 0, holidayValue: 0 });
    }
  });

  it('handles compensatory leaves, combined OT (no NaN), and two half-day leaves cleanly', () => {
    expect(
      computeTimesheetCell({
        isPastOrToday: true,
        approvedLeaves: [{ leaveType: 'HOLIDAY_COMP', session: 'FULL_DAY' }],
      }).symbol,
    ).toBe('BL');

    expect(
      computeTimesheetCell({
        isPastOrToday: true,
        approvedLeaves: [{ leaveType: 'WEEKLY_COMP', session: 'FULL_DAY' }],
      }).symbol,
    ).toBe('BT');

    expect(
      computeTimesheetCell({
        isPastOrToday: true,
        approvedLeaves: [{ leaveType: 'COMPENSATORY', session: 'FULL_DAY', compHours: 8 }],
      }),
    ).toEqual({ symbol: 'B', sourceCode: 'NBG', workValue: 0, leaveValue: 0, holidayValue: 0 });

    // 4h comp leave + 2h overtime -> NO NaN, exact workValue = 0.5, symbol = '1/2'
    expect(
      computeTimesheetCell({
        isPastOrToday: true,
        approvedLeaves: [{ leaveType: 'COMPENSATORY', session: 'AFTERNOON', compHours: 4 }],
        overtimeHours: 2,
      }),
    ).toEqual({ symbol: '1/2', sourceCode: 'NB-4', workValue: 0.5, leaveValue: 0, holidayValue: 0 });

    // 2h comp leave on workday -> exact workValue = 0.75
    expect(
      computeTimesheetCell({
        isPastOrToday: true,
        approvedLeaves: [{ leaveType: 'COMPENSATORY', session: 'AFTERNOON', compHours: 2 }],
      }),
    ).toEqual({ symbol: 'B', sourceCode: 'NB-2', workValue: 0.75, leaveValue: 0, holidayValue: 0 });

    // Half-day annual leave + half-day unpaid leave -> workValue MUST be 0 (not 0.5!)
    expect(
      computeTimesheetCell({
        isPastOrToday: true,
        approvedLeaves: [
          { leaveType: 'ANNUAL', session: 'MORNING' },
          { leaveType: 'UNPAID', session: 'AFTERNOON' },
        ],
      }),
    ).toEqual({
      symbol: '1/2P/O',
      sourceCode: '1/2NP+OL',
      workValue: 0,
      leaveValue: 0.5,
      holidayValue: 0,
    });

    // Two half-day annual leaves -> full day P
    expect(
      computeTimesheetCell({
        isPastOrToday: true,
        approvedLeaves: [
          { leaveType: 'ANNUAL', session: 'MORNING' },
          { leaveType: 'ANNUAL', session: 'AFTERNOON' },
        ],
      }),
    ).toEqual({ symbol: 'P', sourceCode: 'NP', workValue: 0, leaveValue: 1, holidayValue: 0 });
  });

  it('overrides raw leaves cleanly and preserves backward compatibility with legacy overrides', () => {
    // Manual override NP -> `+` must count as 1 work day and 0 leave day
    const overridden = computeTimesheetCell({
      isPastOrToday: true,
      approvedLeaves: [{ leaveType: 'ANNUAL', session: 'FULL_DAY' }],
      manualOverride: '+',
    });
    expect(overridden).toEqual({
      symbol: '+',
      sourceCode: '+',
      workValue: 1,
      leaveValue: 0,
      holidayValue: 0,
    });

    expect(evaluateManualTimesheetSymbol('NP')).toEqual({
      symbol: 'P',
      sourceCode: 'NP',
      workValue: 0,
      leaveValue: 1,
      holidayValue: 0,
    });
    expect(evaluateManualTimesheetSymbol('1/2NP')).toEqual({
      symbol: '1/2P',
      sourceCode: '1/2P',
      workValue: 0.5,
      leaveValue: 0.5,
      holidayValue: 0,
    });
    expect(evaluateManualTimesheetSymbol('NT')).toEqual({
      symbol: 'O',
      sourceCode: 'NT',
      workValue: 0,
      leaveValue: 0,
      holidayValue: 0,
    });
    expect(evaluateManualTimesheetSymbol('OL')).toEqual({
      symbol: 'O',
      sourceCode: 'OL',
      workValue: 0,
      leaveValue: 0,
      holidayValue: 0,
    });
    expect(evaluateManualTimesheetSymbol('CT')).toEqual({
      symbol: '+',
      sourceCode: 'CT',
      workValue: 1,
      leaveValue: 0,
      holidayValue: 0,
    });
    expect(evaluateManualTimesheetSymbol('+3')).toEqual({
      symbol: '+',
      sourceCode: '+3',
      workValue: 1,
      leaveValue: 0,
      holidayValue: 0,
    });
    expect(evaluateManualTimesheetSymbol('-4')).toEqual({
      symbol: '1/2',
      sourceCode: 'NB-4',
      workValue: 0.5,
      leaveValue: 0,
      holidayValue: 0,
    });
    expect(evaluateManualTimesheetSymbol('-4 +2')).toEqual({
      symbol: '1/2',
      sourceCode: 'NB-4',
      workValue: 0.5,
      leaveValue: 0,
      holidayValue: 0,
    });
    expect(evaluateManualTimesheetSymbol('-8')).toEqual({
      symbol: 'B',
      sourceCode: 'NBG',
      workValue: 0,
      leaveValue: 0,
      holidayValue: 0,
    });
    expect(() => evaluateManualTimesheetSymbol('INVALID_XYZ')).toThrow(/không hợp lệ/i);
  });

  it('computes employee totals strictly from final cells with MATCH / UNDER / OVER status', () => {
    const plus = evaluateManualTimesheetSymbol('+');
    const p = evaluateManualTimesheetSymbol('P');
    const l = evaluateManualTimesheetSymbol('L');
    const o = evaluateManualTimesheetSymbol('O', 'NT');
    const oKl = evaluateManualTimesheetSymbol('O', 'NKL');

    const exact = computeEmployeeTimesheetTotals(
      [...Array(25).fill(plus), ...Array(2).fill(p), ...Array(4).fill(o)],
      27,
      5,
      4,
    );
    expect(exact.workedDays).toBe(25);
    expect(exact.paidLeaveDays).toBe(2);
    expect(exact.holidayDays).toBe(0);
    expect(exact.unpaidOffDays).toBe(4);
    expect(exact.ntDays).toBe(4);
    expect(exact.actualWorkDays).toBe(27);
    expect(exact.variance).toBe(0);
    expect(exact.mismatchStatus).toBe('MATCH');
    expect(exact.overtimeHours).toBe(5);
    expect(exact.compLeaveHours).toBe(4);

    const under = computeEmployeeTimesheetTotals(
      [...Array(24).fill(plus), p, l, ...Array(5).fill(oKl)],
      27,
    );
    expect(under.actualWorkDays).toBe(26);
    expect(under.variance).toBe(-1);
    expect(under.mismatchStatus).toBe('UNDER');
    expect(under.ntDays).toBe(0);
    expect(under.unpaidOffDays).toBe(5);

    const over = computeEmployeeTimesheetTotals(
      [...Array(28).fill(plus), ...Array(3).fill(o)],
      27,
    );
    expect(over.actualWorkDays).toBe(28);
    expect(over.variance).toBe(1);
    expect(over.mismatchStatus).toBe('OVER');
  });
});
