import fs from 'node:fs';
import ExcelJS from 'exceljs';
import { addDaysIso, isoWeekKey } from '../../domain/calendar.js';
import { ValidationError } from '../../shared/errors.js';
import { extractCellText } from '../../shared/excel.js';
import { stripVietnameseDiacritics } from '../../shared/text.js';
import { isValidXlsxBuffer } from '../work-schedules/work-schedule.excel.js';

export interface MaintenanceWeekDay {
  date: string; // YYYY-MM-DD
  day: number;
  month: number;
  year: number;
  weekdayLabel: string; // T5, T6, T7, CN, T2, T3, T4
}

export interface MaintenanceWeekRange {
  startDate: string; // Thursday YYYY-MM-DD
  endDate: string; // Wednesday YYYY-MM-DD
  weekNumber: number;
  weekOfMonth: number;
  month: number;
  year: number;
  sheetName: string; // e.g. "Tuần 50 (10.12 - 16.12)"
  days: MaintenanceWeekDay[];
}

export interface WeeklyMaintenanceCatalogItem {
  rowId: string; // e.g. "routine:15" or "fiveS:157"
  rowNumber: number;
  category: 'ROUTINE' | 'FIVE_S';
  sectionName: string;
  stt: string;
  taskName: string;
  defaultAssignee: string;
  resultWhenDone: string; // "Hoàn Thành" or "Duy trì"
}

export interface ParsedWeeklyMaintenanceTemplate {
  sheetName: string;
  extraSection: {
    headerRow: number;
    startRow: number;
    endRow: number;
    defaultAssignee: string;
    defaultItems: Array<{ stt: string; taskName: string; assignee: string }>;
  };
  routineItems: WeeklyMaintenanceCatalogItem[];
  fiveSItems: WeeklyMaintenanceCatalogItem[];
  machineIssuesSection: {
    headerRow: number;
    startRow: number;
    endRow: number;
  };
  trainingSection: {
    headerRow: number;
    startRow: number;
    endRow: number;
  };
}

export interface WeeklyMaintenanceMarkState {
  days: Array<0 | 1>; // length 7 aligned with T5..T4
  note: string;
  assignee?: string;
  expectedCompletion?: string;
}

export interface WeeklyMaintenanceExtraTask {
  id: string;
  taskName: string;
  days: Array<0 | 1>; // length 7
  assignee: string;
  note: string;
  expectedCompletion?: string;
}

export interface WeeklyMaintenanceNoteRow {
  id: string;
  content: string;
  assignee?: string;
  note?: string;
}

export interface WeeklyMaintenanceUnmappedEntry {
  reportDate: string;
  teamKey: string;
  content: string;
  completionPct: string | null;
  reason?: string;
}

export interface WeeklyMaintenanceState {
  extraTasks: WeeklyMaintenanceExtraTask[];
  routineMarks: Record<string, WeeklyMaintenanceMarkState>; // keyed by rowId
  fiveSMarks: Record<string, WeeklyMaintenanceMarkState>; // keyed by rowId
  machineIssues: WeeklyMaintenanceNoteRow[];
  trainings: WeeklyMaintenanceNoteRow[];
  unmappedEntries: WeeklyMaintenanceUnmappedEntry[];
}

export interface BuildWeeklyMaintenanceExcelParams {
  templateFilePath: string | null;
  parsedTemplate: ParsedWeeklyMaintenanceTemplate | null;
  weekRange: MaintenanceWeekRange;
  state: WeeklyMaintenanceState;
}

const WEEKDAY_LABELS = ['T5', 'T6', 'T7', 'CN', 'T2', 'T3', 'T4'] as const;
const FONT_NAME = 'Times New Roman';
const THIN_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: 'FF000000' } },
  left: { style: 'thin', color: { argb: 'FF000000' } },
  bottom: { style: 'thin', color: { argb: 'FF000000' } },
  right: { style: 'thin', color: { argb: 'FF000000' } },
};

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function normKey(text: string): string {
  return stripVietnameseDiacritics(text).replace(/\s+/g, ' ').trim().toUpperCase();
}

function solidFill(argb: string): ExcelJS.Fill {
  return { type: 'pattern', pattern: 'solid', fgColor: { argb } };
}

function applyCellStyleSafe(cell: ExcelJS.Cell, patch: Partial<ExcelJS.Style>): void {
  const cloned = JSON.parse(JSON.stringify({ ...cell.style, ...patch })) as Partial<ExcelJS.Style>;
  cell.style = cloned;
}

function normalizeSevenDays(days: ReadonlyArray<number> | undefined): Array<0 | 1> {
  const out: Array<0 | 1> = [0, 0, 0, 0, 0, 0, 0];
  if (!days) return out;
  for (let i = 0; i < 7; i += 1) {
    out[i] = days[i] ? 1 : 0;
  }
  return out;
}

/**
 * Resolves the Heron Lake Maintenance weekly reporting cycle:
 * **Thursday -> next Wednesday** (7 days: T5, T6, T7, CN, T2, T3, T4).
 */
export function resolveMaintenanceWeekRange(referenceDate?: string): MaintenanceWeekRange {
  const ref = referenceDate?.trim() || new Date().toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ref)) {
    throw new ValidationError(`Ngày tham chiếu "${ref}" không đúng định dạng YYYY-MM-DD.`);
  }
  const [ry, rm, rd] = ref.split('-').map(Number) as [number, number, number];
  const utc = new Date(Date.UTC(ry, rm - 1, rd));
  const jsDay = utc.getUTCDay(); // 0=Sun..6=Sat; Thu=4
  const daysSinceThu = (jsDay - 4 + 7) % 7;
  const startDate = addDaysIso(ref, -daysSinceThu);
  const endDate = addDaysIso(startDate, 6);

  const days: MaintenanceWeekDay[] = [];
  for (let i = 0; i < 7; i += 1) {
    const iso = addDaysIso(startDate, i);
    const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
    days.push({
      date: iso,
      day: d,
      month: m,
      year: y,
      weekdayLabel: WEEKDAY_LABELS[i]!,
    });
  }

  const weekKeyStr = isoWeekKey(startDate); // YYYY-Wxx
  const weekNumber = Number(weekKeyStr.split('-W')[1] ?? 1);
  const endDay = days[6]!;
  const startDay = days[0]!;
  const weekOfMonth = Math.max(1, Math.ceil(endDay.day / 7));
  const sheetName = `Tuần ${weekNumber} (${pad2(startDay.day)}.${pad2(startDay.month)} - ${pad2(endDay.day)}.${pad2(endDay.month)})`;

  return {
    startDate,
    endDate,
    weekNumber,
    weekOfMonth,
    month: endDay.month,
    year: endDay.year,
    sheetName,
    days,
  };
}

/**
 * Built-in fallback catalog mirroring `BC Tuần.xlsx` so weekly reports work
 * even before uploading a custom `.xlsx` template.
 */
export function createDefaultWeeklyMaintenanceCatalog(): ParsedWeeklyMaintenanceTemplate {
  const groups: Array<{ section: string; assignee: string; tasks: string[] }> = [
    {
      section: 'Green',
      assignee: 'Mrs. Chinh',
      tasks: [
        'Cắt green 3.5mm',
        'Gạt sương green/ Vệ sinh bề mặt green',
        'Đục đặc Green',
        'Verticut Green/Groomer Green -1mm',
        'Rải cát Green',
        'Đục rút lõi Green 8-10mm',
        'Đục lối ra vào green',
        'Lu Green',
        'Kiểm tra độ ẩm green trước khi tưới',
        'Tưới Green',
        'Tưới điểm khô cục bộ Green',
        'Xăm+ xoa cát green',
        'Căng dây lối ra vào green, điểm yếu green',
        'Phun phân Green',
        'Rắc phân hạt Green',
        'Rắc than hoạt tính',
        'Xịt nấm bệnh Green',
        'Xịt sâu Green',
        'Phun giữ ẩm trên green',
        'Phun điều hòa sinh trưởng Green',
        'Xử lý giun,dế,côn trùng, rêu Green',
        'Xử lý tuyến trùng trên green',
        'Xử lý nấm bệnh Green',
        'Rắc Dolomaxx Green',
        'Nhổ cỏ dại Green',
        'Phun thuốc sâu lối ra vào green',
        'Gạt mùn giun',
      ],
    },
    {
      section: 'Cổ Green',
      assignee: 'Mrs. Chinh',
      tasks: [
        'Cắt vòng Collar 8mm',
        'Xén viền green (Collar)',
        'Phun phân vòng cổ green',
        'Phun thuốc sâu vòng cổ green',
        'Phun thuốc bệnh vòng cổ green',
      ],
    },
    {
      section: 'Tee',
      assignee: 'Mrs. Chinh',
      tasks: ['Cắt Tee 10mm', 'Tưới Tee', 'Xịt cỏ dại Tee', 'Xịt phân Tee', 'Xịt nấm bệnh Tee'],
    },
    {
      section: 'Fairway',
      assignee: 'Mrs. Chinh+ Mr. Công',
      tasks: ['Cắt Fairway 12mm', 'Lu fairway', 'Tưới Fairway', 'Xịt cỏ dại Fairway', 'Xịt phân fairway'],
    },
    {
      section: 'Rough/ Đồi',
      assignee: 'Mrs. Chinh+ Mr. Công',
      tasks: ['Cắt Rough 40mm', 'Cắt Đồi 40mm', 'Cắt semi Rough 25mm', 'Tưới Rough/ Đồi', 'Xịt cỏ dại Rough/ Đồi'],
    },
    {
      section: 'Bunker',
      assignee: 'Mr. Công',
      tasks: [
        'Thổi vệ sinh bunker',
        'Cào cát lòng bunker',
        'Cào mép bunker',
        'Làm đẹp bunker/ Nhổ cỏ mép bunker',
        'Sửa bunker/ Bù cát trắng bunker',
        'Tưới mép bunker',
      ],
    },
    {
      section: 'Cảnh quan',
      assignee: 'Mr. Giang',
      tasks: [
        'Đôn đảo cây',
        'Trồng dặm mảng màu',
        'Thu dọn rác trên sân',
        'Tưới bồn hoa + mảng màu',
        'Làm cỏ, cắt tỉa bồn hoa cổng chính + khu nhà CLB',
        'Làm cỏ mảng màu trên sân',
        'Cắt tỉa cành cây thấp + che khuất tầm nhìn',
        'Cắt cây khô chết, đổ gãy, đào gốc thông đổ',
        'Thổi vệ sinh đường golf',
        'Bù cát chum/vệ sinh chum cát',
        'Cắt cỏ chân van',
        'Bón phân hoa',
        'Phun thuốc sâu hoa',
        'Xén cỏ dọc mép đường cổng chính',
        'Xén cỏ dọc đường cart path',
      ],
    },
    {
      section: 'Vườn ươm cỏ 4+6+7+13',
      assignee: 'Mr. Thủy',
      tasks: [
        'Tưới vườn ươm',
        'Rắc/ phun phân vườn ươm',
        'Phun xịt cỏ dại vườn ươm',
        'Cắt cỏ vườn ươm 4/6/7 12mm',
        'Nhổ cỏ dại',
      ],
    },
    {
      section: 'Vườn ươm cây 4+18+6',
      assignee: 'Mr. Giang',
      tasks: ['Đôn đảo cây vườn ươm', 'Bù cát gốc cây v.ươm 6'],
    },
  ];

  const routineItems: WeeklyMaintenanceCatalogItem[] = [];
  let rowNum = 15;
  for (const g of groups) {
    g.tasks.forEach((taskName, idx) => {
      routineItems.push({
        rowId: `routine:${rowNum}`,
        rowNumber: rowNum,
        category: 'ROUTINE',
        sectionName: g.section,
        stt: String(idx + 1),
        taskName,
        defaultAssignee: g.assignee,
        resultWhenDone: 'Hoàn Thành',
      });
      rowNum += 1;
    });
    rowNum += 1;
  }

  const fiveSTasks = [
    { name: 'Vệ sinh khu vực tủ cá nhân của nhân viên Bảo dưỡng', assignee: 'Mr. Giang' },
    { name: 'Vệ sinh khu vực ngoài xưởng cơ khí', assignee: 'Mr. Giang' },
    { name: 'Vệ sinh trạm bơm', assignee: 'Mr. Tuệ' },
    { name: 'Cọ rửa vệ sinh Thiết bị máy', assignee: 'Ms. Chinh' },
    { name: 'Rửa xưởng cơ khí', assignee: 'Mr. Thủy' },
  ];
  const fiveSItems: WeeklyMaintenanceCatalogItem[] = fiveSTasks.map((t, idx) => {
    const r = rowNum + idx + 1;
    return {
      rowId: `fiveS:${r}`,
      rowNumber: r,
      category: 'FIVE_S',
      sectionName: 'THỰC HIỆN 5S',
      stt: String(idx + 1),
      taskName: t.name,
      defaultAssignee: t.assignee,
      resultWhenDone: 'Duy trì',
    };
  });

  return {
    sheetName: 'BC Tuần',
    extraSection: {
      headerRow: 5,
      startRow: 6,
      endRow: 12,
      defaultAssignee: 'Mr. Tiền',
      defaultItems: [],
    },
    routineItems,
    fiveSItems,
    machineIssuesSection: {
      headerRow: rowNum + 7,
      startRow: rowNum + 8,
      endRow: rowNum + 11,
    },
    trainingSection: {
      headerRow: rowNum + 12,
      startRow: rowNum + 13,
      endRow: rowNum + 15,
    },
  };
}

/**
 * Parses `BC Tuần.xlsx` to discover Sections A, B (9 routine groups), V (5S),
 * VI (Machine Issues) and Training rows.
 */
export async function parseWeeklyMaintenanceTemplate(
  buffer: Buffer,
): Promise<ParsedWeeklyMaintenanceTemplate> {
  if (!isValidXlsxBuffer(buffer)) {
    throw new ValidationError('File tải lên không phải định dạng Excel (.xlsx) hợp lệ.');
  }

  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buffer as unknown as ExcelJS.Buffer);
  } catch {
    throw new ValidationError('Không thể đọc file Excel Báo cáo tuần (.xlsx).');
  }

  const ws = wb.worksheets[0];
  if (!ws) {
    throw new ValidationError('File Excel không có sheet dữ liệu nào.');
  }

  let mode: 'NONE' | 'EXTRA' | 'ROUTINE' | 'FIVE_S' | 'MACHINE' | 'TRAINING' = 'NONE';
  let currentSubSection = 'Green';
  let currentSubAssignee = '';

  let extraHeaderRow = 5;
  let extraStartRow = 6;
  let extraEndRow = 5;
  let extraDefaultAssignee = '';
  const extraDefaultItems: Array<{ stt: string; taskName: string; assignee: string }> = [];

  const routineItems: WeeklyMaintenanceCatalogItem[] = [];
  const fiveSItems: WeeklyMaintenanceCatalogItem[] = [];

  let machineHeaderRow = 0;
  let machineStartRow = 0;
  let machineEndRow = 0;
  let trainingHeaderRow = 0;
  let trainingStartRow = 0;
  let trainingEndRow = 0;

  const maxRow = Math.min(ws.rowCount || 200, 300);

  for (let r = 5; r <= maxRow; r += 1) {
    const colA = extractCellText(ws.getCell(r, 1)).trim();
    const colB = extractCellText(ws.getCell(r, 2)).trim();
    const colN = extractCellText(ws.getCell(r, 14)).trim();
    const normA = normKey(colA);
    const normB = normKey(colB);

    if (!colA && !colB) {
      // Stop scanning if we've passed training section and hit blank rows
      if (mode === 'TRAINING' && trainingEndRow >= trainingStartRow && r > trainingEndRow + 3) {
        break;
      }
      continue;
    }

    if (normA === 'A' && normB.includes('NGOAI THUONG QUY')) {
      mode = 'EXTRA';
      extraHeaderRow = r;
      extraStartRow = r + 1;
      extraDefaultAssignee = colN;
      continue;
    }
    if (normA === 'B' && normB.includes('THUONG QUY')) {
      mode = 'ROUTINE';
      continue;
    }
    if ((normA === 'V' || normA === 'C') && normB.includes('5S')) {
      mode = 'FIVE_S';
      currentSubAssignee = colN;
      continue;
    }
    if (normB.includes('VUONG MAC') || normB.includes('SU CO MAY')) {
      mode = 'MACHINE';
      machineHeaderRow = r;
      machineStartRow = r + 1;
      machineEndRow = r;
      continue;
    }
    if (normB === 'DAO TAO' || normB.startsWith('DAO TAO')) {
      mode = 'TRAINING';
      trainingHeaderRow = r;
      trainingStartRow = r + 1;
      trainingEndRow = r;
      continue;
    }

    if (mode === 'EXTRA') {
      extraEndRow = r;
      if (colB) {
        extraDefaultItems.push({ stt: colA, taskName: colB, assignee: colN || extraDefaultAssignee });
      }
      continue;
    }

    if (mode === 'ROUTINE') {
      // Skip summary/coordinator banner row (e.g. merged B155:M155 "Kiểm soát, điều phối...")
      if (!colA && colB.length > 50) {
        continue;
      }
      // Sub-section header (blank STT, short name like "Green", "Tee", "Bunker", "Cảnh quan"...)
      if (!colA && colB) {
        currentSubSection = colB;
        currentSubAssignee = colN;
        continue;
      }
      if (colB && /^\d+$/.test(colA)) {
        routineItems.push({
          rowId: `routine:${r}`,
          rowNumber: r,
          category: 'ROUTINE',
          sectionName: currentSubSection,
          stt: colA,
          taskName: colB,
          defaultAssignee: colN || currentSubAssignee,
          resultWhenDone: 'Hoàn Thành',
        });
      }
      continue;
    }

    if (mode === 'FIVE_S') {
      if (colB && /^\d+$/.test(colA)) {
        fiveSItems.push({
          rowId: `fiveS:${r}`,
          rowNumber: r,
          category: 'FIVE_S',
          sectionName: 'THỰC HIỆN 5S',
          stt: colA,
          taskName: colB,
          defaultAssignee: colN || currentSubAssignee,
          resultWhenDone: 'Duy trì',
        });
      }
      continue;
    }

    if (mode === 'MACHINE') {
      if (/^\d+$/.test(colA)) {
        machineEndRow = r;
      }
      continue;
    }

    if (mode === 'TRAINING') {
      if (/^\d+$/.test(colA)) {
        trainingEndRow = r;
      }
      continue;
    }
  }

  if (routineItems.length === 0) {
    throw new ValidationError(
      'Không nhận diện được danh mục tác nghiệp thường quy (Mục B) trong file mẫu Báo cáo tuần.',
    );
  }

  return {
    sheetName: ws.name || 'BC Tuần',
    extraSection: {
      headerRow: extraHeaderRow,
      startRow: extraStartRow,
      endRow: Math.max(extraEndRow, extraStartRow),
      defaultAssignee: extraDefaultAssignee,
      defaultItems: extraDefaultItems,
    },
    routineItems,
    fiveSItems,
    machineIssuesSection: {
      headerRow: machineHeaderRow,
      startRow: machineStartRow,
      endRow: machineEndRow,
    },
    trainingSection: {
      headerRow: trainingHeaderRow,
      startRow: trainingStartRow,
      endRow: trainingEndRow,
    },
  };
}

function writeMarkRowCells(
  ws: ExcelJS.Worksheet,
  rowNum: number,
  days: Array<0 | 1>,
  resultWhenDone: string,
  note: string,
  assignee?: string,
  expectedCompletion?: string,
): void {
  let xCount = 0;
  for (let i = 0; i < 7; i += 1) {
    const isX = days[i] === 1;
    if (isX) xCount += 1;
    const cell = ws.getCell(rowNum, 3 + i);
    cell.value = isX ? 'X' : 0;
    applyCellStyleSafe(cell, {
      font: { name: FONT_NAME, size: 10, bold: isX, color: { argb: 'FFFF0000' } },
      alignment: { horizontal: 'center', vertical: 'middle' },
      fill: solidFill(isX ? 'FF92D050' : 'FFFFFFFF'),
      border: THIN_BORDER,
    });
  }

  const jCell = ws.getCell(rowNum, 10);
  jCell.value = { formula: `COUNTIF(C${rowNum}:I${rowNum},"X")`, result: xCount };
  applyCellStyleSafe(jCell, {
    numFmt: '_(* #,##0_);_(* (#,##0);_(* "-"??_);_(@_)',
    font: { name: FONT_NAME, size: 10, color: { argb: 'FF0F172A' } },
    alignment: { horizontal: 'center', vertical: 'middle' },
    border: THIN_BORDER,
  });

  const kCell = ws.getCell(rowNum, 11);
  kCell.value = {
    formula: `IF(J${rowNum}>=1,"${resultWhenDone}","Chưa thực hiện")`,
    result: xCount >= 1 ? resultWhenDone : 'Chưa thực hiện',
  };
  applyCellStyleSafe(kCell, {
    font: {
      name: FONT_NAME,
      size: 10,
      color: { argb: xCount >= 1 ? 'FF1D4ED8' : 'FF475569' },
    },
    alignment: { horizontal: 'center', vertical: 'middle' },
    border: THIN_BORDER,
  });

  const lCell = ws.getCell(rowNum, 12);
  lCell.value = {
    formula: `IF(J${rowNum}>=1,"100%","0%")`,
    result: xCount >= 1 ? '100%' : '0%',
  };
  applyCellStyleSafe(lCell, {
    font: { name: FONT_NAME, size: 10, color: { argb: 'FF0F172A' } },
    alignment: { horizontal: 'center', vertical: 'middle' },
    border: THIN_BORDER,
  });

  if (expectedCompletion !== undefined) {
    ws.getCell(rowNum, 13).value = expectedCompletion || null;
  }
  if (assignee !== undefined) {
    ws.getCell(rowNum, 14).value = assignee || null;
  }
  const oCell = ws.getCell(rowNum, 15);
  oCell.value = note.trim() || null;
  applyCellStyleSafe(oCell, {
    font: { name: FONT_NAME, size: 9.5, color: { argb: 'FF0F172A' } },
    alignment: { horizontal: 'left', vertical: 'middle', wrapText: true },
    border: THIN_BORDER,
  });
}

function buildFallbackWeeklyMaintenanceWorkbook(
  params: BuildWeeklyMaintenanceExcelParams,
): ExcelJS.Workbook {
  const catalog = params.parsedTemplate ?? createDefaultWeeklyMaintenanceCatalog();
  const { weekRange, state } = params;
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(weekRange.sheetName);

  ws.views = [{ state: 'frozen', xSplit: 2, ySplit: 4 }];
  ws.pageSetup = {
    paperSize: 9,
    orientation: 'landscape',
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
  };

  ws.getColumn(1).width = 5;
  ws.getColumn(2).width = 42;
  for (let c = 3; c <= 9; c += 1) ws.getColumn(c).width = 8.5;
  ws.getColumn(10).width = 11;
  ws.getColumn(11).width = 14;
  ws.getColumn(12).width = 7;
  ws.getColumn(13).width = 11;
  ws.getColumn(14).width = 15;
  ws.getColumn(15).width = 45;

  const title1 = `BÁO CÁO BẢO DƯỠNG TUẦN THỨ ${weekRange.weekNumber} - THÁNG ${pad2(weekRange.month)}/${weekRange.year} - SÂN GOLF ĐẦM VẠC`;
  const title2 = `BÁO CÁO CÔNG TÁC BẢO DƯỠNG - TUẦN ${pad2(weekRange.weekOfMonth)} THÁNG ${pad2(weekRange.month)}.${weekRange.year} (${pad2(weekRange.days[0]!.day)}/${pad2(weekRange.days[0]!.month)} - ${pad2(weekRange.days[6]!.day)}/${pad2(weekRange.days[6]!.month)}) - SÂN GOLF ĐẦM VẠC`;

  ws.mergeCells('A1:O1');
  ws.getCell('A1').value = title1;
  applyCellStyleSafe(ws.getCell('A1'), {
    font: { name: FONT_NAME, size: 12, bold: true },
    alignment: { horizontal: 'center', vertical: 'middle' },
    fill: solidFill('FFFFFF00'),
  });
  ws.getRow(1).height = 24;

  ws.mergeCells('A2:O2');
  ws.getCell('A2').value = title2;
  applyCellStyleSafe(ws.getCell('A2'), {
    font: { name: FONT_NAME, size: 11, bold: true },
    alignment: { horizontal: 'center', vertical: 'middle' },
    fill: solidFill('FFA8D08D'),
  });
  ws.getRow(2).height = 22;

  ws.mergeCells('A3:A4');
  ws.getCell('A3').value = 'STT';
  ws.mergeCells('B3:B4');
  ws.getCell('B3').value = 'CÁC TÁC NGHIỆP CHÍNH';
  ws.mergeCells('J3:N3');
  ws.getCell('J3').value = 'Thực hiện';
  ws.mergeCells('O3:O4');
  ws.getCell('O3').value = 'Ghi chú';

  for (const addr of ['A3', 'A4', 'B3', 'B4']) {
    applyCellStyleSafe(ws.getCell(addr), {
      font: { name: FONT_NAME, size: 10, bold: true },
      alignment: { horizontal: 'center', vertical: 'middle', wrapText: true },
      fill: solidFill('FFECECEC'),
      border: THIN_BORDER,
    });
  }
  for (const addr of ['O3', 'O4']) {
    applyCellStyleSafe(ws.getCell(addr), {
      font: { name: FONT_NAME, size: 10, bold: true },
      alignment: { horizontal: 'center', vertical: 'middle' },
      fill: solidFill('FFFBE4D5'),
      border: THIN_BORDER,
    });
  }

  weekRange.days.forEach((d, idx) => {
    const col = 3 + idx;
    const c3 = ws.getCell(3, col);
    c3.value = new Date(Date.UTC(d.year, d.month - 1, d.day));
    applyCellStyleSafe(c3, {
      numFmt: 'd/m/yy',
      font: { name: FONT_NAME, size: 9.5, bold: true },
      alignment: { horizontal: 'center', vertical: 'middle' },
      fill: solidFill('FFDEEAF6'),
      border: THIN_BORDER,
    });
    const c4 = ws.getCell(4, col);
    c4.value = d.weekdayLabel;
    applyCellStyleSafe(c4, {
      font: { name: FONT_NAME, size: 9.5, bold: true },
      alignment: { horizontal: 'center', vertical: 'middle' },
      fill: solidFill('FFD9E2F3'),
      border: THIN_BORDER,
    });
  });

  const subHeaders = ['T.hiện (ngày)', 'Kết quả', '%', 'D.k.h.thành', 'Phụ trách'];
  subHeaders.forEach((lbl, idx) => {
    const col = 10 + idx;
    applyCellStyleSafe(ws.getCell(3, col), {
      font: { name: FONT_NAME, size: 10, bold: true },
      alignment: { horizontal: 'center', vertical: 'middle' },
      fill: solidFill('FFD9E2F3'),
      border: THIN_BORDER,
    });
    const c4 = ws.getCell(4, col);
    c4.value = lbl;
    applyCellStyleSafe(c4, {
      font: { name: FONT_NAME, size: 9.5, bold: true },
      alignment: { horizontal: 'center', vertical: 'middle', wrapText: true },
      fill: solidFill('FFD9E2F3'),
      border: THIN_BORDER,
    });
  });

  let r = 5;
  const writeSectionBanner = (stt: string, label: string, bg: string, assignee = '') => {
    ws.getCell(r, 1).value = stt || null;
    ws.getCell(r, 2).value = label;
    ws.getCell(r, 14).value = assignee || null;
    for (let c = 1; c <= 15; c += 1) {
      applyCellStyleSafe(ws.getCell(r, c), {
        font: { name: FONT_NAME, size: 10, bold: true, color: { argb: c === 14 ? 'FFFF0000' : 'FF0F172A' } },
        alignment: { horizontal: c === 2 ? 'left' : 'center', vertical: 'middle' },
        fill: solidFill(bg),
        border: THIN_BORDER,
      });
    }
    r += 1;
  };

  // Section A
  writeSectionBanner('A', 'VIỆC NGOÀI THƯỜNG QUY', 'FFFEF2CB', catalog.extraSection.defaultAssignee);
  state.extraTasks.forEach((task, idx) => {
    ws.getCell(r, 1).value = idx + 1;
    ws.getCell(r, 2).value = task.taskName;
    applyCellStyleSafe(ws.getCell(r, 1), {
      font: { name: FONT_NAME, size: 10 },
      alignment: { horizontal: 'center', vertical: 'middle' },
      border: THIN_BORDER,
    });
    applyCellStyleSafe(ws.getCell(r, 2), {
      font: { name: FONT_NAME, size: 10 },
      alignment: { horizontal: 'left', vertical: 'middle', wrapText: true },
      border: THIN_BORDER,
    });
    writeMarkRowCells(
      ws,
      r,
      normalizeSevenDays(task.days),
      'Hoàn Thành',
      task.note,
      task.assignee,
      task.expectedCompletion ?? '',
    );
    r += 1;
  });

  // Section B
  writeSectionBanner('B', 'VIỆC THƯỜNG QUY', 'FF92D050');
  let lastSec = '';
  for (const item of catalog.routineItems) {
    if (item.sectionName !== lastSec) {
      lastSec = item.sectionName;
      writeSectionBanner('', item.sectionName, 'FFFFE598', item.defaultAssignee);
    }
    const mark = state.routineMarks[item.rowId];
    ws.getCell(r, 1).value = Number(item.stt) || item.stt;
    ws.getCell(r, 2).value = item.taskName;
    applyCellStyleSafe(ws.getCell(r, 1), {
      font: { name: FONT_NAME, size: 10 },
      alignment: { horizontal: 'center', vertical: 'middle' },
      border: THIN_BORDER,
    });
    applyCellStyleSafe(ws.getCell(r, 2), {
      font: { name: FONT_NAME, size: 10 },
      alignment: { horizontal: 'left', vertical: 'middle' },
      border: THIN_BORDER,
    });
    writeMarkRowCells(
      ws,
      r,
      normalizeSevenDays(mark?.days),
      item.resultWhenDone,
      mark?.note ?? '',
      mark?.assignee,
      mark?.expectedCompletion,
    );
    r += 1;
  }

  // Section V (5S)
  writeSectionBanner('V', 'THỰC HIỆN 5S', 'FFFEF2CB', 'Mr. Thủy');
  for (const item of catalog.fiveSItems) {
    const mark = state.fiveSMarks[item.rowId];
    ws.getCell(r, 1).value = Number(item.stt) || item.stt;
    ws.getCell(r, 2).value = item.taskName;
    applyCellStyleSafe(ws.getCell(r, 1), {
      font: { name: FONT_NAME, size: 10 },
      alignment: { horizontal: 'center', vertical: 'middle' },
      border: THIN_BORDER,
    });
    applyCellStyleSafe(ws.getCell(r, 2), {
      font: { name: FONT_NAME, size: 10 },
      alignment: { horizontal: 'left', vertical: 'middle' },
      border: THIN_BORDER,
    });
    writeMarkRowCells(
      ws,
      r,
      normalizeSevenDays(mark?.days),
      item.resultWhenDone,
      mark?.note ?? '',
      mark?.assignee ?? item.defaultAssignee,
      mark?.expectedCompletion,
    );
    r += 1;
  }

  // Section VI Machine Issues
  writeSectionBanner('VI', 'VƯỚNG MẮC, SỰ CỐ MÁY', 'FFFEF2CB', 'Ms. Chinh');
  state.machineIssues.forEach((issue, idx) => {
    ws.getCell(r, 1).value = idx + 1;
    ws.getCell(r, 2).value = issue.content;
    ws.getCell(r, 15).value = issue.note ?? null;
    for (let c = 1; c <= 15; c += 1) {
      applyCellStyleSafe(ws.getCell(r, c), {
        font: { name: FONT_NAME, size: 10 },
        alignment: { horizontal: c === 2 || c === 15 ? 'left' : 'center', vertical: 'middle', wrapText: true },
        border: THIN_BORDER,
      });
    }
    r += 1;
  });

  // Training
  writeSectionBanner('VI', 'ĐÀO TẠO', 'FFFFE598', 'Ban Đào Tạo');
  state.trainings.forEach((tr, idx) => {
    ws.getCell(r, 1).value = idx + 1;
    ws.getCell(r, 2).value = tr.content;
    ws.getCell(r, 15).value = tr.note ?? null;
    for (let c = 1; c <= 15; c += 1) {
      applyCellStyleSafe(ws.getCell(r, c), {
        font: { name: FONT_NAME, size: 10 },
        alignment: { horizontal: c === 2 || c === 15 ? 'left' : 'center', vertical: 'middle', wrapText: true },
        border: THIN_BORDER,
      });
    }
    r += 1;
  });

  return wb;
}

/**
 * Generates a weekly maintenance report Excel workbook preserving 100% of
 * `BC Tuần.xlsx` formatting, colors, freeze panes, and live COUNTIF/IF formulas.
 */
export async function buildWeeklyMaintenanceExcelCopy(
  params: BuildWeeklyMaintenanceExcelParams,
): Promise<Buffer> {
  if (!params.templateFilePath || !params.parsedTemplate || !fs.existsSync(params.templateFilePath)) {
    const wb = buildFallbackWeeklyMaintenanceWorkbook(params);
    return Buffer.from(await wb.xlsx.writeBuffer());
  }

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(params.templateFilePath);
  const ws = wb.getWorksheet(params.parsedTemplate.sheetName) ?? wb.worksheets[0];
  if (!ws) {
    const fallback = buildFallbackWeeklyMaintenanceWorkbook(params);
    return Buffer.from(await fallback.xlsx.writeBuffer());
  }

  const { weekRange, state, parsedTemplate } = params;

  // Rename sheet safely (Excel sheet names <= 31 chars, no []:*?/\ )
  const safeSheetName = weekRange.sheetName.replace(/[[\]:*?/\\]/g, '').slice(0, 31);
  ws.name = safeSheetName;

  // Update titles & 7 date headers (C3:I3)
  ws.getCell('A1').value =
    `BÁO CÁO BẢO DƯỠNG TUẦN THỨ ${weekRange.weekNumber} - THÁNG ${pad2(weekRange.month)}/${weekRange.year} - SÂN GOLF ĐẦM VẠC`;
  ws.getCell('A2').value =
    `BÁO CÁO CÔNG TÁC BẢO DƯỠNG - TUẦN ${pad2(weekRange.weekOfMonth)} THÁNG ${pad2(weekRange.month)}.${weekRange.year} (${pad2(weekRange.days[0]!.day)}/${pad2(weekRange.days[0]!.month)} - ${pad2(weekRange.days[6]!.day)}/${pad2(weekRange.days[6]!.month)}) - SÂN GOLF ĐẦM VẠC`;

  weekRange.days.forEach((d, idx) => {
    const col = 3 + idx;
    const c3 = ws.getCell(3, col);
    c3.value = new Date(Date.UTC(d.year, d.month - 1, d.day));
    ws.getCell(4, col).value = d.weekdayLabel;
  });

  // Track cumulative row shift if extra tasks exceed template Section A capacity
  let rowShift = 0;
  const extraSlots = parsedTemplate.extraSection.endRow - parsedTemplate.extraSection.startRow + 1;
  const extraTasks = state.extraTasks;

  if (extraTasks.length > extraSlots) {
    const extraToInsert = extraTasks.length - extraSlots;
    const insertAt = parsedTemplate.extraSection.endRow + 1;
    for (let i = 0; i < extraToInsert; i += 1) {
      ws.spliceRows(insertAt + i, 0, []);
    }
    rowShift += extraToInsert;
  }

  const effectiveExtraSlots = Math.max(extraSlots, extraTasks.length);
  for (let i = 0; i < effectiveExtraSlots; i += 1) {
    const targetRow = parsedTemplate.extraSection.startRow + i;
    const task = extraTasks[i];
    if (task) {
      ws.getCell(targetRow, 1).value = i + 1;
      ws.getCell(targetRow, 2).value = task.taskName;
      applyCellStyleSafe(ws.getCell(targetRow, 1), {
        font: { name: FONT_NAME, size: 10 },
        alignment: { horizontal: 'center', vertical: 'middle' },
        border: THIN_BORDER,
      });
      applyCellStyleSafe(ws.getCell(targetRow, 2), {
        font: { name: FONT_NAME, size: 10 },
        alignment: { horizontal: 'left', vertical: 'middle', wrapText: true },
        border: THIN_BORDER,
      });
      writeMarkRowCells(
        ws,
        targetRow,
        normalizeSevenDays(task.days),
        'Hoàn Thành',
        task.note,
        task.assignee,
        task.expectedCompletion ?? '',
      );
    } else {
      // Blank unused Section A template row cleanly
      ws.getCell(targetRow, 1).value = i + 1;
      ws.getCell(targetRow, 2).value = null;
      writeMarkRowCells(ws, targetRow, [0, 0, 0, 0, 0, 0, 0], 'Hoàn Thành', '', '', '');
    }
  }

  // Update Section B routine items
  for (const item of parsedTemplate.routineItems) {
    const targetRow = item.rowNumber + rowShift;
    const mark = state.routineMarks[item.rowId];
    writeMarkRowCells(
      ws,
      targetRow,
      normalizeSevenDays(mark?.days),
      item.resultWhenDone,
      mark?.note ?? '',
      mark?.assignee,
      mark?.expectedCompletion,
    );
  }

  // Update Section V (5S) items
  for (const item of parsedTemplate.fiveSItems) {
    const targetRow = item.rowNumber + rowShift;
    const mark = state.fiveSMarks[item.rowId];
    writeMarkRowCells(
      ws,
      targetRow,
      normalizeSevenDays(mark?.days),
      item.resultWhenDone,
      mark?.note ?? '',
      mark?.assignee ?? item.defaultAssignee,
      mark?.expectedCompletion,
    );
  }

  // Update Section VI (Machine Issues)
  if (parsedTemplate.machineIssuesSection.startRow > 0) {
    const slots = Math.max(
      1,
      parsedTemplate.machineIssuesSection.endRow - parsedTemplate.machineIssuesSection.startRow + 1,
    );
    for (let i = 0; i < slots; i += 1) {
      const targetRow = parsedTemplate.machineIssuesSection.startRow + rowShift + i;
      const issue = state.machineIssues[i];
      ws.getCell(targetRow, 2).value = issue?.content ?? null;
      ws.getCell(targetRow, 15).value = issue?.note ?? null;
    }
  }

  // Update Training section
  if (parsedTemplate.trainingSection.startRow > 0) {
    const slots = Math.max(
      1,
      parsedTemplate.trainingSection.endRow - parsedTemplate.trainingSection.startRow + 1,
    );
    for (let i = 0; i < slots; i += 1) {
      const targetRow = parsedTemplate.trainingSection.startRow + rowShift + i;
      const tr = state.trainings[i];
      ws.getCell(targetRow, 2).value = tr?.content ?? null;
      ws.getCell(targetRow, 15).value = tr?.note ?? null;
    }
  }

  return Buffer.from(await wb.xlsx.writeBuffer());
}
