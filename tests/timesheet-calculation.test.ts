import ExcelJS from 'exceljs';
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
import { buildTimesheetExcelCopy } from '../src/integrations/timesheets/timesheet.excel.js';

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

  it('shows +hours / -hours directly and keeps full 1.0 workValue for compensatory hour leave', () => {
    // Holiday comp / weekly comp remain workValue = 0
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

    // Overtime on normal workday -> `+2` / `+2.5`, workValue = 1
    expect(
      computeTimesheetCell({
        isPastOrToday: true,
        approvedLeaves: [],
        overtimeHours: 2,
      }),
    ).toEqual({ symbol: '+2', sourceCode: '+2', workValue: 1, leaveValue: 0, holidayValue: 0 });

    // Comp hours 2h, 4h, 8h -> `-2`, `-4`, `-8`, ALL keep workValue = 1.0
    for (const h of [2, 4, 8]) {
      expect(
        computeTimesheetCell({
          isPastOrToday: true,
          approvedLeaves: [{ leaveType: 'COMPENSATORY', session: h === 8 ? 'FULL_DAY' : 'AFTERNOON', compHours: h }],
        }),
      ).toEqual({ symbol: `-${h}`, sourceCode: `NB-${h}`, workValue: 1, leaveValue: 0, holidayValue: 0 });
    }

    // 4h comp leave + 2h overtime -> `-4 +2`, NO NaN, workValue = 1.0
    expect(
      computeTimesheetCell({
        isPastOrToday: true,
        approvedLeaves: [{ leaveType: 'COMPENSATORY', session: 'AFTERNOON', compHours: 4 }],
        overtimeHours: 2,
      }),
    ).toEqual({ symbol: '-4 +2', sourceCode: 'NB-4', workValue: 1, leaveValue: 0, holidayValue: 0 });

    // Half-day annual leave + 2h overtime -> `1/2P +2`, 0.5 work + 0.5 leave = 1.0
    expect(
      computeTimesheetCell({
        isPastOrToday: true,
        approvedLeaves: [{ leaveType: 'ANNUAL', session: 'MORNING' }],
        overtimeHours: 2,
      }),
    ).toEqual({ symbol: '1/2P +2', sourceCode: '1/2P', workValue: 0.5, leaveValue: 0.5, holidayValue: 0 });

    // Half-day annual leave + 4h comp leave -> `1/2P -4`, 0.5 work + 0.5 leave = 1.0
    expect(
      computeTimesheetCell({
        isPastOrToday: true,
        approvedLeaves: [
          { leaveType: 'ANNUAL', session: 'MORNING' },
          { leaveType: 'COMPENSATORY', session: 'AFTERNOON', compHours: 4 },
        ],
      }),
    ).toEqual({ symbol: '1/2P -4', sourceCode: '1/2NP+NB-4', workValue: 0.5, leaveValue: 0.5, holidayValue: 0 });

    // Full-day leave/holiday/off with overtime keeps leave values and shows `+hours`
    expect(
      computeTimesheetCell({
        isPastOrToday: true,
        approvedLeaves: [{ leaveType: 'ANNUAL', session: 'FULL_DAY' }],
        overtimeHours: 2,
      }),
    ).toEqual({ symbol: 'P +2', sourceCode: 'NP', workValue: 0, leaveValue: 1, holidayValue: 0 });
    expect(
      computeTimesheetCell({
        isPastOrToday: true,
        approvedLeaves: [{ leaveType: 'HOLIDAY', session: 'FULL_DAY' }],
        overtimeHours: 3,
      }),
    ).toEqual({ symbol: 'L +3', sourceCode: 'NL', workValue: 0, leaveValue: 0, holidayValue: 1 });
    expect(
      computeTimesheetCell({
        isPastOrToday: true,
        approvedLeaves: [{ leaveType: 'WEEKLY', session: 'FULL_DAY' }],
        overtimeHours: 2,
      }),
    ).toEqual({ symbol: 'O +2', sourceCode: 'NT', workValue: 0, leaveValue: 0, holidayValue: 0 });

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

  it('overrides raw leaves cleanly and preserves +hours / -hours manual symbols', () => {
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
    expect(evaluateManualTimesheetSymbol('+2')).toEqual({
      symbol: '+2',
      sourceCode: '+2',
      workValue: 1,
      leaveValue: 0,
      holidayValue: 0,
    });
    expect(evaluateManualTimesheetSymbol('+3.0')).toEqual({
      symbol: '+3',
      sourceCode: '+3',
      workValue: 1,
      leaveValue: 0,
      holidayValue: 0,
    });
    expect(evaluateManualTimesheetSymbol('-2')).toEqual({
      symbol: '-2',
      sourceCode: 'NB-2',
      workValue: 1,
      leaveValue: 0,
      holidayValue: 0,
    });
    expect(evaluateManualTimesheetSymbol('-4')).toEqual({
      symbol: '-4',
      sourceCode: 'NB-4',
      workValue: 1,
      leaveValue: 0,
      holidayValue: 0,
    });
    expect(evaluateManualTimesheetSymbol('-4 +2')).toEqual({
      symbol: '-4 +2',
      sourceCode: 'NB-4',
      workValue: 1,
      leaveValue: 0,
      holidayValue: 0,
    });
    expect(evaluateManualTimesheetSymbol('-8')).toEqual({
      symbol: '-8',
      sourceCode: 'NB-8',
      workValue: 1,
      leaveValue: 0,
      holidayValue: 0,
    });
    expect(evaluateManualTimesheetSymbol('NB-4')).toEqual({
      symbol: '-4',
      sourceCode: 'NB-4',
      workValue: 1,
      leaveValue: 0,
      holidayValue: 0,
    });
    expect(evaluateManualTimesheetSymbol('1/2P +2')).toEqual({
      symbol: '1/2P +2',
      sourceCode: '1/2P',
      workValue: 0.5,
      leaveValue: 0.5,
      holidayValue: 0,
    });
    expect(evaluateManualTimesheetSymbol('1/2P -4')).toEqual({
      symbol: '1/2P -4',
      sourceCode: '1/2NP+NB-4',
      workValue: 0.5,
      leaveValue: 0.5,
      holidayValue: 0,
    });
    expect(() => evaluateManualTimesheetSymbol('INVALID_XYZ')).toThrow(/không hợp lệ/i);
  });

  it('computes employee totals strictly from final cells with MATCH / UNDER / OVER status', () => {
    const plus = evaluateManualTimesheetSymbol('+');
    const ot2 = evaluateManualTimesheetSymbol('+2');
    const comp4 = evaluateManualTimesheetSymbol('-4');
    const p = evaluateManualTimesheetSymbol('P');
    const l = evaluateManualTimesheetSymbol('L');
    const o = evaluateManualTimesheetSymbol('O', 'NT');
    const oOt = evaluateManualTimesheetSymbol('O +2', 'NT');
    const oKl = evaluateManualTimesheetSymbol('O', 'NKL');

    const exact = computeEmployeeTimesheetTotals(
      [...Array(23).fill(plus), ot2, comp4, ...Array(2).fill(p), ...Array(3).fill(o), oOt],
      27,
      4,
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
    expect(exact.overtimeHours).toBe(4);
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

  it('exports Excel with exact colors, text numFmt, shrinkToFit, freeze panes, and COUNTIF formulas', async () => {
    const period = resolveTimesheetPeriod({ year: 2027, month: 1 });
    const dayCells = period.days.map((_, idx) => {
      if (idx === 0) return { value: '+2', sourceCode: '+2' };
      if (idx === 1) return { value: '-4', sourceCode: 'NB-4' };
      if (idx === 2) return { value: '-4 +2', sourceCode: 'NB-4' };
      if (idx === 3) return { value: 'P', sourceCode: 'NP' };
      if (idx === 4) return { value: '1/2P +2', sourceCode: '1/2P' };
      if (idx === 5) return { value: 'O', sourceCode: 'NT' };
      if (idx === 6) return { value: 'O', sourceCode: 'OL' };
      if (idx === 7) return { value: 'L', sourceCode: 'NL' };
      if (idx === 8) return { value: 'BT', sourceCode: 'NBT' };
      return { value: '+', sourceCode: '+' };
    });
    const computed = dayCells.map((c) => evaluateManualTimesheetSymbol(c.value, c.sourceCode));
    const summary = computeEmployeeTimesheetTotals(
      computed.map((c) => ({
        symbol: c.symbol,
        sourceCode: c.sourceCode,
        workValue: c.workValue,
        leaveValue: c.leaveValue,
        holidayValue: c.holidayValue,
      })),
      period.standardWorkDays,
      6,
      8,
    );
    const buf = await buildTimesheetExcelCopy({
      templateFilePath: null,
      parsedTemplate: null,
      period,
      rows: [
        {
          rowNumber: null,
          stt: 1,
          fullName: 'Nguyễn Văn A',
          position: 'Tổ Máy',
          employeeCode: '2001',
          dayValues: dayCells.map((c) => c.value),
          dayCells,
          summary,
        },
      ],
    });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ExcelJS.Buffer);
    const ws = wb.worksheets[0]!;

    const fillOf = (col: number) => (ws.getCell(9, col).fill as ExcelJS.FillPattern).fgColor?.argb;
    expect(ws.getCell(9, 5).numFmt).toBe('@');
    expect(ws.getCell(9, 5).alignment?.shrinkToFit).toBe(true);
    expect(fillOf(5)).toBe('FFCCFBF1'); // +2 teal
    expect(fillOf(6)).toBe('FFFEF3C7'); // -4 amber
    expect(fillOf(7)).toBe('FFE0F2FE'); // -4 +2 sky
    expect(fillOf(8)).toBe('FF16A34A'); // P green
    expect(fillOf(9)).toBe('FF22C55E'); // 1/2P +2 light green
    expect(fillOf(10)).toBe('FF16A34A'); // O (NT) green
    expect(fillOf(11)).toBe('FFFECDD3'); // O (OL) rose
    expect(fillOf(12)).toBe('FFBAE6FD'); // L sky
    expect(fillOf(13)).toBe('FFFDE68A'); // BT amber
    // On mismatch row, plain `+` cell stays light red while colored cells keep their own colors
    expect(summary.mismatchStatus).not.toBe('MATCH');
    expect(fillOf(14)).toBe('FFFEE2E2');

    // Day column width >= 5.2, freeze panes enabled, no printArea
    expect(ws.getColumn(5).width).toBeGreaterThanOrEqual(5.2);
    expect(ws.views[0]).toMatchObject({ state: 'frozen', xSplit: 4, ySplit: 8 });
    expect(ws.pageSetup.printArea).toBeUndefined();

    // Sunday header column has pink fill
    const sunIdx = period.days.findIndex((d) => d.isSunday);
    expect(sunIdx).toBeGreaterThanOrEqual(0);
    expect((ws.getCell(7, 5 + sunIdx).fill as ExcelJS.FillPattern).fgColor?.argb).toBe('FFFCE7F3');
    expect((ws.getCell(8, 5 + sunIdx).fill as ExcelJS.FillPattern).fgColor?.argb).toBe('FFFCE7F3');

    // Live formula for ĐI LÀM (+) counts +*, -*, 1/2*
    const workedCol = 5 + period.days.length + 1;
    const workedCellVal = ws.getCell(9, workedCol).value as ExcelJS.CellFormulaValue;
    expect(workedCellVal.formula).toContain('COUNTIF(');
    expect(workedCellVal.formula).toContain('"+*"');
    expect(workedCellVal.formula).toContain('"-*"');
    expect(workedCellVal.result).toBe(summary.workedDays);
  });
});
