import fs from 'node:fs';
import ExcelJS from 'exceljs';
import {
  WORK_REPORT_TEAM_LABELS,
  type DailyWorkPlanItem,
  type Employee,
  type LeaveRequest,
  type WorkReportTeamKey,
} from '../../domain/entities.js';
import { LEAVE_SESSION_LABELS, LEAVE_TYPE_LABELS, formatCompHoursNumber } from '../../domain/leave.js';
import { normalizeSearchKey as normalizeName } from '../../shared/text.js';

export interface ApprovedLeaveForPlan {
  request: LeaveRequest;
  employeeCode: string;
  fullName: string;
  teamName: string | null;
}

export interface DailyPlanTemplateRowDef {
  employeeId: string | null;
  employeeCode: string | null;
  employeeDisplayName: string;
}

export interface DailyPlanLayoutBlock {
  teamKey: WorkReportTeamKey;
  teamDisplayName: string;
  shiftTime: string;
  teamBgHex: string;
  teamTextDark: boolean;
  timeBgHex: string;
  task1Header: string;
  task2Header: string;
  task3Header: string;
  noteHeader: string;
  rows: DailyPlanTemplateRowDef[];
}

export interface DailyPlanLayout {
  responsiblePerson: string;
  weatherText: string;
  rainText: string;
  blocks: DailyPlanLayoutBlock[];
}

export interface BuildDailyPlanExcelParams {
  templateFilePath: string | null;
  planDate: string; // YYYY-MM-DD
  items: DailyWorkPlanItem[];
  approvedLeaves: ApprovedLeaveForPlan[];
  employees?: Employee[];
}

export function formatShortPlanEmployeeName(rawName: string): string {
  const trimmed = rawName.trim();
  if (!trimmed) return '';
  // Already formatted in template style ("A. Công", "C. Chinh", "Anh ...", "Chị ...") or general task ("Đầu việc #1")
  if (/^(a|c|anh|chị|chi)\.?\s+/i.test(trimmed) || /^đầu\s+việc\b/i.test(trimmed)) {
    return trimmed;
  }
  // Strip leading employee code prefix like "2026 - Lưu Văn Công" or "BD_NEW_05 - Nguyễn Thị Nguyên"
  const withoutCode = trimmed.replace(/^[A-Za-z0-9_]+\s*-\s*/, '').trim();
  if (!withoutCode) return trimmed;
  if (/^(a|c|anh|chị|chi)\.?\s+/i.test(withoutCode)) {
    return withoutCode;
  }
  const parts = withoutCode.split(/\s+/).filter(Boolean);
  if (parts.length <= 1) return withoutCode;
  const last = parts[parts.length - 1]!;
  const givenName =
    parts.length >= 2 && /^[A-Za-z0-9]$/.test(last)
      ? `${parts[parts.length - 2]} ${last}`
      : last;
  const norm = normalizeName(withoutCode);
  const prefix = norm.includes(' thi ') ? 'C.' : 'A.';
  return `${prefix} ${givenName}`;
}

function formatDdMmYyyy(iso: string): string {
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

function formatLeaveLabelForPlan(leave: ApprovedLeaveForPlan): string {
  const r = leave.request;
  const base =
    r.leaveType === 'COMPENSATORY' && r.compHours
      ? `Nghỉ bù (NB-${formatCompHoursNumber(r.compHours)})`
      : LEAVE_TYPE_LABELS[r.leaveType];
  if (r.session === 'FULL_DAY') return base;
  return `${base} (${LEAVE_SESSION_LABELS[r.session]})`;
}

function teamExcelName(teamKey: WorkReportTeamKey): string {
  if (teamKey === 'TO_MAY') return 'TỔ LÁI MÁY';
  if (teamKey === 'TO_CANH_QUAN') return 'TỔ CẢNH QUAN';
  return 'TỔ PHUN TƯỚI';
}

function classifyEmployeePlanBlock(emp: Employee): 'TỔ LÁI MÁY' | 'TỔ CẢNH QUAN' | 'TỔ PHUN TƯỚI' | 'BẢO VỆ THỰC VẬT' | null {
  const posNorm = normalizeName(emp.position ?? '');
  const teamNorm = normalizeName(emp.teamName ?? '');
  if (posNorm === 'tbp' || posNorm === 'ad') return null;
  if (posNorm === 'bvtv' || (posNorm.includes('bvtv') && !posNorm.includes('phun'))) {
    return 'BẢO VỆ THỰC VẬT';
  }
  if (teamNorm.includes('canh quan') || posNorm.includes('canh quan')) {
    return 'TỔ CẢNH QUAN';
  }
  if (
    teamNorm.includes('phun') ||
    teamNorm.includes('tuoi') ||
    teamNorm.includes('bvtv') ||
    posNorm.includes('phun') ||
    posNorm.includes('tuoi') ||
    posNorm.includes('bvtv')
  ) {
    return 'TỔ PHUN TƯỚI';
  }
  if (teamNorm.includes('may') || posNorm.includes('may')) {
    return 'TỔ LÁI MÁY';
  }
  return 'TỔ LÁI MÁY';
}

function teamKeyFromBlockTitle(title: string): WorkReportTeamKey {
  const norm = normalizeName(title);
  if (norm.includes('canh quan')) return 'TO_CANH_QUAN';
  const hasBvtv = norm.includes('bao ve thuc vat') || norm.includes('bvtv');
  const hasTuoi = norm.includes('phun') || norm.includes('tuoi');
  if (hasBvtv && (!hasTuoi || norm.includes('bao ve thuc vat') || norm.includes('nhom'))) {
    return 'TO_BVTV';
  }
  if (hasTuoi) {
    return 'TO_PHUN_TUOI';
  }
  if (hasBvtv) return 'TO_BVTV';
  return 'TO_MAY';
}

function defaultBlockStyle(title: string): {
  teamBgHex: string;
  teamTextDark: boolean;
  timeBgHex: string;
  shiftTime: string;
  task1Header: string;
  task2Header: string;
  task3Header: string;
  noteHeader: string;
} {
  const norm = normalizeName(title);
  if (norm.includes('canh quan')) {
    return {
      teamBgHex: '#92D050',
      teamTextDark: true,
      timeBgHex: '#D5EDC4',
      shiftTime: '3h00-8h00 và 14h30–17h30',
      task1Header: 'Công việc 1 (3h00-5h00)',
      task2Header: 'Công việc 2 (5h00-8h00)',
      task3Header: 'Công việc 3 (14h30-17h30)',
      noteHeader: 'Ghi chú',
    };
  }
  if (norm.includes('bao ve thuc vat') || norm === 'bvtv') {
    return {
      teamBgHex: '#E2F0D9',
      teamTextDark: true,
      timeBgHex: '#F0F7EA',
      shiftTime: '3h00-7h00 và 14h30–17h30',
      task1Header: 'Công việc 1 (3h00-5h00)',
      task2Header: 'Công việc 2 (5h00-7h00)',
      task3Header: 'Công việc 3 (14h30-17h30)',
      noteHeader: 'Ghi chú',
    };
  }
  if (norm.includes('phun') || norm.includes('tuoi')) {
    return {
      teamBgHex: '#B7E1A1',
      teamTextDark: true,
      timeBgHex: '#E2F2D6',
      shiftTime: '3h00-8h00 và 14h30–17h30',
      task1Header: 'Công việc 1 (3h00-5h00)',
      task2Header: 'Công việc 2 (5h00-8h00)',
      task3Header: 'Công việc 3 (14h30-17h30)',
      noteHeader: 'Ghi chú',
    };
  }
  return {
    teamBgHex: '#548235',
    teamTextDark: false,
    timeBgHex: '#B7DDA0',
    shiftTime: '3h00-8h00 và 14h30–17h30',
    task1Header: 'Công việc 1 (3h00-5h00)',
    task2Header: 'Công việc 2 (5h00-8h00)',
    task3Header: 'Công việc 3 (14h30-17h30)',
    noteHeader: 'Ghi chú',
  };
}

function normalizeTask3Header(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return 'Công việc 3 (14h30-17h30)';
  return trimmed.replace(/^Công\s+việc\s+4\b/i, 'Công việc 3');
}

function cellTextStr(cell: ExcelJS.Cell): string {
  const v = cell.value;
  if (v === null || v === undefined) return '';
  if (typeof v === 'string') return v.trim();
  if (typeof v === 'number' || typeof v === 'boolean') return String(v).trim();
  if (typeof v === 'object') {
    if ('richText' in v && Array.isArray(v.richText)) {
      return v.richText.map((p) => p.text).join('').trim();
    }
    if ('result' in v && v.result !== undefined && v.result !== null) {
      return String(v.result).trim();
    }
  }
  return '';
}

function argbToCssHex(argb: string | undefined): string | null {
  if (!argb) return null;
  const clean = argb.trim().replace(/^#/, '');
  if (clean.length === 8) return `#${clean.slice(2)}`;
  if (clean.length === 6) return `#${clean}`;
  return null;
}

export function buildDefaultPlanLayout(employees: Employee[]): DailyPlanLayout {
  const active = employees.filter((e) => e.isActive);
  const buckets = new Map<
    'TỔ LÁI MÁY' | 'TỔ CẢNH QUAN' | 'TỔ PHUN TƯỚI' | 'BẢO VỆ THỰC VẬT',
    Employee[]
  >([
    ['TỔ LÁI MÁY', []],
    ['TỔ CẢNH QUAN', []],
    ['TỔ PHUN TƯỚI', []],
    ['BẢO VỆ THỰC VẬT', []],
  ]);

  for (const emp of active) {
    const bucketName = classifyEmployeePlanBlock(emp);
    if (!bucketName) continue;
    buckets.get(bucketName)!.push(emp);
  }

  const order: Array<'TỔ LÁI MÁY' | 'TỔ CẢNH QUAN' | 'TỔ PHUN TƯỚI' | 'BẢO VỆ THỰC VẬT'> = [
    'TỔ LÁI MÁY',
    'TỔ CẢNH QUAN',
    'TỔ PHUN TƯỚI',
    'BẢO VỆ THỰC VẬT',
  ];

  const blocks: DailyPlanLayoutBlock[] = [];
  for (const title of order) {
    const list = buckets.get(title) ?? [];
    if (title === 'BẢO VỆ THỰC VẬT' && list.length === 0) continue;
    const style = defaultBlockStyle(title);
    blocks.push({
      teamKey: teamKeyFromBlockTitle(title),
      teamDisplayName: title,
      ...style,
      rows: list.map((emp) => ({
        employeeId: emp.id,
        employeeCode: emp.employeeCode,
        employeeDisplayName: emp.fullName,
      })),
    });
  }

  return {
    responsiblePerson: 'BÙI VĂN TIỀN',
    weatherText: '',
    rainText: '',
    blocks,
  };
}

export async function extractDailyPlanLayout(
  templateFilePath: string | null,
  employees: Employee[],
): Promise<DailyPlanLayout> {
  if (!templateFilePath || !fs.existsSync(templateFilePath)) {
    return buildDefaultPlanLayout(employees);
  }

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(templateFilePath);
  const ws = wb.worksheets[0];
  if (!ws || ws.rowCount < 4) {
    return buildDefaultPlanLayout(employees);
  }

  const activeEmployees = employees.filter((e) => e.isActive);
  const empByCode = new Map(activeEmployees.map((e) => [e.employeeCode.trim().toLowerCase(), e]));
  const empByName = new Map(activeEmployees.map((e) => [normalizeName(e.fullName), e]));
  const claimedEmpIds = new Set<string>();

  const matchTemplateRowToEmployee = (
    displayName: string,
    teamKey: WorkReportTeamKey,
  ): Employee | null => {
    const rawTrim = displayName.trim();
    const byCode = empByCode.get(rawTrim.toLowerCase());
    if (byCode) {
      claimedEmpIds.add(byCode.id);
      return byCode;
    }
    const normFull = normalizeName(rawTrim);
    const exact = empByName.get(normFull);
    if (exact) {
      claimedEmpIds.add(exact.id);
      return exact;
    }

    // Short template names like "C. Chinh", "A. Công", "C. Thơm (A)", "C. Lương Nga", "C. Hương (Green)"
    const rawLowerNfc = rawTrim.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
    const prefixMatch = rawLowerNfc.match(/^(a|anh|c|chi|chị)\.?\s+/i);
    const genderHint: 'M' | 'F' | null = prefixMatch
      ? /^(c|chi|chị)$/i.test(prefixMatch[1]!)
        ? 'F'
        : 'M'
      : null;

    let clean = normFull
      .replace(/^(a|c|anh|chi)\.?\s+/i, '')
      .replace(/\s+/g, ' ')
      .trim();
    const parenMatch = clean.match(/\(([^)]+)\)/);
    const parenHint = parenMatch ? parenMatch[1]!.trim() : '';
    clean = clean.replace(/\([^)]*\)/g, '').replace(/\s+/g, ' ').trim();
    if (!clean) return null;

    const cleanNfc = rawLowerNfc
      .replace(/^(a|anh|c|chi|chị)\.?\s+/i, '')
      .replace(/\([^)]*\)/g, '')
      .replace(/\s+/g, ' ')
      .trim();

    const isTeam3 = teamKey === 'TO_BVTV' || teamKey === 'TO_PHUN_TUOI';
    const teamCandidates = activeEmployees.filter((e) => {
      const b = classifyEmployeePlanBlock(e);
      if (!b) return false;
      const empTeamKey = teamKeyFromBlockTitle(b);
      if (isTeam3) {
        return empTeamKey === 'TO_BVTV' || empTeamKey === 'TO_PHUN_TUOI';
      }
      return empTeamKey === teamKey;
    });
    const searchPool = teamCandidates.length > 0 ? teamCandidates : activeEmployees;

    // Handle explicit suffix like "(A)" or "(B)" -> "Trần Thị Thơm A" vs "Trần Thị Thơm B"
    if (parenHint === 'a' || parenHint === 'b') {
      const targetEnd = `${clean} ${parenHint}`;
      const matched = searchPool.find((e) => normalizeName(e.fullName).endsWith(targetEnd));
      if (matched) {
        claimedEmpIds.add(matched.id);
        return matched;
      }
    }

    // Disambiguate duplicate Hương in Tổ Máy ("C. Hương (Green)" vs "C. Hương (Bunker)")
    if (clean === 'huong' && teamKey === 'TO_MAY') {
      if (parenHint.includes('bunker')) {
        const maiHuong = searchPool.find((e) => normalizeName(e.fullName).includes('mai huong'));
        if (maiHuong) {
          claimedEmpIds.add(maiHuong.id);
          return maiHuong;
        }
      } else if (parenHint.includes('green')) {
        const buiHuong = searchPool.find((e) => normalizeName(e.fullName) === 'bui thi huong');
        if (buiHuong) {
          claimedEmpIds.add(buiHuong.id);
          return buiHuong;
        }
      }
    }

    const cleanTokens = clean.split(' ').filter(Boolean);
    const cleanNfcTokens = cleanNfc.split(' ').filter(Boolean);
    const lastNfcToken = cleanNfcTokens[cleanNfcTokens.length - 1] ?? '';

    const tailMatches = searchPool.filter((e) => {
      const en = normalizeName(e.fullName);
      if (
        en === clean ||
        en.endsWith(` ${clean}`) ||
        en.endsWith(` ${clean} a`) ||
        en.endsWith(` ${clean} b`)
      ) {
        return true;
      }
      // Support surname + given name without middle name, e.g. "C. Lương Nga" -> "Lương Thị Nga"
      if (cleanTokens.length >= 2) {
        const empTokens = en.split(' ').filter(Boolean);
        const lastClean = cleanTokens[cleanTokens.length - 1]!;
        const empLast = empTokens[empTokens.length - 1] ?? '';
        const empPrev = empTokens[empTokens.length - 2] ?? '';
        const givenMatches =
          empLast === lastClean || ((empLast === 'a' || empLast === 'b') && empPrev === lastClean);
        if (!givenMatches) return false;
        let pos = 0;
        for (const tok of cleanTokens) {
          const foundIdx = empTokens.indexOf(tok, pos);
          if (foundIdx === -1) return false;
          pos = foundIdx + 1;
        }
        return true;
      }
      return false;
    });

    if (tailMatches.length === 0) return null;
    if (tailMatches.length === 1) {
      claimedEmpIds.add(tailMatches[0]!.id);
      return tailMatches[0]!;
    }

    const scoreCandidate = (e: Employee): number => {
      let score = 0;
      const en = normalizeName(e.fullName);
      const enNfc = e.fullName.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
      const empNfcTokens = enNfc.split(' ').filter(Boolean);
      const empLastNfc = empNfcTokens[empNfcTokens.length - 1] ?? '';
      const empPrevNfc = empNfcTokens[empNfcTokens.length - 2] ?? '';

      // 1. Exact diacritic match on given name (e.g. "Hùng" vs "Hưng")
      if (
        lastNfcToken &&
        (empLastNfc === lastNfcToken ||
          ((empLastNfc === 'a' || empLastNfc === 'b') && empPrevNfc === lastNfcToken))
      ) {
        score += 100;
      }
      // 2. Gender prefix match ("A." -> male / not Thị, "C." -> female / Thị)
      if (genderHint) {
        const hasThi = en.includes(' thi ');
        if ((genderHint === 'F' && hasThi) || (genderHint === 'M' && !hasThi)) {
          score += 50;
        }
      }
      // 3. Prefer unclaimed employee to prevent duplicate matches across rows
      if (!claimedEmpIds.has(e.id)) {
        score += 20;
      }
      // 4. Exact trailing token without suffix
      if (en.endsWith(` ${clean}`) || en === clean) {
        score += 5;
      }
      return score;
    };

    const best = [...tailMatches].sort((a, b) => scoreCandidate(b) - scoreCandidate(a))[0]!;
    claimedEmpIds.add(best.id);
    return best;
  };

  const responsiblePerson = cellTextStr(ws.getCell(2, 3)) || 'BÙI VĂN TIỀN';
  const weatherText = cellTextStr(ws.getCell(2, 4));
  const rainText = cellTextStr(ws.getCell(2, 7));

  const blocks: DailyPlanLayoutBlock[] = [];
  let currentBlock: DailyPlanLayoutBlock | null = null;

  for (let r = 3; r <= ws.rowCount; r += 1) {
    const colA = cellTextStr(ws.getCell(r, 1));
    const colB = cellTextStr(ws.getCell(r, 2));
    const colC = cellTextStr(ws.getCell(r, 3));
    const colANorm = normalizeName(colA);

    if (colANorm.startsWith('cac diem')) break;
    // Skip leftover auto-appended fallback leave rows from a previously exported workbook
    if (colANorm === 'phong bao duong' || /^\d+\s*-\s*\S+/.test(colC)) {
      continue;
    }

    if (colANorm === 'to') {
      currentBlock = {
        teamKey: 'TO_MAY',
        teamDisplayName: 'TỔ LÁI MÁY',
        shiftTime: '3h00-8h00 và 14h30–17h30',
        teamBgHex: '#548235',
        teamTextDark: false,
        timeBgHex: '#B7DDA0',
        task1Header: cellTextStr(ws.getCell(r, 4)) || 'Công việc 1 (3h00-5h00)',
        task2Header: cellTextStr(ws.getCell(r, 6)) || 'Công việc 2 (5h00-8h00)',
        task3Header: normalizeTask3Header(cellTextStr(ws.getCell(r, 8))),
        noteHeader: cellTextStr(ws.getCell(r, 10)) || 'Ghi chú',
        rows: [],
      };
      blocks.push(currentBlock);
      continue;
    }

    if (!colC) continue;
    if (!currentBlock) {
      const style = defaultBlockStyle(colA || 'TỔ LÁI MÁY');
      currentBlock = {
        teamKey: teamKeyFromBlockTitle(colA),
        teamDisplayName: colA || 'TỔ LÁI MÁY',
        ...style,
        rows: [],
      };
      blocks.push(currentBlock);
    }

    // Update block's team display, time & colors from first data row of that block
    if (currentBlock.rows.length === 0 && colA) {
      const defaults = defaultBlockStyle(colA);
      const fill1 = ws.getCell(r, 1).fill;
      const fill2 = ws.getCell(r, 2).fill;
      const bg1 = fill1 && fill1.type === 'pattern' ? argbToCssHex(fill1.fgColor?.argb) : null;
      const bg2 = fill2 && fill2.type === 'pattern' ? argbToCssHex(fill2.fgColor?.argb) : null;
      currentBlock.teamDisplayName = colA;
      currentBlock.teamKey = teamKeyFromBlockTitle(colA);
      currentBlock.shiftTime = colB || defaults.shiftTime;
      currentBlock.teamBgHex = bg1 ?? defaults.teamBgHex;
      currentBlock.teamTextDark = defaults.teamTextDark;
      currentBlock.timeBgHex = bg2 ?? defaults.timeBgHex;
    }

    const matchedEmp = matchTemplateRowToEmployee(colC, currentBlock.teamKey);
    // Drop rows belonging to inactive/removed employees when active employee list is available
    if (activeEmployees.length > 0 && !matchedEmp) {
      continue;
    }
    currentBlock.rows.push({
      employeeId: matchedEmp?.id ?? null,
      employeeCode: matchedEmp?.employeeCode ?? null,
      employeeDisplayName: colC,
    });
  }

  if (blocks.length === 0 || blocks.every((b) => b.rows.length === 0)) {
    return buildDefaultPlanLayout(employees);
  }

  // Append active employees missing from the Excel template into their matching team block
  if (activeEmployees.length > 0) {
    for (const emp of activeEmployees) {
      if (claimedEmpIds.has(emp.id)) continue;
      const blockName = classifyEmployeePlanBlock(emp);
      if (!blockName) continue;
      const blockTeamKey = teamKeyFromBlockTitle(blockName);
      let targetBlock =
        blocks.find((b) => b.teamDisplayName.trim().toUpperCase() === blockName) ??
        blocks.find((b) => b.teamKey === blockTeamKey);
      if (!targetBlock) {
        const defaults = defaultBlockStyle(blockName);
        targetBlock = {
          teamKey: blockTeamKey,
          teamDisplayName: blockName,
          ...defaults,
          rows: [],
        };
        blocks.push(targetBlock);
      }
      claimedEmpIds.add(emp.id);
      targetBlock.rows.push({
        employeeId: emp.id,
        employeeCode: emp.employeeCode,
        employeeDisplayName: formatShortPlanEmployeeName(emp.fullName),
      });
    }
  }

  return {
    responsiblePerson,
    weatherText,
    rainText,
    blocks,
  };
}

const LEAVE_ONLY_PLAN_TEXT_RE =
  /^(?:nghi(?:\s+(?:tuan|phep|le|bu(?:\s*le|\s*tuan)?|khong\s*luong|bhxh|thai\s*san|che\s*do|om|phep\s*nam|nam))?(?:\s*\([^)]*\))?|bu\s*tuan|cong\s*tac|off|nt|np|nl|nb|nkl|nbg|ncd|ol|p|l)$/i;

/**
 * Returns true if a single daily-plan task string only represents a leave/off status
 * (e.g. "nghỉ lễ.", "Nghỉ tuần", "off", "NT", "NP").
 */
export function isLeaveOnlyPlanText(raw: string | null | undefined): boolean {
  const cleaned = normalizeName(raw ?? '').replace(/[.!?,;:]+$/g, '').trim();
  if (!cleaned) return false;
  return LEAVE_ONLY_PLAN_TEXT_RE.test(cleaned);
}

/**
 * Returns true if a saved daily-plan item assigns actual work (at least one non-empty
 * task slot that is not merely a leave/off label).
 */
export function planItemHasActualWork(
  item: Pick<DailyWorkPlanItem, 'task1' | 'task2' | 'task3'> | null | undefined,
): boolean {
  if (!item) return false;
  const slots = [item.task1, item.task2, item.task3];
  return slots.some((slot) => {
    const trimmed = (slot ?? '').trim();
    return trimmed.length > 0 && !isLeaveOnlyPlanText(trimmed);
  });
}

/**
 * Returns true if the leave entry is a synthetic default weekly-off (`NT`) generated
 * from an unupdated work schedule template rather than an explicit approved leave request.
 */
export function isScheduleDefaultWeeklyLeave(
  leave: Pick<ApprovedLeaveForPlan, 'request'>,
): boolean {
  return (
    leave.request.leaveType === 'WEEKLY' &&
    leave.request.id.startsWith('schedule-nt-')
  );
}

/**
 * When a team leader explicitly assigns actual work in the daily plan for an employee
 * whose only leave entry is a default `NT` from an unupdated work schedule (`schedule-nt-*`),
 * let the work plan take precedence instead of hard-overwriting their tasks with "Nghỉ tuần".
 * Explicit approved leave requests (including `xnt` requests in `leave_requests`) still override.
 */
export function filterEffectiveLeavesForPlanRow(
  rowLeaves: ApprovedLeaveForPlan[],
  savedItem: Pick<DailyWorkPlanItem, 'task1' | 'task2' | 'task3'> | null | undefined,
): {
  effectiveLeaves: ApprovedLeaveForPlan[];
  overriddenWeeklyLeaves: ApprovedLeaveForPlan[];
} {
  if (rowLeaves.length === 0 || !planItemHasActualWork(savedItem)) {
    return { effectiveLeaves: rowLeaves, overriddenWeeklyLeaves: [] };
  }
  const effectiveLeaves: ApprovedLeaveForPlan[] = [];
  const overriddenWeeklyLeaves: ApprovedLeaveForPlan[] = [];
  for (const lv of rowLeaves) {
    if (isScheduleDefaultWeeklyLeave(lv)) {
      overriddenWeeklyLeaves.push(lv);
    } else {
      effectiveLeaves.push(lv);
    }
  }
  return { effectiveLeaves, overriddenWeeklyLeaves };
}

export function applyApprovedLeavesToPlanItem(
  item: Pick<DailyWorkPlanItem, 'task1' | 'task2' | 'task3' | 'note'>,
  leaves: ApprovedLeaveForPlan[],
): { task1: string | null; task2: string | null; task3: string | null; note: string | null } {
  if (leaves.length === 0) {
    return {
      task1: item.task1,
      task2: item.task2,
      task3: item.task3,
      note: item.note,
    };
  }
  const fullLeaves = leaves.filter((l) => l.request.session === 'FULL_DAY');
  const morningLeaves = leaves.filter((l) => l.request.session === 'MORNING');
  const afternoonLeaves = leaves.filter((l) => l.request.session === 'AFTERNOON');

  const allLabels = [...new Set(leaves.map((l) => formatLeaveLabelForPlan(l)))].join(' / ');
  if (fullLeaves.length > 0) {
    const fullLabel = [...new Set(fullLeaves.map((l) => formatLeaveLabelForPlan(l)))].join(' / ');
    return {
      task1: fullLabel,
      task2: fullLabel,
      task3: fullLabel,
      note: item.note || allLabels,
    };
  }

  const morningLabel =
    morningLeaves.length > 0
      ? [...new Set(morningLeaves.map((l) => formatLeaveLabelForPlan(l)))].join(' / ')
      : null;
  const afternoonLabel =
    afternoonLeaves.length > 0
      ? [...new Set(afternoonLeaves.map((l) => formatLeaveLabelForPlan(l)))].join(' / ')
      : null;

  return {
    task1: morningLabel ?? item.task1,
    task2: morningLabel ?? item.task2,
    task3: afternoonLabel ?? item.task3,
    note: item.note || allLabels,
  };
}

export function applyApprovedLeaveToPlanItem(
  item: Pick<DailyWorkPlanItem, 'task1' | 'task2' | 'task3' | 'note'>,
  leave: ApprovedLeaveForPlan,
): { task1: string | null; task2: string | null; task3: string | null; note: string | null } {
  return applyApprovedLeavesToPlanItem(item, [leave]);
}

/**
 * When exporting the daily plan Excel, ensure task1/task2/task3 are cascaded
 * forward when empty (task2 <- task1, task3 <- task2), without mutating stored rules/items.
 * For morning/full-day approved leaves, leave labels in morning cells are not copied into task3.
 */
export function fillEmptyPlanTasksForExcel(
  tasks: { task1: string | null; task2: string | null; task3: string | null },
  leaveOrLeaves?: ApprovedLeaveForPlan | ApprovedLeaveForPlan[],
): { task1: string; task2: string; task3: string } {
  const t1 = (tasks.task1 ?? '').trim();
  let t2 = (tasks.task2 ?? '').trim();
  let t3 = (tasks.task3 ?? '').trim();

  const leaveList = !leaveOrLeaves
    ? []
    : Array.isArray(leaveOrLeaves)
      ? leaveOrLeaves
      : [leaveOrLeaves];
  const skipCascadeFromMorning = leaveList.some(
    (l) => l.request.session === 'FULL_DAY' || l.request.session === 'MORNING',
  );

  if (!t2 && t1 && !skipCascadeFromMorning) {
    t2 = t1;
  }
  if (!t3 && t2 && !skipCascadeFromMorning) {
    t3 = t2;
  }

  return { task1: t1, task2: t2, task3: t3 };
}

function cssHexToArgb(hex: string): string {
  return `FF${hex.replace(/^#/, '').toUpperCase()}`;
}

interface TemplateSheetMeta {
  colWidths: number[];
  fontName: string;
  row1Height: number;
  row2Height: number;
  dataRowHeight: number;
}

async function extractTemplateMeta(templateFilePath: string | null): Promise<TemplateSheetMeta> {
  const defaults: TemplateSheetMeta = {
    colWidths: [15, 22, 19, 38, 6, 38, 6, 38, 6, 18],
    fontName: 'Arial',
    row1Height: 28,
    row2Height: 36,
    dataRowHeight: 22,
  };
  if (!templateFilePath || !fs.existsSync(templateFilePath)) return defaults;

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(templateFilePath);
  const ws = wb.worksheets[0];
  if (!ws) return defaults;

  const colWidths = defaults.colWidths.map((w, i) => ws.getColumn(i + 1).width ?? w);
  const sampleFont = ws.getCell(4, 3).font?.name ?? ws.getCell(3, 1).font?.name ?? defaults.fontName;
  return {
    colWidths,
    fontName: sampleFont,
    row1Height: ws.getRow(1).height ?? defaults.row1Height,
    row2Height: ws.getRow(2).height ?? defaults.row2Height,
    dataRowHeight: ws.getRow(4).height ?? defaults.dataRowHeight,
  };
}

function exactAccentedNameKey(raw: string | null | undefined): string {
  return (raw ?? '').normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
}

function findLeavesForPlanRow(
  rowDef: DailyPlanTemplateRowDef | null,
  savedItem: DailyWorkPlanItem | null,
  leavesByEmpId: Map<string, ApprovedLeaveForPlan[]>,
  leavesByName: Map<string, ApprovedLeaveForPlan[]>,
): ApprovedLeaveForPlan[] {
  const empId = savedItem?.employeeId ?? rowDef?.employeeId;
  if (empId) {
    // Strict match by employeeId — NEVER fall back to fuzzy/unaccented name matching
    return leavesByEmpId.get(empId) ?? [];
  }
  const code = rowDef?.employeeCode?.trim();
  if (code) {
    const codeLower = code.toLowerCase();
    for (const list of leavesByEmpId.values()) {
      if (list[0]?.employeeCode?.trim().toLowerCase() === codeLower) return list;
    }
    return [];
  }
  // Free-text row without employeeId/code: require exact accented full-name match (no diacritic stripping, no substring)
  const targetKey = exactAccentedNameKey(
    savedItem?.employeeDisplayName ?? rowDef?.employeeDisplayName,
  );
  if (!targetKey) return [];
  return leavesByName.get(targetKey) ?? [];
}

function buildDailyPlanWorkbookFromLayout(
  params: BuildDailyPlanExcelParams,
  layout: DailyPlanLayout,
  meta: TemplateSheetMeta,
): ExcelJS.Workbook {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(
    `KH ${params.planDate.slice(8, 10)}-${params.planDate.slice(5, 7)}-${params.planDate.slice(0, 4)}`.slice(
      0,
      31,
    ),
  );

  ws.columns = meta.colWidths.map((width) => ({ width }));

  const borderThin: Partial<ExcelJS.Borders> = {
    top: { style: 'thin', color: { argb: 'FF94A3B8' } },
    left: { style: 'thin', color: { argb: 'FF94A3B8' } },
    bottom: { style: 'thin', color: { argb: 'FF94A3B8' } },
    right: { style: 'thin', color: { argb: 'FF94A3B8' } },
  };

  // Row 1: Title Banner (#1F4E8C) matching original file
  ws.mergeCells('A1:J1');
  ws.getCell('A1').value = `KẾ HOẠCH CÔNG VIỆC NGÀY ${formatDdMmYyyy(params.planDate)}`;
  ws.getCell('A1').font = { name: meta.fontName, bold: true, size: 14, color: { argb: 'FFFFFFFF' } };
  ws.getCell('A1').fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F4E8C' } };
  ws.getCell('A1').alignment = { horizontal: 'center', vertical: 'middle' };
  for (let c = 1; c <= 10; c += 1) ws.getCell(1, c).border = borderThin;
  ws.getRow(1).height = meta.row1Height;

  // Row 2: Responsible person + weather + rain matching form & original file
  ws.mergeCells('A2:B2');
  ws.getCell('A2').value = 'Chịu TN chính:';
  ws.getCell('A2').font = { name: meta.fontName, bold: true, size: 11 };
  ws.getCell('C2').value = layout.responsiblePerson;
  ws.getCell('C2').font = { name: meta.fontName, bold: true, size: 11 };
  ws.mergeCells('D2:F2');
  ws.getCell('D2').value = layout.weatherText;
  ws.getCell('D2').font = { name: meta.fontName, bold: true, size: 10 };
  ws.mergeCells('G2:J2');
  ws.getCell('G2').value = layout.rainText;
  ws.getCell('G2').font = { name: meta.fontName, bold: true, size: 10 };
  for (let c = 1; c <= 10; c += 1) {
    ws.getCell(2, c).alignment = { vertical: 'middle', wrapText: true };
    ws.getCell(2, c).border = borderThin;
  }
  ws.getRow(2).height = meta.row2Height;

  const usedPlanIds = new Set<string>();
  const renderedLeaveEmpIds = new Set<string>();
  const leavesByEmpId = new Map<string, ApprovedLeaveForPlan[]>();
  const leavesByName = new Map<string, ApprovedLeaveForPlan[]>();
  for (const l of params.approvedLeaves) {
    const byId = leavesByEmpId.get(l.request.employeeId) ?? [];
    byId.push(l);
    leavesByEmpId.set(l.request.employeeId, byId);
    const nameKey = exactAccentedNameKey(l.fullName);
    const byName = leavesByName.get(nameKey) ?? [];
    byName.push(l);
    leavesByName.set(nameKey, byName);
  }

  // Match block rows cleanly with the exact same algorithm as DailyPlanSpreadsheet on the web form
  const blockRowsMap = layout.blocks.map((block) => {
    const matchedRows: Array<{
      rowDef: DailyPlanTemplateRowDef | null;
      savedItem: DailyWorkPlanItem | null;
    }> = block.rows.map((rowDef) => {
      const targetNorm = normalizeName(rowDef.employeeDisplayName);
      const matched =
        params.items.find((item) => {
          if (usedPlanIds.has(item.id) || item.teamKey !== block.teamKey) return false;
          if (rowDef.employeeId && item.employeeId === rowDef.employeeId) return true;
          const itemNorm = normalizeName(item.employeeDisplayName);
          return Boolean(targetNorm && (itemNorm === targetNorm || itemNorm.includes(targetNorm)));
        }) ?? null;
      if (matched) usedPlanIds.add(matched.id);
      return { rowDef, savedItem: matched };
    });
    return { block, rows: matchedRows };
  });

  // Attach remaining items (e.g. Zalo submissions or inline additions) to their corresponding team block
  for (const entry of blockRowsMap) {
    const isBvtv = entry.block.teamDisplayName === 'BẢO VỆ THỰC VẬT';
    if (
      isBvtv &&
      blockRowsMap.some(
        (b) => b.block.teamKey === entry.block.teamKey && b.block.teamDisplayName !== 'BẢO VỆ THỰC VẬT',
      )
    ) {
      continue;
    }
    for (const item of params.items) {
      if (usedPlanIds.has(item.id) || item.teamKey !== entry.block.teamKey) continue;
      usedPlanIds.add(item.id);
      entry.rows.push({ rowDef: null, savedItem: item });
    }
  }

  // Pre-attach unmatched team-assigned approved leaves into their corresponding team block
  const preMatchedLeaveEmpIds = new Set<string>();
  for (const entry of blockRowsMap) {
    for (const r of entry.rows) {
      const lvs = findLeavesForPlanRow(r.rowDef, r.savedItem, leavesByEmpId, leavesByName);
      for (const lv of lvs) preMatchedLeaveEmpIds.add(lv.request.employeeId);
    }
  }
  for (const lv of params.approvedLeaves) {
    if (preMatchedLeaveEmpIds.has(lv.request.employeeId)) continue;
    const lvTeamNorm = normalizeName(lv.teamName ?? '');
    if (!lvTeamNorm) continue;
    const lvTeamKey = teamKeyFromBlockTitle(lvTeamNorm);
    const targetBlockEntry =
      blockRowsMap.find(
        (b) =>
          b.block.teamKey === lvTeamKey &&
          b.block.teamDisplayName !== 'BẢO VỆ THỰC VẬT',
      ) ?? blockRowsMap.find((b) => b.block.teamKey === lvTeamKey);
    if (targetBlockEntry) {
      preMatchedLeaveEmpIds.add(lv.request.employeeId);
      targetBlockEntry.rows.push({
        rowDef: {
          employeeId: lv.request.employeeId,
          employeeCode: lv.employeeCode,
          employeeDisplayName: formatShortPlanEmployeeName(lv.fullName),
        },
        savedItem: null,
      });
    }
  }

  let rowIdx = 3;
  for (const { block, rows } of blockRowsMap) {
    const headers = [
      'TỔ',
      'TIME',
      'Nhân viên',
      block.task1Header,
      '%',
      block.task2Header,
      '%',
      block.task3Header,
      '%',
      block.noteHeader,
    ];
    headers.forEach((h, i) => {
      const cell = ws.getCell(rowIdx, i + 1);
      cell.value = h;
      cell.font = { name: meta.fontName, bold: true, size: 10, color: { argb: 'FF000000' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF9DC3E6' } };
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      cell.border = borderThin;
    });
    ws.getRow(rowIdx).height = 24;
    rowIdx += 1;

    const effectiveRows = rows.length > 0 ? rows : [{ rowDef: null, savedItem: null }];
    const blockStart = rowIdx;

    for (const { rowDef, savedItem } of effectiveRows) {
      const rawRowLeaves =
        rowDef || savedItem
          ? findLeavesForPlanRow(rowDef, savedItem, leavesByEmpId, leavesByName)
          : [];
      const { effectiveLeaves: rowLeaves, overriddenWeeklyLeaves } =
        filterEffectiveLeavesForPlanRow(rawRowLeaves, savedItem);
      for (const lv of rowLeaves) renderedLeaveEmpIds.add(lv.request.employeeId);
      for (const lv of overriddenWeeklyLeaves) renderedLeaveEmpIds.add(lv.request.employeeId);
      const hasLeave = rowLeaves.length > 0;

      const merged = hasLeave
        ? applyApprovedLeavesToPlanItem(
            savedItem ?? { task1: null, task2: null, task3: null, note: null },
            rowLeaves,
          )
        : savedItem ?? { task1: '', task2: '', task3: '', note: '' };
      const filledTasks = fillEmptyPlanTasksForExcel(merged, rowLeaves);

      // Always preserve template's short name ("A. Công", "C. Chinh") when matched to a template row;
      // format any extra/appended employee rows into the same short style.
      const displayName = rowDef?.employeeDisplayName
        ? rowDef.employeeDisplayName
        : formatShortPlanEmployeeName(savedItem?.employeeDisplayName ?? '');
      const leaveLabel = hasLeave
        ? [...new Set(rowLeaves.map((l) => formatLeaveLabelForPlan(l)))].join(' / ')
        : null;
      const weeklyOverrideNote =
        overriddenWeeklyLeaves.length > 0 ? 'Lịch đang để NT (có phân công làm)' : null;
      const isFullLeave = rowLeaves.some((l) => l.request.session === 'FULL_DAY');
      const isMorningLeave = rowLeaves.some((l) => l.request.session === 'MORNING');
      const isAfternoonLeave = rowLeaves.some((l) => l.request.session === 'AFTERNOON');

      const vals = [
        block.teamDisplayName,
        block.shiftTime,
        displayName,
        filledTasks.task1,
        savedItem?.task1Pct ?? '',
        filledTasks.task2,
        savedItem?.task2Pct ?? '',
        filledTasks.task3,
        savedItem?.task3Pct ?? '',
        merged.note || leaveLabel || weeklyOverrideNote || '',
      ];
      vals.forEach((v, cIdx) => {
        const cell = ws.getCell(rowIdx, cIdx + 1);
        cell.value = v;
        cell.border = borderThin;
        cell.alignment = {
          horizontal: cIdx === 4 || cIdx === 6 || cIdx === 8 ? 'center' : 'left',
          vertical: 'middle',
          wrapText: true,
        };
        const isLeaveRed =
          (cIdx === 3 && (isFullLeave || isMorningLeave)) ||
          (cIdx === 5 && (isFullLeave || isMorningLeave)) ||
          (cIdx === 7 && (isFullLeave || isAfternoonLeave));
        cell.font = {
          name: meta.fontName,
          size: 10,
          bold: cIdx === 2,
          color: { argb: isLeaveRed ? 'FFDC2626' : 'FF000000' },
        };
        if (hasLeave) {
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFBEB' } };
        }
      });

      const maxTextLen = Math.max(
        filledTasks.task1.length,
        filledTasks.task2.length,
        filledTasks.task3.length,
      );
      ws.getRow(rowIdx).height = maxTextLen > 45 ? Math.max(meta.dataRowHeight, 34) : meta.dataRowHeight;
      rowIdx += 1;
    }

    const blockEnd = rowIdx - 1;
    if (blockEnd >= blockStart) {
      if (blockEnd > blockStart) {
        ws.mergeCells(blockStart, 1, blockEnd, 1);
        ws.mergeCells(blockStart, 2, blockEnd, 2);
      }
      const c1 = ws.getCell(blockStart, 1);
      c1.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: cssHexToArgb(block.teamBgHex) },
      };
      c1.font = {
        name: meta.fontName,
        bold: true,
        size: 10,
        color: { argb: block.teamTextDark ? 'FF111827' : 'FFFFFFFF' },
      };
      c1.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };

      const c2 = ws.getCell(blockStart, 2);
      c2.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: cssHexToArgb(block.timeBgHex) },
      };
      c2.font = { name: meta.fontName, size: 10, color: { argb: 'FF000000' } };
      c2.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    }
  }

  // Remaining items not attached to any block
  for (const item of params.items) {
    if (usedPlanIds.has(item.id)) continue;
    const rawRowLeaves = findLeavesForPlanRow(null, item, leavesByEmpId, leavesByName);
    const { effectiveLeaves: rowLeaves, overriddenWeeklyLeaves } =
      filterEffectiveLeavesForPlanRow(rawRowLeaves, item);
    for (const lv of rowLeaves) renderedLeaveEmpIds.add(lv.request.employeeId);
    for (const lv of overriddenWeeklyLeaves) renderedLeaveEmpIds.add(lv.request.employeeId);
    const merged = rowLeaves.length > 0 ? applyApprovedLeavesToPlanItem(item, rowLeaves) : item;
    const filledTasks = fillEmptyPlanTasksForExcel(merged, rowLeaves);
    const weeklyOverrideNote =
      overriddenWeeklyLeaves.length > 0 ? 'Lịch đang để NT (có phân công làm)' : null;
    const vals = [
      teamExcelName(item.teamKey),
      item.shiftTime ?? '3h00-8h00 và 14h30–17h30',
      formatShortPlanEmployeeName(item.employeeDisplayName),
      filledTasks.task1,
      item.task1Pct ?? '',
      filledTasks.task2,
      item.task2Pct ?? '',
      filledTasks.task3,
      item.task3Pct ?? '',
      merged.note || weeklyOverrideNote || '',
    ];
    vals.forEach((v, idx) => {
      const cell = ws.getCell(rowIdx, idx + 1);
      cell.value = v;
      cell.font = { name: meta.fontName, size: 10, bold: idx === 2 };
      cell.alignment = { vertical: 'middle', wrapText: true };
      cell.border = borderThin;
    });
    ws.getRow(rowIdx).height = meta.dataRowHeight;
    rowIdx += 1;
  }

  // Fallback unmatched approved leaves (matches bottom rows shown on web form)
  for (const [empId, empLeaves] of leavesByEmpId.entries()) {
    if (renderedLeaveEmpIds.has(empId)) continue;
    const primary = empLeaves[0]!;
    if ((primary.employeeCode ?? '').trim().toLowerCase() === 'admin') continue;
    const merged = applyApprovedLeavesToPlanItem(
      { task1: null, task2: null, task3: null, note: null },
      empLeaves,
    );
    const label = [...new Set(empLeaves.map((l) => formatLeaveLabelForPlan(l)))].join(' / ');
    const vals = [
      primary.teamName ?? 'Phòng Bảo Dưỡng',
      'Tự động đồng bộ',
      formatShortPlanEmployeeName(primary.fullName),
      merged.task1 ?? '',
      '',
      merged.task2 ?? '',
      '',
      merged.task3 ?? '',
      '',
      merged.note ?? label,
    ];
    vals.forEach((v, idx) => {
      const cell = ws.getCell(rowIdx, idx + 1);
      cell.value = v;
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFBEB' } };
      cell.font = {
        name: meta.fontName,
        size: 10,
        bold: idx === 2 || idx === 3 || idx === 5 || idx === 7,
        color: { argb: idx >= 3 && idx <= 9 ? 'FF92400E' : 'FF000000' },
      };
      cell.alignment = { vertical: 'middle', wrapText: true };
      cell.border = borderThin;
    });
    ws.getRow(rowIdx).height = meta.dataRowHeight;
    rowIdx += 1;
  }

  return wb;
}

export async function buildDailyPlanExcelCopy(params: BuildDailyPlanExcelParams): Promise<Buffer> {
  const layout = await extractDailyPlanLayout(params.templateFilePath, params.employees ?? []);
  const meta = await extractTemplateMeta(params.templateFilePath);
  const wb = buildDailyPlanWorkbookFromLayout(params, layout, meta);
  return Buffer.from(await wb.xlsx.writeBuffer());
}
