import ExcelJS from 'exceljs';
import { formatOvertimeTimeRange } from '../../domain/overtime-time.js';

export interface OvertimeExcelRowInput {
  workDate: string; // YYYY-MM-DD
  fullName: string;
  position: string;
  teamName: string;
  startTime: string | null;
  endTime: string | null;
  hours: number;
  workDescription: string;
}

export interface BuildOvertimeExcelParams {
  departmentLabel?: string;
  fromDate?: string;
  toDate?: string;
  generatedDateIso: string; // YYYY-MM-DD
  rows: OvertimeExcelRowInput[];
}

const FONT_NAME = 'Times New Roman';
const BORDER_COLOR = 'FFC4D1CC';
const THIN_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: BORDER_COLOR } },
  left: { style: 'thin', color: { argb: BORDER_COLOR } },
  bottom: { style: 'thin', color: { argb: BORDER_COLOR } },
  right: { style: 'thin', color: { argb: BORDER_COLOR } },
};

function formatIsoToVnDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!m) return iso;
  return `${m[3]}/${m[2]}/${m[1]}`;
}

function buildRangeSubtitle(fromDate?: string, toDate?: string, generatedDateIso?: string): string {
  if (fromDate && toDate) {
    return `Từ ngày ${formatIsoToVnDate(fromDate)} đến ngày ${formatIsoToVnDate(toDate)}`;
  }
  if (fromDate) {
    return `Từ ngày ${formatIsoToVnDate(fromDate)} đến nay`;
  }
  if (toDate) {
    return `Tính đến ngày ${formatIsoToVnDate(toDate)}`;
  }
  return generatedDateIso
    ? `Toàn bộ dữ liệu (xuất ngày ${formatIsoToVnDate(generatedDateIso)})`
    : 'Toàn bộ dữ liệu';
}

/**
 * Generates an Excel workbook (.xlsx) for Overtime records with columns:
 * STT | Họ và tên | Chức vụ | Tổ | Ngày | Khung giờ | Số giờ | Nội dung công việc tăng ca
 */
export async function buildOvertimeExcelBuffer(params: BuildOvertimeExcelParams): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Bot_HRMB';
  wb.created = new Date();

  const deptLabel = params.departmentLabel?.trim() || 'Bộ phận Bảo dưỡng';
  const ws = wb.addWorksheet('Bang_Tang_Ca', {
    views: [{ state: 'frozen', ySplit: 5 }],
  });

  ws.pageSetup = {
    paperSize: 9, // A4
    orientation: 'landscape',
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
    margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.25, footer: 0.25 },
    printTitlesRow: '5:5',
  };

  ws.columns = [
    { key: 'stt', width: 6 },
    { key: 'fullName', width: 24 },
    { key: 'position', width: 22 },
    { key: 'teamName', width: 22 },
    { key: 'workDate', width: 13 },
    { key: 'timeRange', width: 15 },
    { key: 'hours', width: 10 },
    { key: 'workDescription', width: 44 },
  ];

  // Row 1: Company Header
  ws.mergeCells('A1:H1');
  const c1 = ws.getCell('A1');
  c1.value = `Công ty cổ phần khu nghỉ dưỡng và sân golf Đầm Vạc\n${deptLabel}`;
  c1.font = { name: FONT_NAME, size: 11, bold: true, color: { argb: 'FF0E4D3B' } };
  c1.alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };
  ws.getRow(1).height = 30;

  // Row 2: Report Title
  ws.mergeCells('A2:H2');
  const c2 = ws.getCell('A2');
  c2.value = `BẢNG TỔNG HỢP TĂNG CA - ${deptLabel.toUpperCase()}`;
  c2.font = { name: FONT_NAME, size: 14, bold: true, color: { argb: 'FF146C53' } };
  c2.alignment = { horizontal: 'center', vertical: 'middle' };
  ws.getRow(2).height = 28;

  // Row 3: Date Range Subtitle
  ws.mergeCells('A3:H3');
  const c3 = ws.getCell('A3');
  c3.value = buildRangeSubtitle(params.fromDate, params.toDate, params.generatedDateIso);
  c3.font = { name: FONT_NAME, size: 10.5, italic: true, color: { argb: 'FF52606D' } };
  c3.alignment = { horizontal: 'center', vertical: 'middle' };
  ws.getRow(3).height = 20;

  ws.getRow(4).height = 8;

  // Row 5: Table Headers
  const headers = [
    'STT',
    'Họ và tên',
    'Chức vụ',
    'Tổ',
    'Ngày',
    'Khung giờ',
    'Số giờ',
    'Nội dung công việc tăng ca',
  ];
  const headerRow = ws.getRow(5);
  headerRow.height = 26;
  headers.forEach((label, idx) => {
    const cell = headerRow.getCell(idx + 1);
    cell.value = label;
    cell.font = { name: FONT_NAME, size: 10.5, bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF146C53' } };
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    cell.border = THIN_BORDER;
  });

  // Data rows (Row 6..)
  const dataStartRow = 6;
  let totalHours = 0;

  params.rows.forEach((item, idx) => {
    const rNum = dataStartRow + idx;
    const row = ws.getRow(rNum);
    const roundedHours = Math.round(item.hours * 100) / 100;
    totalHours = Math.round((totalHours + roundedHours) * 100) / 100;

    const timeRange = formatOvertimeTimeRange(item.startTime, item.endTime) ?? '—';

    row.getCell(1).value = idx + 1;
    row.getCell(2).value = item.fullName;
    row.getCell(3).value = item.position || '';
    row.getCell(4).value = item.teamName || '';
    row.getCell(5).value = formatIsoToVnDate(item.workDate);
    row.getCell(6).value = timeRange;
    row.getCell(7).value = roundedHours;
    row.getCell(8).value = item.workDescription;

    const isZebra = idx % 2 === 1;
    const descLines = Math.max(1, Math.ceil((item.workDescription?.length || 1) / 42));
    row.height = Math.max(22, descLines * 16 + 6);

    for (let c = 1; c <= 8; c += 1) {
      const cell = row.getCell(c);
      cell.font = {
        name: FONT_NAME,
        size: 10.5,
        bold: c === 7,
        color: { argb: 'FF1F2933' },
      };
      if (isZebra) {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF7FAF8' } };
      }
      cell.border = THIN_BORDER;
      if (c === 1 || c === 5 || c === 6) {
        cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      } else if (c === 7) {
        cell.alignment = { horizontal: 'right', vertical: 'middle' };
        cell.numFmt = '0.##';
      } else {
        cell.alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };
      }
    }
  });

  // Total Row
  const totalRowNum = dataStartRow + params.rows.length;
  ws.mergeCells(totalRowNum, 1, totalRowNum, 6);
  const totalRow = ws.getRow(totalRowNum);
  totalRow.height = 25;

  totalRow.getCell(1).value = 'TỔNG CỘNG';
  totalRow.getCell(1).alignment = { horizontal: 'center', vertical: 'middle' };

  if (params.rows.length > 0) {
    totalRow.getCell(7).value = {
      formula: `SUM(G${dataStartRow}:G${totalRowNum - 1})`,
      result: totalHours,
    };
  } else {
    totalRow.getCell(7).value = 0;
  }
  totalRow.getCell(7).alignment = { horizontal: 'right', vertical: 'middle' };
  totalRow.getCell(7).numFmt = '0.##';

  totalRow.getCell(8).value = `Tổng: ${params.rows.length} lượt tăng ca`;
  totalRow.getCell(8).alignment = { horizontal: 'left', vertical: 'middle' };

  for (let c = 1; c <= 8; c += 1) {
    const cell = totalRow.getCell(c);
    cell.font = { name: FONT_NAME, size: 10.5, bold: true, color: { argb: 'FF0E4D3B' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE6F4EE' } };
    cell.border = THIN_BORDER;
  }

  // Signature footer
  const sigDateRow = totalRowNum + 2;
  ws.mergeCells(sigDateRow, 6, sigDateRow, 8);
  const dateCell = ws.getCell(sigDateRow, 6);
  const yearLabel = params.generatedDateIso.slice(0, 4) || '2026';
  dateCell.value = `Phú Thọ, ngày …… tháng …… năm ${yearLabel}`;
  dateCell.font = { name: FONT_NAME, size: 10.5, italic: true };
  dateCell.alignment = { horizontal: 'center', vertical: 'middle' };

  const sigTitleRow = sigDateRow + 1;
  ws.mergeCells(sigTitleRow, 2, sigTitleRow, 3);
  const leftSig = ws.getCell(sigTitleRow, 2);
  leftSig.value = 'Người lập bảng\n(Ký, ghi rõ họ tên)';
  leftSig.font = { name: FONT_NAME, size: 10.5, bold: true };
  leftSig.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };

  ws.mergeCells(sigTitleRow, 6, sigTitleRow, 8);
  const rightSig = ws.getCell(sigTitleRow, 6);
  rightSig.value = `Trưởng ${deptLabel}\n(Ký, ghi rõ họ tên)`;
  rightSig.font = { name: FONT_NAME, size: 10.5, bold: true };
  rightSig.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
  ws.getRow(sigTitleRow).height = 30;

  return Buffer.from(await wb.xlsx.writeBuffer());
}
