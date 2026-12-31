import { formatCompHoursNumber, type LeaveSession, type LeaveType } from './leave.js';

export type TimesheetSymbol =
  | ''
  | '+'
  | '1/2'
  | 'P'
  | '1/2P'
  | 'O'
  | 'L'
  | 'BL'
  | 'BT'
  | 'B'
  | '1/2P/O'
  | '1/2P/B'
  | '1/2L';

export type TimesheetMismatchStatus = 'MATCH' | 'UNDER' | 'OVER';

export interface TimesheetCellComputed {
  symbol: string;
  sourceCode: string | null;
  workValue: number;
  leaveValue: number;
  holidayValue: number;
}

export interface TimesheetCellComputeInput {
  isPastOrToday: boolean;
  fillFutureWorkdays?: boolean;
  defaultIsWeeklyOff?: boolean;
  isSwappedWorkday?: boolean;
  approvedLeaves: ReadonlyArray<{
    leaveType: LeaveType;
    session: LeaveSession;
    compHours?: number | null;
  }>;
  overtimeHours?: number;
  manualOverride?: string | null;
  manualSourceCode?: string | null;
}

export interface TimesheetRowSummary {
  standardWorkDays: number;
  workedDays: number;
  paidLeaveDays: number;
  holidayDays: number;
  unpaidOffDays: number;
  ntDays: number;
  otherOffDays: number;
  actualWorkDays: number;
  variance: number;
  mismatchStatus: TimesheetMismatchStatus;
  overtimeHours: number;
  compLeaveHours: number;
  // Backward-compatible aliases
  workDays: number;
  npDays: number;
  otherLeaveDays: number;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

const UNPAID_O_CODES = new Set([
  'NT',
  'NBH',
  'BH',
  'NỐ',
  'Ố',
  'NO',
  'NCỐ',
  'CỐ',
  'NCO',
  'NTS',
  'TS',
  'NKL',
  'KL',
  'OL',
  'O',
  '0',
]);

const UNPAID_LEAVE_TYPE_CODES: Partial<Record<LeaveType, string>> = {
  WEEKLY: 'NT',
  UNPAID: 'OL',
  INSURANCE: 'BH',
  MATERNITY: 'TS',
};

/**
 * Evaluates a manual override symbol (or legacy symbol already stored in SQLite)
 * into the canonical timesheet cell values.
 *
 * Accepted standard symbols: `+`, `+X`, `-Y`, `-Y +X`, `1/2`, `1/2 +X`, `P`, `P +X`,
 * `1/2P`, `1/2P +X`, `1/2P -Y`, `O`, `O +X`, `L`, `L +X`, `1/2L`, `BL`, `BT`, `B`.
 * Legacy aliases supported for backward compatibility:
 * `NP`, `1/2NP`, `P1/2`, `NT`, `OL`, `NKL`, `KL`, `BH`, `NBH`, `TS`, `NTS`,
 * `NỐ`, `Ố`, `NO`, `NCỐ`, `CỐ`, `NCO`, `CT`, `NL`, `NBL`, `NBT`, `NBG`, `NB`,
 * `NB-<h>`, `1/2HC`, `1/2A`, `1/2B`, `1/2NP +<h>`, `1/2P/O`, `1/2P/B`.
 *
 * Compensatory hour leave (`-2`, `-4`, `-8`, `NB-4`, `-4 +2`) counts as a FULL working
 * day (`workValue = 1.0`) because those hours are drawn from the overtime bank earned
 * on prior overtime days (which were only credited 1.0 work day).
 */
export function evaluateManualTimesheetSymbol(
  rawSymbol: string,
  sourceCode?: string | null,
): TimesheetCellComputed {
  const trimmed = rawSymbol.trim();
  const upper = trimmed.toUpperCase().replace(/\s+/g, ' ');
  const cleanSource = sourceCode?.trim() || null;

  if (!upper) {
    return { symbol: '', sourceCode: cleanSource, workValue: 0, leaveValue: 0, holidayValue: 0 };
  }

  // Exact standard symbols
  if (upper === '+') {
    return { symbol: '+', sourceCode: cleanSource ?? '+', workValue: 1, leaveValue: 0, holidayValue: 0 };
  }
  if (upper === '1/2') {
    return { symbol: '1/2', sourceCode: cleanSource ?? '1/2', workValue: 0.5, leaveValue: 0, holidayValue: 0 };
  }
  if (upper === 'P') {
    return { symbol: 'P', sourceCode: cleanSource ?? 'NP', workValue: 0, leaveValue: 1, holidayValue: 0 };
  }
  if (upper === '1/2P' || upper === 'P1/2' || upper === '1/2NP') {
    return { symbol: '1/2P', sourceCode: cleanSource ?? '1/2P', workValue: 0.5, leaveValue: 0.5, holidayValue: 0 };
  }
  if (upper === '1/2P/O') {
    return { symbol: '1/2P/O', sourceCode: cleanSource ?? '1/2P/O', workValue: 0, leaveValue: 0.5, holidayValue: 0 };
  }
  if (upper === '1/2P/B') {
    return { symbol: '1/2P/B', sourceCode: cleanSource ?? '1/2P/B', workValue: 0, leaveValue: 0.5, holidayValue: 0 };
  }
  if (upper === '1/2L') {
    return { symbol: '1/2L', sourceCode: cleanSource ?? '1/2L', workValue: 0.5, leaveValue: 0, holidayValue: 0.5 };
  }
  if (upper === '1/2L/O') {
    return { symbol: '1/2L/O', sourceCode: cleanSource ?? '1/2L/O', workValue: 0, leaveValue: 0, holidayValue: 0.5 };
  }
  if (upper === '1/2L/B') {
    return { symbol: '1/2L/B', sourceCode: cleanSource ?? '1/2L/B', workValue: 0, leaveValue: 0, holidayValue: 0.5 };
  }
  if (upper === 'O' || upper === '0') {
    return { symbol: 'O', sourceCode: cleanSource ?? 'NT', workValue: 0, leaveValue: 0, holidayValue: 0 };
  }
  if (upper === 'L' || upper === 'NL') {
    return { symbol: 'L', sourceCode: cleanSource ?? 'NL', workValue: 0, leaveValue: 0, holidayValue: 1 };
  }
  if (upper === 'BL' || upper === 'NBL') {
    return { symbol: 'BL', sourceCode: cleanSource ?? 'NBL', workValue: 0, leaveValue: 0, holidayValue: 1 };
  }
  if (upper === '1/2BL' || upper === '1/2 BL' || upper === '1/2NBL' || upper === '1/2 NBL') {
    return { symbol: '1/2BL', sourceCode: cleanSource ?? '1/2 NBL', workValue: 0.5, leaveValue: 0, holidayValue: 0.5 };
  }
  if (upper === 'BT' || upper === 'NBT') {
    return { symbol: 'BT', sourceCode: cleanSource ?? 'NBT', workValue: 0, leaveValue: 0, holidayValue: 0 };
  }
  if (upper === 'B' || upper === 'NB' || upper === 'NBG') {
    return { symbol: 'NBG', sourceCode: cleanSource ?? 'NBG', workValue: 1, leaveValue: 0, holidayValue: 0 };
  }
  if (upper === 'NCD' || upper === 'CĐ' || upper === 'CD') {
    return { symbol: 'NCD', sourceCode: cleanSource ?? 'NCD', workValue: 0, leaveValue: 1, holidayValue: 0 };
  }
  if (upper === '1/2NCD' || upper === '1/2 NCD' || upper === '1/2CĐ' || upper === '1/2CD') {
    return { symbol: '1/2NCD', sourceCode: cleanSource ?? '1/2 NCD', workValue: 0.5, leaveValue: 0.5, holidayValue: 0 };
  }

  // Workday with overtime hours (`+2`, `+2.5`, `+3`) — keep exact `+<hours>` symbol and count 1.0 work day
  const otOnlyMatch = /^\+(\d+(?:\.\d+)?)$/.exec(upper);
  if (otOnlyMatch) {
    const hrs = Number(otOnlyMatch[1]);
    if (Number.isFinite(hrs) && hrs > 0) {
      const sym = `+${formatCompHoursNumber(hrs)}`;
      return { symbol: sym, sourceCode: cleanSource ?? sym, workValue: 1, leaveValue: 0, holidayValue: 0 };
    }
  }

  // Legacy work aliases (`B` is reserved for Nghỉ bù giờ above, matching HRM_System)
  if (upper === 'CT' || upper === 'HC' || upper === 'A' || upper === 'C') {
    return { symbol: '+', sourceCode: cleanSource ?? upper, workValue: 1, leaveValue: 0, holidayValue: 0 };
  }
  if (/^1\/2(HC|A|B)$/i.test(upper)) {
    return { symbol: '1/2', sourceCode: cleanSource ?? upper, workValue: 0.5, leaveValue: 0, holidayValue: 0 };
  }
  const halfWorkOtMatch = /^1\/2\s+\+(\d+(?:\.\d+)?)$/.exec(upper);
  if (halfWorkOtMatch) {
    const hrs = Number(halfWorkOtMatch[1]);
    if (Number.isFinite(hrs) && hrs > 0) {
      const sym = `1/2 +${formatCompHoursNumber(hrs)}`;
      return { symbol: sym, sourceCode: cleanSource ?? sym, workValue: 0.5, leaveValue: 0, holidayValue: 0 };
    }
  }

  // Legacy annual leave aliases
  if (upper === 'NP') {
    return { symbol: 'P', sourceCode: cleanSource ?? 'NP', workValue: 0, leaveValue: 1, holidayValue: 0 };
  }
  // Half-day annual leave combined with overtime or comp hours (`1/2P +2`, `1/2NP +2`, `1/2P -4`)
  const halfLeaveModMatch = /^(?:1\/2NP|1\/2P|P1\/2)\s+([+-])(\d+(?:\.\d+)?)$/i.exec(upper);
  if (halfLeaveModMatch) {
    const sign = halfLeaveModMatch[1]!;
    const hrs = Number(halfLeaveModMatch[2]);
    if (Number.isFinite(hrs) && hrs > 0) {
      const fmt = formatCompHoursNumber(hrs);
      const sym = `1/2P ${sign}${fmt}`;
      return {
        symbol: sym,
        sourceCode: cleanSource ?? (sign === '-' ? `1/2NP+NB-${fmt}` : '1/2P'),
        workValue: 0.5,
        leaveValue: 0.5,
        holidayValue: 0,
      };
    }
  }
  if (/^(?:HC\s+)?1\/2P$/i.test(upper) || upper.includes('1/2P') || upper.includes('P1/2')) {
    return { symbol: '1/2P', sourceCode: cleanSource ?? upper, workValue: 0.5, leaveValue: 0.5, holidayValue: 0 };
  }

  // Half-day holiday with overtime (`1/2L +2`)
  const halfHolidayOtMatch = /^1\/2L\s+\+(\d+(?:\.\d+)?)$/i.exec(upper);
  if (halfHolidayOtMatch) {
    const hrs = Number(halfHolidayOtMatch[1]);
    if (Number.isFinite(hrs) && hrs > 0) {
      const sym = `1/2L +${formatCompHoursNumber(hrs)}`;
      return { symbol: sym, sourceCode: cleanSource ?? '1/2NL', workValue: 0.5, leaveValue: 0, holidayValue: 0.5 };
    }
  }

  // Full-day leave/holiday/off with overtime (`P +2`, `NP +2`, `L +2`, `NL +2`, `O +2`, `NT +2`, ...)
  const fullWithOtMatch = /^([^\s]+)\s+\+(\d+(?:\.\d+)?)$/.exec(upper);
  if (fullWithOtMatch) {
    const baseRaw = fullWithOtMatch[1]!;
    const hrs = Number(fullWithOtMatch[2]);
    if (
      Number.isFinite(hrs) &&
      hrs > 0 &&
      (baseRaw === 'P' ||
        baseRaw === 'NP' ||
        baseRaw === 'L' ||
        baseRaw === 'NL' ||
        UNPAID_O_CODES.has(baseRaw))
    ) {
      const base = evaluateManualTimesheetSymbol(baseRaw, cleanSource);
      const otTag = `+${formatCompHoursNumber(hrs)}`;
      return {
        symbol: `${base.symbol} ${otTag}`,
        sourceCode: base.sourceCode,
        workValue: base.workValue,
        leaveValue: base.leaveValue,
        holidayValue: base.holidayValue,
      };
    }
  }

  // Compensatory hour leave (`-2`, `-4`, `-8`, `NB-4`, `NB-8`, `-4 +2`) — ALWAYS counts 1.0 work day
  const nbMatch = /^(?:NB[-\s]?|-)(\d+(?:\.\d+)?)(?:\s+\+(\d+(?:\.\d+)?))?$/i.exec(upper);
  if (nbMatch) {
    const hrs = Number(nbMatch[1]);
    if (Number.isFinite(hrs) && hrs > 0) {
      const compFmt = formatCompHoursNumber(hrs);
      const compTag = `-${compFmt}`;
      const otHrs = nbMatch[2] ? Number(nbMatch[2]) : 0;
      const sym =
        Number.isFinite(otHrs) && otHrs > 0
          ? `${compTag} +${formatCompHoursNumber(otHrs)}`
          : compTag;
      return {
        symbol: sym,
        sourceCode: cleanSource ?? `NB-${compFmt}`,
        workValue: 1,
        leaveValue: 0,
        holidayValue: 0,
      };
    }
  }

  // Legacy unpaid / weekly / sick / insurance / maternity off codes
  if (UNPAID_O_CODES.has(upper)) {
    return {
      symbol: 'O',
      sourceCode: cleanSource ?? upper,
      workValue: 0,
      leaveValue: 0,
      holidayValue: 0,
    };
  }

  throw new Error(
    `Ký hiệu chấm công "${rawSymbol}" không hợp lệ. Chấp nhận: +, +X, -X, -Y +X, 1/2, P, 1/2P, 1/2P +X, 1/2P -Y, O, L, BL, BT, B.`,
  );
}

/**
 * Computes the timesheet cell from approved leaves, overtime hours,
 * weekly schedule flags, date context, and optional manual override.
 *
 * Displays `+<hours>` for overtime (e.g. `+2`, `+2.5`), `-<hours>` for compensatory
 * hour leave (e.g. `-2`, `-4`, `-8`), and combined forms like `-4 +2`, `1/2P +2`, `1/2P -4`.
 * Compensatory hour leave (`COMPENSATORY`) ALWAYS keeps `workValue = 1.0` (or `0.5` with `1/2P`).
 */
export function computeTimesheetCell(input: TimesheetCellComputeInput): TimesheetCellComputed {
  const override = input.manualOverride?.trim();
  if (override) {
    return evaluateManualTimesheetSymbol(override, input.manualSourceCode);
  }

  const otHours = round2(Math.max(0, input.overtimeHours ?? 0));
  const otTag = otHours > 0 ? `+${formatCompHoursNumber(otHours)}` : '';

  if (input.approvedLeaves.length === 0) {
    if (otHours > 0) {
      return { symbol: otTag, sourceCode: otTag, workValue: 1, leaveValue: 0, holidayValue: 0 };
    }
    if (input.defaultIsWeeklyOff && !input.isSwappedWorkday) {
      return { symbol: 'O', sourceCode: 'NT', workValue: 0, leaveValue: 0, holidayValue: 0 };
    }
    if (input.isPastOrToday || input.fillFutureWorkdays) {
      return { symbol: '+', sourceCode: '+', workValue: 1, leaveValue: 0, holidayValue: 0 };
    }
    return { symbol: '', sourceCode: null, workValue: 0, leaveValue: 0, holidayValue: 0 };
  }

  // Accumulate per-day impact accurately, handling combined half-day leaves
  let annualUnits = 0; // 1 unit = 0.5 day
  let holidayUnits = 0;
  let unpaidUnits = 0;
  let unpaidSourceCode: string | null = null;
  let businessTripUnits = 0;
  let holidayCompUnits = 0;
  let weeklyCompUnits = 0;
  let regimeUnits = 0;
  let compHoursTotal = 0;

  for (const lv of input.approvedLeaves) {
    const units = lv.session === 'FULL_DAY' ? 2 : 1;
    switch (lv.leaveType) {
      case 'ANNUAL':
        annualUnits += units;
        break;
      case 'HOLIDAY':
        holidayUnits += units;
        break;
      case 'BUSINESS_TRIP':
        businessTripUnits += units;
        break;
      case 'HOLIDAY_COMP':
        holidayCompUnits += units;
        break;
      case 'WEEKLY_COMP':
        weeklyCompUnits += units;
        break;
      case 'REGIME':
        regimeUnits += units;
        break;
      case 'COMPENSATORY': {
        const hrs =
          lv.compHours !== undefined && lv.compHours !== null && lv.compHours > 0
            ? lv.compHours
            : lv.session === 'FULL_DAY'
              ? 8
              : 4;
        compHoursTotal += hrs;
        break;
      }
      case 'WEEKLY':
      case 'UNPAID':
      case 'INSURANCE':
      case 'MATERNITY': {
        unpaidUnits += units;
        if (!unpaidSourceCode) {
          unpaidSourceCode = UNPAID_LEAVE_TYPE_CODES[lv.leaveType] ?? 'NT';
        }
        break;
      }
    }
  }

  compHoursTotal = round2(compHoursTotal);
  const compFmt = compHoursTotal > 0 ? formatCompHoursNumber(compHoursTotal) : '';
  const compTag = compHoursTotal > 0 ? `-${compFmt}` : '';
  const withOt = (base: string) => (otTag ? `${base} ${otTag}` : base);

  // Priority 1: Full-day (or combined >= 2 units) Business Trip -> counts as working `+` / `+X`
  if (businessTripUnits >= 2) {
    return {
      symbol: otTag || '+',
      sourceCode: 'CT',
      workValue: 1,
      leaveValue: 0,
      holidayValue: 0,
    };
  }

  // Priority 2: Holiday (full day) -> `L` / `L +X`
  if (holidayUnits >= 2) {
    return {
      symbol: withOt('L'),
      sourceCode: 'NL',
      workValue: 0,
      leaveValue: 0,
      holidayValue: 1,
    };
  }

  // Priority 3: Annual leave (full day or 2 half-days) -> `P` / `P +X`
  if (annualUnits >= 2) {
    return {
      symbol: withOt('P'),
      sourceCode: 'NP',
      workValue: 0,
      leaveValue: 1,
      holidayValue: 0,
    };
  }

  // Priority 4: Half-day Annual leave combined with another leave / comp hours / OT
  if (annualUnits === 1) {
    if (holidayUnits >= 1) {
      return {
        symbol: '1/2P',
        sourceCode: '1/2NP+1/2NL',
        workValue: 0,
        leaveValue: 0.5,
        holidayValue: 0.5,
      };
    }
    if (businessTripUnits >= 1) {
      return {
        symbol: withOt('1/2P'),
        sourceCode: '1/2NP+1/2CT',
        workValue: 0.5,
        leaveValue: 0.5,
        holidayValue: 0,
      };
    }
    if (unpaidUnits >= 1) {
      return {
        symbol: '1/2P/O',
        sourceCode: `1/2NP+${unpaidSourceCode ?? 'O'}`,
        workValue: 0,
        leaveValue: 0.5,
        holidayValue: 0,
      };
    }
    if (holidayCompUnits >= 1 || weeklyCompUnits >= 1) {
      return {
        symbol: '1/2P/B',
        sourceCode: holidayCompUnits >= 1 ? '1/2NP+NBL' : '1/2NP+NBT',
        workValue: 0,
        leaveValue: 0.5,
        holidayValue: 0,
      };
    }
    if (compHoursTotal > 0) {
      // Half-day annual leave + comp hours -> 0.5 work + 0.5 paid leave = 1.0 total day
      return {
        symbol: `1/2P ${compTag}`,
        sourceCode: `1/2NP+NB-${compFmt}`,
        workValue: 0.5,
        leaveValue: 0.5,
        holidayValue: 0,
      };
    }
    return {
      symbol: withOt('1/2P'),
      sourceCode: '1/2P',
      workValue: 0.5,
      leaveValue: 0.5,
      holidayValue: 0,
    };
  }

  // Priority 5: Holiday comp / Weekly comp / Regime full day (`BL`, `BT`, `NCD`)
  if (holidayCompUnits >= 2) {
    return { symbol: 'BL', sourceCode: 'NBL', workValue: 0, leaveValue: 0, holidayValue: 1 };
  }
  if (regimeUnits >= 2) {
    return { symbol: 'NCD', sourceCode: 'NCD', workValue: 0, leaveValue: 1, holidayValue: 0 };
  }
  if (weeklyCompUnits >= 2) {
    return { symbol: 'BT', sourceCode: 'NBT', workValue: 0, leaveValue: 0, holidayValue: 0 };
  }

  // Priority 6: Unpaid / Weekly / Insurance / Maternity full day -> `O` / `O +X`
  if (unpaidUnits >= 2) {
    return {
      symbol: withOt('O'),
      sourceCode: unpaidSourceCode ?? 'NT',
      workValue: 0,
      leaveValue: 0,
      holidayValue: 0,
    };
  }

  // Priority 7: Combined half-day non-annual non-comp leaves filling full day
  if (unpaidUnits + holidayCompUnits + weeklyCompUnits + regimeUnits >= 2) {
    if (holidayCompUnits > 0) {
      return { symbol: 'BL', sourceCode: 'NBL', workValue: 0, leaveValue: 0, holidayValue: 1 };
    }
    if (regimeUnits > 0) {
      return { symbol: 'NCD', sourceCode: 'NCD', workValue: 0, leaveValue: 1, holidayValue: 0 };
    }
    if (weeklyCompUnits > 0) {
      return { symbol: 'BT', sourceCode: 'NBT', workValue: 0, leaveValue: 0, holidayValue: 0 };
    }
    return {
      symbol: withOt('O'),
      sourceCode: unpaidSourceCode ?? 'NT',
      workValue: 0,
      leaveValue: 0,
      holidayValue: 0,
    };
  }

  // Priority 8: Half-day holiday
  if (holidayUnits === 1) {
    if (unpaidUnits >= 1) {
      return {
        symbol: '1/2L/O',
        sourceCode: `1/2NL+${unpaidSourceCode ?? 'O'}`,
        workValue: 0,
        leaveValue: 0,
        holidayValue: 0.5,
      };
    }
    if (holidayCompUnits >= 1 || weeklyCompUnits >= 1) {
      return {
        symbol: '1/2L/B',
        sourceCode: holidayCompUnits >= 1 ? '1/2NL+NBL' : '1/2NL+NBT',
        workValue: 0,
        leaveValue: 0,
        holidayValue: 0.5,
      };
    }
    return {
      symbol: withOt('1/2L'),
      sourceCode: '1/2NL',
      workValue: 0.5,
      leaveValue: 0,
      holidayValue: 0.5,
    };
  }

  // Priority 9: Compensatory hour leave (`COMPENSATORY` / `xnb`) — drawn from OT bank, STILL counts full work day!
  if (compHoursTotal > 0) {
    if (unpaidUnits >= 1) {
      return {
        symbol: withOt('1/2'),
        sourceCode: `NB-${compFmt}+${unpaidSourceCode ?? 'O'}`,
        workValue: 0.5,
        leaveValue: 0,
        holidayValue: 0,
      };
    }
    if (holidayCompUnits >= 1 || weeklyCompUnits >= 1) {
      return {
        symbol: withOt('1/2'),
        sourceCode: `NB-${compFmt}+${holidayCompUnits >= 1 ? 'NBL' : 'NBT'}`,
        workValue: 0.5,
        leaveValue: 0,
        holidayValue: 0,
      };
    }
    return {
      symbol: otTag ? `${compTag} ${otTag}` : compTag,
      sourceCode: `NB-${compFmt}`,
      workValue: 1,
      leaveValue: 0,
      holidayValue: 0,
    };
  }

  // Priority 10: Half-day unpaid / comp / business trip leaves
  if (unpaidUnits === 1) {
    if (businessTripUnits >= 1) {
      return {
        symbol: withOt('1/2'),
        sourceCode: `1/2CT+${unpaidSourceCode ?? 'O'}`,
        workValue: 0.5,
        leaveValue: 0,
        holidayValue: 0,
      };
    }
    return {
      symbol: withOt('1/2'),
      sourceCode: unpaidSourceCode ?? 'O',
      workValue: 0.5,
      leaveValue: 0,
      holidayValue: 0,
    };
  }
  if (holidayCompUnits === 1) {
    return { symbol: withOt('1/2BL'), sourceCode: '1/2NBL', workValue: 0.5, leaveValue: 0, holidayValue: 0.5 };
  }
  if (regimeUnits === 1) {
    return { symbol: withOt('1/2NCD'), sourceCode: '1/2NCD', workValue: 0.5, leaveValue: 0.5, holidayValue: 0 };
  }
  if (weeklyCompUnits === 1) {
    return { symbol: withOt('1/2'), sourceCode: '1/2NBT', workValue: 0.5, leaveValue: 0, holidayValue: 0 };
  }
  if (businessTripUnits === 1) {
    return { symbol: otTag || '+', sourceCode: 'CT', workValue: 1, leaveValue: 0, holidayValue: 0 };
  }

  if (otHours > 0) {
    return { symbol: otTag, sourceCode: otTag, workValue: 1, leaveValue: 0, holidayValue: 0 };
  }

  if (input.defaultIsWeeklyOff && !input.isSwappedWorkday) {
    return { symbol: 'O', sourceCode: 'NT', workValue: 0, leaveValue: 0, holidayValue: 0 };
  }

  if (input.isPastOrToday || input.fillFutureWorkdays) {
    return { symbol: '+', sourceCode: '+', workValue: 1, leaveValue: 0, holidayValue: 0 };
  }

  return { symbol: '', sourceCode: null, workValue: 0, leaveValue: 0, holidayValue: 0 };
}

/**
 * Computes all employee-level timesheet totals strictly from the FINAL cells
 * (after applying manual overrides) — never re-counting raw DB leaves.
 */
export function computeEmployeeTimesheetTotals(
  cells: ReadonlyArray<{
    symbol: string;
    sourceCode?: string | null;
    workValue: number;
    leaveValue: number;
    holidayValue: number;
  }>,
  standardWorkDays: number,
  overtimeHours = 0,
  compLeaveHours = 0,
): TimesheetRowSummary {
  let workedDays = 0;
  let paidLeaveDays = 0;
  let holidayDays = 0;
  let unpaidOffDays = 0;
  let ntDays = 0;
  let otherOffDays = 0;

  for (const c of cells) {
    workedDays += c.workValue;
    paidLeaveDays += c.leaveValue;
    holidayDays += c.holidayValue;

    const sym = c.symbol.trim().toUpperCase();
    const src = (c.sourceCode ?? '').trim().toUpperCase();
    if (sym === 'O' || sym.startsWith('O +')) {
      unpaidOffDays += 1;
      if (src === 'NT' || !src) {
        ntDays += 1;
      }
    } else if (sym === 'BT' || sym === '1/2P/B' || sym === '1/2L/B') {
      otherOffDays += 1;
    } else if (sym === '1/2P/O' || sym === '1/2L/O') {
      unpaidOffDays += 0.5;
      if (src.includes('NT')) ntDays += 0.5;
    }
  }

  workedDays = round2(workedDays);
  paidLeaveDays = round2(paidLeaveDays);
  holidayDays = round2(holidayDays);
  unpaidOffDays = round2(unpaidOffDays);
  ntDays = round2(ntDays);
  otherOffDays = round2(otherOffDays);

  const actualWorkDays = round2(workedDays + paidLeaveDays + holidayDays);
  const variance = round2(actualWorkDays - standardWorkDays);
  const mismatchStatus: TimesheetMismatchStatus =
    variance < 0 ? 'UNDER' : variance > 0 ? 'OVER' : 'MATCH';

  const ot = round2(overtimeHours);
  const comp = round2(compLeaveHours);

  return {
    standardWorkDays,
    workedDays,
    paidLeaveDays,
    holidayDays,
    unpaidOffDays,
    ntDays,
    otherOffDays,
    actualWorkDays,
    variance,
    mismatchStatus,
    overtimeHours: ot,
    compLeaveHours: comp,
    workDays: workedDays,
    npDays: paidLeaveDays,
    otherLeaveDays: otherOffDays,
  };
}
