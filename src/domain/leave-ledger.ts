/**
 * Pure Annual Leave Ledger Engine — 1-to-1 parity with HRM_System's `leaveBalance.util.ts`.
 *
 * Rules:
 * - Deduction order for each annual leave entry (NP = 1, 1/2P = 0.5):
 *   1. Carry-over days from previous year (max 2, expires after carryOverExpiryDateYMD, default YYYY-03-31)
 *   2. Seniority days (auto floor(yearsOfService / 5) unless overridden)
 *   3. Monthly accrued annual leave (1 day/month from eligible month; unused carries forward within year)
 * - Mid-year joiners (contractDate inside target year): auto pro-rated as `13 - contractMonth`.
 * - Exact day-level years-of-service comparison (not naive year subtraction).
 */

import { normalizeShiftCode } from './shift-formula.js';

export interface LeaveLedgerEntryInput {
  workDate: string; // YYYY-MM-DD
  shiftCode: string;
  note?: string | null;
}

export interface LeaveEntitlementConfigInput {
  year: number;
  contractDateYMD?: string | null;
  annualEntitlement?: number | null;
  seniorityDaysOverride?: number | null;
  carryOverDays?: number | null;
  carryOverExpiryDateYMD?: string | null;
  asOfDateYMD?: string | null;
}

export interface MonthlyOffCounters {
  TN: number;
  NL: number;
  NBL: number;
  NT: number;
  NBT: number;
  NBG: number;
  NO: number;
  NCO: number;
  NBH: number;
  NTS: number;
  NKL: number;
}

export interface LeaveMonthSnapshot {
  month: number;
  carryOverStart: number;
  seniorityStart: number;
  annualAccruedThisMonth: number;
  expiredCarryOver: number;
  usedAnnualInMonth: number;
  cumulativeUsedAnnual: number;
  deductedCarryOver: number;
  deductedSeniority: number;
  deductedAnnual: number;
  carryOverEnd: number;
  seniorityEnd: number;
  annualAccruedEnd: number;
  availableEndOfMonth: number;
  fullYearRemainingEndOfMonth: number;
  isOverdrawn: boolean;
  counts: MonthlyOffCounters;
}

export interface EmployeeLeaveLedgerCalculation {
  year: number;
  contractDateYMD: string;
  yearsOfService: number;
  annualEntitlement: number;
  seniorityDays: number;
  carryOverDays: number;
  carryOverExpiryDateYMD: string;
  totalEntitlement: number;
  months: LeaveMonthSnapshot[];
  ytdTotals: {
    TN: number;
    expiredCarryOver: number;
    NL: number;
    NBL: number;
    NT: number;
    NBT: number;
    NBG: number;
    NO: number;
    NCO: number;
    NBH: number;
    NTS: number;
    NKL: number;
  };
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function roundHalf(n: number): number {
  return Math.round(n * 2) / 2;
}

function parseYMD(ymd: string): Date {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y ?? 2026, (m ?? 1) - 1, d ?? 1));
}

export function computeYearsOfService(contractDateYMD: string, refDateYMD: string): number {
  const start = parseYMD(contractDateYMD);
  const end = parseYMD(refDateYMD);
  if (end.getTime() < start.getTime()) return 0;

  let years = end.getUTCFullYear() - start.getUTCFullYear();
  const mDiff = end.getUTCMonth() - start.getUTCMonth();
  const dDiff = end.getUTCDate() - start.getUTCDate();
  if (mDiff < 0 || (mDiff === 0 && dDiff < 0)) {
    years -= 1;
  }
  return Math.max(0, years);
}

export function classifyLeaveLedgerCode(rawCode: string): Partial<MonthlyOffCounters> {
  const code = normalizeShiftCode(rawCode).toUpperCase();
  if (!code) return {};

  if (code === 'NP' || code === 'P') return { TN: 1 };
  if (code === '1/2P' || code.includes('1/2P') || code === '1/2 NP' || code === '1/2NP') {
    return { TN: 0.5 };
  }
  if (code === 'NL' || code === 'L') return { NL: 1 };
  if (code === '1/2 NL' || code === '1/2NL' || code === '1/2L' || code === '1/2L-C') return { NL: 0.5 };
  if (code === 'NBL' || code === 'BL') return { NBL: 1 };
  if (code === '1/2 NBL' || code === '1/2NBL' || code === '1/2BL') return { NBL: 0.5 };
  if (code === 'NT') return { NT: 1 };
  if (code === '1/2 NT' || code === '1/2NT') return { NT: 0.5 };
  if (code === 'NBT' || code === 'BT') return { NBT: 1 };
  if (code === '1/2 NBT' || code === '1/2NBT' || code === '1/2BT') return { NBT: 0.5 };
  if (code === 'NBG' || code === 'NB' || /^NB[-\s]?\d+(\.\d+)?$/i.test(code)) return { NBG: 1 };
  if (code === 'NỐ' || code === 'NO' || code === 'Ố') return { NO: 1 };
  if (code === 'NCỐ' || code === 'NCO' || code === 'CỐ') return { NCO: 1 };
  if (code === 'NBH' || code === 'BH') return { NBH: 1 };
  if (code === 'NTS' || code === 'TS') return { NTS: 1 };
  if (code === 'NKL' || code === 'OL') return { NKL: 1 };
  if (code === '1/2 NKL' || code === '1/2NKL' || code === '1/2OL') return { NKL: 0.5 };
  // NCD / 1/2 NCD ('Nghỉ chế độ') is intentionally excluded from NO (sick leave) and TN (annual leave)
  return {};
}

function emptyMonthlyCounters(): MonthlyOffCounters {
  return { TN: 0, NL: 0, NBL: 0, NT: 0, NBT: 0, NBG: 0, NO: 0, NCO: 0, NBH: 0, NTS: 0, NKL: 0 };
}

export function calculateEmployeeLeaveLedger(
  config: LeaveEntitlementConfigInput,
  entries: LeaveLedgerEntryInput[],
): EmployeeLeaveLedgerCalculation {
  const year = config.year;
  const contractDateYMD =
    config.contractDateYMD && /^\d{4}-\d{2}-\d{2}$/.test(config.contractDateYMD)
      ? config.contractDateYMD
      : `${year}-01-01`;
  const asOfDateYMD = config.asOfDateYMD || `${year}-12-31`;
  const yearsOfService = config.contractDateYMD
    ? computeYearsOfService(contractDateYMD, asOfDateYMD)
    : 0;

  const autoSeniority = Math.floor(yearsOfService / 5);
  const seniorityDays =
    config.seniorityDaysOverride !== null && config.seniorityDaysOverride !== undefined
      ? Math.max(0, Number(config.seniorityDaysOverride))
      : autoSeniority;

  const contractObj = parseYMD(contractDateYMD);
  const contractYear = contractObj.getUTCFullYear();
  const contractMonth = contractObj.getUTCMonth() + 1;
  const defaultAnnual =
    config.contractDateYMD && contractYear > year
      ? 0
      : config.contractDateYMD && contractYear === year
        ? Math.max(0, 13 - contractMonth)
        : 12;

  const annualEntitlement =
    config.annualEntitlement !== null && config.annualEntitlement !== undefined
      ? Math.max(0, Number(config.annualEntitlement))
      : defaultAnnual;

  const carryOverDays = Math.min(2, Math.max(0, Number(config.carryOverDays ?? 0)));
  const carryOverExpiryDateYMD = config.carryOverExpiryDateYMD || `${year}-03-31`;
  const totalEntitlement = roundHalf(annualEntitlement + seniorityDays + carryOverDays);

  const monthlyAccrual: number[] = Array(13).fill(0);
  const startEligibleMonth =
    config.contractDateYMD && contractYear > year
      ? 13
      : config.contractDateYMD && contractYear === year
        ? contractMonth
        : 1;
  let remainingAnnualToGrant = annualEntitlement;
  for (let m = startEligibleMonth; m <= 12 && remainingAnnualToGrant > 0; m += 1) {
    const grant = Math.min(1, remainingAnnualToGrant);
    monthlyAccrual[m] = roundHalf(grant);
    remainingAnnualToGrant = roundHalf(remainingAnnualToGrant - grant);
  }
  if (remainingAnnualToGrant > 0 && startEligibleMonth <= 12) {
    monthlyAccrual[startEligibleMonth] = roundHalf(
      monthlyAccrual[startEligibleMonth]! + remainingAnnualToGrant,
    );
  }

  const entriesByMonth = new Map<number, LeaveLedgerEntryInput[]>();
  for (let m = 1; m <= 12; m += 1) entriesByMonth.set(m, []);
  for (const e of entries) {
    if (!e.workDate.startsWith(`${year}-`)) continue;
    const m = Number(e.workDate.slice(5, 7));
    if (m >= 1 && m <= 12) {
      entriesByMonth.get(m)!.push(e);
    }
  }
  for (const list of entriesByMonth.values()) {
    list.sort((a, b) => a.workDate.localeCompare(b.workDate));
  }

  let remCarryOver = carryOverDays;
  let remSeniority = seniorityDays;
  let remAccruedAnnual = 0;
  let runningCumulativeUsedAnnual = 0;

  const months: LeaveMonthSnapshot[] = [];
  const ytdTotals = {
    TN: 0,
    expiredCarryOver: 0,
    NL: 0,
    NBL: 0,
    NT: 0,
    NBT: 0,
    NBG: 0,
    NO: 0,
    NCO: 0,
    NBH: 0,
    NTS: 0,
    NKL: 0,
  };

  for (let m = 1; m <= 12; m += 1) {
    const monthStartYMD = `${year}-${pad2(m)}-01`;
    const monthDays = new Date(Date.UTC(year, m, 0)).getUTCDate();
    const monthEndYMD = `${year}-${pad2(m)}-${pad2(monthDays)}`;
    const carryOverStart = remCarryOver;
    const seniorityStart = remSeniority;
    const accruedThisMonth = monthlyAccrual[m] ?? 0;

    remAccruedAnnual = roundHalf(remAccruedAnnual + accruedThisMonth);

    let expiredCarryOver = 0;
    if (monthStartYMD > carryOverExpiryDateYMD && remCarryOver > 0) {
      expiredCarryOver = roundHalf(expiredCarryOver + remCarryOver);
      remCarryOver = 0;
    }

    const counts = emptyMonthlyCounters();
    let deductedCarryOver = 0;
    let deductedSeniority = 0;
    let deductedAnnual = 0;

    for (const entry of entriesByMonth.get(m) ?? []) {
      const c = classifyLeaveLedgerCode(entry.shiftCode);
      if (c.NL) counts.NL += c.NL;
      if (c.NBL) counts.NBL += c.NBL;
      if (c.NT) counts.NT += c.NT;
      if (c.NBT) counts.NBT += c.NBT;
      if (c.NBG) counts.NBG += c.NBG;
      if (c.NO) counts.NO += c.NO;
      if (c.NCO) counts.NCO += c.NCO;
      if (c.NBH) counts.NBH += c.NBH;
      if (c.NTS) counts.NTS += c.NTS;
      if (c.NKL) counts.NKL += c.NKL;

      const used = c.TN ?? 0;
      if (used <= 0) continue;
      counts.TN = roundHalf(counts.TN + used);

      if (entry.workDate > carryOverExpiryDateYMD && remCarryOver > 0) {
        expiredCarryOver = roundHalf(expiredCarryOver + remCarryOver);
        remCarryOver = 0;
      }

      let remToDeduct = used;
      if (remToDeduct > 0 && entry.workDate <= carryOverExpiryDateYMD && remCarryOver > 0) {
        const d = roundHalf(Math.min(remCarryOver, remToDeduct));
        remCarryOver = roundHalf(remCarryOver - d);
        remToDeduct = roundHalf(remToDeduct - d);
        deductedCarryOver = roundHalf(deductedCarryOver + d);
      }
      if (remToDeduct > 0 && remSeniority > 0) {
        const d = roundHalf(Math.min(remSeniority, remToDeduct));
        remSeniority = roundHalf(remSeniority - d);
        remToDeduct = roundHalf(remToDeduct - d);
        deductedSeniority = roundHalf(deductedSeniority + d);
      }
      if (remToDeduct > 0) {
        remAccruedAnnual = roundHalf(remAccruedAnnual - remToDeduct);
        deductedAnnual = roundHalf(deductedAnnual + remToDeduct);
      }
    }

    if (monthEndYMD >= carryOverExpiryDateYMD && remCarryOver > 0) {
      expiredCarryOver = roundHalf(expiredCarryOver + remCarryOver);
      remCarryOver = 0;
    }

    runningCumulativeUsedAnnual = roundHalf(runningCumulativeUsedAnnual + counts.TN);
    const futureAnnual = monthlyAccrual.slice(m + 1).reduce((a, b) => a + b, 0);
    const availableEndOfMonth = roundHalf(remCarryOver + remSeniority + remAccruedAnnual);
    const fullYearRemainingEndOfMonth = roundHalf(availableEndOfMonth + futureAnnual);

    ytdTotals.TN = roundHalf(ytdTotals.TN + counts.TN);
    ytdTotals.expiredCarryOver = roundHalf(ytdTotals.expiredCarryOver + expiredCarryOver);
    ytdTotals.NL = roundHalf(ytdTotals.NL + counts.NL);
    ytdTotals.NBL = roundHalf(ytdTotals.NBL + counts.NBL);
    ytdTotals.NT = roundHalf(ytdTotals.NT + counts.NT);
    ytdTotals.NBT = roundHalf(ytdTotals.NBT + counts.NBT);
    ytdTotals.NBG = roundHalf(ytdTotals.NBG + counts.NBG);
    ytdTotals.NO = roundHalf(ytdTotals.NO + counts.NO);
    ytdTotals.NCO = roundHalf(ytdTotals.NCO + counts.NCO);
    ytdTotals.NBH = roundHalf(ytdTotals.NBH + counts.NBH);
    ytdTotals.NTS = roundHalf(ytdTotals.NTS + counts.NTS);
    ytdTotals.NKL = roundHalf(ytdTotals.NKL + counts.NKL);

    months.push({
      month: m,
      carryOverStart,
      seniorityStart,
      annualAccruedThisMonth: accruedThisMonth,
      expiredCarryOver,
      usedAnnualInMonth: counts.TN,
      cumulativeUsedAnnual: runningCumulativeUsedAnnual,
      deductedCarryOver,
      deductedSeniority,
      deductedAnnual,
      carryOverEnd: remCarryOver,
      seniorityEnd: remSeniority,
      annualAccruedEnd: remAccruedAnnual,
      availableEndOfMonth,
      fullYearRemainingEndOfMonth,
      isOverdrawn: fullYearRemainingEndOfMonth < 0,
      counts,
    });
  }

  return {
    year,
    contractDateYMD,
    yearsOfService,
    annualEntitlement,
    seniorityDays,
    carryOverDays,
    carryOverExpiryDateYMD,
    totalEntitlement,
    months,
    ytdTotals,
  };
}
