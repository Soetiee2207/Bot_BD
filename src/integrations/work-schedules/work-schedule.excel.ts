import fs from 'node:fs';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import type { Employee, LeaveRequest } from '../../domain/entities.js';
import {
  LEAVE_SESSION_LABELS,
  LEAVE_TYPE_LABELS,
  formatCompHoursNumber,
  formatLeaveExcelSymbol,
  type LeaveSession,
  type LeaveType,
} from '../../domain/leave.js';
import { ValidationError } from '../../shared/errors.js';
import { extractCellText } from '../../shared/excel.js';
import { stripVietnameseDiacritics } from '../../shared/text.js';
import type { WorkScheduleWeekRange } from './work-schedule.calendar.js';

export interface ParsedShiftCell {
  value: string;
  bgColor: string | null;
  textColor: string | null;
  bold: boolean;
}

export interface ParsedWorkScheduleRow {
  rowNumber: number;
  stt: string;
  fullName: string;
  employeeCode: string;
  position: string;
  defaultShifts: ParsedShiftCell[]; // 7 entries (Mon..Sun)
  defaultNote: string;
  isDynamicEmployee?: boolean;
  employeeId?: string | null;
}

export type DepartmentEmployeeWithDeleted = Employee & {
  isDeleted: boolean;
  originalEmployeeCode: string;
};

export interface ParsedLegendItem {
  description: string;
  code: string;
  bgColor: string | null;
}

export interface ParsedWorkScheduleTemplate {
  sheetName: string;
  companyName: string;
  scheduleTitle: string;
  layout: {
    headerStartRow: number;
    dayHeaderRow: number;
    dateRow: number;
    dataStartRow: number;
    dataEndRow: number;
    sttCol: number | null;
    fullNameCol: number;
    employeeCodeCol: number | null;
    positionCol: number | null;
    dayCols: number[]; // length 7
    totalNbCol: number | null;
    totalNpCol: number | null;
    noteCol: number | null;
    titleCellAddr: string | null;
    monthCellAddr: string | null;
  };
  rows: ParsedWorkScheduleRow[];
  legend: {
    items: ParsedLegendItem[];
    notes: string[];
  };
}

export interface ApprovedLeaveWithEmployee {
  request: LeaveRequest;
  employeeCode: string;
  fullName: string;
}

export interface ApprovedOvertimeWithEmployee {
  id: string;
  employeeCode: string;
  fullName: string;
  workDate: string;
  startTime: string | null;
  endTime: string | null;
  hours: number;
  workDescription: string;
}

export interface OvertimeCellSummary {
  totalHours: number;
  entries: Array<{
    id: string;
    startTime: string | null;
    endTime: string | null;
    hours: number;
    workDescription: string;
  }>;
}

export interface ManualScheduleCellOverride {
  employeeId?: string | null;
  employeeCode: string;
  fullName: string;
  workDate: string; // YYYY-MM-DD
  shiftCode: string;
  cellNote?: string | null;
  updatedAt?: string | null;
}

export interface BuildWeeklyCopyParams {
  templateFilePath: string;
  parsedTemplate: ParsedWorkScheduleTemplate;
  weekRange: WorkScheduleWeekRange;
  approvedLeaves: ApprovedLeaveWithEmployee[];
  overtimeRecords?: ApprovedOvertimeWithEmployee[];
  hiddenTemplateRowNumbers?: number[];
  manualCellOverrides?: ManualScheduleCellOverride[];
}

const OFFICE_THEME_COLORS: Record<number, string> = {
  0: 'FFFFFF',
  1: '000000',
  2: 'E7E6E6',
  3: '44546A',
  4: '4472C4',
  5: 'ED7D31',
  6: 'A5A5A5',
  7: 'FFC000',
  8: '5B9BD5',
  9: '70AD47',
};

function applyTint(hex6: string, tint?: number): string {
  if (tint === undefined || tint === 0) return `#${hex6}`;
  const r = parseInt(hex6.slice(0, 2), 16);
  const g = parseInt(hex6.slice(2, 4), 16);
  const b = parseInt(hex6.slice(4, 6), 16);
  const adjust = (channel: number): number => {
    if (tint < 0) return Math.round(channel * (1 + tint));
    return Math.round(channel * (1 - tint) + 255 * tint);
  };
  const toHex = (n: number): string =>
    Math.max(0, Math.min(255, n)).toString(16).padStart(2, '0').toUpperCase();
  return `#${toHex(adjust(r))}${toHex(adjust(g))}${toHex(adjust(b))}`;
}

function resolveExcelColor(color?: Partial<ExcelJS.Color> & { theme?: number; tint?: number }): string | null {
  if (!color) return null;
  if (color.argb && /^[0-9A-Fa-f]{8}$/.test(color.argb)) {
    const hex6 = color.argb.slice(2).toUpperCase();
    return `#${hex6}`;
  }
  if (color.argb && /^[0-9A-Fa-f]{6}$/.test(color.argb)) {
    return `#${color.argb.toUpperCase()}`;
  }
  if (typeof color.theme === 'number' && OFFICE_THEME_COLORS[color.theme]) {
    const base = OFFICE_THEME_COLORS[color.theme]!;
    if (color.theme === 0 && (color.tint === undefined || color.tint === 0)) {
      return null; // Default white background
    }
    return applyTint(base, color.tint);
  }
  return null;
}

function normalizeHeaderText(text: string): string {
  return stripVietnameseDiacritics(text).replace(/\s+/g, ' ').trim().toUpperCase();
}

export function normalizeEmployeeNameKey(name: string): string {
  return name.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();
}

export function normalizeEmployeeCodeKey(code: string): string {
  return code.trim().replace(/\s+/g, '').toLowerCase();
}

export function isNewEmployeePlaceholder(code: string): boolean {
  const norm = normalizeHeaderText(code);
  return norm.length === 0 || norm === 'NV MOI' || norm === 'MOI';
}

/**
 * Sorts any employee-like array into the exact row order of an active WorkSchedule template
 * (TBP -> AD -> Tổ Phun tưới & BVTV -> Tổ Cảnh quan -> Tổ Lái máy).
 * Employees not present in the template are placed at the end sorted by employeeCode.
 */
export function sortEmployeesByTemplateOrder<
  T extends { employeeCode: string; fullName: string },
>(items: T[], templateRows: ReadonlyArray<Pick<ParsedWorkScheduleRow, 'employeeCode' | 'fullName'>>): T[] {
  const rankByCode = new Map<string, number>();
  const rankByName = new Map<string, number>();
  templateRows.forEach((row, idx) => {
    if (!isNewEmployeePlaceholder(row.employeeCode)) {
      const ck = normalizeEmployeeCodeKey(row.employeeCode);
      if (ck && !rankByCode.has(ck)) rankByCode.set(ck, idx);
    }
    const nk = normalizeEmployeeNameKey(row.fullName);
    if (nk && !rankByName.has(nk)) rankByName.set(nk, idx);
  });

  const getRank = (item: T): number => {
    const ck = normalizeEmployeeCodeKey(item.employeeCode);
    if (ck && rankByCode.has(ck)) return rankByCode.get(ck)!;
    const nk = normalizeEmployeeNameKey(item.fullName);
    if (nk && rankByName.has(nk)) return rankByName.get(nk)!;
    return Number.MAX_SAFE_INTEGER;
  };

  return [...items].sort((a, b) => {
    const ra = getRank(a);
    const rb = getRank(b);
    if (ra !== rb) return ra - rb;
    return a.employeeCode.localeCompare(b.employeeCode, 'vi', { numeric: true });
  });
}

function isPlaceholderRowName(name: string): boolean {
  const norm = normalizeHeaderText(name);
  return (
    norm.length === 0 ||
    norm.startsWith('TONG') ||
    norm.startsWith('GHI CHU') ||
    norm.startsWith('NGUOI LAP') ||
    norm.startsWith('TRUONG BO PHAN')
  );
}

export function isValidXlsxBuffer(buf: Buffer): boolean {
  return buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b;
}

export async function parseWorkScheduleTemplate(buffer: Buffer): Promise<ParsedWorkScheduleTemplate> {
  if (!isValidXlsxBuffer(buffer)) {
    throw new ValidationError('File tải lên không phải định dạng Excel (.xlsx) hợp lệ.');
  }

  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer as unknown as ExcelJS.Buffer);
  } catch {
    throw new ValidationError('Không thể đọc file Excel (.xlsx). Vui lòng kiểm tra lại file.');
  }

  const ws = workbook.worksheets[0];
  if (!ws) {
    throw new ValidationError('File Excel không có sheet dữ liệu nào.');
  }

  const maxScanRows = Math.min(ws.rowCount || 30, 25);
  const maxScanCols = Math.min(ws.columnCount || 30, 30);

  let headerStartRow = -1;
  let dayHeaderRow = -1;
  let fullNameCol = -1;
  let sttCol: number | null = null;
  let employeeCodeCol: number | null = null;
  let positionCol: number | null = null;
  let totalNbCol: number | null = null;
  let totalNpCol: number | null = null;
  let noteCol: number | null = null;
  let dayCols: number[] = [];

  for (let r = 1; r <= maxScanRows; r += 1) {
    for (let c = 1; c <= maxScanCols; c += 1) {
      const norm = normalizeHeaderText(extractCellText(ws.getCell(r, c)));
      if (norm === 'HO VA TEN' || norm === 'HO TEN') {
        if (headerStartRow === -1) headerStartRow = r;
        fullNameCol = c;
      }
      if (norm === 'TT' || norm === 'STT') sttCol ??= c;
      if (norm === 'MA NV' || norm === 'MANV') employeeCodeCol ??= c;
      if (norm === 'CHUC VU') positionCol ??= c;
      if (norm.includes('TONG') && norm.includes('NB')) totalNbCol ??= c;
      if (norm.includes('TONG') && norm.includes('NP')) totalNpCol ??= c;
      if (norm === 'GHI CHU') noteCol ??= c;
    }

    // Check if this row contains Thứ 2 .. Chủ nhật
    const rowDayCols: Array<{ idx: number; col: number }> = [];
    for (let c = 1; c <= maxScanCols; c += 1) {
      const norm = normalizeHeaderText(extractCellText(ws.getCell(r, c)));
      if (/^THU\s*2\b/.test(norm)) rowDayCols.push({ idx: 0, col: c });
      else if (/^THU\s*3\b/.test(norm)) rowDayCols.push({ idx: 1, col: c });
      else if (/^THU\s*4\b/.test(norm)) rowDayCols.push({ idx: 2, col: c });
      else if (/^THU\s*5\b/.test(norm)) rowDayCols.push({ idx: 3, col: c });
      else if (/^THU\s*6\b/.test(norm)) rowDayCols.push({ idx: 4, col: c });
      else if (/^THU\s*7\b/.test(norm)) rowDayCols.push({ idx: 5, col: c });
      else if (/^CHU\s*NHAT\b|^CN\b/.test(norm)) rowDayCols.push({ idx: 6, col: c });
    }
    if (rowDayCols.length === 7 && dayCols.length === 0) {
      dayHeaderRow = r;
      dayCols = rowDayCols.sort((a, b) => a.idx - b.idx).map((d) => d.col);
    }
  }

  if (fullNameCol === -1 || dayCols.length !== 7 || dayHeaderRow === -1) {
    throw new ValidationError(
      'Mẫu Excel chưa đúng chuẩn cột: cần có cột "HỌ VÀ TÊN" và đủ 7 cột "THỨ 2" đến "CHỦ NHẬT".',
    );
  }

  // Date row is usually immediately below dayHeaderRow (if it contains dates or weekday dates)
  let dateRow = dayHeaderRow + 1;
  const firstDayCellNext = ws.getCell(dateRow, dayCols[0]!).value;
  const looksLikeDateRow =
    firstDayCellNext instanceof Date ||
    /^\d{1,2}\/\d{1,2}/.test(extractCellText(ws.getCell(dateRow, dayCols[0]!))) ||
    normalizeHeaderText(extractCellText(ws.getCell(dateRow, fullNameCol))) === 'HO VA TEN';
  if (!looksLikeDateRow) {
    dateRow = dayHeaderRow;
  }

  const dataStartRow = dateRow + 1;

  // Locate companyName, scheduleTitle, titleCellAddr, monthCellAddr
  let companyName = '';
  let scheduleTitle = '';
  let titleCellAddr: string | null = null;
  let monthCellAddr: string | null = null;

  for (let r = 1; r < headerStartRow; r += 1) {
    for (let c = 1; c <= maxScanCols; c += 1) {
      const cell = ws.getCell(r, c);
      if (cell.isMerged && cell.master !== cell) continue;
      const text = extractCellText(cell);
      if (!text) continue;
      const norm = normalizeHeaderText(text);
      if (!companyName && (norm.includes('CONG TY') || r <= 2)) {
        companyName = text;
      } else if (!titleCellAddr && (norm.includes('LICH') || norm.includes('TUAN'))) {
        scheduleTitle = text;
        titleCellAddr = cell.address;
      }
    }
  }

  for (let r = headerStartRow; r <= dateRow; r += 1) {
    for (const col of dayCols) {
      const cell = ws.getCell(r, col);
      if (cell.isMerged && cell.master !== cell) continue;
      const norm = normalizeHeaderText(extractCellText(cell));
      if (norm.includes('LICH THANG') || norm.includes('THANG')) {
        monthCellAddr = cell.address;
        break;
      }
    }
    if (monthCellAddr) break;
  }

  // Parse employee rows
  const rows: ParsedWorkScheduleRow[] = [];
  let dataEndRow = dataStartRow - 1;
  for (let r = dataStartRow; r <= ws.rowCount; r += 1) {
    const fullName = extractCellText(ws.getCell(r, fullNameCol));
    if (!fullName) {
      if (rows.length > 0) {
        // Allow at most 1 blank spacer, stop if trailing footer starts or no more names
        const nextName = r + 1 <= ws.rowCount ? extractCellText(ws.getCell(r + 1, fullNameCol)) : '';
        if (!nextName) break;
      }
      continue;
    }
    if (isPlaceholderRowName(fullName)) {
      break;
    }

    const stt = sttCol ? extractCellText(ws.getCell(r, sttCol)) || String(rows.length + 1) : String(rows.length + 1);
    const employeeCode = employeeCodeCol ? extractCellText(ws.getCell(r, employeeCodeCol)) : '';
    const position = positionCol ? extractCellText(ws.getCell(r, positionCol)) : '';
    const defaultNote = noteCol ? extractCellText(ws.getCell(r, noteCol)) : '';

    const defaultShifts: ParsedShiftCell[] = dayCols.map((col) => {
      const c = ws.getCell(r, col);
      const fill = c.fill as ExcelJS.FillPattern | undefined;
      const bgColor =
        fill && fill.type === 'pattern' && fill.pattern !== 'none'
          ? resolveExcelColor(fill.fgColor as Partial<ExcelJS.Color> & { theme?: number; tint?: number })
          : null;
      const textColor = resolveExcelColor(c.font?.color as Partial<ExcelJS.Color> & { theme?: number; tint?: number });
      return {
        value: extractCellText(c),
        bgColor,
        textColor,
        bold: Boolean(c.font?.bold),
      };
    });

    rows.push({
      rowNumber: r,
      stt,
      fullName,
      employeeCode,
      position,
      defaultShifts,
      defaultNote,
    });
    dataEndRow = r;
  }

  if (rows.length === 0) {
    throw new ValidationError('Không tìm thấy dòng nhân viên nào trong file Excel tải lên.');
  }

  // Parse Legend area (right of main table)
  const rightBoundaryCol = Math.max(...dayCols, totalNbCol ?? 0, totalNpCol ?? 0, noteCol ?? 0);
  const legend = parseLegendArea(ws, rightBoundaryCol + 1);

  return {
    sheetName: ws.name,
    companyName,
    scheduleTitle,
    layout: {
      headerStartRow,
      dayHeaderRow,
      dateRow,
      dataStartRow,
      dataEndRow,
      sttCol,
      fullNameCol,
      employeeCodeCol,
      positionCol,
      dayCols,
      totalNbCol,
      totalNpCol,
      noteCol,
      titleCellAddr,
      monthCellAddr,
    },
    rows,
    legend,
  };
}

function parseLegendArea(
  ws: ExcelJS.Worksheet,
  startCol: number,
): { items: ParsedLegendItem[]; notes: string[] } {
  const items: ParsedLegendItem[] = [];
  const notes: string[] = [];
  const seenPairs = new Set<string>();
  const seenNotes = new Set<string>();

  for (let r = 1; r <= Math.min(ws.rowCount, 40); r += 1) {
    for (let c = startCol; c <= ws.columnCount; c += 1) {
      const cell = ws.getCell(r, c);
      if (cell.isMerged && cell.master !== cell) continue;
      const text = extractCellText(cell);
      if (!text) continue;
      const norm = normalizeHeaderText(text);

      if (norm.startsWith('LUU Y:')) {
        for (const line of text.split('\n')) {
          const clean = line.trim();
          if (clean && !seenNotes.has(clean)) {
            seenNotes.add(clean);
            notes.push(clean);
          }
        }
        continue;
      }

      if (norm.startsWith('KY HIEU') || norm.startsWith('CA LAM VIEC')) continue;

      // Pair pattern: description in column c, short code (<= 10 chars) in column c + 1
      const nextCell = c + 1 <= ws.columnCount ? ws.getCell(r, c + 1) : null;
      const codeText = nextCell ? extractCellText(nextCell) : '';
      if (
        text.length > 2 &&
        codeText.length >= 1 &&
        codeText.length <= 10 &&
        !normalizeHeaderText(codeText).startsWith('CA LAM VIEC')
      ) {
        const key = `${codeText}|${text}`;
        if (!seenPairs.has(key)) {
          seenPairs.add(key);
          const fill = nextCell?.fill as ExcelJS.FillPattern | undefined;
          const bgColor =
            fill && fill.type === 'pattern' && fill.pattern !== 'none'
              ? resolveExcelColor(fill.fgColor as Partial<ExcelJS.Color> & { theme?: number; tint?: number })
              : null;
          items.push({ description: text, code: codeText, bgColor });
        }
      }
    }
  }

  return { items, notes };
}

export interface CellOverrideSummary {
  symbol: string;
  latestDecisionAt?: string | null;
  leaves: Array<{
    id: string;
    leaveType: LeaveType;
    leaveTypeLabel: string;
    session: LeaveSession;
    sessionLabel: string;
    symbol: string;
    reason: string | null;
  }>;
}

export interface WeeklySwapReplacement {
  shift: ParsedShiftCell;
  sourceDayIdx: number;
}

export const WORK_SCHEDULE_COLORS = {
  NT: { argb: 'FFA8DFBA', hex: '#A8DFBA' }, // xanh lá bạc hà dịu đúng ảnh chuẩn
  NP: { argb: 'FFF5B7C0', hex: '#F5B7C0' }, // hồng phấn đúng ảnh chuẩn
  NB: { argb: 'FFFFF2CC', hex: '#FFF2CC' }, // vàng kem đúng ảnh chuẩn
  L: { argb: 'FF92D050', hex: '#92D050' }, // xanh lá tươi cho nghỉ lễ L / 1/2L
  HALF_A: { argb: 'FFF8CBAD', hex: '#F8CBAD' }, // cam đào nhạt cho 1/2A
  WORK: { argb: 'FFFFFFFF', hex: '#FFFFFF' }, // trắng cho ca thường
  WORK_G5: { argb: 'FFC5E0B4', hex: '#C5E0B4' }, // xanh nhạt cho G5-9
  WORK_WARM: { argb: 'FFFFF2CC', hex: '#FFF2CC' }, // vàng kem cho G5
  OTHER_LEAVE: { argb: 'FFF5B7C0', hex: '#F5B7C0' }, // hồng phấn cho các loại nghỉ khác
} as const;

export function getWorkScheduleFillArgb(shiftCode: string): string {
  const up = shiftCode.trim().toUpperCase().replace(/\s+/g, '');
  if (!up) return 'FFFFFFFF';
  if (up === 'NT' || up === '1/2NT') return WORK_SCHEDULE_COLORS.NT.argb;
  if (up === 'L' || up === 'NL' || up === '1/2L' || up === '1/2L-C' || up === '1/2NL' || up === 'BL' || up === 'NBL') {
    return WORK_SCHEDULE_COLORS.L.argb;
  }
  if (up === 'NP' || up === '1/2NP' || up === '1/2P' || up === 'P') return WORK_SCHEDULE_COLORS.NP.argb;
  if (up.startsWith('NB') || up === 'BT' || up === 'NBT') return WORK_SCHEDULE_COLORS.NB.argb;
  if (up === 'OL' || up === '1/2OL' || up === 'NKL' || up === '1/2NKL' || up === 'BH' || up === 'NBH' || up === 'TS' || up === 'NTS' || up === 'NO' || up === 'NỐ' || up === 'NCỐ') {
    return WORK_SCHEDULE_COLORS.OTHER_LEAVE.argb;
  }
  if (up === '1/2A') return WORK_SCHEDULE_COLORS.HALF_A.argb;
  if (up === 'G5-9') return WORK_SCHEDULE_COLORS.WORK_G5.argb;
  if (up === 'G5') return WORK_SCHEDULE_COLORS.WORK_WARM.argb;
  return WORK_SCHEDULE_COLORS.WORK.argb;
}

export function extractWeeklyImportDates(buffer: Buffer): Promise<{
  parsed: ParsedWorkScheduleTemplate;
  dates: string[];
}> {
  return (async () => {
    const parsed = await parseWorkScheduleTemplate(buffer);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer as unknown as ExcelJS.Buffer);
    const ws = workbook.getWorksheet(parsed.sheetName) ?? workbook.worksheets[0];
    const dates: string[] = [];
    if (ws && parsed.layout.dateRow !== parsed.layout.dayHeaderRow) {
      for (const col of parsed.layout.dayCols) {
        const cell = ws.getCell(parsed.layout.dateRow, col);
        const val = cell.value;
        if (val instanceof Date && !Number.isNaN(val.getTime())) {
          dates.push(val.toISOString().slice(0, 10));
        } else {
          const text = extractCellText(cell);
          const m = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/.exec(text);
          if (m) {
            const d = String(Number(m[1])).padStart(2, '0');
            const mo = String(Number(m[2])).padStart(2, '0');
            const yRaw = m[3]!;
            const y = yRaw.length === 2 ? `20${yRaw}` : yRaw;
            dates.push(`${y}-${mo}-${d}`);
          } else {
            dates.push('');
          }
        }
      }
    }
    return { parsed, dates };
  })();
}

// Tuần chuẩn 21/12/2026 (Thứ 2) -> 27/12/2026 (Chủ nhật) = ISO week 2026-W52
export const WEEKLY_NT_ROTATION_ANCHOR_MONDAY = '2026-12-21';

// Danh sách nhân viên ngoại trừ, luôn giữ nguyên lịch mẫu (không đảo T7/CN)
const EXCLUDED_WEEKEND_ROTATION_NAMES = new Set([
  'bui van tien',
  'nguyen thi kim ngan',
]);

function normalizePersonNameForExclusion(name: string): string {
  return stripVietnameseDiacritics(name).replace(/\s+/g, ' ').trim().toLowerCase();
}

function parseIsoUtcMs(isoDate: string): number {
  const [y, m, d] = isoDate.split('-').map(Number);
  return Date.UTC(y!, m! - 1, d!);
}

export function isOddRotationWeek(weekStartIso: string): boolean {
  const targetUtcMs = parseIsoUtcMs(weekStartIso);
  const anchorUtcMs = parseIsoUtcMs(WEEKLY_NT_ROTATION_ANCHOR_MONDAY);
  const weekDiff = Math.round((targetUtcMs - anchorUtcMs) / (7 * 24 * 60 * 60 * 1000));
  return Math.abs(weekDiff) % 2 === 1;
}

export function isDefaultWeeklyOffCell(value: string): boolean {
  return value.trim().toUpperCase() === 'NT';
}

export function isEligibleForWeekendNtRotation(row: ParsedWorkScheduleRow): boolean {
  if (EXCLUDED_WEEKEND_ROTATION_NAMES.has(normalizePersonNameForExclusion(row.fullName))) {
    return false;
  }
  const sat = row.defaultShifts[5];
  const sun = row.defaultShifts[6];
  const satIsNt = Boolean(sat && isDefaultWeeklyOffCell(sat.value));
  const sunIsNt = Boolean(sun && isDefaultWeeklyOffCell(sun.value));
  return satIsNt !== sunIsNt;
}

export function getEffectiveBaseShiftsForWeek(
  row: ParsedWorkScheduleRow,
  weekRange: WorkScheduleWeekRange,
): { shifts: ParsedShiftCell[]; isWeekendRotated: boolean } {
  if (isOddRotationWeek(weekRange.weekStart) && isEligibleForWeekendNtRotation(row)) {
    const rotated = [...row.defaultShifts];
    const sat = row.defaultShifts[5]!;
    const sun = row.defaultShifts[6]!;
    rotated[5] = sun;
    rotated[6] = sat;
    return { shifts: rotated, isWeekendRotated: true };
  }
  return { shifts: row.defaultShifts, isWeekendRotated: false };
}

function resolveWeekendReplacementShift(
  effectiveShifts: ParsedShiftCell[],
  defaultNtDayIdx: number,
): WeeklySwapReplacement | null {
  if (defaultNtDayIdx === 5) {
    const sunday = effectiveShifts[6];
    if (sunday && sunday.value.trim() && !isDefaultWeeklyOffCell(sunday.value)) {
      return { shift: sunday, sourceDayIdx: 6 };
    }
  } else if (defaultNtDayIdx === 6) {
    const saturday = effectiveShifts[5];
    if (saturday && saturday.value.trim() && !isDefaultWeeklyOffCell(saturday.value)) {
      return { shift: saturday, sourceDayIdx: 5 };
    }
  }

  // Fallback: most frequent working shift (non-empty, non-NT) in the employee's effective week
  const counts = new Map<string, { count: number; shift: ParsedShiftCell; sourceDayIdx: number }>();
  for (let idx = 0; idx < effectiveShifts.length; idx += 1) {
    const s = effectiveShifts[idx]!;
    const val = s.value.trim();
    if (!val || isDefaultWeeklyOffCell(val)) continue;
    const prev = counts.get(val);
    if (prev) {
      prev.count += 1;
    } else {
      counts.set(val, { count: 1, shift: s, sourceDayIdx: idx });
    }
  }
  let best: { count: number; shift: ParsedShiftCell; sourceDayIdx: number } | null = null;
  for (const entry of counts.values()) {
    if (!best || entry.count > best.count) {
      best = entry;
    }
  }
  return best ? { shift: best.shift, sourceDayIdx: best.sourceDayIdx } : null;
}

export function buildLeaveOverridesMap(
  parsedTemplate: ParsedWorkScheduleTemplate,
  weekRange: WorkScheduleWeekRange,
  approvedLeaves: ApprovedLeaveWithEmployee[],
): {
  overridesByRowDay: Map<string, CellOverrideSummary>;
  totalsByRow: Map<number, { totalNb: number; totalNp: number }>;
  weeklySwapsByRowDay: Map<string, WeeklySwapReplacement>;
} {
  const rowByCode = new Map<string, ParsedWorkScheduleRow>();
  const rowByName = new Map<string, ParsedWorkScheduleRow>();

  for (const row of parsedTemplate.rows) {
    if (!isNewEmployeePlaceholder(row.employeeCode)) {
      rowByCode.set(normalizeEmployeeCodeKey(row.employeeCode), row);
    }
    const nameKey = normalizeEmployeeNameKey(row.fullName);
    if (nameKey && !rowByName.has(nameKey)) {
      rowByName.set(nameKey, row);
    }
  }

  const rawByRowDay = new Map<
    string,
    Array<{
      request: LeaveRequest;
      symbol: string;
    }>
  >();

  const totalsByRow = new Map<number, { totalNb: number; totalNp: number }>();
  const approvedWeeklyDayIndicesByRow = new Map<number, Set<number>>();

  for (const item of approvedLeaves) {
    if (item.request.status !== 'APPROVED') continue;
    const matchedRow =
      rowByCode.get(normalizeEmployeeCodeKey(item.employeeCode)) ??
      rowByName.get(normalizeEmployeeNameKey(item.fullName));
    if (!matchedRow) continue;

    let nbDays = 0;
    let npDays = 0;

    for (let dayIdx = 0; dayIdx < weekRange.dates.length; dayIdx += 1) {
      const dateIso = weekRange.dates[dayIdx]!;
      if (dateIso < item.request.startDate || dateIso > item.request.endDate) continue;

      const key = `${matchedRow.rowNumber}:${dayIdx}`;
      const list = rawByRowDay.get(key) ?? [];
      list.push({
        request: item.request,
        symbol: formatLeaveExcelSymbol(
          item.request.leaveType,
          item.request.session,
          item.request.compHours,
        ),
      });
      rawByRowDay.set(key, list);

      if (item.request.leaveType === 'WEEKLY') {
        let daySet = approvedWeeklyDayIndicesByRow.get(matchedRow.rowNumber);
        if (!daySet) {
          daySet = new Set<number>();
          approvedWeeklyDayIndicesByRow.set(matchedRow.rowNumber, daySet);
        }
        daySet.add(dayIdx);
      }

      const dayWeight = item.request.session === 'FULL_DAY' ? 1 : 0.5;
      if (item.request.leaveType === 'COMPENSATORY') nbDays += dayWeight;
      if (item.request.leaveType === 'ANNUAL') npDays += dayWeight;
    }

    if (nbDays > 0 || npDays > 0) {
      const prev = totalsByRow.get(matchedRow.rowNumber) ?? { totalNb: 0, totalNp: 0 };
      totalsByRow.set(matchedRow.rowNumber, {
        totalNb: prev.totalNb + nbDays,
        totalNp: prev.totalNp + npDays,
      });
    }
  }

  const overridesByRowDay = new Map<string, CellOverrideSummary>();

  for (const [key, entries] of rawByRowDay) {
    // Combine if two half-day requests fall on the same date:
    // - Same leaveType (MORNING + AFTERNOON) -> full-day code (e.g. NP)
    // - Different leaveTypes -> join unique symbols with ' / '
    let finalSymbol: string;
    if (
      entries.length === 2 &&
      entries[0]!.request.leaveType === entries[1]!.request.leaveType &&
      entries[0]!.request.session !== 'FULL_DAY' &&
      entries[1]!.request.session !== 'FULL_DAY' &&
      entries[0]!.request.session !== entries[1]!.request.session
    ) {
      finalSymbol = formatLeaveExcelSymbol(
        entries[0]!.request.leaveType,
        'FULL_DAY',
        entries[0]!.request.compHours,
      );
    } else {
      finalSymbol = [...new Set(entries.map((e) => e.symbol))].join(' / ');
    }

    const latestDecisionAt = entries
      .map((e) => e.request.decidedAt ?? e.request.updatedAt)
      .filter((v): v is string => Boolean(v))
      .sort()
      .pop() ?? null;

    overridesByRowDay.set(key, {
      symbol: finalSymbol,
      latestDecisionAt,
      leaves: entries.map((e) => ({
        id: e.request.id,
        leaveType: e.request.leaveType,
        leaveTypeLabel: LEAVE_TYPE_LABELS[e.request.leaveType],
        session: e.request.session,
        sessionLabel: LEAVE_SESSION_LABELS[e.request.session],
        symbol: e.symbol,
        reason: e.request.reason,
      })),
    });
  }

  const weeklySwapsByRowDay = new Map<string, WeeklySwapReplacement>();
  for (const row of parsedTemplate.rows) {
    const approvedWeeklyDays = approvedWeeklyDayIndicesByRow.get(row.rowNumber);
    if (!approvedWeeklyDays || approvedWeeklyDays.size === 0) continue;

    const { shifts: effectiveShifts } = getEffectiveBaseShiftsForWeek(row, weekRange);
    for (let dayIdx = 0; dayIdx < effectiveShifts.length; dayIdx += 1) {
      const baseShift = effectiveShifts[dayIdx];
      if (!baseShift || !isDefaultWeeklyOffCell(baseShift.value)) continue;
      if (approvedWeeklyDays.has(dayIdx)) continue;
      const cellKey = `${row.rowNumber}:${dayIdx}`;
      if (overridesByRowDay.has(cellKey)) continue;

      const replacement = resolveWeekendReplacementShift(effectiveShifts, dayIdx);
      if (replacement) {
        weeklySwapsByRowDay.set(cellKey, replacement);
      }
    }
  }

  return { overridesByRowDay, totalsByRow, weeklySwapsByRowDay };
}

export function buildOvertimeByRowDayMap(
  parsedTemplate: ParsedWorkScheduleTemplate,
  weekRange: WorkScheduleWeekRange,
  overtimeRecords: ApprovedOvertimeWithEmployee[],
): Map<string, OvertimeCellSummary> {
  const result = new Map<string, OvertimeCellSummary>();
  if (overtimeRecords.length === 0) return result;

  const rowByCode = new Map<string, ParsedWorkScheduleRow>();
  const rowByName = new Map<string, ParsedWorkScheduleRow>();
  for (const row of parsedTemplate.rows) {
    if (!isNewEmployeePlaceholder(row.employeeCode)) {
      rowByCode.set(normalizeEmployeeCodeKey(row.employeeCode), row);
    }
    const nameKey = normalizeEmployeeNameKey(row.fullName);
    if (nameKey && !rowByName.has(nameKey)) {
      rowByName.set(nameKey, row);
    }
  }

  const dayIdxByDate = new Map<string, number>();
  weekRange.dates.forEach((iso, idx) => dayIdxByDate.set(iso, idx));

  for (const rec of overtimeRecords) {
    const dayIdx = dayIdxByDate.get(rec.workDate);
    if (dayIdx === undefined) continue;
    const matchedRow =
      rowByCode.get(normalizeEmployeeCodeKey(rec.employeeCode)) ??
      rowByName.get(normalizeEmployeeNameKey(rec.fullName));
    if (!matchedRow) continue;

    const key = `${matchedRow.rowNumber}:${dayIdx}`;
    const existing = result.get(key) ?? { totalHours: 0, entries: [] };
    existing.totalHours = Math.round((existing.totalHours + rec.hours) * 100) / 100;
    existing.entries.push({
      id: rec.id,
      startTime: rec.startTime,
      endTime: rec.endTime,
      hours: rec.hours,
      workDescription: rec.workDescription,
    });
    result.set(key, existing);
  }

  return result;
}

function formatShortDdMm(isoDate: string): string {
  return `${isoDate.slice(8, 10)}/${isoDate.slice(5, 7)}`;
}

function formatFullDdMmYyyy(isoDate: string): string {
  return `${isoDate.slice(8, 10)}/${isoDate.slice(5, 7)}/${isoDate.slice(0, 4)}`;
}

function buildUpdatedTitleText(originalTitle: string, weekRange: WorkScheduleWeekRange): string {
  const newWeekLine = `TUẦN ${weekRange.isoWeekNumber}. Từ ngày ${formatShortDdMm(weekRange.weekStart)} - ${formatFullDdMmYyyy(weekRange.weekEnd)}`;
  const lines = originalTitle.split('\n');
  const weekLineIdx = lines.findIndex((l) => /tu[ầa]n\s*\d+/i.test(l));
  if (weekLineIdx >= 0) {
    lines[weekLineIdx] = newWeekLine;
    return lines.join('\n');
  }
  return originalTitle ? `${lines[0]}\n${newWeekLine}` : newWeekLine;
}

async function repairExportedXlsxBuffer(
  exportedBuffer: Buffer,
  templateFilePath: string,
): Promise<Buffer> {
  try {
    const [outZip, tplZip] = await Promise.all([
      JSZip.loadAsync(exportedBuffer),
      JSZip.loadAsync(fs.readFileSync(templateFilePath)),
    ]);

    // 1. Restore original drawing XML files untouched (ExcelJS writes invalid
    //    `editAs="oneCell"` on `<xdr:oneCellAnchor>` and zeroes `<a:xfrm>`, causing
    //    Microsoft Excel to report corruption and drop the company logo).
    for (const name of Object.keys(tplZip.files)) {
      if (/^xl\/drawings\/drawing\d+\.xml$/i.test(name) && outZip.files[name]) {
        const originalDrawingXml = await tplZip.files[name]!.async('string');
        outZip.file(name, originalDrawingXml);
      }
    }

    // 2. Sanitize any invalid 32-bit overflow DPI attributes in worksheet pageSetup
    for (const name of Object.keys(outZip.files)) {
      if (/^xl\/worksheets\/sheet\d+\.xml$/i.test(name)) {
        const xml = await outZip.files[name]!.async('string');
        const cleaned = xml
          .replace(/horizontalDpi="4294967295"/g, 'horizontalDpi="300"')
          .replace(/verticalDpi="4294967295"/g, 'verticalDpi="300"');
        if (cleaned !== xml) {
          outZip.file(name, cleaned);
        }
      }
    }

    return await outZip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  } catch {
    return exportedBuffer;
  }
}

function setCellFill(cell: ExcelJS.Cell, fill: ExcelJS.Fill): void {
  // Clone style object so ExcelJS never mutates sibling cells sharing the same style reference
  cell.style = {
    ...(cell.style ?? {}),
    fill: JSON.parse(JSON.stringify(fill)) as ExcelJS.Fill,
  };
}

function buildShiftCellsFromCodes(codes: string[]): ParsedShiftCell[] {
  return codes.map((code) => {
    const isNt = isDefaultWeeklyOffCell(code);
    return {
      value: code,
      bgColor: isNt ? WORK_SCHEDULE_COLORS.NT.hex : WORK_SCHEDULE_COLORS.WORK.hex,
      textColor: null,
      bold: true,
    };
  });
}

export function inferDefaultShiftsForEmployee(
  emp: Pick<Employee, 'position' | 'teamName'>,
  templateRows: ParsedWorkScheduleRow[],
): ParsedShiftCell[] {
  const posKey = stripVietnameseDiacritics(emp.position ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  const combined = stripVietnameseDiacritics(`${emp.position ?? ''} ${emp.teamName ?? ''}`)
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  const isDriverRole = combined.includes('lai may') || /\bmay\b/.test(combined);

  if (posKey) {
    const samePosRows = templateRows.filter(
      (r) =>
        stripVietnameseDiacritics(r.position)
          .replace(/\s+/g, ' ')
          .trim()
          .toLowerCase() === posKey && r.defaultShifts.length === 7,
    );
    if (samePosRows.length >= 2 || (samePosRows.length === 1 && !isDriverRole)) {
      // Pick the most frequent (mode) 7-day shift pattern for that position
      const patternCounts = new Map<string, { count: number; shifts: ParsedShiftCell[] }>();
      for (const r of samePosRows) {
        const sig = r.defaultShifts.map((s) => s.value.trim().toUpperCase()).join('|');
        const prev = patternCounts.get(sig);
        if (prev) {
          prev.count += 1;
        } else {
          patternCounts.set(sig, { count: 1, shifts: r.defaultShifts });
        }
      }
      let best: { count: number; shifts: ParsedShiftCell[] } | null = null;
      for (const entry of patternCounts.values()) {
        if (!best || entry.count > best.count) best = entry;
      }
      if (best) {
        return best.shifts.map((s) => ({
          value: s.value,
          bgColor: isDefaultWeeklyOffCell(s.value) ? WORK_SCHEDULE_COLORS.NT.hex : s.bgColor,
          textColor: s.textColor,
          bold: s.bold,
        }));
      }
    }
  }

  if (/\b(tbp|ad|van phong|truong bo phan|admin)\b/.test(combined)) {
    return buildShiftCellsFromCodes(['HC', 'HC', 'HC', 'HC', 'HC', 'HC', 'NT']);
  }
  if (isDriverRole) {
    return buildShiftCellsFromCodes(['G4.5', 'G4.5', 'G4.5', 'G4.5', 'G4.5', '1/2A', '1/2A']);
  }
  if (combined.includes('canh quan')) {
    return buildShiftCellsFromCodes(['G5', 'G5', 'G5', 'G5', 'G5', 'G3', 'NT']);
  }
  if (combined.includes('bvtv') && !combined.includes('phun') && !combined.includes('tuoi')) {
    return buildShiftCellsFromCodes(['G5-9', 'G5-9', 'G5-9', 'G5-9', 'G5-9', 'G3', 'NT']);
  }
  if (combined.includes('phun') || combined.includes('tuoi')) {
    return buildShiftCellsFromCodes(['G4.5', 'G4.5', 'G4.5', 'G4.5', 'G4.5', 'G3', 'NT']);
  }
  return buildShiftCellsFromCodes(['HC', 'HC', 'HC', 'HC', 'HC', 'HC', 'NT']);
}

export function mergeEmployeesIntoWorkSchedule(
  parsed: ParsedWorkScheduleTemplate,
  deptEmployees: DepartmentEmployeeWithDeleted[],
): {
  merged: ParsedWorkScheduleTemplate;
  hiddenTemplateRowNumbers: number[];
} {
  const byCode = new Map<string, DepartmentEmployeeWithDeleted>();
  const byName = new Map<string, DepartmentEmployeeWithDeleted>();

  for (const emp of deptEmployees) {
    const codeKey = normalizeEmployeeCodeKey(emp.employeeCode);
    if (codeKey && !byCode.has(codeKey)) {
      byCode.set(codeKey, emp);
    }
    const origCodeKey = normalizeEmployeeCodeKey(emp.originalEmployeeCode);
    if (origCodeKey && !byCode.has(origCodeKey)) {
      byCode.set(origCodeKey, emp);
    }
    const nameKey = normalizeEmployeeNameKey(emp.fullName);
    if (nameKey && !byName.has(nameKey)) {
      byName.set(nameKey, emp);
    }
  }

  const seenEmpIds = new Set<string>();
  const hiddenTemplateRowNumbers: number[] = [];
  const keptRows: ParsedWorkScheduleRow[] = [];

  for (const row of parsed.rows) {
    const matchedEmp =
      (!isNewEmployeePlaceholder(row.employeeCode)
        ? byCode.get(normalizeEmployeeCodeKey(row.employeeCode))
        : undefined) ?? byName.get(normalizeEmployeeNameKey(row.fullName));

    if (matchedEmp) {
      seenEmpIds.add(matchedEmp.id);
      if (matchedEmp.isDeleted || !matchedEmp.isActive) {
        hiddenTemplateRowNumbers.push(row.rowNumber);
        continue;
      }
      keptRows.push({
        ...row,
        fullName: matchedEmp.fullName,
        employeeCode: matchedEmp.employeeCode,
        position: matchedEmp.position || row.position,
        employeeId: matchedEmp.id,
        isDynamicEmployee: false,
      });
    } else {
      keptRows.push({ ...row, isDynamicEmployee: false, employeeId: null });
    }
  }

  let nextRowNum = parsed.layout.dataEndRow + 1;
  for (const emp of deptEmployees) {
    if (emp.isDeleted || !emp.isActive || seenEmpIds.has(emp.id)) continue;
    seenEmpIds.add(emp.id);
    keptRows.push({
      rowNumber: nextRowNum,
      stt: String(keptRows.length + 1),
      fullName: emp.fullName,
      employeeCode: emp.employeeCode,
      position: emp.position ?? '',
      defaultShifts: inferDefaultShiftsForEmployee(emp, parsed.rows),
      defaultNote: '',
      isDynamicEmployee: true,
      employeeId: emp.id,
    });
    nextRowNum += 1;
  }

  const reindexedRows = keptRows.map((r, idx) => ({
    ...r,
    stt: String(idx + 1),
  }));

  return {
    merged: {
      ...parsed,
      rows: reindexedRows,
    },
    hiddenTemplateRowNumbers,
  };
}

export async function buildWeeklyScheduleCopy(params: BuildWeeklyCopyParams): Promise<Buffer> {
  const {
    templateFilePath,
    parsedTemplate,
    weekRange,
    approvedLeaves,
    overtimeRecords = [],
    hiddenTemplateRowNumbers = [],
    manualCellOverrides = [],
  } = params;

  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.readFile(templateFilePath);

  const ws = workbook.getWorksheet(parsedTemplate.sheetName) ?? workbook.worksheets[0];
  if (!ws) {
    throw new ValidationError('Không tìm thấy worksheet trong file mẫu cố định.');
  }

  // Clear bloated/stale conditional formatting rules from master template so explicit fills always render cleanly
  try {
    (ws as unknown as { removeConditionalFormatting?: () => void }).removeConditionalFormatting?.();
  } catch {
    // ignore if unsupported
  }

  // Sanitize invalid DPI values on pageSetup
  if (ws.pageSetup) {
    if (typeof ws.pageSetup.horizontalDpi === 'number' && ws.pageSetup.horizontalDpi > 65535) {
      ws.pageSetup.horizontalDpi = 300;
    }
    if (typeof ws.pageSetup.verticalDpi === 'number' && ws.pageSetup.verticalDpi > 65535) {
      ws.pageSetup.verticalDpi = 300;
    }
  }

  // Update sheet name cleanly (<= 31 chars, no invalid chars)
  const targetSheetName = `Tuần ${weekRange.isoWeekNumber}`.slice(0, 31);
  if (targetSheetName && !workbook.worksheets.some((s) => s !== ws && s.name === targetSheetName)) {
    ws.name = targetSheetName;
  }

  const { layout } = parsedTemplate;

  const templateRows = parsedTemplate.rows.filter((r) => !r.isDynamicEmployee);
  const appendedRows = parsedTemplate.rows.filter((r) => r.isDynamicEmployee);

  // Sync updated employee info onto template rows and hide deleted/inactive template rows
  for (const row of templateRows) {
    if (layout.fullNameCol) {
      const c = ws.getCell(row.rowNumber, layout.fullNameCol);
      if (extractCellText(c) !== row.fullName) {
        c.value = row.fullName;
      }
    }
    if (layout.employeeCodeCol) {
      const c = ws.getCell(row.rowNumber, layout.employeeCodeCol);
      if (extractCellText(c) !== row.employeeCode) {
        c.value = row.employeeCode;
      }
    }
    if (layout.positionCol && row.position) {
      const c = ws.getCell(row.rowNumber, layout.positionCol);
      if (extractCellText(c) !== row.position) {
        c.value = row.position;
      }
    }
  }
  for (const hiddenRowNum of hiddenTemplateRowNumbers) {
    ws.getRow(hiddenRowNum).hidden = true;
  }

  // Insert dynamically added active employees right after layout.dataEndRow (before footer)
  if (appendedRows.length > 0) {
    const styleSourceRowNum = layout.dataEndRow;
    const styleSourceRow = ws.getRow(styleSourceRowNum);
    const maxCopyCol = Math.max(
      layout.sttCol ?? 0,
      layout.fullNameCol,
      layout.employeeCodeCol ?? 0,
      layout.positionCol ?? 0,
      ...layout.dayCols,
      layout.totalNbCol ?? 0,
      layout.totalNpCol ?? 0,
      layout.noteCol ?? 0,
    );

    const cloneStyle = (src: ExcelJS.Cell): Partial<ExcelJS.Style> => ({
      font: src.font ? (JSON.parse(JSON.stringify(src.font)) as ExcelJS.Font) : { name: 'Times New Roman', size: 11 },
      border: src.border ? (JSON.parse(JSON.stringify(src.border)) as Partial<ExcelJS.Borders>) : undefined,
      alignment: src.alignment ? (JSON.parse(JSON.stringify(src.alignment)) as Partial<ExcelJS.Alignment>) : undefined,
      fill: {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FFFFFFFF' },
      },
    });

    for (const row of appendedRows) {
      ws.spliceRows(row.rowNumber, 0, []);
      const newRow = ws.getRow(row.rowNumber);
      newRow.height = styleSourceRow.height || 22;

      for (let c = 1; c <= maxCopyCol; c += 1) {
        const srcCell = ws.getCell(styleSourceRowNum, c);
        const dstCell = ws.getCell(row.rowNumber, c);
        dstCell.style = cloneStyle(srcCell);
      }

      if (layout.sttCol) {
        ws.getCell(row.rowNumber, layout.sttCol).value = Number(row.stt) || row.stt;
      }
      ws.getCell(row.rowNumber, layout.fullNameCol).value = row.fullName;
      if (layout.employeeCodeCol) {
        ws.getCell(row.rowNumber, layout.employeeCodeCol).value = row.employeeCode;
      }
      if (layout.positionCol) {
        ws.getCell(row.rowNumber, layout.positionCol).value = row.position;
      }
      for (let dayIdx = 0; dayIdx < 7; dayIdx += 1) {
        const shift = row.defaultShifts[dayIdx];
        const cell = ws.getCell(row.rowNumber, layout.dayCols[dayIdx]!);
        cell.value = shift?.value ?? '';
        const bgHex = shift?.bgColor
          ? `FF${shift.bgColor.replace(/^#/, '').toUpperCase()}`
          : isDefaultWeeklyOffCell(shift?.value ?? '')
            ? WORK_SCHEDULE_COLORS.NT.argb
            : WORK_SCHEDULE_COLORS.WORK.argb;
        setCellFill(cell, {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: bgHex },
        });
      }
    }
  }

  // Replace only shared formulas in STT column with plain integers so Microsoft Excel never flags
  // broken sharedFormula ranges after row edits, while preserving standalone formulas like B10 (`ROW()-9`).
  if (layout.sttCol) {
    templateRows.forEach((row) => {
      const sttCell = ws.getCell(row.rowNumber, layout.sttCol!);
      const val = sttCell.value as
        | { formula?: string; sharedFormula?: string; shareType?: string }
        | null
        | undefined;
      if (val && typeof val === 'object' && ('sharedFormula' in val || val.shareType === 'shared')) {
        sttCell.value = Number(row.stt) || row.stt;
      }
    });
  }

  // Update schedule title week line
  if (layout.titleCellAddr) {
    const titleCell = ws.getCell(layout.titleCellAddr);
    const currentText = extractCellText(titleCell) || parsedTemplate.scheduleTitle;
    titleCell.value = buildUpdatedTitleText(currentText, weekRange);
  }

  // Update month header cell (use Thursday of the ISO week so cross-month weeks show the majority month)
  if (layout.monthCellAddr) {
    const monthCell = ws.getCell(layout.monthCellAddr);
    const anchorDate = weekRange.dates[3] ?? weekRange.weekStart;
    const month = anchorDate.slice(5, 7);
    const year = anchorDate.slice(0, 4);
    monthCell.value = `Lịch tháng ${month}/${year}`;
  }

  // Update 7 date cells (preserving original numFmt / font / fill / border)
  if (layout.dateRow !== layout.dayHeaderRow) {
    for (let i = 0; i < 7; i += 1) {
      const iso = weekRange.dates[i]!;
      const [y, m, d] = iso.split('-').map(Number);
      const cell = ws.getCell(layout.dateRow, layout.dayCols[i]!);
      if (cell.value instanceof Date || !cell.value) {
        cell.value = new Date(Date.UTC(y!, m! - 1, d!));
      } else {
        cell.value = formatShortDdMm(iso);
      }
    }
  }

  // Step 0: Apply automatic alternating weekend NT rotation (T7 <-> CN) on odd weeks relative to 2026-12-21
  for (const row of parsedTemplate.rows) {
    const { isWeekendRotated } = getEffectiveBaseShiftsForWeek(row, weekRange);
    if (!isWeekendRotated) continue;

    const satCell = ws.getCell(row.rowNumber, layout.dayCols[5]!);
    const sunCell = ws.getCell(row.rowNumber, layout.dayCols[6]!);
    const satVal = satCell.value;
    const sunVal = sunCell.value;
    const satFill = satCell.fill ? (JSON.parse(JSON.stringify(satCell.fill)) as ExcelJS.Fill) : null;
    const sunFill = sunCell.fill ? (JSON.parse(JSON.stringify(sunCell.fill)) as ExcelJS.Fill) : null;

    satCell.value = sunVal;
    sunCell.value = satVal;

    const applyRotatedFill = (cell: ExcelJS.Cell, originalSourceFill: ExcelJS.Fill | null) => {
      const text = extractCellText(cell);
      if (isDefaultWeeklyOffCell(text)) {
        setCellFill(cell, {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: WORK_SCHEDULE_COLORS.NT.argb },
        });
      } else {
        setCellFill(
          cell,
          originalSourceFill ?? {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: WORK_SCHEDULE_COLORS.WORK.argb },
          },
        );
      }
    };

    applyRotatedFill(satCell, sunFill);
    applyRotatedFill(sunCell, satFill);
  }

  // Normalize default NT cell fills to standard mint green (#A8DFBA) so both even and odd weeks match reference sheet
  for (const row of parsedTemplate.rows) {
    const { shifts: effectiveShifts } = getEffectiveBaseShiftsForWeek(row, weekRange);
    for (let dayIdx = 0; dayIdx < effectiveShifts.length; dayIdx += 1) {
      const cell = ws.getCell(row.rowNumber, layout.dayCols[dayIdx]!);
      if (isDefaultWeeklyOffCell(extractCellText(cell))) {
        setCellFill(cell, {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: WORK_SCHEDULE_COLORS.NT.argb },
        });
      }
    }
  }

  // Apply APPROVED leave overrides while keeping font/border/alignment/width intact
  const { overridesByRowDay, totalsByRow, weeklySwapsByRowDay } = buildLeaveOverridesMap(
    parsedTemplate,
    weekRange,
    approvedLeaves,
  );

  // First replace old default NT cells for employees who took an APPROVED WEEKLY leave on a different day
  for (const [key, replacement] of weeklySwapsByRowDay) {
    const [rowStr, dayIdxStr] = key.split(':');
    const rowNum = Number(rowStr);
    const dayIdx = Number(dayIdxStr);
    const cell = ws.getCell(rowNum, layout.dayCols[dayIdx]!);
    const sourceCell = ws.getCell(rowNum, layout.dayCols[replacement.sourceDayIdx]!);
    cell.value = replacement.shift.value;
    setCellFill(
      cell,
      sourceCell.fill
        ? (sourceCell.fill as ExcelJS.Fill)
        : {
            type: 'pattern',
            pattern: 'solid',
            fgColor: { argb: WORK_SCHEDULE_COLORS.WORK.argb },
          },
    );
  }

  for (const [key, summary] of overridesByRowDay) {
    const [rowStr, dayIdxStr] = key.split(':');
    const rowNum = Number(rowStr);
    const dayIdx = Number(dayIdxStr);
    const colNum = layout.dayCols[dayIdx]!;
    const cell = ws.getCell(rowNum, colNum);
    cell.value = summary.symbol;

    const isWeeklyOnly = summary.leaves.every((l) => l.leaveType === 'WEEKLY');
    const isCompensatoryOnly = summary.leaves.every((l) => l.leaveType === 'COMPENSATORY');
    const fillArgb = isWeeklyOnly
      ? WORK_SCHEDULE_COLORS.NT.argb
      : isCompensatoryOnly
        ? WORK_SCHEDULE_COLORS.NB.argb
        : WORK_SCHEDULE_COLORS.NP.argb;
    setCellFill(cell, {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: fillArgb },
    });
  }

  // Apply direct manual cell overrides on top (highest priority, matches web grid 1:1)
  const manualOverridesByRowDay = new Map<string, ManualScheduleCellOverride>();
  if (manualCellOverrides.length > 0) {
    const rowByEmpId = new Map<string, ParsedWorkScheduleRow>();
    const rowByCode = new Map<string, ParsedWorkScheduleRow>();
    const rowByName = new Map<string, ParsedWorkScheduleRow>();
    for (const row of parsedTemplate.rows) {
      if (row.employeeId) rowByEmpId.set(row.employeeId, row);
      if (!isNewEmployeePlaceholder(row.employeeCode)) {
        rowByCode.set(normalizeEmployeeCodeKey(row.employeeCode), row);
      }
      const nameKey = normalizeEmployeeNameKey(row.fullName);
      if (nameKey && !rowByName.has(nameKey)) rowByName.set(nameKey, row);
    }
    const dayIdxByDate = new Map<string, number>();
    weekRange.dates.forEach((d, idx) => dayIdxByDate.set(d, idx));

    for (const ov of manualCellOverrides) {
      const dayIdx = dayIdxByDate.get(ov.workDate);
      if (dayIdx === undefined) continue;
      const row =
        (ov.employeeId ? rowByEmpId.get(ov.employeeId) : undefined) ??
        rowByCode.get(normalizeEmployeeCodeKey(ov.employeeCode)) ??
        rowByName.get(normalizeEmployeeNameKey(ov.fullName));
      if (!row) continue;

      const rowKey = `${row.rowNumber}:${dayIdx}`;
      const leaveOverride = overridesByRowDay.get(rowKey);
      if (
        leaveOverride?.latestDecisionAt &&
        ov.updatedAt &&
        ov.updatedAt < leaveOverride.latestDecisionAt
      ) {
        continue;
      }

      const colNum = layout.dayCols[dayIdx]!;
      const cell = ws.getCell(row.rowNumber, colNum);
      cell.value = ov.shiftCode;
      setCellFill(cell, {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: getWorkScheduleFillArgb(ov.shiftCode) },
      });
      manualOverridesByRowDay.set(rowKey, ov);
    }
  }

  // Append overtime hours (+Xh) to cells with overtime records on that date
  const overtimeByRowDay = buildOvertimeByRowDayMap(parsedTemplate, weekRange, overtimeRecords);
  for (const [key, ot] of overtimeByRowDay) {
    if (ot.totalHours <= 0) continue;
    const [rowStr, dayIdxStr] = key.split(':');
    const rowNum = Number(rowStr);
    const dayIdx = Number(dayIdxStr);
    const colNum = layout.dayCols[dayIdx]!;
    const cell = ws.getCell(rowNum, colNum);
    const currentText = extractCellText(cell);
    const otTag = `+${formatCompHoursNumber(ot.totalHours)}h`;
    cell.value = currentText ? `${currentText} (${otTag})` : otTag;
    cell.alignment = {
      ...(cell.alignment ?? {}),
      horizontal: cell.alignment?.horizontal ?? 'center',
      vertical: cell.alignment?.vertical ?? 'middle',
      wrapText: true,
    };
  }

  // Update NB and NP weekly totals columns (recomputed from final cells so manual overrides count!)
  for (const row of parsedTemplate.rows) {
    let finalNb = 0;
    let finalNp = 0;
    for (let dayIdx = 0; dayIdx < 7; dayIdx += 1) {
      const colNum = layout.dayCols[dayIdx]!;
      const raw = extractCellText(ws.getCell(row.rowNumber, colNum)).replace(/\s*\([^)]*\)\s*/g, '').trim().toUpperCase();
      if (!raw) continue;
      if (raw === 'NP') finalNp += 1;
      else if (raw === '1/2NP' || raw === '1/2P') finalNp += 0.5;
      else if (raw.startsWith('NB-')) {
        const hrs = Number(raw.slice(3));
        if (Number.isFinite(hrs) && hrs > 0) {
          finalNb += hrs >= 8 ? 1 : 0.5;
        } else {
          finalNb += 1;
        }
      } else if (raw === 'NB') {
        finalNb += 1;
      } else if (raw === '1/2NB') {
        finalNb += 0.5;
      }
    }
    const baseTotals = totalsByRow.get(row.rowNumber);
    const hasManualRowOverride = Array.from({ length: 7 }, (_, i) => manualOverridesByRowDay.has(`${row.rowNumber}:${i}`)).some(Boolean);
    const showNb = hasManualRowOverride ? finalNb : (baseTotals?.totalNb ?? finalNb);
    const showNp = hasManualRowOverride ? finalNp : (baseTotals?.totalNp ?? finalNp);
    if (layout.totalNbCol) {
      const nbCell = ws.getCell(row.rowNumber, layout.totalNbCol);
      nbCell.value = showNb > 0 ? showNb : null;
    }
    if (layout.totalNpCol) {
      const npCell = ws.getCell(row.rowNumber, layout.totalNpCol);
      npCell.value = showNp > 0 ? showNp : null;
    }
  }

  const output = await workbook.xlsx.writeBuffer();
  return repairExportedXlsxBuffer(Buffer.from(output), templateFilePath);
}
