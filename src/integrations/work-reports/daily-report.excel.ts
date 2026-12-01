import fs from 'node:fs';
import ExcelJS from 'exceljs';
import {
  WORK_REPORT_TEAM_KEYS,
  WORK_REPORT_TEAM_LABELS,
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
  if (/^3[AB]?[.\s].*(PHUN\s*TUOI|BAO\s*VE\s*THUC\s*VAT|TUOI\s*NUOC)/.test(norm)) {
    return 'TO_PHUN_TUOI';
  }
  return null;
}

const THIN_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
};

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
      cell.font = { name: 'Calibri', size: 11, ...opts.font };
    } else if (!cell.font?.name) {
      cell.font = { name: 'Calibri', size: 11 };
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
    { width: 16 },
    { width: 68 },
    { width: 18 },
    { width: 18 },
    { width: 16 },
    { width: 68 },
  ];

  // Row 1: Dark-teal title banner matching BC công việc hằng ngày BP.BD - Heronlake 2026..xlsx
  ws.mergeCells('A1:F1');
  ws.getCell('A1').value = 'BÁO CÁO CÔNG VIỆC HẰNG NGÀY – BỘ PHẬN BẢO DƯỠNG';
  styleBoxRange(ws, 1, 1, 6, {
    fillArgb: 'FF153D50',
    font: { bold: true, size: 12, color: { argb: 'FFFFFFFF' } },
    alignment: { horizontal: 'center', vertical: 'middle' },
  });
  ws.getRow(1).height = 30;

  // Row 2: Subtitle bar
  ws.mergeCells('A2:F2');
  ws.getCell('A2').value = 'CƠ CẤU 03 TỔ – BÁO CÁO CÔNG VIỆC TRONG NGÀY & KẾ HOẠCH NGÀY KẾ TIẾP';
  styleBoxRange(ws, 2, 1, 6, {
    fillArgb: 'FFEAF2F5',
    font: { bold: true, size: 11, color: { argb: 'FF153D50' } },
    alignment: { horizontal: 'center', vertical: 'middle' },
  });
  ws.getRow(2).height = 24;

  // Row 3: Dates (Left = Report Date D, Right = Plan Date D+1)
  ws.getCell('A3').value = 'Ngày báo cáo';
  ws.getCell('B3').value = formatDdMmYyyy(params.reportDate);
  ws.getCell('E3').value = 'Ngày kế hoạch';
  ws.getCell('F3').value = formatDdMmYyyy(params.nextDate);
  styleBoxRange(ws, 3, 1, 6, { font: { size: 11 }, alignment: { vertical: 'middle' } });
  ws.getCell('A3').font = { name: 'Calibri', bold: true, size: 11 };
  ws.getCell('E3').font = { name: 'Calibri', bold: true, size: 11 };
  ws.getRow(3).height = 22;

  // Row 4: Prepared by / Dept Head
  ws.getCell('A4').value = 'Người lập';
  ws.getCell('B4').value = params.preparedBy ?? 'Nguyễn Thị Kim Ngân';
  ws.getCell('E4').value = 'Trưởng bộ phận';
  ws.getCell('F4').value = params.departmentHead ?? 'Bùi Văn Tiền';
  styleBoxRange(ws, 4, 1, 6, { font: { size: 11 }, alignment: { vertical: 'middle' } });
  ws.getCell('A4').font = { name: 'Calibri', bold: true, size: 11 };
  ws.getCell('E4').font = { name: 'Calibri', bold: true, size: 11 };
  ws.getRow(4).height = 22;

  const hcMap = new Map(params.headcounts.map((h) => [h.teamKey, h]));
  const nextHcMap = new Map((params.nextHeadcounts ?? params.headcounts).map((h) => [h.teamKey, h]));

  WORK_REPORT_TEAM_KEYS.forEach((teamKey, idx) => {
    const row = 5 + idx;
    const hc = hcMap.get(teamKey);
    const nextHc = nextHcMap.get(teamKey);
    ws.getCell(row, 1).value = 'Nhân sự';
    ws.getCell(row, 2).value = hc
      ? `${hc.teamLabel}: Sáng ${hc.morningPresent}/${hc.totalEmployees}, chiều ${hc.afternoonPresent}/${hc.totalEmployees}`
      : `${WORK_REPORT_TEAM_LABELS[teamKey]}:`;
    ws.getCell(row, 5).value = 'Nhân sự';
    ws.getCell(row, 6).value = nextHc
      ? `${nextHc.teamLabel}: Sáng ${nextHc.morningPresent}/${nextHc.totalEmployees}, chiều ${nextHc.afternoonPresent}/${nextHc.totalEmployees}`
      : `${WORK_REPORT_TEAM_LABELS[teamKey]}:`;
    styleBoxRange(ws, row, 1, 6, { font: { size: 11 }, alignment: { vertical: 'middle', wrapText: true } });
    ws.getCell(row, 1).font = { name: 'Calibri', bold: true, size: 11 };
    ws.getCell(row, 5).font = { name: 'Calibri', bold: true, size: 11 };
    ws.getRow(row).height = 20;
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
    ws.getCell(cursor, 1).value = `${i + 1}. ${WORK_REPORT_TEAM_LABELS[teamKey].toUpperCase()}`;
    styleBoxRange(ws, cursor, 1, 6, {
      fillArgb: 'FF225C6D',
      font: { bold: true, size: 11, color: { argb: 'FFFFFFFF' } },
      alignment: { horizontal: 'left', vertical: 'middle' },
    });
    ws.getRow(cursor).height = 25;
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
      font: { bold: true, size: 11, color: { argb: 'FF153D50' } },
      alignment: { horizontal: 'center', vertical: 'middle', wrapText: true },
    });
    ws.getRow(cursor).height = 26;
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
        font: { size: 11 },
        alignment: { vertical: 'middle', wrapText: true },
      });
      ws.getCell(cursor, 1).alignment = { horizontal: 'center', vertical: 'middle' };
      ws.getCell(cursor, 4).alignment = { horizontal: 'center', vertical: 'middle' };
      ws.getCell(cursor, 5).alignment = { horizontal: 'center', vertical: 'middle' };
      ws.getRow(cursor).height = 24;
      cursor += 1;
    }

    ws.getCell(cursor, 1).value = 'NGHỈ';
    ws.getCell(cursor, 2).value = hc?.leaveNamesText || 'Đủ quân số';
    ws.getCell(cursor, 5).value = 'NGHỈ';
    ws.getCell(cursor, 6).value = nextHc?.leaveNamesText || 'Đủ quân số';
    styleBoxRange(ws, cursor, 1, 6, {
      fillArgb: 'FFFFFBEB',
      font: { size: 11, color: { argb: 'FF78350F' } },
      alignment: { vertical: 'middle', wrapText: true },
    });
    ws.getCell(cursor, 1).font = { name: 'Calibri', bold: true, size: 11, color: { argb: 'FF78350F' } };
    ws.getCell(cursor, 1).alignment = { horizontal: 'center', vertical: 'middle' };
    ws.getCell(cursor, 5).font = { name: 'Calibri', bold: true, size: 11, color: { argb: 'FF78350F' } };
    ws.getCell(cursor, 5).alignment = { horizontal: 'center', vertical: 'middle' };
    ws.getRow(cursor).height = 24;
    cursor += 1;
  }

  return wb;
}

export async function buildDailyReportExcelCopy(
  params: BuildDailyReportExcelParams,
): Promise<Buffer> {
  if (!params.templateFilePath || !fs.existsSync(params.templateFilePath)) {
    const wb = buildFallbackDailyReportWorkbook(params);
    return Buffer.from(await wb.xlsx.writeBuffer());
  }

  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(params.templateFilePath);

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
      let teamKey: WorkReportTeamKey | null = null;
      if (bNorm.includes('MAY')) teamKey = 'TO_MAY';
      else if (bNorm.includes('CANH QUAN')) teamKey = 'TO_CANH_QUAN';
      else if (bNorm.includes('PHUN TUOI') || bNorm.includes('BVTV')) teamKey = 'TO_PHUN_TUOI';
      else teamKey = WORK_REPORT_TEAM_KEYS[nhansuRowOffset] ?? null;
      nhansuRowOffset += 1;

      if (teamKey) {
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
    }

    const hc = hcMap.get(sec.teamKey);
    ws.getCell(sec.nghiRow, 2).value = hc?.leaveNamesText || 'Đủ quân số';
    const nextHc = nextHcMap.get(sec.teamKey);
    ws.getCell(sec.nghiRow, 6).value = nextHc?.leaveNamesText || 'Đủ quân số';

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
