import fs from 'node:fs';
import ExcelJS from 'exceljs';
import type { TimesheetRowSummary } from '../../domain/timesheet.js';
import { ValidationError } from '../../shared/errors.js';
import { extractCellText } from '../../shared/excel.js';
import { stripVietnameseDiacritics } from '../../shared/text.js';
import {
  isNewEmployeePlaceholder,
  isValidXlsxBuffer,
  normalizeEmployeeCodeKey,
  normalizeEmployeeNameKey,
} from '../work-schedules/work-schedule.excel.js';
import type { TimesheetPeriodRange } from './timesheet.calendar.js';

export interface ParsedTimesheetTemplateRow {
  rowNumber: number;
  stt: string;
  fullName: string;
  position: string;
  employeeCode: string;
}

export interface ParsedTimesheetTemplate {
  sheetName: string;
  companyName: string;
  title: string;
  layout: {
    yearCellAddr: string;
    monthCellAddr: string;
    rangeHeaderRow: number;
    monthGroupRow: number;
    dateRow: number;
    weekdayRow: number;
    dataStartRow: number;
    dataEndRow: number;
    sttCol: number;
    fullNameCol: number;
    positionCol: number;
    employeeCodeCol: number;
    dayStartCol: number;
    dayEndCol: number;
  };
  rows: ParsedTimesheetTemplateRow[];
}

export interface TimesheetExcelDayCell {
  value: string;
  sourceCode?: string | null;
}

export interface TimesheetExcelRowInput {
  rowNumber: number | null; // template row if matched, null if appended
  stt: number;
  fullName: string;
  position: string;
  employeeCode: string;
  dayValues: string[]; // aligned 1:1 with period.days
  dayCells?: TimesheetExcelDayCell[]; // aligned 1:1 with period.days (includes sourceCode for exact O coloring)
  summary?: TimesheetRowSummary;
}

export interface BuildTimesheetExcelParams {
  templateFilePath: string | null;
  parsedTemplate: ParsedTimesheetTemplate | null;
  period: TimesheetPeriodRange;
  rows: TimesheetExcelRowInput[];
  hiddenTemplateRowNumbers?: number[];
}

const FONT_NAME = 'Times New Roman';
const THIN_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: 'FF000000' } },
  left: { style: 'thin', color: { argb: 'FF000000' } },
  bottom: { style: 'thin', color: { argb: 'FF000000' } },
  right: { style: 'thin', color: { argb: 'FF000000' } },
};

const SUMMARY_HEADERS = [
  'CÔNG\nCHUẨN',
  'ĐI LÀM\n(+)',
  'TỔNG\nP',
  'LỄ\n(L)',
  'NGHỈ\nO',
  'CÔNG\nTHỰC TẾ',
  'CHÊNH\nLỆCH',
  'TĂNG CA\n(H)',
  'NGHỈ BÙ\n(H)',
] as const;

const TIMESHEET_LEGEND_TEXT =
  'Ký hiệu: (+) Đi làm đủ công (1.0) | (+X) Đi làm + tăng ca X giờ (1.0 công) | (-X) Nghỉ bù X giờ từ quỹ OT (1.0 công) | (-Y +X) Nghỉ bù Y giờ + tăng ca X giờ (1.0) | (1/2) Nửa ngày công (0.5) | (P) Nghỉ phép (1.0) | (1/2P) Làm 0.5 + Phép 0.5 | (O) Không tính công (NT xanh lá; BH/Ố/CỐ/TS/KL hồng đỏ) | (L) Nghỉ lễ (1.0) | (BL/BT/B) Nghỉ bù lễ/tuần/chung';

const SUMMARY_HEADER_STYLES: ReadonlyArray<{ bg: string; fg: string }> = [
  { bg: 'FFF4F4F5', fg: 'FF0F172A' }, // CÔNG CHUẨN
  { bg: 'FFF1F5F9', fg: 'FF0F172A' }, // ĐI LÀM (+)
  { bg: 'FFDCFCE7', fg: 'FF166534' }, // TỔNG P
  { bg: 'FFE0F2FE', fg: 'FF075985' }, // LỄ (L)
  { bg: 'FFFFE4E6', fg: 'FF9F1239' }, // NGHỈ O
  { bg: 'FFD1FAE5', fg: 'FF065F46' }, // CÔNG THỰC TẾ
  { bg: 'FFF4F4F5', fg: 'FF0F172A' }, // CHÊNH LỆCH
  { bg: 'FFCCFBF1', fg: 'FF115E59' }, // TĂNG CA (H)
  { bg: 'FFFEF3C7', fg: 'FF92400E' }, // NGHỈ BÙ (H)
];

const SUMMARY_DATA_BG: readonly string[] = [
  'FFFFFFFF', // CÔNG CHUẨN
  'FFFFFFFF', // ĐI LÀM (+)
  'FFF0FDF4', // TỔNG P
  'FFF0F9FF', // LỄ (L)
  'FFFFF1F2', // NGHỈ O
  'FFECFDF5', // CÔNG THỰC TẾ
  'FFFFFFFF', // CHÊNH LỆCH
  'FFF0FDFA', // TĂNG CA (H)
  'FFFFFBEB', // NGHỈ BÙ (H)
];

const NO_FILL: ExcelJS.Fill = { type: 'pattern', pattern: 'none' };

function solidFill(argb: string): ExcelJS.Fill {
  return { type: 'pattern', pattern: 'solid', fgColor: { argb } };
}

/** Assigns cloned style properties so ExcelJS never mutates shared template style objects. */
function applyCellStyleSafe(cell: ExcelJS.Cell, patch: Partial<ExcelJS.Style>): void {
  const cloned = JSON.parse(JSON.stringify({ ...cell.style, ...patch })) as Partial<ExcelJS.Style>;
  cell.style = cloned;
}

function resolveDayCellColors(
  value: string,
  sourceCode: string | null | undefined,
  isSunday: boolean,
  isMismatch: boolean,
): { bg: string; fg: string; bold: boolean } {
  const v = value.trim().toUpperCase();
  const src = (sourceCode ?? '').trim().toUpperCase();

  if (!v || v === '+') {
    if (isMismatch) return { bg: 'FFFEE2E2', fg: 'FF0F172A', bold: v === '+' };
    if (isSunday) return { bg: 'FFFDF2F8', fg: 'FF0F172A', bold: v === '+' };
    return { bg: 'FFFFFFFF', fg: 'FF0F172A', bold: v === '+' };
  }
  if (/^1\/2P/.test(v)) {
    return { bg: 'FF22C55E', fg: 'FFFFFFFF', bold: true };
  }
  if (/^P(?:\s|$)/.test(v)) {
    return { bg: 'FF16A34A', fg: 'FFFFFFFF', bold: true };
  }
  if (v === 'NT' || (/^O(?:\s|$)/.test(v) && src === 'NT')) {
    return { bg: 'FF16A34A', fg: 'FFFFFFFF', bold: true };
  }
  if (/^O(?:\s|$)/.test(v)) {
    return { bg: 'FFFECDD3', fg: 'FF881337', bold: true };
  }
  if (/^(?:L|1\/2L|BL)(?:\s|$)/.test(v)) {
    return { bg: 'FFBAE6FD', fg: 'FF0C4A6E', bold: true };
  }
  if (/^(?:BT|B)(?:\s|$)/.test(v)) {
    return { bg: 'FFFDE68A', fg: 'FF78350F', bold: true };
  }
  if (/^-\d+(?:\.\d+)?\s+\+\d+(?:\.\d+)?/.test(v)) {
    return { bg: 'FFE0F2FE', fg: 'FF075985', bold: true };
  }
  if (/^\+\d/.test(v)) {
    return { bg: 'FFCCFBF1', fg: 'FF115E59', bold: true };
  }
  if (/^-\d/.test(v)) {
    return { bg: 'FFFEF3C7', fg: 'FF92400E', bold: true };
  }
  if (/^1\/2(?:\s|$)/.test(v)) {
    return { bg: 'FFF1F5F9', fg: 'FF0F172A', bold: true };
  }
  if (isMismatch) return { bg: 'FFFEE2E2', fg: 'FF0F172A', bold: true };
  if (isSunday) return { bg: 'FFFDF2F8', fg: 'FF0F172A', bold: true };
  return { bg: 'FFFFFFFF', fg: 'FF0F172A', bold: true };
}

function applyTimesheetDayCellStyle(
  cell: ExcelJS.Cell,
  value: string,
  sourceCode: string | null | undefined,
  isSunday: boolean,
  isMismatch: boolean,
): void {
  const { bg, fg, bold } = resolveDayCellColors(value, sourceCode, isSunday, isMismatch);
  applyCellStyleSafe(cell, {
    numFmt: '@',
    font: { name: FONT_NAME, size: 9.5, bold, color: { argb: fg } },
    alignment: { horizontal: 'center', vertical: 'middle', shrinkToFit: true },
    fill: solidFill(bg),
    border: THIN_BORDER,
  });
}

function applyInfoCellStyle(cell: ExcelJS.Cell, colIdx: number, isMismatch: boolean, isCenter: boolean): void {
  applyCellStyleSafe(cell, {
    font: {
      name: FONT_NAME,
      size: 10,
      bold: isMismatch && colIdx === 2,
      color: { argb: isMismatch ? 'FF7F1D1D' : 'FF0F172A' },
    },
    alignment: { horizontal: isCenter ? 'center' : 'left', vertical: 'middle' },
    fill: solidFill(isMismatch ? 'FFFEE2E2' : 'FFFFFFFF'),
    border: THIN_BORDER,
  });
}

function colLetter(colNumber: number): string {
  let n = colNumber;
  let s = '';
  while (n > 0) {
    const mod = (n - 1) % 26;
    s = String.fromCharCode(65 + mod) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function formatDmy(isoDate: string): string {
  const [y, m, d] = isoDate.split('-');
  return `${d}/${m}/${y}`;
}

function writeSummaryHeaders(
  ws: ExcelJS.Worksheet,
  startRow: number,
  endRow: number,
  summaryStartCol: number,
): void {
  SUMMARY_HEADERS.forEach((label, i) => {
    const col = summaryStartCol + i;
    const styleDef = SUMMARY_HEADER_STYLES[i] ?? { bg: 'FFF4F4F5', fg: 'FF0F172A' };
    ws.getColumn(col).width = 10.5;
    if (endRow > startRow) {
      ws.mergeCells(startRow, col, endRow, col);
    }
    const cell = ws.getCell(startRow, col);
    cell.value = label;
    for (let r = startRow; r <= endRow; r += 1) {
      applyCellStyleSafe(ws.getCell(r, col), {
        font: { name: FONT_NAME, size: 9.5, bold: true, color: { argb: styleDef.fg } },
        alignment: { horizontal: 'center', vertical: 'middle', wrapText: true },
        fill: solidFill(styleDef.bg),
        border: THIN_BORDER,
      });
    }
  });
}

function writeSummaryCellsForRow(
  ws: ExcelJS.Worksheet,
  rowNum: number,
  firstDayCol: number,
  lastDayCol: number,
  summaryStartCol: number,
  standardWorkDays: number,
  summary?: TimesheetRowSummary,
): void {
  const range = `${colLetter(firstDayCol)}${rowNum}:${colLetter(lastDayCol)}${rowNum}`;
  const stdCol = summaryStartCol;
  const workedCol = summaryStartCol + 1;
  const pCol = summaryStartCol + 2;
  const holidayCol = summaryStartCol + 3;
  const oCol = summaryStartCol + 4;
  const actualCol = summaryStartCol + 5;
  const varCol = summaryStartCol + 6;
  const otCol = summaryStartCol + 7;
  const compCol = summaryStartCol + 8;

  const isMismatch = summary ? summary.mismatchStatus !== 'MATCH' : false;

  ws.getCell(rowNum, stdCol).value = standardWorkDays;
  ws.getCell(rowNum, workedCol).value = {
    formula: `COUNTIF(${range},"+*")+COUNTIF(${range},"-*")+(COUNTIF(${range},"1/2")+COUNTIF(${range},"1/2 +*")+COUNTIF(${range},"1/2P")+COUNTIF(${range},"1/2P +*")+COUNTIF(${range},"1/2P -*")+COUNTIF(${range},"1/2L")+COUNTIF(${range},"1/2L +*"))*0.5`,
    result: summary?.workedDays,
  };
  ws.getCell(rowNum, pCol).value = {
    formula: `COUNTIF(${range},"P")+COUNTIF(${range},"P +*")+COUNTIF(${range},"1/2P*")*0.5`,
    result: summary?.paidLeaveDays,
  };
  ws.getCell(rowNum, holidayCol).value = {
    formula: `COUNTIF(${range},"L")+COUNTIF(${range},"L +*")+COUNTIF(${range},"1/2L*")*0.5`,
    result: summary?.holidayDays,
  };
  ws.getCell(rowNum, oCol).value = {
    formula: `COUNTIF(${range},"O")+COUNTIF(${range},"O +*")+COUNTIF(${range},"1/2P/O*")*0.5+COUNTIF(${range},"1/2L/O*")*0.5`,
    result: summary?.unpaidOffDays,
  };
  ws.getCell(rowNum, actualCol).value = {
    formula: `SUM(${colLetter(workedCol)}${rowNum}:${colLetter(holidayCol)}${rowNum})`,
    result: summary?.actualWorkDays,
  };
  ws.getCell(rowNum, varCol).value = {
    formula: `${colLetter(actualCol)}${rowNum}-${colLetter(stdCol)}${rowNum}`,
    result: summary?.variance,
  };
  ws.getCell(rowNum, otCol).value = summary?.overtimeHours ?? 0;
  ws.getCell(rowNum, compCol).value = summary?.compLeaveHours ?? 0;

  for (let i = 0; i < SUMMARY_HEADERS.length; i += 1) {
    const c = summaryStartCol + i;
    const cell = ws.getCell(rowNum, c);
    const highlightMismatch = isMismatch && (c === actualCol || c === varCol);
    const normalBg = SUMMARY_DATA_BG[i] ?? 'FFFFFFFF';
    const fg = highlightMismatch
      ? 'FFB91C1C'
      : c === pCol
        ? 'FF166534'
        : c === holidayCol
          ? 'FF075985'
          : c === oCol
            ? 'FF9F1239'
            : c === actualCol
              ? 'FF065F46'
              : c === otCol
                ? 'FF115E59'
                : c === compCol
                  ? 'FF92400E'
                  : 'FF0F172A';
    applyCellStyleSafe(cell, {
      numFmt: c === varCol ? '+0.##;-0.##;0' : '0.##',
      font: {
        name: FONT_NAME,
        size: 9.5,
        bold: c === actualCol || c === varCol || c === pCol || c === workedCol,
        color: { argb: fg },
      },
      fill: solidFill(isMismatch ? (highlightMismatch ? 'FFFECACA' : 'FFFEE2E2') : normalBg),
      alignment: { horizontal: 'center', vertical: 'middle' },
      border: THIN_BORDER,
    });
  }
}

function normalizeHeader(s: string): string {
  return stripVietnameseDiacritics(s).replace(/\s+/g, ' ').trim().toUpperCase();
}

function isFooterOrBlankName(name: string): boolean {
  const norm = normalizeHeader(name);
  return (
    norm.length === 0 ||
    norm.startsWith('VINH PHUC') ||
    norm.startsWith('NGUOI CHAM CONG') ||
    norm.startsWith('NGUOI LAP') ||
    norm.startsWith('TRUONG BO PHAN') ||
    norm.startsWith('TONG CONG')
  );
}

/**
 * Parses `Bảng chấm công Bảo dưỡng.xlsx` (or compatible template) to discover
 * header coordinates, day-column span (`E..BC`), and ordered employee rows.
 */
export async function parseTimesheetTemplate(buffer: Buffer): Promise<ParsedTimesheetTemplate> {
  if (!isValidXlsxBuffer(buffer)) {
    throw new ValidationError('File tải lên không phải định dạng Excel (.xlsx) hợp lệ.');
  }

  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buffer as unknown as ExcelJS.Buffer);
  } catch {
    throw new ValidationError('Không thể đọc file Excel Bảng chấm công (.xlsx).');
  }

  const ws = wb.worksheets[0];
  if (!ws) {
    throw new ValidationError('File Excel không có sheet dữ liệu nào.');
  }

  let sttCol = 1;
  let fullNameCol = 2;
  let positionCol = 3;
  let employeeCodeCol = 4;
  let rangeHeaderRow = 5;
  let monthGroupRow = 6;
  let dateRow = 7;
  let weekdayRow = 8;
  let yearCellAddr = 'C3';
  let monthCellAddr = 'C4';

  const maxScanRows = Math.min(ws.rowCount || 15, 15);
  const maxScanCols = Math.min(ws.columnCount || 60, 65);

  for (let r = 1; r <= maxScanRows; r += 1) {
    for (let c = 1; c <= Math.min(maxScanCols, 10); c += 1) {
      const norm = normalizeHeader(extractCellText(ws.getCell(r, c)));
      if (norm === 'NAM') yearCellAddr = ws.getCell(r, c + 1).address;
      if (norm === 'THANG') monthCellAddr = ws.getCell(r, c + 1).address;
      if (norm === 'TT' || norm === 'STT') sttCol = c;
      if (norm === 'HO VA TEN' || norm === 'HO TEN') {
        fullNameCol = c;
        rangeHeaderRow = Math.min(rangeHeaderRow, r);
      }
      if (norm.includes('CHUC DANH') || norm.includes('CHUC VU')) positionCol = c;
      if (norm === 'MA NV' || norm === 'MANV') employeeCodeCol = c;
    }
  }

  // Locate weekdayRow (T2/T3/CN) and dateRow right above it
  for (let r = 4; r <= maxScanRows; r += 1) {
    let dowHits = 0;
    for (let c = employeeCodeCol + 1; c <= maxScanCols; c += 1) {
      const t = normalizeHeader(extractCellText(ws.getCell(r, c)));
      if (/^(?:CN|T[2-7])$/.test(t)) dowHits += 1;
    }
    if (dowHits >= 7) {
      weekdayRow = r;
      dateRow = r - 1;
      monthGroupRow = Math.max(1, r - 2);
      rangeHeaderRow = Math.max(1, r - 3);
      break;
    }
  }

  const dayStartCol = employeeCodeCol + 1;
  let dayEndCol = dayStartCol;
  for (let c = dayStartCol; c <= maxScanCols; c += 1) {
    const t = normalizeHeader(extractCellText(ws.getCell(weekdayRow, c)));
    if (/^(?:CN|T[2-7])$/.test(t)) {
      dayEndCol = c;
    }
  }
  if (dayEndCol - dayStartCol + 1 < 28) {
    dayEndCol = Math.max(dayEndCol, dayStartCol + 50);
  }

  const dataStartRow = weekdayRow + 1;
  const rows: ParsedTimesheetTemplateRow[] = [];
  let dataEndRow = dataStartRow;

  for (let r = dataStartRow; r <= ws.rowCount; r += 1) {
    const fullName = extractCellText(ws.getCell(r, fullNameCol)).trim();
    if (isFooterOrBlankName(fullName)) {
      if (rows.length > 0) break;
      continue;
    }
    const stt = extractCellText(ws.getCell(r, sttCol)).trim() || String(rows.length + 1);
    const position = extractCellText(ws.getCell(r, positionCol)).trim();
    const employeeCode = extractCellText(ws.getCell(r, employeeCodeCol)).trim();
    rows.push({ rowNumber: r, stt, fullName, position, employeeCode });
    dataEndRow = r;
  }

  const companyName =
    extractCellText(ws.getCell(1, 1)).trim() ||
    'Công ty cổ phần khu nghỉ dưỡng và sân golf Đầm Vạc\nBộ phận Hành chính Nhân sự';
  const title =
    extractCellText(ws.getCell(2, 1)).trim() || 'BẢNG CHẤM CÔNG - BỘ PHẬN BẢO DƯỠNG';

  return {
    sheetName: ws.name || 'BP.BẢO DƯỠNG',
    companyName,
    title,
    layout: {
      yearCellAddr,
      monthCellAddr,
      rangeHeaderRow,
      monthGroupRow,
      dateRow,
      weekdayRow,
      dataStartRow,
      dataEndRow,
      sttCol,
      fullNameCol,
      positionCol,
      employeeCodeCol,
      dayStartCol,
      dayEndCol,
    },
    rows,
  };
}

function unmergeRowRange(ws: ExcelJS.Worksheet, row: number, fromCol: number, toCol: number): void {
  const existingMerges = [...(ws.model.merges ?? [])];
  for (const mergeRef of existingMerges) {
    const [startAddr, endAddr] = mergeRef.split(':');
    if (!startAddr || !endAddr) continue;
    const s = ws.getCell(startAddr);
    const e = ws.getCell(endAddr);
    const r1 = Number(s.row);
    const r2 = Number(e.row);
    const c1 = Number(s.col);
    const c2 = Number(e.col);
    if (r1 <= row && r2 >= row && c2 >= fromCol && c1 <= toCol) {
      try {
        ws.unMergeCells(mergeRef);
      } catch {
        // ignore if already unmerged
      }
    }
  }
}

function buildFallbackTimesheetWorkbook(params: BuildTimesheetExcelParams): ExcelJS.Workbook {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('BP.BẢO DƯỠNG');
  const numDays = params.period.days.length;
  const dayStartCol = 5;
  const dayEndCol = dayStartCol + numDays - 1;
  const summaryStartCol = dayEndCol + 1;
  const totalCols = summaryStartCol + SUMMARY_HEADERS.length - 1;

  ws.getColumn(1).width = 4.5;
  ws.getColumn(2).width = 22;
  ws.getColumn(3).width = 22;
  ws.getColumn(4).width = 9;
  for (let c = dayStartCol; c <= dayEndCol; c += 1) {
    ws.getColumn(c).width = 5.2;
  }

  ws.views = [{ state: 'frozen', xSplit: 4, ySplit: 8 }];
  ws.pageSetup = {
    paperSize: 9,
    orientation: 'landscape',
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
    margins: { left: 0.28, right: 0.35, top: 0.2, bottom: 0.2, header: 0.2, footer: 0.2 },
    printTitlesRow: '5:8',
  };

  ws.mergeCells(1, 1, 1, totalCols);
  ws.getCell(1, 1).value =
    'Công ty cổ phần khu nghỉ dưỡng và sân golf Đầm Vạc\nBộ phận Hành chính Nhân sự';
  ws.getCell(1, 1).font = { name: FONT_NAME, size: 11, bold: true };
  ws.getCell(1, 1).alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };
  ws.getRow(1).height = 30;

  ws.mergeCells(2, 1, 2, totalCols);
  ws.getCell(2, 1).value = `BẢNG CHẤM CÔNG - BỘ PHẬN BẢO DƯỠNG (Từ ${formatDmy(params.period.startDate)} đến ${formatDmy(params.period.endDate)} — Công tiêu chuẩn: ${params.period.standardWorkDays} công)`;
  ws.getCell(2, 1).font = { name: FONT_NAME, size: 13, bold: true };
  ws.getCell(2, 1).alignment = { horizontal: 'center', vertical: 'middle' };
  ws.getRow(2).height = 30;

  ws.getCell('B3').value = 'NĂM';
  ws.getCell('B3').font = { name: FONT_NAME, size: 10, bold: true };
  ws.getCell('C3').value = params.period.year;
  ws.getCell('C3').font = { name: FONT_NAME, size: 10, bold: true };
  ws.getCell('B4').value = 'THÁNG';
  ws.getCell('B4').font = { name: FONT_NAME, size: 10, bold: true };
  ws.getCell('C4').value = params.period.month;
  ws.getCell('C4').font = { name: FONT_NAME, size: 10, bold: true };

  // Fixed A..D header merges 5..8
  const fixedLabels = ['TT', 'HỌ VÀ TÊN', 'CHỨC DANH\nCÔNG VIỆC', 'MÃ NV'];
  fixedLabels.forEach((lbl, idx) => {
    const col = idx + 1;
    ws.mergeCells(5, col, 8, col);
    ws.getCell(5, col).value = lbl;
    for (let r = 5; r <= 8; r += 1) {
      applyCellStyleSafe(ws.getCell(r, col), {
        font: { name: FONT_NAME, size: 10, bold: true, color: { argb: 'FF0F172A' } },
        alignment: { horizontal: 'center', vertical: 'middle', wrapText: true },
        fill: solidFill('FFECFDF5'),
        border: THIN_BORDER,
      });
    }
  });

  // Row 5 range header
  ws.mergeCells(5, dayStartCol, 5, dayEndCol);
  ws.getCell(5, dayStartCol).value = params.period.headerRangeLabel;
  for (let c = dayStartCol; c <= dayEndCol; c += 1) {
    applyCellStyleSafe(ws.getCell(5, c), {
      font: { name: FONT_NAME, size: 10, bold: true, color: { argb: 'FF0F172A' } },
      alignment: { horizontal: 'center', vertical: 'middle' },
      fill: solidFill('FFECFDF5'),
      border: THIN_BORDER,
    });
  }

  // Row 6 month groups
  for (const grp of params.period.monthGroups) {
    if (grp.count <= 0) continue;
    const c1 = dayStartCol + grp.startIndex;
    const c2 = c1 + grp.count - 1;
    if (c2 > c1) ws.mergeCells(6, c1, 6, c2);
    ws.getCell(6, c1).value = grp.label;
    for (let c = c1; c <= c2; c += 1) {
      applyCellStyleSafe(ws.getCell(6, c), {
        font: { name: FONT_NAME, size: 10, bold: true, color: { argb: 'FF0F172A' } },
        alignment: { horizontal: 'center', vertical: 'middle' },
        fill: solidFill('FFD1FAE5'),
        border: THIN_BORDER,
      });
    }
  }

  // Row 7 dates + Row 8 weekdays
  params.period.days.forEach((d, idx) => {
    const col = dayStartCol + idx;
    const headerBg = d.isSunday ? 'FFFCE7F3' : 'FFECFDF5';
    const headerFg = d.isSunday ? 'FFBE123C' : 'FF0F172A';

    const c7 = ws.getCell(7, col);
    c7.value = new Date(Date.UTC(d.year, d.month - 1, d.day));
    applyCellStyleSafe(c7, {
      numFmt: 'dd',
      font: { name: FONT_NAME, size: 9.5, bold: true, color: { argb: headerFg } },
      alignment: { horizontal: 'center', vertical: 'middle' },
      fill: solidFill(headerBg),
      border: THIN_BORDER,
    });

    const c8 = ws.getCell(8, col);
    c8.value = d.weekdayLabel;
    applyCellStyleSafe(c8, {
      font: { name: FONT_NAME, size: 9.5, bold: true, color: { argb: headerFg } },
      alignment: { horizontal: 'center', vertical: 'middle' },
      fill: solidFill(headerBg),
      border: THIN_BORDER,
    });
  });

  for (let r = 5; r <= 8; r += 1) {
    ws.getRow(r).height = 20;
  }

  // Summary headers after dayEndCol
  writeSummaryHeaders(ws, 5, 8, summaryStartCol);

  // Data rows
  params.rows.forEach((row, rIdx) => {
    const r = 9 + rIdx;
    ws.getRow(r).height = 22;
    const isMismatch = row.summary ? row.summary.mismatchStatus !== 'MATCH' : false;

    ws.getCell(r, 1).value = { formula: 'ROW()-8', result: rIdx + 1 };
    ws.getCell(r, 2).value = row.fullName;
    ws.getCell(r, 3).value = row.position;
    ws.getCell(r, 4).value = row.employeeCode;

    for (let c = 1; c <= 4; c += 1) {
      applyInfoCellStyle(ws.getCell(r, c), c, isMismatch, c === 1 || c === 4);
    }

    row.dayValues.forEach((val, dIdx) => {
      const cell = ws.getCell(r, dayStartCol + dIdx);
      const dayMeta = params.period.days[dIdx];
      const dayCell = row.dayCells?.[dIdx];
      cell.value = val || null;
      applyTimesheetDayCellStyle(
        cell,
        val,
        dayCell?.sourceCode ?? null,
        Boolean(dayMeta?.isSunday),
        isMismatch,
      );
    });

    writeSummaryCellsForRow(
      ws,
      r,
      dayStartCol,
      dayEndCol,
      summaryStartCol,
      params.period.standardWorkDays,
      row.summary,
    );
  });

  const footerRow = 9 + params.rows.length + 1;
  ws.mergeCells(footerRow, 1, footerRow, totalCols);
  ws.getCell(footerRow, 1).value = TIMESHEET_LEGEND_TEXT;
  ws.getCell(footerRow, 1).font = { name: FONT_NAME, size: 9, italic: true };
  ws.getCell(footerRow, 1).alignment = { horizontal: 'left', vertical: 'middle' };

  ws.mergeCells(footerRow + 1, Math.max(dayStartCol, totalCols - 12), footerRow + 1, totalCols);
  ws.getCell(footerRow + 1, Math.max(dayStartCol, totalCols - 12)).value =
    'Vĩnh Phúc, ngày ….. tháng ….. năm …..';
  ws.getCell(footerRow + 1, Math.max(dayStartCol, totalCols - 12)).font = {
    name: FONT_NAME,
    size: 10,
    italic: true,
  };
  ws.getCell(footerRow + 1, Math.max(dayStartCol, totalCols - 12)).alignment = {
    horizontal: 'right',
    vertical: 'middle',
  };

  ws.mergeCells(footerRow + 2, Math.max(dayStartCol, totalCols - 8), footerRow + 2, totalCols);
  ws.getCell(footerRow + 2, Math.max(dayStartCol, totalCols - 8)).value =
    'Người chấm công\n(Ký, ghi rõ họ và tên)';
  ws.getCell(footerRow + 2, Math.max(dayStartCol, totalCols - 8)).font = {
    name: FONT_NAME,
    size: 10,
    bold: true,
  };
  ws.getCell(footerRow + 2, Math.max(dayStartCol, totalCols - 8)).alignment = {
    horizontal: 'center',
    vertical: 'middle',
    wrapText: true,
  };
  ws.getRow(footerRow + 2).height = 28;

  return wb;
}

/**
 * Generates an attendance Excel workbook matching `Bảng chấm công Bảo dưỡng.xlsx`
 * verbatim: places the 29..32 cycle days (21st prev month -> 21st current month)
 * into the rightmost columns ending at `dayEndCol` (`BC`), hides leading unused
 * columns (`E..`), preserves all banner merges, `=ROW()-8` formulas, thin borders,
 * Times New Roman 10 typography, signature footer, and A4 Landscape print setup.
 */
export async function buildTimesheetExcelCopy(params: BuildTimesheetExcelParams): Promise<Buffer> {
  if (!params.templateFilePath || !params.parsedTemplate || !fs.existsSync(params.templateFilePath)) {
    const wb = buildFallbackTimesheetWorkbook(params);
    return Buffer.from(await wb.xlsx.writeBuffer());
  }

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(params.templateFilePath);
  const ws = wb.getWorksheet(params.parsedTemplate.sheetName) ?? wb.worksheets[0];
  if (!ws) {
    const fallback = buildFallbackTimesheetWorkbook(params);
    return Buffer.from(await fallback.xlsx.writeBuffer());
  }

  const { layout } = params.parsedTemplate;
  const numDays = params.period.days.length;
  const capacity = layout.dayEndCol - layout.dayStartCol + 1;
  if (numDays > capacity) {
    const fallback = buildFallbackTimesheetWorkbook(params);
    return Buffer.from(await fallback.xlsx.writeBuffer());
  }

  // Clear stale conditional formatting rules from master template so explicit fills always render cleanly
  (ws as unknown as { conditionalFormattings?: unknown[] }).conditionalFormattings = [];

  // Place period days right-aligned ending at dayEndCol (col 55 = BC) so all A1:BC1 / Y61:BC61 / AU62:BC62 merges stay intact!
  const visibleStartCol = layout.dayEndCol - numDays + 1;

  // Freeze info columns & header rows, and clear stale printArea so trailing summary columns fit on A4 Landscape
  ws.views = [{ state: 'frozen', xSplit: 4, ySplit: layout.weekdayRow }];
  ws.pageSetup = {
    ...ws.pageSetup,
    paperSize: 9,
    orientation: 'landscape',
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
    printArea: undefined,
  };

  // Update Year & Month cells
  ws.getCell(layout.yearCellAddr).value = params.period.year;
  ws.getCell(layout.monthCellAddr).value = params.period.month;

  // Update Row 5 range banner ("THỨ, NGÀY TRONG THÁNG 11-12")
  ws.getCell(layout.rangeHeaderRow, layout.dayStartCol).value = params.period.headerRangeLabel;

  // Rebuild Row 6 month-group merges cleanly
  unmergeRowRange(ws, layout.monthGroupRow, layout.dayStartCol, layout.dayEndCol);
  for (let c = layout.dayStartCol; c <= layout.dayEndCol; c += 1) {
    ws.getCell(layout.monthGroupRow, c).value = null;
  }
  for (const grp of params.period.monthGroups) {
    if (grp.count <= 0) continue;
    const c1 = visibleStartCol + grp.startIndex;
    const c2 = c1 + grp.count - 1;
    if (c2 > c1) {
      ws.mergeCells(layout.monthGroupRow, c1, layout.monthGroupRow, c2);
    }
    const master = ws.getCell(layout.monthGroupRow, c1);
    master.value = grp.label;
    for (let c = c1; c <= c2; c += 1) {
      applyCellStyleSafe(ws.getCell(layout.monthGroupRow, c), {
        font: { name: FONT_NAME, size: 10, bold: true, color: { argb: 'FF0F172A' } },
        alignment: { horizontal: 'center', vertical: 'middle' },
        fill: solidFill('FFD1FAE5'),
        border: THIN_BORDER,
      });
    }
  }

  // Hide unused leading day columns (E .. visibleStartCol - 1) and show visibleStartCol .. BC
  for (let c = layout.dayStartCol; c < visibleStartCol; c += 1) {
    ws.getColumn(c).hidden = true;
    ws.getCell(layout.dateRow, c).value = null;
    ws.getCell(layout.weekdayRow, c).value = null;
  }
  for (let idx = 0; idx < numDays; idx += 1) {
    const col = visibleStartCol + idx;
    const d = params.period.days[idx]!;
    const colObj = ws.getColumn(col);
    colObj.hidden = false;
    if (!colObj.width || colObj.width < 5.2) {
      colObj.width = 5.2;
    }

    const headerBg = d.isSunday ? 'FFFCE7F3' : 'FFECFDF5';
    const headerFg = d.isSunday ? 'FFBE123C' : 'FF0F172A';

    const cDate = ws.getCell(layout.dateRow, col);
    cDate.value = new Date(Date.UTC(d.year, d.month - 1, d.day));
    applyCellStyleSafe(cDate, {
      numFmt: 'dd',
      font: { name: FONT_NAME, size: 9.5, bold: true, color: { argb: headerFg } },
      alignment: { horizontal: 'center', vertical: 'middle' },
      fill: solidFill(headerBg),
      border: THIN_BORDER,
    });

    const cDow = ws.getCell(layout.weekdayRow, col);
    cDow.value = d.weekdayLabel;
    applyCellStyleSafe(cDow, {
      font: { name: FONT_NAME, size: 9.5, bold: true, color: { argb: headerFg } },
      alignment: { horizontal: 'center', vertical: 'middle' },
      fill: solidFill(headerBg),
      border: THIN_BORDER,
    });
  }

  // Clear all existing day values AND stale fills across template employee rows first
  for (let r = layout.dataStartRow; r <= layout.dataEndRow; r += 1) {
    for (let c = layout.dayStartCol; c <= layout.dayEndCol; c += 1) {
      const cell = ws.getCell(r, c);
      cell.value = null;
      applyCellStyleSafe(cell, { fill: NO_FILL });
    }
  }

  const matchedRows = params.rows.filter((r) => r.rowNumber !== null);
  const appendedRows = params.rows.filter((r) => r.rowNumber === null);

  // Hide deleted / inactive template rows cleanly
  for (const hiddenRowNum of params.hiddenTemplateRowNumbers ?? []) {
    ws.getRow(hiddenRowNum).hidden = true;
  }

  // Append live-formula summary columns to the right of dayEndCol only if empty in template
  const summaryStartCol = layout.dayEndCol + 1;
  let templateHasTrailingSummary = false;
  for (let c = summaryStartCol; c < summaryStartCol + SUMMARY_HEADERS.length; c += 1) {
    for (let r = layout.rangeHeaderRow; r <= layout.weekdayRow; r += 1) {
      if (extractCellText(ws.getCell(r, c)).trim().length > 0) {
        templateHasTrailingSummary = true;
        break;
      }
    }
    if (templateHasTrailingSummary) break;
  }
  if (!templateHasTrailingSummary) {
    writeSummaryHeaders(ws, layout.rangeHeaderRow, layout.weekdayRow, summaryStartCol);
  }

  // Fill matched template rows (and keep fullName/position/employeeCode in sync with DB)
  for (const row of matchedRows) {
    const r = row.rowNumber!;
    const isMismatch = row.summary ? row.summary.mismatchStatus !== 'MATCH' : false;
    if (extractCellText(ws.getCell(r, layout.fullNameCol)) !== row.fullName) {
      ws.getCell(r, layout.fullNameCol).value = row.fullName;
    }
    if (row.position && extractCellText(ws.getCell(r, layout.positionCol)) !== row.position) {
      ws.getCell(r, layout.positionCol).value = row.position;
    }
    if (extractCellText(ws.getCell(r, layout.employeeCodeCol)) !== row.employeeCode) {
      ws.getCell(r, layout.employeeCodeCol).value = row.employeeCode;
    }
    for (let c = 1; c <= layout.employeeCodeCol; c += 1) {
      applyInfoCellStyle(ws.getCell(r, c), c, isMismatch, c === layout.sttCol || c === layout.employeeCodeCol);
    }
    row.dayValues.forEach((val, idx) => {
      const cell = ws.getCell(r, visibleStartCol + idx);
      const dayMeta = params.period.days[idx];
      const dayCell = row.dayCells?.[idx];
      cell.value = val || null;
      applyTimesheetDayCellStyle(
        cell,
        val,
        dayCell?.sourceCode ?? null,
        Boolean(dayMeta?.isSunday),
        isMismatch,
      );
    });
    if (!templateHasTrailingSummary) {
      writeSummaryCellsForRow(
        ws,
        r,
        visibleStartCol,
        layout.dayEndCol,
        summaryStartCol,
        params.period.standardWorkDays,
        row.summary,
      );
    }
  }

  // Append any extra active employees not in the template right after dataEndRow
  if (appendedRows.length > 0) {
    const insertStart = layout.dataEndRow + 1;
    const styleSourceRow = ws.getRow(layout.dataEndRow);
    for (let i = 0; i < appendedRows.length; i += 1) {
      const row = appendedRows[i]!;
      const targetRowNum = insertStart + i;
      const isMismatch = row.summary ? row.summary.mismatchStatus !== 'MATCH' : false;
      ws.spliceRows(targetRowNum, 0, []);
      const newRow = ws.getRow(targetRowNum);
      newRow.height = styleSourceRow.height || 22.5;

      ws.getCell(targetRowNum, layout.sttCol).value = {
        formula: `ROW()-${layout.dataStartRow - 1}`,
        result: targetRowNum - (layout.dataStartRow - 1),
      };
      ws.getCell(targetRowNum, layout.fullNameCol).value = row.fullName;
      ws.getCell(targetRowNum, layout.positionCol).value = row.position;
      ws.getCell(targetRowNum, layout.employeeCodeCol).value = row.employeeCode;

      for (let c = 1; c <= layout.employeeCodeCol; c += 1) {
        applyInfoCellStyle(
          ws.getCell(targetRowNum, c),
          c,
          isMismatch,
          c === layout.sttCol || c === layout.employeeCodeCol,
        );
      }

      row.dayValues.forEach((val, idx) => {
        const cell = ws.getCell(targetRowNum, visibleStartCol + idx);
        const dayMeta = params.period.days[idx];
        const dayCell = row.dayCells?.[idx];
        cell.value = val || null;
        applyTimesheetDayCellStyle(
          cell,
          val,
          dayCell?.sourceCode ?? null,
          Boolean(dayMeta?.isSunday),
          isMismatch,
        );
      });

      if (!templateHasTrailingSummary) {
        writeSummaryCellsForRow(
          ws,
          targetRowNum,
          visibleStartCol,
          layout.dayEndCol,
          summaryStartCol,
          params.period.standardWorkDays,
          row.summary,
        );
      }
    }
  }

  return Buffer.from(await wb.xlsx.writeBuffer());
}

export { isNewEmployeePlaceholder, normalizeEmployeeCodeKey, normalizeEmployeeNameKey };
