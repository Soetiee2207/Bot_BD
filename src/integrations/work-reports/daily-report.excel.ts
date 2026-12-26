import fs from 'node:fs';
import ExcelJS from 'exceljs';
import {
  WORK_REPORT_TEAM_KEYS,
  WORK_REPORT_TEAM_LABELS,
  WORK_REPORT_TEAM_SECTION_PREFIXES,
  type DailyWorkReportEntry,
  type WorkReportTeamKey,
} from '../../domain/entities.js';
import { extractCellText as cellText } from '../../shared/excel.js';
import { stripVietnameseDiacritics } from '../../shared/text.js';

export interface TeamHeadcountSummary {
  teamKey: WorkReportTeamKey;
  teamLabel: string;
  totalEmployees: number;
  morningPresent: number;
  afternoonPresent: number;
  leaveNamesText: string;
}

export interface BuildDailyReportExcelParams {
  templateFilePath: string | null;
  reportDate: string; // YYYY-MM-DD
  nextDate: string; // YYYY-MM-DD
  entries: DailyWorkReportEntry[];
  headcounts: TeamHeadcountSummary[];
  nextHeadcounts?: TeamHeadcountSummary[];
  preparedBy?: string;
  departmentHead?: string;
}

function formatDdMmYyyy(iso: string): string {
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

function normalizeText(s: string): string {
  return stripVietnameseDiacritics(s).replace(/\s+/g, ' ').trim().toUpperCase();
}

function findTeamSectionHeader(norm: string): WorkReportTeamKey | null {
  if (/^1[.\s].*TO\s*MAY/.test(norm)) return 'TO_MAY';
  if (/^2[.\s].*TO\s*CANH\s*QUAN/.test(norm)) return 'TO_CANH_QUAN';
  if (
    /^3A[.\s]/.test(norm) ||
    (/^3[AB]?[.\s]/.test(norm) && (norm.includes('BAO VE THUC VAT') || norm.includes('BVTV')))
  ) {
    return 'TO_BVTV';
  }
  if (/^3B[.\s]/.test(norm) || /^3[AB]?[.\s].*(PHUN\s*TUOI|TUOI\s*NUOC)/.test(norm)) {
    return 'TO_PHUN_TUOI';
  }
  return null;
}

const FONT_NAME = 'Times New Roman';
const FONT_SIZE = 12;

const THIN_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: 'FF94A3B8' } },
  left: { style: 'thin', color: { argb: 'FF94A3B8' } },
  bottom: { style: 'thin', color: { argb: 'FF94A3B8' } },
  right: { style: 'thin', color: { argb: 'FF94A3B8' } },
};

function resolveTemplatePath(filePath: string | null): string | null {
  if (!filePath) return null;
  if (fs.existsSync(filePath)) return filePath;
  if (process.platform === 'win32' && /^\/mnt\/([a-z])\//i.test(filePath)) {
    const converted = filePath
      .replace(/^\/mnt\/([a-z])\//i, (_m, drive: string) => `${drive.toUpperCase()}:\\`)
      .replace(/\//g, '\\');
    if (fs.existsSync(converted)) return converted;
  }
  return null;
}

function estimateWrappedRowHeight(texts: Array<{ text: string; colWidth: number }>, minHeight = 26): number {
  let maxLines = 1;
  for (const { text, colWidth } of texts) {
    if (!text) continue;
    const charsPerLine = Math.max(12, Math.floor(colWidth * 0.92));
    let lines = 0;
    for (const para of text.split(/\r?\n/)) {
      lines += Math.max(1, Math.ceil(para.length / charsPerLine));
    }
    if (lines > maxLines) maxLines = lines;
  }
  return Math.max(minHeight, maxLines * 18 + 10);
}

function styleBoxRange(
  ws: ExcelJS.Worksheet,
  row: number,
  fromCol: number,
  toCol: number,
  opts?: {
    fillArgb?: string;
    font?: Partial<ExcelJS.Font>;
    alignment?: Partial<ExcelJS.Alignment>;
  },
) {
  for (let c = fromCol; c <= toCol; c += 1) {
    const cell = ws.getCell(row, c);
    cell.border = THIN_BORDER;
    if (opts?.fillArgb) {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: opts.fillArgb } };
    }
    if (opts?.font) {
      cell.font = { name: FONT_NAME, size: FONT_SIZE, ...opts.font };
    } else if (!cell.font?.name) {
      cell.font = { name: FONT_NAME, size: FONT_SIZE };
    }
    if (opts?.alignment) {
      cell.alignment = opts.alignment;
    }
  }
}

function buildFallbackDailyReportWorkbook(params: BuildDailyReportExcelParams): ExcelJS.Workbook {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(`BC ${params.reportDate.slice(8, 10)}.${params.reportDate.slice(5, 7)}`);

  ws.columns = [
    { width: 16.5 },
    { width: 80 },
    { width: 18 },
    { width: 19 },
    { width: 16.5 },
    { width: 80 },
  ];

  ws.pageSetup = {
    paperSize: 9,
    orientation: 'landscape',
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
    margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.25, footer: 0.25 },
  };

  // Row 1: Dark-teal title banner matching BC công việc hằng ngày BP.BD - Heronlake 2026..xlsx
  ws.mergeCells('A1:F1');
  ws.getCell('A1').value = 'BÁO CÁO CÔNG VIỆC HẰNG NGÀY – BỘ PHẬN BẢO DƯỠNG';
  styleBoxRange(ws, 1, 1, 6, {
    fillArgb: 'FF153D50',
    font: { bold: true, size: FONT_SIZE, color: { argb: 'FFFFFFFF' } },
    alignment: { horizontal: 'center', vertical: 'middle' },
  });
  ws.getRow(1).height = 32;

  // Row 2: Subtitle bar
  ws.mergeCells('A2:F2');
  ws.getCell('A2').value = 'CƠ CẤU 03 TỔ – 04 NHÓM TÁC NGHIỆP';
  styleBoxRange(ws, 2, 1, 6, {
    fillArgb: 'FFEAF2F5',
    font: { bold: true, size: FONT_SIZE, color: { argb: 'FF153D50' } },
    alignment: { horizontal: 'center', vertical: 'middle' },
  });
  ws.getRow(2).height = 24;

  // Row 3: Dates (Left = Report Date D, Right = Plan Date D+1)
  ws.getCell('A3').value = 'Ngày báo cáo';
  ws.getCell('B3').value = formatDdMmYyyy(params.reportDate);
  ws.getCell('E3').value = 'Ngày kế hoạch';
  ws.getCell('F3').value = formatDdMmYyyy(params.nextDate);
  styleBoxRange(ws, 3, 1, 6, { font: { size: FONT_SIZE }, alignment: { vertical: 'middle', wrapText: true } });
  ws.getCell('A3').font = { name: FONT_NAME, bold: true, size: FONT_SIZE };
  ws.getCell('E3').font = { name: FONT_NAME, bold: true, size: FONT_SIZE };
  ws.getRow(3).height = 24;

  // Row 4: Prepared by / Dept Head
  ws.getCell('A4').value = 'Người lập';
  ws.getCell('B4').value = params.preparedBy ?? 'Nguyễn Thị Kim Ngân';
  ws.getCell('E4').value = 'Trưởng bộ phận';
  ws.getCell('F4').value = params.departmentHead ?? 'Bùi Văn Tiền';
  styleBoxRange(ws, 4, 1, 6, { font: { size: FONT_SIZE }, alignment: { vertical: 'middle', wrapText: true } });
  ws.getCell('A4').font = { name: FONT_NAME, bold: true, size: FONT_SIZE };
  ws.getCell('E4').font = { name: FONT_NAME, bold: true, size: FONT_SIZE };
  ws.getRow(4).height = 24;

  const hcMap = new Map(params.headcounts.map((h) => [h.teamKey, h]));
  const nextHcMap = new Map((params.nextHeadcounts ?? params.headcounts).map((h) => [h.teamKey, h]));

  const combinedTeam3Hc = (map: Map<WorkReportTeamKey, TeamHeadcountSummary>): TeamHeadcountSummary => {
    const bv = map.get('TO_BVTV');
    const pt = map.get('TO_PHUN_TUOI');
    const leaveParts = [bv?.leaveNamesText, pt?.leaveNamesText].filter(Boolean);
    return {
      teamKey: 'TO_PHUN_TUOI',
      teamLabel: 'Tổ Phun tưới & BVTV',
      totalEmployees: (bv?.totalEmployees ?? 0) + (pt?.totalEmployees ?? 0),
      morningPresent: (bv?.morningPresent ?? 0) + (pt?.morningPresent ?? 0),
      afternoonPresent: (bv?.afternoonPresent ?? 0) + (pt?.afternoonPresent ?? 0),
      leaveNamesText: leaveParts.join('; '),
    };
  };

  const headcountRows: Array<{ label: string; hc: TeamHeadcountSummary | undefined; nextHc: TeamHeadcountSummary | undefined }> = [
    { label: 'Tổ Máy', hc: hcMap.get('TO_MAY'), nextHc: nextHcMap.get('TO_MAY') },
    { label: 'Tổ Cảnh quan', hc: hcMap.get('TO_CANH_QUAN'), nextHc: nextHcMap.get('TO_CANH_QUAN') },
    { label: 'Tổ Phun tưới & BVTV', hc: combinedTeam3Hc(hcMap), nextHc: combinedTeam3Hc(nextHcMap) },
  ];

  headcountRows.forEach(({ label, hc, nextHc }, idx) => {
    const row = 5 + idx;
    ws.getCell(row, 1).value = 'Nhân sự';
    ws.getCell(row, 2).value = hc
      ? `${label}: Sáng ${hc.morningPresent}/${hc.totalEmployees}, chiều ${hc.afternoonPresent}/${hc.totalEmployees}`
      : `${label}:`;
    ws.getCell(row, 5).value = 'Nhân sự';
    ws.getCell(row, 6).value = nextHc
      ? `${label}: Sáng ${nextHc.morningPresent}/${nextHc.totalEmployees}, chiều ${nextHc.afternoonPresent}/${nextHc.totalEmployees}`
      : `${label}:`;
    styleBoxRange(ws, row, 1, 6, { font: { size: FONT_SIZE }, alignment: { vertical: 'middle', wrapText: true } });
    ws.getCell(row, 1).font = { name: FONT_NAME, bold: true, size: FONT_SIZE };
    ws.getCell(row, 5).font = { name: FONT_NAME, bold: true, size: FONT_SIZE };
    ws.getRow(row).height = 24;
  });

  let cursor = 8;
  for (let i = 0; i < WORK_REPORT_TEAM_KEYS.length; i += 1) {
    const teamKey = WORK_REPORT_TEAM_KEYS[i]!;
    const hc = hcMap.get(teamKey);
    const nextHc = nextHcMap.get(teamKey);
    const doneItems = params.entries.filter((e) => e.teamKey === teamKey && e.entryType === 'DONE');
    const nextItems = params.entries.filter(
      (e) => e.teamKey === teamKey && e.entryType === 'NEXT_PLAN',
    );

    ws.mergeCells(cursor, 1, cursor, 6);
    ws.getCell(cursor, 1).value = `${WORK_REPORT_TEAM_SECTION_PREFIXES[teamKey]} ${WORK_REPORT_TEAM_LABELS[teamKey].toUpperCase()}`;
    styleBoxRange(ws, cursor, 1, 6, {
      fillArgb: 'FF225C6D',
      font: { bold: true, size: FONT_SIZE, color: { argb: 'FFFFFFFF' } },
      alignment: { horizontal: 'left', vertical: 'middle' },
    });
    ws.getRow(cursor).height = 27;
    cursor += 1;

    const headers = [
      'STT',
      'BÁO CÁO CÔNG VIỆC TRONG NGÀY',
      'Đ.chỉnh/P.sinh',
      'Mức độ H.Thành',
      'STT',
      'KẾ HOẠCH NGÀY KẾ TIẾP',
    ];
    headers.forEach((h, cIdx) => {
      ws.getCell(cursor, cIdx + 1).value = h;
    });
    styleBoxRange(ws, cursor, 1, 6, {
      fillArgb: 'FFDDEBF1',
      font: { bold: true, size: FONT_SIZE, color: { argb: 'FF153D50' } },
      alignment: { horizontal: 'center', vertical: 'middle', wrapText: true },
    });
    ws.getRow(cursor).height = 27;
    cursor += 1;

    const maxRows = Math.max(doneItems.length, nextItems.length, 3);
    for (let r = 0; r < maxRows; r += 1) {
      const done = doneItems[r];
      const next = nextItems[r];
      ws.getCell(cursor, 1).value = done ? r + 1 : '';
      ws.getCell(cursor, 2).value = done ? done.content : '';
      ws.getCell(cursor, 3).value = done?.adjustmentNote ?? '';
      ws.getCell(cursor, 4).value = done?.completionPct ?? '';
      ws.getCell(cursor, 5).value = next ? r + 1 : '';
      ws.getCell(cursor, 6).value = next ? next.content : '';
      styleBoxRange(ws, cursor, 1, 6, {
        font: { size: FONT_SIZE },
        alignment: { horizontal: 'left', vertical: 'middle', wrapText: true },
      });
      ws.getCell(cursor, 1).font = { name: FONT_NAME, bold: true, size: FONT_SIZE, color: { argb: 'FF153D50' } };
      ws.getCell(cursor, 1).alignment = { horizontal: 'center', vertical: 'middle' };
      ws.getCell(cursor, 4).font = { name: FONT_NAME, bold: true, size: FONT_SIZE, color: { argb: 'FF153D50' } };
      ws.getCell(cursor, 4).alignment = { horizontal: 'center', vertical: 'middle' };
      ws.getCell(cursor, 5).font = { name: FONT_NAME, bold: true, size: FONT_SIZE, color: { argb: 'FF153D50' } };
      ws.getCell(cursor, 5).alignment = { horizontal: 'center', vertical: 'middle' };
      ws.getRow(cursor).height = estimateWrappedRowHeight(
        [
          { text: done?.content ?? '', colWidth: 80 },
          { text: done?.adjustmentNote ?? '', colWidth: 18 },
          { text: next?.content ?? '', colWidth: 80 },
        ],
        28,
      );
      cursor += 1;
    }

    const leaveToday = hc?.leaveNamesText || 'Đủ quân số';
    const leaveNext = nextHc?.leaveNamesText || 'Đủ quân số';
    ws.getCell(cursor, 1).value = 'NGHỈ';
    ws.getCell(cursor, 2).value = leaveToday;
    ws.getCell(cursor, 5).value = 'NGHỈ';
    ws.getCell(cursor, 6).value = leaveNext;
    styleBoxRange(ws, cursor, 1, 6, {
      fillArgb: 'FFFFFBEB',
      font: { size: FONT_SIZE, color: { argb: 'FF78350F' } },
      alignment: { horizontal: 'left', vertical: 'middle', wrapText: true },
    });
    ws.getCell(cursor, 1).font = { name: FONT_NAME, bold: true, size: FONT_SIZE, color: { argb: 'FF78350F' } };
    ws.getCell(cursor, 1).alignment = { horizontal: 'center', vertical: 'middle' };
    ws.getCell(cursor, 5).font = { name: FONT_NAME, bold: true, size: FONT_SIZE, color: { argb: 'FF78350F' } };
    ws.getCell(cursor, 5).alignment = { horizontal: 'center', vertical: 'middle' };
    ws.getRow(cursor).height = estimateWrappedRowHeight(
      [
        { text: leaveToday, colWidth: 80 },
        { text: leaveNext, colWidth: 80 },
      ],
      27,
    );
    cursor += 1;
  }

  // Footer: III. PHỐI HỢP – LƯU Ý – XÁC NHẬN matching original template
  ws.mergeCells(cursor, 1, cursor, 6);
  ws.getCell(cursor, 1).value = 'III. PHỐI HỢP – LƯU Ý – XÁC NHẬN';
  styleBoxRange(ws, cursor, 1, 6, {
    fillArgb: 'FF225C6D',
    font: { bold: true, size: FONT_SIZE, color: { argb: 'FFFFFFFF' } },
    alignment: { horizontal: 'left', vertical: 'middle' },
  });
  ws.getRow(cursor).height = 27;
  cursor += 1;

  const coordNotes = [
    '- Tổ Máy ↔ Nhóm Tưới: phối hợp lịch cắt cỏ và tưới sau cắt; tránh tưới trong khi máy đang cắt.',
    '- Nhóm BVTV ↔ Nhóm Tưới: thống nhất rắc phân Green và tưới sau bón; xác minh thời gian.',
    '- Nhóm BVTV ↔ Điều hành Golf: kiểm soát khu vực phun điểm; bảo đảm an toàn golfer và tuân thủ nhãn thuốc.',
  ];
  for (const note of coordNotes) {
    ws.mergeCells(cursor, 1, cursor, 6);
    ws.getCell(cursor, 1).value = note;
    styleBoxRange(ws, cursor, 1, 6, {
      font: { size: FONT_SIZE },
      alignment: { horizontal: 'left', vertical: 'middle', wrapText: true },
    });
    ws.getRow(cursor).height = 24;
    cursor += 1;
  }

  return wb;
}

/**
 * Reduces oversized multi-sheet daily report workbooks (e.g. 14 sheets x 1000 rows)
 * down to a single clean template sheet so Render Free never OOMs or stalls.
 */
export async function slimDailyReportTemplateBuffer(rawBuffer: Buffer): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(rawBuffer as unknown as ArrayBuffer);
  if (wb.worksheets.length <= 1) return rawBuffer;

  const ws =
    [...wb.worksheets].reverse().find((s) => s.rowCount > 10 && /b[áa]o\s*c[áa]o/i.test(s.name)) ??
    wb.worksheets[0];
  if (!ws) return rawBuffer;

  for (const sheet of [...wb.worksheets]) {
    if (sheet.id !== ws.id) {
      wb.removeWorksheet(sheet.id);
    }
  }

  let lastContentRow = 1;
  ws.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    let hasText = false;
    row.eachCell({ includeEmpty: false }, (cell) => {
      if (cell.value !== null && cell.value !== undefined && String(cell.value).trim() !== '') {
        hasText = true;
      }
    });
    if (hasText && rowNumber > lastContentRow) lastContentRow = rowNumber;
  });
  const keepRows = Math.min(ws.rowCount, Math.max(lastContentRow + 10, 60));
  if (ws.rowCount > keepRows) {
    ws.spliceRows(keepRows + 1, ws.rowCount - keepRows);
  }

  return Buffer.from(await wb.xlsx.writeBuffer());
}

export async function buildDailyReportExcelCopy(
  params: BuildDailyReportExcelParams,
): Promise<Buffer> {
  const resolvedTemplatePath = resolveTemplatePath(params.templateFilePath);
  if (!resolvedTemplatePath) {
    const wb = buildFallbackDailyReportWorkbook(params);
    return Buffer.from(await wb.xlsx.writeBuffer());
  }

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(resolvedTemplatePath);

  // Pick the most recent report sheet or first worksheet
  const ws =
    [...wb.worksheets].reverse().find((s) => s.rowCount > 10 && /b[áa]o\s*c[áa]o/i.test(s.name)) ??
    wb.worksheets[0];

  if (!ws) {
    const fallback = buildFallbackDailyReportWorkbook(params);
    return Buffer.from(await fallback.xlsx.writeBuffer());
  }

  // Keep only the active sheet in the daily copy so output file stays light
  for (const sheet of [...wb.worksheets]) {
    if (sheet !== ws) {
      wb.removeWorksheet(sheet.id);
    }
  }

  const targetSheetName = `BC ${params.reportDate.slice(8, 10)}.${params.reportDate.slice(5, 7)}`.slice(0, 31);
  ws.name = targetSheetName;

  const hcMap = new Map(params.headcounts.map((h) => [h.teamKey, h]));
  const nextHcMap = new Map((params.nextHeadcounts ?? params.headcounts).map((h) => [h.teamKey, h]));
  const maxHeaderScan = Math.min(ws.rowCount, 12);

  // 1. Update Dates & Headcounts in header (left = Report Date D, right = Plan Date D+1 matching web form)
  let nhansuRowOffset = 0;
  for (let r = 1; r <= maxHeaderScan; r += 1) {
    const aNorm = normalizeText(cellText(ws.getCell(r, 1)));
    const eNorm = normalizeText(cellText(ws.getCell(r, 5)));
    // Only touch actual date label rows (never merged title banners A1:F1 / A2:F2)
    if (
      r >= 3 &&
      (aNorm.startsWith('NGAY BAO CAO') ||
        aNorm.startsWith('NGAY KE HOACH') ||
        eNorm.startsWith('NGAY BAO CAO') ||
        eNorm.startsWith('NGAY KE HOACH'))
    ) {
      ws.getCell(r, 1).value = 'Ngày báo cáo';
      ws.getCell(r, 2).value = formatDdMmYyyy(params.reportDate);
      ws.getCell(r, 5).value = 'Ngày kế hoạch';
      ws.getCell(r, 6).value = formatDdMmYyyy(params.nextDate);
    }
    if (aNorm.includes('NHAN SU') || eNorm.includes('NHAN SU')) {
      const bNorm = normalizeText(cellText(ws.getCell(r, 2)));
      const fallbackHrKeys: WorkReportTeamKey[] = ['TO_MAY', 'TO_CANH_QUAN', 'TO_PHUN_TUOI'];
      let teamKey: WorkReportTeamKey | null = null;
      if (bNorm.includes('MAY')) teamKey = 'TO_MAY';
      else if (bNorm.includes('CANH QUAN')) teamKey = 'TO_CANH_QUAN';
      else if (bNorm.includes('PHUN TUOI') || bNorm.includes('BVTV')) teamKey = 'TO_PHUN_TUOI';
      else teamKey = fallbackHrKeys[nhansuRowOffset] ?? null;
      nhansuRowOffset += 1;

      if (teamKey === 'TO_PHUN_TUOI') {
        const formatCombined = (map: Map<WorkReportTeamKey, TeamHeadcountSummary>) => {
          const bv = map.get('TO_BVTV');
          const pt = map.get('TO_PHUN_TUOI');
          const total = (bv?.totalEmployees ?? 0) + (pt?.totalEmployees ?? 0);
          const morning = (bv?.morningPresent ?? 0) + (pt?.morningPresent ?? 0);
          const afternoon = (bv?.afternoonPresent ?? 0) + (pt?.afternoonPresent ?? 0);
          const leaveParts = [bv?.leaveNamesText, pt?.leaveNamesText].filter(Boolean);
          const leaveSuffix = leaveParts.length > 0 ? ` (Nghỉ: ${leaveParts.join('; ')})` : '';
          return `Tổ Phun tưới & BVTV: Sáng ${morning}/${total}, chiều ${afternoon}/${total}${leaveSuffix}`;
        };
        ws.getCell(r, 2).value = formatCombined(hcMap);
        ws.getCell(r, 6).value = formatCombined(nextHcMap);
      } else if (teamKey) {
        const hc = hcMap.get(teamKey);
        if (hc) {
          const leaveSuffix = hc.leaveNamesText ? ` (Nghỉ: ${hc.leaveNamesText})` : '';
          ws.getCell(r, 2).value =
            `${hc.teamLabel}: Sáng ${hc.morningPresent}/${hc.totalEmployees}, chiều ${hc.afternoonPresent}/${hc.totalEmployees}${leaveSuffix}`;
        }
        const nextHc = nextHcMap.get(teamKey);
        if (nextHc) {
          const nextLeaveSuffix = nextHc.leaveNamesText ? ` (Nghỉ: ${nextHc.leaveNamesText})` : '';
          ws.getCell(r, 6).value =
            `${nextHc.teamLabel}: Sáng ${nextHc.morningPresent}/${nextHc.totalEmployees}, chiều ${nextHc.afternoonPresent}/${nextHc.totalEmployees}${nextLeaveSuffix}`;
        }
      }
    }
  }

  // 2. Locate section bounds dynamically (1. TỔ MÁY, 2. TỔ CẢNH QUAN, 3/3A/3B. TỔ PHUN TƯỚI)
  const sections: Array<{
    teamKey: WorkReportTeamKey;
    isDuplicateTeam: boolean;
    headerRow: number;
    dataStartRow: number;
    nghiRow: number;
  }> = [];

  for (let r = 1; r <= Math.min(ws.rowCount, 120); r += 1) {
    const aNorm = normalizeText(cellText(ws.getCell(r, 1)));
    const detected = findTeamSectionHeader(aNorm);
    if (!detected) continue;
    const isDuplicateTeam = sections.some((s) => s.teamKey === detected);

    let sttRow = -1;
    let nghiRow = -1;
    for (let k = r + 1; k <= Math.min(ws.rowCount, r + 40); k += 1) {
      const kNorm = normalizeText(cellText(ws.getCell(k, 1)));
      if (sttRow === -1 && (kNorm === 'STT' || kNorm === 'TT')) {
        sttRow = k;
        continue;
      }
      if (sttRow !== -1 && (kNorm === 'NGHI' || kNorm.startsWith('NGHI '))) {
        nghiRow = k;
        break;
      }
    }
    if (sttRow !== -1 && nghiRow > sttRow) {
      sections.push({
        teamKey: detected,
        isDuplicateTeam,
        headerRow: r,
        dataStartRow: sttRow + 1,
        nghiRow,
      });
    }
  }

  // Process from bottom to top so spliceRows never shifts earlier sections' row numbers
  for (const sec of [...sections].reverse()) {
    const doneItems = sec.isDuplicateTeam
      ? []
      : params.entries.filter((e) => e.teamKey === sec.teamKey && e.entryType === 'DONE');
    const nextItems = sec.isDuplicateTeam
      ? []
      : params.entries.filter((e) => e.teamKey === sec.teamKey && e.entryType === 'NEXT_PLAN');
    const neededRows = Math.max(doneItems.length, nextItems.length);
    const availableRows = sec.nghiRow - sec.dataStartRow;

    if (neededRows > availableRows && availableRows > 0) {
      const extra = neededRows - availableRows;
      const insertAt = sec.nghiRow;
      const templateStyleRow = ws.getRow(sec.dataStartRow);
      for (let i = 0; i < extra; i += 1) {
        ws.spliceRows(insertAt, 0, []);
        const newRow = ws.getRow(insertAt);
        newRow.height = templateStyleRow.height;
        for (let c = 1; c <= 6; c += 1) {
          newRow.getCell(c).style = JSON.parse(JSON.stringify(templateStyleRow.getCell(c).style));
        }
      }
      sec.nghiRow += extra;
    }

    const col2Width = ws.getColumn(2).width || 80;
    const col3Width = ws.getColumn(3).width || 18;
    const col6Width = ws.getColumn(6).width || 80;
    const totalSlots = sec.nghiRow - sec.dataStartRow;
    for (let idx = 0; idx < totalSlots; idx += 1) {
      const rowNum = sec.dataStartRow + idx;
      const done = doneItems[idx];
      const next = nextItems[idx];
      ws.getCell(rowNum, 1).value = done ? idx + 1 : null;
      ws.getCell(rowNum, 2).value = done ? done.content : null;
      ws.getCell(rowNum, 3).value = done?.adjustmentNote ?? null;
      ws.getCell(rowNum, 4).value = done?.completionPct ?? null;
      ws.getCell(rowNum, 5).value = next ? idx + 1 : null;
      ws.getCell(rowNum, 6).value = next ? next.content : null;

      for (let c = 1; c <= 6; c += 1) {
        const cell = ws.getCell(rowNum, c);
        if (!cell.border || !cell.border.top) {
          cell.border = THIN_BORDER;
        }
        cell.font = {
          name: FONT_NAME,
          size: FONT_SIZE,
          bold: c === 1 || c === 4 || c === 5,
          color: c === 1 || c === 4 || c === 5 ? { argb: 'FF153D50' } : undefined,
        };
        cell.alignment =
          c === 1 || c === 4 || c === 5
            ? { horizontal: 'center', vertical: 'middle', wrapText: true }
            : { horizontal: 'left', vertical: 'middle', wrapText: true };
      }

      ws.getRow(rowNum).height = estimateWrappedRowHeight(
        [
          { text: done?.content ?? '', colWidth: col2Width },
          { text: done?.adjustmentNote ?? '', colWidth: col3Width },
          { text: next?.content ?? '', colWidth: col6Width },
        ],
        28,
      );
    }

    const hc = hcMap.get(sec.teamKey);
    const leaveToday = hc?.leaveNamesText || 'Đủ quân số';
    ws.getCell(sec.nghiRow, 2).value = leaveToday;
    const nextHc = nextHcMap.get(sec.teamKey);
    const leaveNext = nextHc?.leaveNamesText || 'Đủ quân số';
    ws.getCell(sec.nghiRow, 6).value = leaveNext;
    for (let c = 1; c <= 6; c += 1) {
      const cell = ws.getCell(sec.nghiRow, c);
      if (!cell.border || !cell.border.top) cell.border = THIN_BORDER;
      cell.font = { name: FONT_NAME, size: FONT_SIZE, bold: c === 1 || c === 5 };
      cell.alignment =
        c === 1 || c === 5
          ? { horizontal: 'center', vertical: 'middle', wrapText: true }
          : { horizontal: 'left', vertical: 'middle', wrapText: true };
    }
    ws.getRow(sec.nghiRow).height = estimateWrappedRowHeight(
      [
        { text: leaveToday, colWidth: col2Width },
        { text: leaveNext, colWidth: col6Width },
      ],
      27,
    );

    // Clear any leftover sample PHÁT SINH / SỰ CỐ notes below NGHỈ row from template
    for (let k = sec.nghiRow + 1; k <= Math.min(ws.rowCount, sec.nghiRow + 3); k += 1) {
      const kNorm = normalizeText(cellText(ws.getCell(k, 1)));
      if (kNorm.startsWith('PHAT SINH') || kNorm.startsWith('SU CO')) {
        ws.getCell(k, 2).value = null;
        ws.getCell(k, 3).value = null;
        ws.getCell(k, 4).value = null;
        ws.getCell(k, 6).value = null;
      }
    }
  }

  return Buffer.from(await wb.xlsx.writeBuffer());
}
