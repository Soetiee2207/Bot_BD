import ExcelJS from 'exceljs';
import type { Employee, LeaveRequest } from '../../domain/entities.js';
import {
  LEAVE_SESSION_LABELS,
  LEAVE_STATUS_LABELS,
  LEAVE_TYPE_EXCEL_CODES,
  LEAVE_TYPE_LABELS,
  LEAVE_TYPES,
  type LeaveStatus,
  type LeaveType,
} from '../../domain/leave.js';
import {
  formatDateTimeInTz,
  getClippedDaysInRange,
  type IsoWeekRange,
} from './weekly-report.calendar.js';

export interface WeeklyExcelInput {
  weekRange: IsoWeekRange;
  generatedAtIso: string;
  timezone: string;
  employees: Employee[];
  requests: LeaveRequest[];
  adminNamesById: Map<string, string>;
}

function autoFitColumns(sheet: ExcelJS.Worksheet): void {
  sheet.columns.forEach((column) => {
    let maxLen = 10;
    column.eachCell?.({ includeEmpty: true }, (cell) => {
      const val = cell.value;
      const text =
        val === null || val === undefined
          ? ''
          : typeof val === 'object' && 'richText' in val
            ? val.richText.map((r) => r.text).join('')
            : String(val);
      for (const line of text.split('\n')) {
        if (line.length > maxLen) maxLen = line.length;
      }
    });
    column.width = Math.min(45, Math.max(12, maxLen + 3));
  });
}

function styleHeaderRow(row: ExcelJS.Row): void {
  row.font = { bold: true, color: { argb: 'FF1E3A8A' } };
  row.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FFDBEAFE' },
  };
  row.alignment = { vertical: 'middle', horizontal: 'left' };
  row.height = 24;
  row.eachCell((cell) => {
    cell.border = {
      top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      bottom: { style: 'thin', color: { argb: 'FF94A3B8' } },
      left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    };
  });
}

function styleDataRow(row: ExcelJS.Row): void {
  row.alignment = { vertical: 'middle', wrapText: true };
  row.eachCell((cell) => {
    cell.border = {
      top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
      bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
      left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
      right: { style: 'thin', color: { argb: 'FFE2E8F0' } },
    };
  });
}

export async function buildWeeklyExcelBuffer(input: WeeklyExcelInput): Promise<Buffer> {
  const { weekRange, generatedAtIso, timezone, employees, requests, adminNamesById } = input;
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Bot_HRMB';
  workbook.created = new Date(generatedAtIso);

  const empMap = new Map<string, Employee>();
  for (const e of employees) {
    empMap.set(e.id, e);
  }

  const approvedRequests = requests.filter((r) => r.status === 'APPROVED');
  const statusCounts: Record<LeaveStatus, number> = {
    SUBMITTED: 0,
    PENDING: 0,
    APPROVED: 0,
    REJECTED: 0,
    CANCELLED: 0,
  };
  const typeCounts = Object.fromEntries(LEAVE_TYPES.map((t) => [t, 0])) as Record<LeaveType, number>;
  for (const r of requests) {
    statusCounts[r.status] += 1;
    typeCounts[r.leaveType] += 1;
  }

  const approvedEmployeeIds = new Set(approvedRequests.map((r) => r.employeeId));

  // Precompute approved totals per type within [weekStart, weekEnd]
  let approvedWeeklySessions = 0;
  let approvedAnnualDays = 0;
  let approvedUnpaidDays = 0;
  let approvedCompensatoryDays = 0;

  const perEmpStats = new Map<
    string,
    {
      employeeCode: string;
      fullName: string;
      position: string;
      weeklySessions: number;
      annualDays: number;
      unpaidDays: number;
      compensatoryDays: number;
    }
  >();

  for (const emp of employees) {
    perEmpStats.set(emp.id, {
      employeeCode: emp.employeeCode,
      fullName: emp.fullName,
      position: emp.position ?? '',
      weeklySessions: 0,
      annualDays: 0,
      unpaidDays: 0,
      compensatoryDays: 0,
    });
  }

  for (const r of approvedRequests) {
    const emp = empMap.get(r.employeeId);
    let stat = perEmpStats.get(r.employeeId);
    if (!stat) {
      stat = {
        employeeCode: emp?.employeeCode ?? '—',
        fullName: emp?.fullName ?? r.employeeId,
        position: emp?.position ?? '',
        weeklySessions: 0,
        annualDays: 0,
        unpaidDays: 0,
        compensatoryDays: 0,
      };
      perEmpStats.set(r.employeeId, stat);
    }

    if (r.leaveType === 'WEEKLY') {
      const sessions = r.durationUnits;
      approvedWeeklySessions += sessions;
      stat.weeklySessions += sessions;
    } else {
      const days = getClippedDaysInRange(
        r.startDate,
        r.endDate,
        r.session,
        weekRange.weekStart,
        weekRange.weekEnd,
      );
      if (r.leaveType === 'ANNUAL') {
        approvedAnnualDays += days;
        stat.annualDays += days;
      } else if (r.leaveType === 'UNPAID') {
        approvedUnpaidDays += days;
        stat.unpaidDays += days;
      } else if (r.leaveType === 'COMPENSATORY') {
        approvedCompensatoryDays += days;
        stat.compensatoryDays += days;
      }
    }
  }

  const resolveDecider = (decidedBy: string | null): string => {
    if (!decidedBy) return 'Tự động';
    return adminNamesById.get(decidedBy) ?? decidedBy;
  };

  // =====================================================
  // Sheet 1 – Tổng quan
  // =====================================================
  const overviewSheet = workbook.addWorksheet('Tổng quan');
  styleHeaderRow(overviewSheet.addRow(['Chỉ số báo cáo', 'Giá trị']));
  const overviewRows: Array<[string, string | number]> = [
    ['Tuần báo cáo', `${weekRange.weekKey} (${weekRange.weekStart} → ${weekRange.weekEnd})`],
    ['Thời gian tạo', formatDateTimeInTz(generatedAtIso, timezone)],
    ['Tổng số đơn trong tuần', requests.length],
    ['Số đơn đã duyệt (APPROVED)', statusCounts.APPROVED],
    ['Số đơn đang chờ (PENDING / SUBMITTED)', statusCounts.PENDING + statusCounts.SUBMITTED],
    ['Số đơn bị từ chối (REJECTED)', statusCounts.REJECTED],
    ['Số nhân viên có lịch nghỉ đã duyệt', approvedEmployeeIds.size],
    ['Nghỉ tuần (NT) - Tổng đơn / Đã duyệt', `${typeCounts.WEEKLY} đơn (${approvedWeeklySessions} buổi đã duyệt)`],
    ['Nghỉ phép (NP) - Tổng đơn / Đã duyệt', `${typeCounts.ANNUAL} đơn (${approvedAnnualDays} ngày đã duyệt)`],
    ['Nghỉ không lương (OL) - Tổng đơn / Đã duyệt', `${typeCounts.UNPAID} đơn (${approvedUnpaidDays} ngày đã duyệt)`],
    ['Nghỉ bù (NB) - Tổng đơn / Đã duyệt', `${typeCounts.COMPENSATORY} đơn (${approvedCompensatoryDays} ngày đã duyệt)`],
    ...(
      ['HOLIDAY_COMP', 'WEEKLY_COMP', 'INSURANCE', 'MATERNITY', 'BUSINESS_TRIP', 'HOLIDAY'] as const
    ).map((t): [string, string] => [
      `${LEAVE_TYPE_LABELS[t]} (${LEAVE_TYPE_EXCEL_CODES[t]}) - Tổng đơn`,
      `${typeCounts[t]} đơn`,
    ]),
  ];
  for (const r of overviewRows) {
    styleDataRow(overviewSheet.addRow(r));
  }
  autoFitColumns(overviewSheet);

  // =====================================================
  // Sheet 2 – Lịch nghỉ (Chỉ đơn APPROVED trong tuần)
  // =====================================================
  const scheduleSheet = workbook.addWorksheet('Lịch nghỉ');
  styleHeaderRow(
    scheduleSheet.addRow([
      'Mã nhân viên',
      'Họ tên',
      'Chức vụ',
      'Loại nghỉ',
      'Ngày bắt đầu',
      'Ngày kết thúc',
      'Buổi nghỉ',
      'Số ngày / session',
      'Lý do',
      'Trạng thái',
      'Ngày gửi đơn',
      'Người duyệt',
    ]),
  );
  for (const r of approvedRequests) {
    const emp = empMap.get(r.employeeId);
    const qty =
      r.leaveType === 'WEEKLY'
        ? `${r.durationUnits} buổi`
        : `${getClippedDaysInRange(r.startDate, r.endDate, r.session, weekRange.weekStart, weekRange.weekEnd)} ngày`;
    styleDataRow(
      scheduleSheet.addRow([
        emp?.employeeCode ?? '—',
        emp?.fullName ?? r.employeeId,
        emp?.position ?? '',
        LEAVE_TYPE_LABELS[r.leaveType],
        r.startDate,
        r.endDate,
        LEAVE_SESSION_LABELS[r.session],
        qty,
        r.reason ?? '',
        LEAVE_STATUS_LABELS[r.status],
        formatDateTimeInTz(r.createdAt, timezone),
        resolveDecider(r.decidedBy),
      ]),
    );
  }
  autoFitColumns(scheduleSheet);

  // =====================================================
  // Sheet 3 – Thống kê nhân viên
  // =====================================================
  const empSheet = workbook.addWorksheet('Thống kê nhân viên');
  styleHeaderRow(
    empSheet.addRow([
      'Mã nhân viên',
      'Họ tên',
      'Chức vụ',
      'Số session nghỉ tuần',
      'Số ngày phép năm đã duyệt',
      'Số ngày nghỉ không lương',
      'Số ngày nghỉ bù',
    ]),
  );
  const sortedStats = Array.from(perEmpStats.values()).sort((a, b) =>
    a.employeeCode.localeCompare(b.employeeCode),
  );
  for (const s of sortedStats) {
    styleDataRow(
      empSheet.addRow([
        s.employeeCode,
        s.fullName,
        s.position,
        s.weeklySessions,
        s.annualDays,
        s.unpaidDays,
        s.compensatoryDays,
      ]),
    );
  }
  autoFitColumns(empSheet);

  // =====================================================
  // Sheet 4 – Chi tiết đơn (Bao gồm cả PENDING & REJECTED)
  // =====================================================
  const detailSheet = workbook.addWorksheet('Chi tiết đơn');
  styleHeaderRow(
    detailSheet.addRow([
      'Mã đơn',
      'Mã nhân viên',
      'Họ tên',
      'Chức vụ',
      'Loại nghỉ',
      'Ngày bắt đầu',
      'Ngày kết thúc',
      'Buổi nghỉ',
      'Số lượng trong tuần',
      'Lý do',
      'Trạng thái',
      'Lý do từ chối',
      'Ngày gửi đơn',
      'Ngày xử lý',
      'Người duyệt',
    ]),
  );
  for (const r of requests) {
    const emp = empMap.get(r.employeeId);
    const qty =
      r.leaveType === 'WEEKLY'
        ? `${r.durationUnits} buổi`
        : `${getClippedDaysInRange(r.startDate, r.endDate, r.session, weekRange.weekStart, weekRange.weekEnd)} ngày`;
    styleDataRow(
      detailSheet.addRow([
        r.id,
        emp?.employeeCode ?? '—',
        emp?.fullName ?? r.employeeId,
        emp?.position ?? '',
        LEAVE_TYPE_LABELS[r.leaveType],
        r.startDate,
        r.endDate,
        LEAVE_SESSION_LABELS[r.session],
        qty,
        r.reason ?? '',
        LEAVE_STATUS_LABELS[r.status],
        r.rejectionReason ?? '',
        formatDateTimeInTz(r.createdAt, timezone),
        formatDateTimeInTz(r.decidedAt, timezone),
        r.status === 'PENDING' || r.status === 'SUBMITTED' ? '' : resolveDecider(r.decidedBy),
      ]),
    );
  }
  autoFitColumns(detailSheet);

  const arrayBuffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}
