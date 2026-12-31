import { getTodayVietnamDate } from './date-vn';
import { downloadBlob } from './file-utils';
import type { LeaveType } from '@/types/api.types';
import type { Employee } from '@/types/employee.types';
import type { LeaveRequest } from '@/types/leave-request.types';

export function getCurrentVietnamYearMonth(): { year: number; month: number } {
  const today = getTodayVietnamDate();
  const [y, m] = today.split('-').map(Number);
  return { year: y ?? 2026, month: m ?? 1 };
}

export function getMonthDateRange(year: number, month: number): { from: string; to: string } {
  const mm = String(month).padStart(2, '0');
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const dd = String(lastDay).padStart(2, '0');
  return {
    from: `${year}-${mm}-01`,
    to: `${year}-${mm}-${dd}`,
  };
}

export function getYearDateRange(year: number): { from: string; to: string } {
  return {
    from: `${year}-01-01`,
    to: `${year}-12-31`,
  };
}

function parseIsoDateUtcMs(iso: string): number {
  const [y, m, d] = iso.split('-').map(Number);
  return Date.UTC(y ?? 0, (m ?? 1) - 1, d ?? 1);
}

/**
 * Computes effective leave days of a request within [fromDate, toDate].
 * Returns 0 if the request does not overlap [fromDate, toDate].
 */
export function getClippedLeaveDays(
  req: Pick<LeaveRequest, 'startDate' | 'endDate' | 'session'>,
  fromDate?: string,
  toDate?: string
): number {
  const start = fromDate && fromDate > req.startDate ? fromDate : req.startDate;
  const end = toDate && toDate < req.endDate ? toDate : req.endDate;
  if (end < start) return 0;

  const diffDays = Math.floor((parseIsoDateUtcMs(end) - parseIsoDateUtcMs(start)) / 86_400_000) + 1;
  const weight = req.session === 'FULL_DAY' ? 1 : 0.5;
  return diffDays * weight;
}

export interface ReportOverviewStats {
  total: number;
  approved: number;
  pending: number;
  rejected: number;
  submitted: number;
  byType: Record<LeaveType, number>;
}

export function computeReportOverview(requests: LeaveRequest[]): ReportOverviewStats {
  const stats: ReportOverviewStats = {
    total: requests.length,
    approved: 0,
    pending: 0,
    rejected: 0,
    submitted: 0,
    byType: {
      WEEKLY: 0,
      ANNUAL: 0,
      UNPAID: 0,
      COMPENSATORY: 0,
      HOLIDAY_COMP: 0,
      WEEKLY_COMP: 0,
      INSURANCE: 0,
      MATERNITY: 0,
      BUSINESS_TRIP: 0,
      HOLIDAY: 0,
      REGIME: 0,
    },
  };

  for (const r of requests) {
    if (r.status === 'APPROVED') stats.approved += 1;
    else if (r.status === 'PENDING') stats.pending += 1;
    else if (r.status === 'REJECTED') stats.rejected += 1;
    else if (r.status === 'SUBMITTED') stats.submitted += 1;

    stats.byType[r.leaveType] += 1;
  }

  return stats;
}

export interface EmployeeReportRow {
  employeeId: string;
  employeeCode: string;
  fullName: string;
  position: string | null;
  isActive: boolean;
  approvedAnnualDays: number;
  approvedWeeklySessions: number;
  approvedUnpaidDays: number;
  approvedCompensatoryDays: number;
  approvedOtherDays: number;
  remainingAnnualDays: number | null;
}

export function computeEmployeeReportRows(
  employees: Employee[],
  requests: LeaveRequest[],
  fromDate: string | undefined,
  toDate: string | undefined,
  balanceYear: number
): EmployeeReportRow[] {
  const rowsById = new Map<string, EmployeeReportRow>();

  for (const emp of employees) {
    const balance = emp.balances?.find((b) => b.year === balanceYear) ?? null;
    rowsById.set(emp.id, {
      employeeId: emp.id,
      employeeCode: emp.employeeCode,
      fullName: emp.fullName,
      position: emp.position ?? null,
      isActive: emp.isActive,
      approvedAnnualDays: 0,
      approvedWeeklySessions: 0,
      approvedUnpaidDays: 0,
      approvedCompensatoryDays: 0,
      approvedOtherDays: 0,
      remainingAnnualDays: balance ? balance.remainingAnnualDays : null,
    });
  }

  for (const req of requests) {
    if (req.status !== 'APPROVED') continue;

    let row = rowsById.get(req.employeeId);
    if (!row) {
      row = {
        employeeId: req.employeeId,
        employeeCode: req.employee?.employeeCode ?? '—',
        fullName: req.employee?.fullName ?? req.employeeId,
        position: req.employee?.position ?? null,
        isActive: true,
        approvedAnnualDays: 0,
        approvedWeeklySessions: 0,
        approvedUnpaidDays: 0,
        approvedCompensatoryDays: 0,
        approvedOtherDays: 0,
        remainingAnnualDays: null,
      };
      rowsById.set(req.employeeId, row);
    }

    if (req.leaveType === 'WEEKLY') {
      row.approvedWeeklySessions += req.durationSessions ?? 1;
    } else {
      const days = getClippedLeaveDays(req, fromDate, toDate);
      if (req.leaveType === 'ANNUAL') row.approvedAnnualDays += days;
      else if (req.leaveType === 'UNPAID') row.approvedUnpaidDays += days;
      else if (req.leaveType === 'COMPENSATORY') row.approvedCompensatoryDays += days;
      else row.approvedOtherDays += days;
    }
  }

  return Array.from(rowsById.values()).sort((a, b) =>
    a.employeeCode.localeCompare(b.employeeCode)
  );
}

export interface MonthlyBreakdownRow {
  monthKey: string;
  total: number;
  approved: number;
  pending: number;
  rejected: number;
  approvedWeeklySessions: number;
  approvedAnnualDays: number;
  approvedUnpaidDays: number;
  approvedCompensatoryDays: number;
  approvedOtherDays: number;
}

export function computeMonthlyBreakdown(
  requests: LeaveRequest[],
  fromDate?: string,
  toDate?: string
): MonthlyBreakdownRow[] {
  const map = new Map<string, MonthlyBreakdownRow>();

  for (const req of requests) {
    const monthKey = req.startDate.slice(0, 7);
    let row = map.get(monthKey);
    if (!row) {
      row = {
        monthKey,
        total: 0,
        approved: 0,
        pending: 0,
        rejected: 0,
        approvedWeeklySessions: 0,
        approvedAnnualDays: 0,
        approvedUnpaidDays: 0,
        approvedCompensatoryDays: 0,
        approvedOtherDays: 0,
      };
      map.set(monthKey, row);
    }

    row.total += 1;
    if (req.status === 'APPROVED') {
      row.approved += 1;
      if (req.leaveType === 'WEEKLY') {
        row.approvedWeeklySessions += req.durationSessions ?? 1;
      } else {
        const days = getClippedLeaveDays(req, fromDate, toDate);
        if (req.leaveType === 'ANNUAL') row.approvedAnnualDays += days;
        else if (req.leaveType === 'UNPAID') row.approvedUnpaidDays += days;
        else if (req.leaveType === 'COMPENSATORY') row.approvedCompensatoryDays += days;
        else row.approvedOtherDays += days;
      }
    } else if (req.status === 'PENDING') {
      row.pending += 1;
    } else if (req.status === 'REJECTED') {
      row.rejected += 1;
    }
  }

  return Array.from(map.values()).sort((a, b) => b.monthKey.localeCompare(a.monthKey));
}

function escapeCsvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (str.includes('"') || str.includes(',') || str.includes('\n') || str.includes('\r')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildEmployeeReportCsv(
  rows: EmployeeReportRow[],
  fromDate: string,
  toDate: string,
  balanceYear: number
): string {
  const header = [
    'Khoảng thời gian',
    'Mã nhân viên',
    'Họ và tên',
    'Chức vụ',
    'Phép năm đã dùng (ngày)',
    'Nghỉ tuần (buổi)',
    'Nghỉ không lương (ngày)',
    'Nghỉ bù (ngày)',
    'Nghỉ khác (ngày)',
    `Phép năm còn lại (${balanceYear})`,
  ];

  const periodLabel = `${fromDate} -> ${toDate}`;
  const lines = [header.map(escapeCsvCell).join(',')];

  for (const r of rows) {
    lines.push(
      [
        periodLabel,
        r.employeeCode,
        r.fullName,
        r.position ?? '',
        r.approvedAnnualDays,
        r.approvedWeeklySessions,
        r.approvedUnpaidDays,
        r.approvedCompensatoryDays,
        r.approvedOtherDays,
        r.remainingAnnualDays ?? 'Chưa thiết lập',
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }

  return `\uFEFF${lines.join('\r\n')}`;
}

export function buildLeaveRequestsCsv(requests: LeaveRequest[]): string {
  const header = [
    'Mã đơn',
    'Mã nhân viên',
    'Họ và tên',
    'Chức vụ',
    'Loại nghỉ',
    'Buổi nghỉ',
    'Từ ngày',
    'Đến ngày',
    'Số lượng',
    'Đơn vị',
    'Trạng thái',
    'Lý do',
    'Ngày gửi',
  ];

  const lines = [header.map(escapeCsvCell).join(',')];

  for (const r of requests) {
    lines.push(
      [
        r.id,
        r.employee?.employeeCode ?? '',
        r.employee?.fullName ?? r.employeeId,
        r.employee?.position ?? '',
        r.leaveTypeLabel,
        r.sessionLabel,
        r.startDate,
        r.endDate,
        r.leaveType === 'WEEKLY' ? (r.durationSessions ?? 1) : (r.durationDays ?? 0),
        r.leaveType === 'WEEKLY' ? 'buổi' : 'ngày',
        r.statusLabel,
        r.reason ?? '',
        r.createdAt,
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }

  return `\uFEFF${lines.join('\r\n')}`;
}

export function downloadCsvFile(filename: string, csvContent: string): void {
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  downloadBlob(blob, filename);
}
