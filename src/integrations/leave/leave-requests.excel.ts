import ExcelJS from 'exceljs';
import {
  LEAVE_SESSION_LABELS,
  LEAVE_TYPE_EXCEL_CODES,
  LEAVE_TYPE_LABELS,
  unitsToDays,
  type LeaveSession,
  type LeaveType,
} from '../../domain/leave.js';
import { formatDateTimeInTz } from '../weekly-reports/weekly-report.calendar.js';

export interface ApprovedLeaveExcelRowInput {
  employeeCode: string;
  fullName: string;
  position: string;
  teamName: string;
  leaveType: LeaveType;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  session: LeaveSession;
  dayCount: number;
  durationUnits: number;
  compHours: number | null;
  reason: string | null;
  decidedByName: string;
  decidedAt: string | null;
}

export interface BuildApprovedLeaveExcelParams {
  departmentLabel?: string;
  fromDate?: string;
  toDate?: string;
  leaveTypeFilter?: LeaveType;
  generatedDateIso: string; // YYYY-MM-DD
  timezone: string;
  rows: ApprovedLeaveExcelRowInput[];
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

function buildSubtitle(params: BuildApprovedLeaveExcelParams): string {
  const rangePart =
    params.fromDate && params.toDate
      ? `Từ ngày ${formatIsoToVnDate(params.fromDate)} đến ngày ${formatIsoToVnDate(params.toDate)}`
      : params.fromDate
        ? `Từ ngày ${formatIsoToVnDate(params.fromDate)} đến nay`
        : params.toDate
          ? `Tính đến ngày ${formatIsoToVnDate(params.toDate)}`
          : `Toàn bộ dữ liệu (xuất ngày ${formatIsoToVnDate(params.generatedDateIso)})`;

  if (params.leaveTypeFilter) {
    return `${rangePart} — Loại nghỉ: ${LEAVE_TYPE_LABELS[params.leaveTypeFilter]} (${LEAVE_TYPE_EXCEL_CODES[params.leaveTypeFilter]})`;
  }
  return rangePart;
}

function formatQuantityText(row: ApprovedLeaveExcelRowInput): string {
  if (row.leaveType === 'WEEKLY') {
    return `${row.durationUnits} buổi`;
  }
  const actualDays = unitsToDays(row.durationUnits);
  if (row.leaveType === 'COMPENSATORY' && row.compHours !== null) {
    return `${actualDays} ngày (${row.compHours}h)`;
  }
  return `${actualDays} ngày`;
}

/**
 * Generates an Excel workbook (.xlsx) for APPROVED leave requests with reason included,
 * ready to submit to HR (HCNS).
 */
export async function buildApprovedLeaveExcelBuffer(
  params: BuildApprovedLeaveExcelParams,
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Bot_HRMB';
  wb.created = new Date();

  const deptLabel = params.departmentLabel?.trim() || 'Toàn bộ phận';
  const ws = wb.addWorksheet('Don_Xin_Nghi_Da_Duyet', {
    views: [{ state: 'frozen', ySplit: 5 }],
  });

  ws.pageSetup = {
    paperSize: 9, // A4
    orientation: 'landscape',
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
    margins: { left: 0.35, right: 0.35, top: 0.45, bottom: 0.45, header: 0.25, footer: 0.25 },
    printTitlesRow: '5:5',
  };

  ws.columns = [
    { key: 'stt', width: 6 },
    { key: 'employeeCode', width: 12 },
    { key: 'fullName', width: 22 },
    { key: 'position', width: 20 },
    { key: 'teamName', width: 18 },
    { key: 'leaveType', width: 22 },
    { key: 'startDate', width: 13 },
    { key: 'endDate', width: 13 },
    { key: 'session', width: 14 },
    { key: 'quantity', width: 16 },
    { key: 'reason', width: 42 },
    { key: 'decidedBy', width: 20 },
    { key: 'decidedAt', width: 19 },
  ];

  // Row 1: Company & Department Header
  ws.mergeCells('A1:M1');
  const c1 = ws.getCell('A1');
  c1.value = `Công ty cổ phần khu nghỉ dưỡng và sân golf Đầm Vạc\n${deptLabel}`;
  c1.font = { name: FONT_NAME, size: 11, bold: true, color: { argb: 'FF0E4D3B' } };
  c1.alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };
  ws.getRow(1).height = 30;

  // Row 2: Title
  ws.mergeCells('A2:M2');
  const c2 = ws.getCell('A2');
  c2.value = `BẢNG TỔNG HỢP ĐƠN XIN NGHỈ ĐÃ DUYỆT - ${deptLabel.toUpperCase()}`;
  c2.font = { name: FONT_NAME, size: 14, bold: true, color: { argb: 'FF146C53' } };
  c2.alignment = { horizontal: 'center', vertical: 'middle' };
  ws.getRow(2).height = 28;

  // Row 3: Subtitle
  ws.mergeCells('A3:M3');
  const c3 = ws.getCell('A3');
  c3.value = buildSubtitle(params);
  c3.font = { name: FONT_NAME, size: 10.5, italic: true, color: { argb: 'FF52606D' } };
  c3.alignment = { horizontal: 'center', vertical: 'middle' };
  ws.getRow(3).height = 20;

  ws.getRow(4).height = 8;

  // Row 5: Headers
  const headers = [
    'STT',
    'Mã NV',
    'Họ và tên',
    'Chức vụ',
    'Tổ',
    'Loại nghỉ',
    'Từ ngày',
    'Đến ngày',
    'Buổi nghỉ',
    'Số ngày / Buổi',
    'Lý do xin nghỉ',
    'Người duyệt',
    'Thời gian duyệt',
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
  let totalDays = 0;

  params.rows.forEach((item, idx) => {
    const rNum = dataStartRow + idx;
    const row = ws.getRow(rNum);
    totalDays = Math.round((totalDays + unitsToDays(item.durationUnits)) * 100) / 100;

    const reasonText = item.reason?.trim() || '—';
    const typeText = `${LEAVE_TYPE_LABELS[item.leaveType]} (${LEAVE_TYPE_EXCEL_CODES[item.leaveType]})`;

    row.getCell(1).value = idx + 1;
    row.getCell(2).value = item.employeeCode;
    row.getCell(3).value = item.fullName;
    row.getCell(4).value = item.position || '';
    row.getCell(5).value = item.teamName || '';
    row.getCell(6).value = typeText;
    row.getCell(7).value = formatIsoToVnDate(item.startDate);
    row.getCell(8).value = formatIsoToVnDate(item.endDate);
    row.getCell(9).value = LEAVE_SESSION_LABELS[item.session];
    row.getCell(10).value = formatQuantityText(item);
    row.getCell(11).value = reasonText;
    row.getCell(12).value = item.decidedByName;
    row.getCell(13).value = item.decidedAt ? formatDateTimeInTz(item.decidedAt, params.timezone) : '';

    const isZebra = idx % 2 === 1;
    const reasonLines = Math.max(1, Math.ceil(reasonText.length / 40));
    row.height = Math.max(22, reasonLines * 16 + 6);

    for (let c = 1; c <= 13; c += 1) {
      const cell = row.getCell(c);
      cell.font = { name: FONT_NAME, size: 10.5, color: { argb: 'FF1F2933' } };
      if (isZebra) {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF7FAF8' } };
      }
      cell.border = THIN_BORDER;
      if (c === 1 || c === 2 || c === 7 || c === 8 || c === 9 || c === 10 || c === 13) {
        cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      } else {
        cell.alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };
      }
    }
  });

  // Summary Row
  const totalRowNum = dataStartRow + params.rows.length;
  ws.mergeCells(totalRowNum, 1, totalRowNum, 9);
  const totalRow = ws.getRow(totalRowNum);
  totalRow.height = 25;

  totalRow.getCell(1).value = 'TỔNG CỘNG';
  totalRow.getCell(1).alignment = { horizontal: 'center', vertical: 'middle' };

  totalRow.getCell(10).value = `${totalDays} ngày`;
  totalRow.getCell(10).alignment = { horizontal: 'center', vertical: 'middle' };

  ws.mergeCells(totalRowNum, 11, totalRowNum, 13);
  totalRow.getCell(11).value = `Tổng: ${params.rows.length} đơn đã duyệt`;
  totalRow.getCell(11).alignment = { horizontal: 'left', vertical: 'middle' };

  for (let c = 1; c <= 13; c += 1) {
    const cell = totalRow.getCell(c);
    cell.font = { name: FONT_NAME, size: 10.5, bold: true, color: { argb: 'FF0E4D3B' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE6F4EE' } };
    cell.border = THIN_BORDER;
  }

  // Signature footer
  const sigDateRow = totalRowNum + 2;
  ws.mergeCells(sigDateRow, 10, sigDateRow, 13);
  const dateCell = ws.getCell(sigDateRow, 10);
  const yearLabel = params.generatedDateIso.slice(0, 4) || '2026';
  dateCell.value = `Phú Thọ, ngày …… tháng …… năm ${yearLabel}`;
  dateCell.font = { name: FONT_NAME, size: 10.5, italic: true };
  dateCell.alignment = { horizontal: 'center', vertical: 'middle' };

  const sigTitleRow = sigDateRow + 1;
  ws.mergeCells(sigTitleRow, 2, sigTitleRow, 4);
  const leftSig = ws.getCell(sigTitleRow, 2);
  leftSig.value = 'Người lập bảng\n(Ký, ghi rõ họ tên)';
  leftSig.font = { name: FONT_NAME, size: 10.5, bold: true };
  leftSig.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };

  ws.mergeCells(sigTitleRow, 6, sigTitleRow, 8);
  const midSig = ws.getCell(sigTitleRow, 6);
  midSig.value = 'Trưởng bộ phận\n(Ký, ghi rõ họ tên)';
  midSig.font = { name: FONT_NAME, size: 10.5, bold: true };
  midSig.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };

  ws.mergeCells(sigTitleRow, 10, sigTitleRow, 13);
  const rightSig = ws.getCell(sigTitleRow, 10);
  rightSig.value = 'Phòng HCNS\n(Ký, ghi rõ họ tên)';
  rightSig.font = { name: FONT_NAME, size: 10.5, bold: true };
  rightSig.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
  ws.getRow(sigTitleRow).height = 30;

  return Buffer.from(await wb.xlsx.writeBuffer());
}
