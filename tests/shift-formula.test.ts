import { describe, expect, it } from 'vitest';
import {
  DEFAULT_BD_SHIFT_RULES,
  addEvaluatedShiftToLeaveLedger,
  deriveTimesheetCellFromEvaluation,
  evaluateShift,
  mapLegacyOffCode,
} from '../src/domain/shift-formula.js';

describe('shift-formula engine (SSOT unified with HRM_System)', () => {
  it('evaluates HC as working 1.0 with lunch=true, dinner=false and timesheet symbol +', () => {
    const ev = evaluateShift({ department: 'BD', rawShiftCode: 'HC', rules: DEFAULT_BD_SHIFT_RULES });
    expect(ev.isWorking).toBe(true);
    expect(ev.workUnits).toBe(1);
    expect(ev.hasLunch).toBe(true);
    expect(ev.hasDinner).toBe(false);
    expect(ev.timesheetSymbol).toBe('+');
    expect(ev.matchedTier).toBe('DB_RULE');
  });

  it('evaluates BD split shifts (G4, G4.5, G5, G5-9) with no meal by default and respects rule toggle', () => {
    for (const code of ['G4', 'G4.5', 'G5', 'G5-9']) {
      const ev = evaluateShift({ department: 'BD', rawShiftCode: code, rules: DEFAULT_BD_SHIFT_RULES });
      expect(ev.isWorking).toBe(true);
      expect(ev.workUnits).toBe(1);
      expect(ev.hasLunch).toBe(false);
      expect(ev.hasDinner).toBe(false);
    }

    const customRules = DEFAULT_BD_SHIFT_RULES.map((r) =>
      r.shiftCode === 'G4' ? { ...r, countsAsLunch: true } : r,
    );
    const evAfter = evaluateShift({ department: 'BD', rawShiftCode: 'G4', rules: customRules });
    expect(evAfter.hasLunch).toBe(true);
  });

  it('respects employee meal flags and manual meal override (Tier 3)', () => {
    const excluded = evaluateShift({
      department: 'BD',
      rawShiftCode: 'HC',
      rules: DEFAULT_BD_SHIFT_RULES,
      includeInLunch: false,
    });
    expect(excluded.hasLunch).toBe(false);
    expect(excluded.mealAdjustedBy).toBe('EMPLOYEE_FLAG');

    const overridden = evaluateShift({
      department: 'BD',
      rawShiftCode: 'G4',
      rules: DEFAULT_BD_SHIFT_RULES,
      includeInLunch: false,
      manualMealOverride: { hasLunch: true, hasDinner: true },
    });
    expect(overridden.hasLunch).toBe(true);
    expect(overridden.hasDinner).toBe(true);
    expect(overridden.mealAdjustedBy).toBe('MANUAL_OVERRIDE');
  });

  it('maps legacy BD off codes seamlessly to HRM 17 standard codes & derives timesheet/ledger', () => {
    expect(mapLegacyOffCode('L')).toBe('NL');
    expect(mapLegacyOffCode('P')).toBe('NP');
    expect(mapLegacyOffCode('OL')).toBe('NKL');
    expect(mapLegacyOffCode('BL')).toBe('NBL');
    expect(mapLegacyOffCode('NB-4')).toBe('NBG');

    const evL = evaluateShift({ department: 'BD', rawShiftCode: 'L', rules: DEFAULT_BD_SHIFT_RULES });
    expect(deriveTimesheetCellFromEvaluation(evL, 0)).toMatchObject({
      symbol: 'L',
      workValue: 0,
      holidayValue: 1,
    });

    const evHalfLC = evaluateShift({ department: 'BD', rawShiftCode: '1/2L-C', rules: DEFAULT_BD_SHIFT_RULES });
    expect(deriveTimesheetCellFromEvaluation(evHalfLC, 0)).toMatchObject({
      symbol: '1/2L',
      workValue: 0.5,
      holidayValue: 0.5,
    });

    const evNb4 = evaluateShift({ department: 'BD', rawShiftCode: 'NB-4', rules: DEFAULT_BD_SHIFT_RULES });
    expect(deriveTimesheetCellFromEvaluation(evNb4, 0)).toMatchObject({
      symbol: '-4',
      workValue: 1,
    });

    const counters = { TN: 0, L: 0, BL: 0, NT: 0, BT: 0, NB: 0, OL: 0, BH: 0, TS: 0, NO: 0 };
    addEvaluatedShiftToLeaveLedger(counters, evaluateShift({ department: 'BD', rawShiftCode: 'NP', rules: DEFAULT_BD_SHIFT_RULES }));
    addEvaluatedShiftToLeaveLedger(counters, evaluateShift({ department: 'BD', rawShiftCode: '1/2P', rules: DEFAULT_BD_SHIFT_RULES }));
    addEvaluatedShiftToLeaveLedger(counters, evL);
    addEvaluatedShiftToLeaveLedger(counters, evHalfLC);
    addEvaluatedShiftToLeaveLedger(counters, evNb4);
    expect(counters.TN).toBe(1.5);
    expect(counters.L).toBe(1.5);
    expect(counters.NB).toBe(0.5);
  });
});
