/**
 * Single Source of Truth (SSOT) Shift Formula Engine — unified with HRM_System.
 *
 * 3-tier evaluator:
 *  Tier 1: Exact match in `department_shift_rules` (supports both spaced & compact `1/2 *` forms)
 *  Tier 2: Smart fallback parser for new/legacy shift codes (G*, HC*, A*, B*, C, NB-*, off aliases)
 *  Tier 3: Employee meal flags (`includeInLunch` / `includeInDinner`) or explicit cell manual meal override
 */

export const SHIFT_CATEGORIES = [
  'WORK',
  'WEEKLY_OFF',
  'ANNUAL_LEAVE',
  'COMP_OFF',
  'HOLIDAY',
  'UNPAID_LEAVE',
  'SICK_LEAVE',
  'BUSINESS_TRIP',
] as const;

export type ShiftCategory = (typeof SHIFT_CATEGORIES)[number];

export const SHIFT_CATEGORY_LABELS: Record<ShiftCategory, string> = {
  WORK: 'Đi làm',
  WEEKLY_OFF: 'Nghỉ tuần',
  ANNUAL_LEAVE: 'Nghỉ phép năm',
  COMP_OFF: 'Nghỉ bù',
  HOLIDAY: 'Nghỉ lễ',
  UNPAID_LEAVE: 'Nghỉ không lương',
  SICK_LEAVE: 'Ốm / BH / Thai sản',
  BUSINESS_TRIP: 'Đi công tác',
};

export const LEAVE_LEDGER_BUCKETS = [
  'TN',
  'L',
  'BL',
  'NT',
  'BT',
  'NB',
  'OL',
  'BH',
  'TS',
  'NO',
] as const;

export type LeaveLedgerBucket = (typeof LEAVE_LEDGER_BUCKETS)[number];

export const LEAVE_LEDGER_BUCKET_LABELS: Record<LeaveLedgerBucket, string> = {
  TN: 'Phép năm (TN)',
  L: 'Nghỉ lễ (L)',
  BL: 'Bù lễ (BL)',
  NT: 'Nghỉ tuần (NT)',
  BT: 'Bù tuần (BT)',
  NB: 'Nghỉ bù giờ (NB)',
  OL: 'Không lương (OL)',
  BH: 'Bảo hiểm (BH)',
  TS: 'Thai sản (TS)',
  NO: 'Nghỉ ốm (NO)',
};

export interface ShiftRuleInput {
  shiftCode: string;
  category: ShiftCategory;
  countsAsWork: boolean;
  workDaysWeight: number;
  countsAsLunch: boolean;
  countsAsDinner: boolean;
  timesheetSymbol?: string | null;
  leaveLedgerBucket?: string | null;
  description?: string | null;
  sortOrder?: number;
  isActive?: boolean;
}

export interface ShiftEvaluationResult {
  normalizedCode: string;
  category: ShiftCategory;
  isWorking: boolean;
  workUnits: number;
  hasLunch: boolean;
  hasDinner: boolean;
  timesheetSymbol: string;
  leaveLedgerBucket: LeaveLedgerBucket | null;
  leaveLedgerWeight: number;
  matchedTier: 'DB_RULE' | 'SMART_FALLBACK' | 'EMPTY';
  matchedRuleCode: string | null;
  mealAdjustedBy: 'MANUAL_OVERRIDE' | 'EMPLOYEE_FLAG' | 'RULE' | 'NONE';
}

export interface LeaveLedgerCountersLike {
  TN: number;
  L: number;
  BL: number;
  NT: number;
  BT: number;
  NB: number;
  OL: number;
  BH: number;
  TS: number;
  NO: number;
}

export function normalizeShiftCode(raw: string | null | undefined): string {
  if (!raw) return '';
  return raw
    .replace(/\r?\n/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\.gán key/gi, ' gán key')
    .trim();
}

export function compactUpperCode(raw: string | null | undefined): string {
  return normalizeShiftCode(raw).toUpperCase().replace(/\s+/g, '');
}

/**
 * Maps legacy / shorthand BD off codes to the 17 standard HRM off codes.
 * Working shift codes (HC, G*, A*, B*, C...) are kept unchanged.
 */
const LEGACY_TO_STANDARD_OFF_MAP: Record<string, string> = {
  NT: 'NT',
  '1/2NT': '1/2 NT',
  NBT: 'NBT',
  '1/2NBT': '1/2 NBT',
  BT: 'NBT',
  '1/2BT': '1/2 NBT',
  NBG: 'NBG',
  NB: 'NBG',
  NP: 'NP',
  '1/2NP': '1/2 NP',
  P: 'NP',
  '1/2P': '1/2 NP',
  'P1/2': '1/2 NP',
  NL: 'NL',
  '1/2NL': '1/2 NL',
  L: 'NL',
  '1/2L': '1/2 NL',
  '1/2L-C': '1/2 NL',
  NBL: 'NBL',
  '1/2NBL': '1/2 NBL',
  BL: 'NBL',
  '1/2BL': '1/2 NBL',
  'NỐ': 'NỐ',
  NO: 'NỐ',
  'Ố': 'NỐ',
  'NCỐ': 'NCỐ',
  NCO: 'NCỐ',
  NKL: 'NKL',
  '1/2NKL': '1/2 NKL',
  OL: 'NKL',
  '1/2OL': '1/2 NKL',
  NBH: 'NBH',
  BH: 'NBH',
  NTS: 'NTS',
  TS: 'NTS',
  CT: 'CT',
  NCD: 'NCD',
  '1/2NCD': '1/2 NCD',
  'CĐ': 'NCD',
  CD: 'NCD',
  OFF: 'NT',
  NGHITUAN: 'NT',
};

export function mapLegacyOffCode(rawCode: string | null | undefined): string {
  const normalized = normalizeShiftCode(rawCode);
  if (!normalized) return '';
  const key = compactUpperCode(normalized);
  if (LEGACY_TO_STANDARD_OFF_MAP[key]) {
    return LEGACY_TO_STANDARD_OFF_MAP[key];
  }
  if (/^NB[-\s]?\d+(?:\.\d+)?$/i.test(normalized)) {
    return 'NBG';
  }
  return normalized;
}

const OFF_CODE_CATEGORIES: Record<string, ShiftCategory> = {
  NT: 'WEEKLY_OFF',
  '1/2NT': 'WEEKLY_OFF',
  OFF: 'WEEKLY_OFF',
  NBT: 'COMP_OFF',
  '1/2NBT': 'COMP_OFF',
  BT: 'COMP_OFF',
  '1/2BT': 'COMP_OFF',
  NBG: 'COMP_OFF',
  NB: 'COMP_OFF',
  NP: 'ANNUAL_LEAVE',
  '1/2NP': 'ANNUAL_LEAVE',
  P: 'ANNUAL_LEAVE',
  '1/2P': 'ANNUAL_LEAVE',
  'P1/2': 'ANNUAL_LEAVE',
  NL: 'HOLIDAY',
  '1/2NL': 'HOLIDAY',
  L: 'HOLIDAY',
  '1/2L': 'HOLIDAY',
  '1/2L-C': 'HOLIDAY',
  NBL: 'COMP_OFF',
  '1/2NBL': 'COMP_OFF',
  BL: 'COMP_OFF',
  '1/2BL': 'COMP_OFF',
  'NỐ': 'SICK_LEAVE',
  NO: 'SICK_LEAVE',
  'Ố': 'SICK_LEAVE',
  'NCỐ': 'SICK_LEAVE',
  NCO: 'SICK_LEAVE',
  NKL: 'UNPAID_LEAVE',
  '1/2NKL': 'UNPAID_LEAVE',
  OL: 'UNPAID_LEAVE',
  '1/2OL': 'UNPAID_LEAVE',
  NBH: 'SICK_LEAVE',
  BH: 'SICK_LEAVE',
  NTS: 'SICK_LEAVE',
  TS: 'SICK_LEAVE',
  NCD: 'SICK_LEAVE',
  '1/2NCD': 'SICK_LEAVE',
  'CĐ': 'SICK_LEAVE',
  CD: 'SICK_LEAVE',
};

const OFF_DEFAULT_WORK_UNITS: Record<string, number> = {
  NP: 1.0,
  P: 1.0,
  NL: 1.0,
  L: 1.0,
  NBL: 1.0,
  BL: 1.0,
  '1/2NP': 1.0,
  '1/2P': 1.0,
  'P1/2': 1.0,
  '1/2NL': 1.0,
  '1/2L': 1.0,
  '1/2L-C': 1.0,
  '1/2NBL': 1.0,
  '1/2BL': 1.0,
  '1/2NKL': 0.5,
  '1/2OL': 0.5,
  NCD: 1.0,
  '1/2NCD': 1.0,
  'CĐ': 1.0,
  CD: 1.0,
};

function defaultBucketForCode(compactCode: string, category: ShiftCategory): {
  bucket: LeaveLedgerBucket | null;
  weight: number;
} {
  const isHalf = compactCode.startsWith('1/2') || compactCode === 'P1/2';
  const w = isHalf ? 0.5 : 1.0;

  if (compactCode.startsWith('NB-') || compactCode.startsWith('NB')) {
    if (compactCode === 'NBT' || compactCode === '1/2NBT') return { bucket: 'BT', weight: w };
    if (compactCode === 'NBL' || compactCode === '1/2NBL') return { bucket: 'BL', weight: w };
    if (compactCode === 'NBH') return { bucket: 'BH', weight: 1.0 };
    const m = /^NB-?(\d+(?:\.\d+)?)$/.exec(compactCode);
    if (m) {
      const h = Number(m[1]);
      return { bucket: 'NB', weight: Number.isFinite(h) && h > 0 ? (h >= 8 ? 1 : 0.5) : 1 };
    }
    return { bucket: 'NB', weight: 1.0 };
  }

  switch (category) {
    case 'ANNUAL_LEAVE':
      return { bucket: 'TN', weight: w };
    case 'HOLIDAY':
      return { bucket: 'L', weight: w };
    case 'WEEKLY_OFF':
      return { bucket: 'NT', weight: w };
    case 'UNPAID_LEAVE':
      return { bucket: 'OL', weight: w };
    case 'COMP_OFF':
      if (compactCode === 'BL' || compactCode === '1/2BL' || compactCode === 'NBL' || compactCode === '1/2NBL') {
        return { bucket: 'BL', weight: w };
      }
      if (compactCode === 'BT' || compactCode === '1/2BT' || compactCode === 'NBT' || compactCode === '1/2NBT') {
        return { bucket: 'BT', weight: w };
      }
      return { bucket: 'NB', weight: w };
    case 'SICK_LEAVE':
      if (compactCode === 'BH' || compactCode === 'NBH') return { bucket: 'BH', weight: 1.0 };
      if (compactCode === 'TS' || compactCode === 'NTS') return { bucket: 'TS', weight: 1.0 };
      if (compactCode === 'NCD' || compactCode === '1/2NCD' || compactCode === 'CĐ' || compactCode === 'CD') {
        return { bucket: null, weight: 0 };
      }
      return { bucket: 'NO', weight: 1.0 };
    default:
      return { bucket: null, weight: 0 };
  }
}

function defaultTimesheetSymbolForRule(compactCode: string, category: ShiftCategory, workUnits: number): string {
  switch (category) {
    case 'WORK':
    case 'BUSINESS_TRIP':
      return workUnits === 0.5 ? '1/2' : '+';
    case 'HOLIDAY':
      return compactCode.startsWith('1/2') ? '1/2L' : 'L';
    case 'ANNUAL_LEAVE':
      return compactCode.startsWith('1/2') || compactCode === 'P1/2' ? '1/2P' : 'P';
    case 'WEEKLY_OFF':
      return 'O';
    case 'SICK_LEAVE':
      if (compactCode === 'NCD' || compactCode === '1/2NCD' || compactCode === 'CĐ' || compactCode === 'CD') {
        if (workUnits <= 0) return 'O';
        return compactCode.startsWith('1/2') ? '1/2NCD' : 'NCD';
      }
      return 'O';
    case 'UNPAID_LEAVE':
      return compactCode.startsWith('1/2') ? '1/2' : 'O';
    case 'COMP_OFF':
      if (compactCode === 'BL' || compactCode === 'NBL') return 'BL';
      if (compactCode === '1/2BL' || compactCode === '1/2NBL') return '1/2BL';
      if (compactCode === 'BT' || compactCode === 'NBT') return 'BT';
      if (compactCode === '1/2BT' || compactCode === '1/2NBT') return '1/2BT';
      return 'B';
    default:
      return '+';
  }
}

function wRule(
  shiftCode: string,
  countsAsLunch: boolean,
  countsAsDinner: boolean,
  workDaysWeight = 1.0,
  description: string,
  sortOrder: number,
  timesheetSymbol?: string,
): ShiftRuleInput {
  return {
    shiftCode,
    category: 'WORK',
    countsAsWork: true,
    workDaysWeight,
    countsAsLunch,
    countsAsDinner,
    timesheetSymbol: timesheetSymbol ?? (workDaysWeight === 0.5 ? '1/2' : '+'),
    leaveLedgerBucket: null,
    description,
    sortOrder,
    isActive: true,
  };
}

/**
 * Default shift rules matching HRM_System `BP.Bảo dưỡng` + 17 standard off codes.
 */
export const DEFAULT_BD_SHIFT_RULES: ShiftRuleInput[] = [
  wRule('HC', true, false, 1.0, 'Hành chính (có ăn trưa)', 10),
  wRule('G', false, false, 1.0, 'Ca gãy', 20),
  wRule('G1', false, false, 1.0, 'Ca gãy 1', 21),
  wRule('G2', false, false, 1.0, 'Ca gãy 2', 22),
  wRule('G3', false, false, 1.0, 'Ca gãy 3', 23),
  wRule('G4', false, false, 1.0, 'Ca gãy 4', 24),
  wRule('G4.5', false, false, 1.0, 'Ca gãy 4.5', 25),
  wRule('G5', false, false, 1.0, 'Ca gãy 5', 26),
  wRule('G5-9', false, false, 1.0, 'Ca gãy 5-9', 27),
  wRule('G4-9', false, false, 1.0, 'Ca gãy 4-9', 28),
  wRule('G6', false, false, 1.0, 'Ca gãy 6', 29),
  wRule('G6-9.5', false, false, 1.0, 'Ca gãy 6-9.5', 30),
  wRule('G7', false, false, 1.0, 'Ca gãy 7', 31),
  wRule('G11', false, false, 1.0, 'Ca gãy 11', 32),
  wRule('G5.11', false, false, 1.0, 'Ca gãy 5.11', 33),
  wRule('1/2A', false, false, 0.5, 'Nửa ca sáng', 40, '1/2'),
  wRule('1/2HC', true, false, 0.5, 'Nửa ca hành chính', 41, '1/2'),
  wRule('A', true, false, 1.0, 'Ca sáng', 42),
  wRule('B', false, false, 1.0, 'Ca chiều', 43),
  wRule('C', false, false, 1.0, 'Ca đêm', 44),
  {
    shiftCode: 'CT',
    category: 'BUSINESS_TRIP',
    countsAsWork: true,
    workDaysWeight: 1.0,
    countsAsLunch: false,
    countsAsDinner: false,
    timesheetSymbol: '+',
    leaveLedgerBucket: null,
    description: 'Đi công tác',
    sortOrder: 50,
    isActive: true,
  },
  // 17 standard HRM off codes (fully unified with HRM_System)
  { shiftCode: 'NT', category: 'WEEKLY_OFF', countsAsWork: false, workDaysWeight: 0, countsAsLunch: false, countsAsDinner: false, timesheetSymbol: 'O', leaveLedgerBucket: 'NT', description: 'Nghỉ tuần', sortOrder: 100, isActive: true },
  { shiftCode: '1/2 NT', category: 'WEEKLY_OFF', countsAsWork: false, workDaysWeight: 0, countsAsLunch: false, countsAsDinner: false, timesheetSymbol: 'O', leaveLedgerBucket: 'NT', description: 'Nửa ngày nghỉ tuần (0 công)', sortOrder: 101, isActive: true },
  { shiftCode: 'NBT', category: 'COMP_OFF', countsAsWork: false, workDaysWeight: 0, countsAsLunch: false, countsAsDinner: false, timesheetSymbol: 'BT', leaveLedgerBucket: 'BT', description: 'Nghỉ bù tuần', sortOrder: 102, isActive: true },
  { shiftCode: '1/2 NBT', category: 'COMP_OFF', countsAsWork: false, workDaysWeight: 0, countsAsLunch: false, countsAsDinner: false, timesheetSymbol: '1/2BT', leaveLedgerBucket: 'BT', description: 'Nửa ngày nghỉ bù tuần (0 công)', sortOrder: 103, isActive: true },
  { shiftCode: 'NBG', category: 'COMP_OFF', countsAsWork: false, workDaysWeight: 0, countsAsLunch: false, countsAsDinner: false, timesheetSymbol: 'B', leaveLedgerBucket: 'NB', description: 'Nghỉ bù giờ', sortOrder: 104, isActive: true },
  { shiftCode: 'NP', category: 'ANNUAL_LEAVE', countsAsWork: false, workDaysWeight: 1.0, countsAsLunch: false, countsAsDinner: false, timesheetSymbol: 'P', leaveLedgerBucket: 'TN', description: 'Nghỉ phép năm (1 công)', sortOrder: 105, isActive: true },
  { shiftCode: '1/2 NP', category: 'ANNUAL_LEAVE', countsAsWork: false, workDaysWeight: 1.0, countsAsLunch: false, countsAsDinner: false, timesheetSymbol: '1/2P', leaveLedgerBucket: 'TN', description: 'Nửa ngày nghỉ phép (1 công)', sortOrder: 106, isActive: true },
  { shiftCode: 'NL', category: 'HOLIDAY', countsAsWork: false, workDaysWeight: 1.0, countsAsLunch: false, countsAsDinner: false, timesheetSymbol: 'L', leaveLedgerBucket: 'L', description: 'Nghỉ lễ (1 công)', sortOrder: 107, isActive: true },
  { shiftCode: '1/2 NL', category: 'HOLIDAY', countsAsWork: false, workDaysWeight: 1.0, countsAsLunch: false, countsAsDinner: false, timesheetSymbol: '1/2L', leaveLedgerBucket: 'L', description: 'Nửa ngày nghỉ lễ (1 công)', sortOrder: 108, isActive: true },
  { shiftCode: 'NBL', category: 'COMP_OFF', countsAsWork: false, workDaysWeight: 1.0, countsAsLunch: false, countsAsDinner: false, timesheetSymbol: 'BL', leaveLedgerBucket: 'BL', description: 'Nghỉ bù lễ (1 công)', sortOrder: 109, isActive: true },
  { shiftCode: '1/2 NBL', category: 'COMP_OFF', countsAsWork: false, workDaysWeight: 1.0, countsAsLunch: false, countsAsDinner: false, timesheetSymbol: '1/2BL', leaveLedgerBucket: 'BL', description: 'Nửa ngày nghỉ bù lễ (1 công)', sortOrder: 110, isActive: true },
  { shiftCode: 'NỐ', category: 'SICK_LEAVE', countsAsWork: false, workDaysWeight: 0, countsAsLunch: false, countsAsDinner: false, timesheetSymbol: 'O', leaveLedgerBucket: 'NO', description: 'Nghỉ ốm', sortOrder: 111, isActive: true },
  { shiftCode: 'NCỐ', category: 'SICK_LEAVE', countsAsWork: false, workDaysWeight: 0, countsAsLunch: false, countsAsDinner: false, timesheetSymbol: 'O', leaveLedgerBucket: 'NO', description: 'Nghỉ con ốm', sortOrder: 112, isActive: true },
  { shiftCode: 'NKL', category: 'UNPAID_LEAVE', countsAsWork: false, workDaysWeight: 0, countsAsLunch: false, countsAsDinner: false, timesheetSymbol: 'O', leaveLedgerBucket: 'OL', description: 'Nghỉ không lương', sortOrder: 113, isActive: true },
  { shiftCode: '1/2 NKL', category: 'UNPAID_LEAVE', countsAsWork: false, workDaysWeight: 0.5, countsAsLunch: false, countsAsDinner: false, timesheetSymbol: '1/2', leaveLedgerBucket: 'OL', description: 'Nửa ngày nghỉ không lương (0.5 công)', sortOrder: 114, isActive: true },
  { shiftCode: 'NBH', category: 'SICK_LEAVE', countsAsWork: false, workDaysWeight: 0, countsAsLunch: false, countsAsDinner: false, timesheetSymbol: 'O', leaveLedgerBucket: 'BH', description: 'Nghỉ bảo hiểm', sortOrder: 115, isActive: true },
  { shiftCode: 'NTS', category: 'SICK_LEAVE', countsAsWork: false, workDaysWeight: 0, countsAsLunch: false, countsAsDinner: false, timesheetSymbol: 'O', leaveLedgerBucket: 'TS', description: 'Nghỉ thai sản', sortOrder: 116, isActive: true },
];

export function isBaoDuongDepartment(department: string | null | undefined): boolean {
  const norm = (department ?? '').trim().toUpperCase();
  return !norm || norm === 'BD' || norm.includes('BAO DUONG') || norm.includes('BẢO DƯỠNG');
}

export function evaluateShift(params: {
  department?: string | null;
  rawShiftCode: string | null | undefined;
  rules?: ShiftRuleInput[];
  includeInLunch?: boolean;
  includeInDinner?: boolean;
  manualMealOverride?: { hasLunch: boolean; hasDinner: boolean } | null;
}): ShiftEvaluationResult {
  const normalizedCode = normalizeShiftCode(params.rawShiftCode);
  const includeInLunch = params.includeInLunch ?? true;
  const includeInDinner = params.includeInDinner ?? true;
  const isBd = isBaoDuongDepartment(params.department);

  if (!normalizedCode) {
    return {
      normalizedCode: '',
      category: 'WEEKLY_OFF',
      isWorking: false,
      workUnits: 0,
      hasLunch: false,
      hasDinner: false,
      timesheetSymbol: 'O',
      leaveLedgerBucket: null,
      leaveLedgerWeight: 0,
      matchedTier: 'EMPTY',
      matchedRuleCode: null,
      mealAdjustedBy: 'NONE',
    };
  }

  const upper = normalizedCode.toUpperCase();
  const compact = compactUpperCode(normalizedCode);
  const canonicalOff = mapLegacyOffCode(normalizedCode);
  const canonicalCompact = compactUpperCode(canonicalOff);

  const rulesSource =
    params.rules && params.rules.length > 0
      ? params.rules.filter((r) => r.isActive !== false)
      : DEFAULT_BD_SHIFT_RULES;

  // Tier 1: Exact rule match (case-insensitive, supports compact 1/2* and legacy alias -> standard off rule)
  let matchedRule = rulesSource.find((r) => {
    const rCompact = compactUpperCode(r.shiftCode);
    return rCompact === compact;
  });
  if (!matchedRule && canonicalCompact !== compact) {
    matchedRule = rulesSource.find((r) => compactUpperCode(r.shiftCode) === canonicalCompact);
  }

  let category: ShiftCategory = 'WORK';
  let isWorking = false;
  let workUnits = 0;
  let hasLunch = false;
  let hasDinner = false;
  let timesheetSymbol = 'X';
  let leaveLedgerBucket: LeaveLedgerBucket | null = null;
  let leaveLedgerWeight = 0;
  let matchedTier: 'DB_RULE' | 'SMART_FALLBACK' = 'DB_RULE';
  let matchedRuleCode: string | null = null;

  if (matchedRule) {
    category = matchedRule.category;
    isWorking = Boolean(matchedRule.countsAsWork);
    workUnits = Number(matchedRule.workDaysWeight);
    hasLunch = Boolean(matchedRule.countsAsLunch);
    hasDinner = Boolean(matchedRule.countsAsDinner);
    matchedRuleCode = matchedRule.shiftCode;

    // Handle NB-X hour variants (e.g. NB-4 -> -4 with workValue=1 in timesheet, 0.5 day in leave ledger)
    const nbMatch = /^NB-?(\d+(?:\.\d+)?)$/.exec(compact);
    if (nbMatch) {
      const hrs = Number(nbMatch[1]);
      timesheetSymbol = `-${Number.isInteger(hrs) ? hrs : hrs}`;
      workUnits = 1;
      leaveLedgerBucket = 'NB';
      leaveLedgerWeight = Number.isFinite(hrs) && hrs > 0 ? (hrs >= 8 ? 1 : 0.5) : 1;
    } else {
      timesheetSymbol =
        matchedRule.timesheetSymbol?.trim() ||
        defaultTimesheetSymbolForRule(compact, category, workUnits);

      const isHalfVariant = compact.startsWith('1/2') || compact === 'P1/2';
      if (matchedRule.leaveLedgerBucket && LEAVE_LEDGER_BUCKETS.includes(matchedRule.leaveLedgerBucket as LeaveLedgerBucket)) {
        leaveLedgerBucket = matchedRule.leaveLedgerBucket as LeaveLedgerBucket;
        leaveLedgerWeight = isHalfVariant ? 0.5 : 1.0;
      } else {
        const fb = defaultBucketForCode(compact, category);
        leaveLedgerBucket = fb.bucket;
        leaveLedgerWeight = fb.weight;
      }
    }
  } else {
    // Tier 2: Smart Fallback Parser
    matchedTier = 'SMART_FALLBACK';
    if (OFF_CODE_CATEGORIES[compact]) {
      category = OFF_CODE_CATEGORIES[compact];
      isWorking = false;
      workUnits = OFF_DEFAULT_WORK_UNITS[compact] ?? 0;
      hasLunch = false;
      hasDinner = false;
      timesheetSymbol = defaultTimesheetSymbolForRule(compact, category, workUnits);
      const fb = defaultBucketForCode(compact, category);
      leaveLedgerBucket = fb.bucket;
      leaveLedgerWeight = fb.weight;
    } else if (/^NB[-\s]?\d+(?:\.\d+)?$/i.test(upper)) {
      category = 'COMP_OFF';
      isWorking = false;
      const nbMatch = /^NB-?(\d+(?:\.\d+)?)$/.exec(compact);
      const hrs = nbMatch ? Number(nbMatch[1]) : 8;
      workUnits = 1;
      timesheetSymbol = `-${Number.isInteger(hrs) ? hrs : hrs}`;
      leaveLedgerBucket = 'NB';
      leaveLedgerWeight = Number.isFinite(hrs) && hrs > 0 ? (hrs >= 8 ? 1 : 0.5) : 1;
    } else if (/^1\/2(HC|A|B|G)/i.test(compact)) {
      category = 'WORK';
      isWorking = true;
      workUnits = 0.5;
      hasLunch = compact.includes('HC') || (compact.includes('A') && !isBd);
      hasDinner = compact.includes('B') && !isBd;
      timesheetSymbol = '1/2';
    } else if (/^HC/i.test(compact)) {
      category = 'WORK';
      isWorking = true;
      workUnits = compact.includes('1/2P') ? 0.5 : 1.0;
      hasLunch = true;
      hasDinner = false;
      timesheetSymbol = workUnits === 0.5 ? '1/2' : '+';
    } else if (/^G/i.test(compact)) {
      category = 'WORK';
      isWorking = true;
      workUnits = 1.0;
      hasLunch = false;
      hasDinner = false;
      timesheetSymbol = '+';
    } else if (compact === 'C') {
      category = 'WORK';
      isWorking = true;
      workUnits = 1.0;
      hasLunch = false;
      hasDinner = false;
      timesheetSymbol = '+';
    } else if (/^AB$/i.test(compact)) {
      category = 'WORK';
      isWorking = true;
      workUnits = 1.0;
      hasLunch = true;
      hasDinner = true;
      timesheetSymbol = '+';
    } else if (/^B/i.test(compact)) {
      category = 'WORK';
      isWorking = true;
      workUnits = 1.0;
      hasLunch = false;
      hasDinner = !isBd;
      timesheetSymbol = '+';
    } else if (/^A/i.test(compact)) {
      category = 'WORK';
      isWorking = true;
      workUnits = 1.0;
      hasLunch = true;
      hasDinner = false;
      timesheetSymbol = '+';
    } else {
      // Unknown code -> treat as working day with no automatic meals so data is never lost
      category = 'WORK';
      isWorking = true;
      workUnits = 1.0;
      hasLunch = false;
      hasDinner = false;
      timesheetSymbol = '+';
    }
  }

  // Tier 3: Manual cell override or employee meal flags
  let mealAdjustedBy: ShiftEvaluationResult['mealAdjustedBy'] = 'RULE';
  if (params.manualMealOverride) {
    hasLunch = params.manualMealOverride.hasLunch;
    hasDinner = params.manualMealOverride.hasDinner;
    mealAdjustedBy = 'MANUAL_OVERRIDE';
  } else {
    let flagged = false;
    if (!includeInLunch && hasLunch) {
      hasLunch = false;
      flagged = true;
    }
    if (!includeInDinner && hasDinner) {
      hasDinner = false;
      flagged = true;
    }
    if (flagged) {
      mealAdjustedBy = 'EMPLOYEE_FLAG';
    }
  }

  return {
    normalizedCode,
    category,
    isWorking,
    workUnits,
    hasLunch,
    hasDinner,
    timesheetSymbol,
    leaveLedgerBucket,
    leaveLedgerWeight,
    matchedTier,
    matchedRuleCode,
    mealAdjustedBy,
  };
}

export function deriveTimesheetCellFromEvaluation(
  ev: ShiftEvaluationResult,
  otHours: number,
): {
  symbol: string;
  sourceCode: string;
  workValue: number;
  leaveValue: number;
  holidayValue: number;
} {
  const otTag = otHours > 0 ? `+${Math.round(otHours * 100) / 100}` : '';
  const withOt = (base: string) => (otTag ? `${base} ${otTag}` : base);

  if (ev.matchedTier === 'EMPTY') {
    return { symbol: withOt('O'), sourceCode: '', workValue: 0, leaveValue: 0, holidayValue: 0 };
  }

  const compact = compactUpperCode(ev.normalizedCode);
  const isHalf = compact.startsWith('1/2') || compact === 'P1/2';

  if (ev.category === 'COMP_OFF' && /^NB-?(\d+(?:\.\d+)?)$/.test(compact)) {
    const hrs = Number(/^NB-?(\d+(?:\.\d+)?)$/.exec(compact)![1]);
    const compTag = `-${Number.isInteger(hrs) ? hrs : hrs}`;
    return {
      symbol: otTag ? `${compTag} ${otTag}` : compTag,
      sourceCode: `NB-${hrs}`,
      workValue: 1,
      leaveValue: 0,
      holidayValue: 0,
    };
  }

  let workValue = 0;
  let leaveValue = 0;
  let holidayValue = 0;

  if (ev.category === 'HOLIDAY') {
    if (isHalf) {
      workValue = 0.5;
      holidayValue = 0.5;
    } else {
      holidayValue = ev.workUnits > 0 ? ev.workUnits : 1;
    }
  } else if (ev.category === 'ANNUAL_LEAVE') {
    if (isHalf) {
      workValue = 0.5;
      leaveValue = 0.5;
    } else {
      leaveValue = ev.workUnits > 0 ? ev.workUnits : 1;
    }
  } else if (ev.category === 'UNPAID_LEAVE') {
    workValue = ev.workUnits;
  } else if (ev.category === 'WORK' || ev.category === 'BUSINESS_TRIP') {
    workValue = ev.workUnits;
  } else if (ev.workUnits > 0) {
    // Paid off/regime/comp codes configured with workDaysWeight > 0 (e.g. NBL, 1/2 NBL, NCD, 1/2 NCD)
    if (compact === 'NBL' || compact === 'BL') {
      holidayValue = ev.workUnits;
    } else if (compact === '1/2NBL' || compact === '1/2BL') {
      workValue = 0.5;
      holidayValue = 0.5;
    } else if (isHalf) {
      workValue = 0.5;
      leaveValue = Math.max(0, ev.workUnits - 0.5);
    } else {
      leaveValue = ev.workUnits;
    }
  } else if (compact === 'NBL' || compact === 'BL') {
    holidayValue = 1;
  } else if (compact === '1/2NBL' || compact === '1/2BL') {
    workValue = 0.5;
    holidayValue = 0.5;
  } else if (compact === 'NBG' || compact === 'NB') {
    workValue = 1;
  } else {
    // WEEKLY_OFF, NBT, unpaid SICK_LEAVE (NBH, NTS, NỐ, NCỐ)
    workValue = 0;
  }

  const baseSymbol = ev.timesheetSymbol || (workValue === 0.5 ? '1/2' : workValue > 0 ? '+' : 'O');
  const keepRawWithoutOt = ev.category === 'COMP_OFF' && ['BL', '1/2BL', 'BT', '1/2BT', 'B'].some((p) => baseSymbol.startsWith(p));
  const finalSymbol = baseSymbol === '+' && otTag ? otTag : (keepRawWithoutOt ? baseSymbol : withOt(baseSymbol));
  return {
    symbol: finalSymbol,
    sourceCode: ev.matchedRuleCode ?? ev.normalizedCode.toUpperCase(),
    workValue,
    leaveValue,
    holidayValue,
  };
}

export function addEvaluatedShiftToLeaveLedger(
  counters: LeaveLedgerCountersLike,
  ev: ShiftEvaluationResult,
): void {
  if (!ev.leaveLedgerBucket || ev.leaveLedgerWeight <= 0) return;
  counters[ev.leaveLedgerBucket] += ev.leaveLedgerWeight;
}

export function isOffShiftEvaluation(ev: ShiftEvaluationResult): boolean {
  return ev.matchedTier !== 'EMPTY' && ev.category !== 'WORK' && ev.category !== 'BUSINESS_TRIP';
}
