import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Download, FileText, RotateCcw } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DateInputVn } from '@/components/ui/date-input-vn';
import { Input } from '@/components/ui/input';
import { formatDdMmYyyy } from '@/lib/date-vn';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingState } from '@/components/common/LoadingState';
import { BackupSection } from '@/components/reports/backup-section';
import { WeeklyReportsSection } from '@/components/reports/weekly-reports-section';
import {
  LEAVE_STATUS_OPTIONS,
  LEAVE_TYPE_OPTIONS,
} from '@/components/leave-requests/leave-request-status-badge';
import {
  buildEmployeeReportCsv,
  buildLeaveRequestsCsv,
  computeEmployeeReportRows,
  computeMonthlyBreakdown,
  computeReportOverview,
  downloadCsvFile,
  getCurrentVietnamYearMonth,
  getMonthDateRange,
  getYearDateRange,
} from '@/lib/reports';
import { useRealtimeRefresh } from '@/contexts/RealtimeContext';
import { normalizeApiError } from '@/services/api.client';
import { employeeService } from '@/services/employee.service';
import { leaveRequestService } from '@/services/leave-request.service';
import type { LeaveStatus, LeaveType } from '@/types/api.types';
import type { Employee } from '@/types/employee.types';
import type {
  LeaveRequest,
  LeaveRequestListParams,
} from '@/types/leave-request.types';

type PeriodMode = 'month' | 'year' | 'range';

export function ReportsPage() {
  const initialYm = useMemo(() => getCurrentVietnamYearMonth(), []);
  const initialRange = useMemo(
    () => getMonthDateRange(initialYm.year, initialYm.month),
    [initialYm]
  );

  const [periodMode, setPeriodMode] = useState<PeriodMode>('month');
  const [selectedYear, setSelectedYear] = useState<number>(initialYm.year);
  const [selectedMonth, setSelectedMonth] = useState<number>(initialYm.month);
  const [fromDate, setFromDate] = useState<string>(initialRange.from);
  const [toDate, setToDate] = useState<string>(initialRange.to);

  const [typeFilter, setTypeFilter] = useState<LeaveType | 'all'>('all');
  const [statusFilter, setStatusFilter] = useState<LeaveStatus | 'all'>('all');
  const [employeeFilter, setEmployeeFilter] = useState<string>('all');

  const [employees, setEmployees] = useState<Employee[]>([]);
  const [requests, setRequests] = useState<LeaveRequest[]>([]);
  const [totalRequestsMeta, setTotalRequestsMeta] = useState<number>(0);

  const [loading, setLoading] = useState<boolean>(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Sync fromDate/toDate when periodMode = 'month' or 'year'
  useEffect(() => {
    if (periodMode === 'month') {
      const range = getMonthDateRange(selectedYear, selectedMonth);
      setFromDate(range.from);
      setToDate(range.to);
    } else if (periodMode === 'year') {
      const range = getYearDateRange(selectedYear);
      setFromDate(range.from);
      setToDate(range.to);
    }
  }, [periodMode, selectedYear, selectedMonth]);

  const fetchSeqRef = useRef(0);

  const fetchReportData = useCallback(async (silent = false) => {
    if (!fromDate || !toDate) return;
    const seq = ++fetchSeqRef.current;
    if (!silent) {
      setLoading(true);
      setErrorMessage(null);
    }
    try {
      const reqParams: Omit<LeaveRequestListParams, 'page' | 'limit'> = {
        from: fromDate,
        to: toDate,
      };
      if (typeFilter !== 'all') reqParams.leaveType = typeFilter;
      if (statusFilter !== 'all') reqParams.status = statusFilter;
      if (employeeFilter !== 'all') reqParams.employeeId = employeeFilter;

      const [allEmployees, reqResult] = await Promise.all([
        employeeService.listAll(),
        leaveRequestService.listAll(reqParams),
      ]);

      if (seq !== fetchSeqRef.current) return;
      setEmployees(allEmployees);
      setRequests(reqResult.items);
      setTotalRequestsMeta(reqResult.total);
    } catch (error) {
      if (seq !== fetchSeqRef.current) return;
      if (!silent) {
        const normalized = normalizeApiError(error);
        setErrorMessage(normalized.message);
        setRequests([]);
        setTotalRequestsMeta(0);
      }
    } finally {
      if (!silent && seq === fetchSeqRef.current) setLoading(false);
    }
  }, [fromDate, toDate, typeFilter, statusFilter, employeeFilter]);

  useEffect(() => {
    void fetchReportData();
  }, [fetchReportData]);

  useRealtimeRefresh(
    ['leave_requests', 'employees', 'work_reports', 'reports'],
    () => fetchReportData(true),
  );

  const balanceYear = useMemo(() => {
    if (periodMode === 'month' || periodMode === 'year') return selectedYear;
    const parsed = Number(toDate.slice(0, 4));
    return Number.isInteger(parsed) && parsed >= 2000 ? parsed : initialYm.year;
  }, [periodMode, selectedYear, toDate, initialYm.year]);

  const filteredEmployees = useMemo(() => {
    if (employeeFilter === 'all') return employees;
    return employees.filter((e) => e.id === employeeFilter);
  }, [employees, employeeFilter]);

  const overview = useMemo(() => computeReportOverview(requests), [requests]);

  const employeeRows = useMemo(
    () =>
      computeEmployeeReportRows(
        filteredEmployees,
        requests,
        fromDate,
        toDate,
        balanceYear
      ),
    [filteredEmployees, requests, fromDate, toDate, balanceYear]
  );

  const monthlyRows = useMemo(
    () => computeMonthlyBreakdown(requests, fromDate, toDate),
    [requests, fromDate, toDate]
  );

  const hasCustomFilters =
    periodMode !== 'month' ||
    selectedYear !== initialYm.year ||
    selectedMonth !== initialYm.month ||
    typeFilter !== 'all' ||
    statusFilter !== 'all' ||
    employeeFilter !== 'all';

  const handleResetFilters = () => {
    const ym = getCurrentVietnamYearMonth();
    const range = getMonthDateRange(ym.year, ym.month);
    setPeriodMode('month');
    setSelectedYear(ym.year);
    setSelectedMonth(ym.month);
    setFromDate(range.from);
    setToDate(range.to);
    setTypeFilter('all');
    setStatusFilter('all');
    setEmployeeFilter('all');
  };

  const isDataComplete = !loading && !errorMessage && requests.length === totalRequestsMeta;

  const handleExportEmployeesCsv = () => {
    if (!isDataComplete || employeeRows.length === 0) return;
    const csv = buildEmployeeReportCsv(employeeRows, fromDate, toDate, balanceYear);
    downloadCsvFile(`bao-cao-phep-nhan-vien_${fromDate}_${toDate}.csv`, csv);
  };

  const handleExportRequestsCsv = () => {
    if (!isDataComplete || requests.length === 0) return;
    const csv = buildLeaveRequestsCsv(requests);
    downloadCsvFile(`chi-tiet-don-nghi_${fromDate}_${toDate}.csv`, csv);
  };

  return (
    <div className="space-y-6">
      {/* Sao lưu dữ liệu & Đồng bộ Google Drive */}
      <BackupSection />

      {/* Báo cáo lịch nghỉ hàng tuần (Excel) */}
      <WeeklyReportsSection />

      {/* Bộ lọc kỳ & chung */}
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <Select
              value={periodMode}
              onValueChange={(val: PeriodMode) => setPeriodMode(val)}
            >
              <SelectTrigger className="w-36 bg-background" aria-label="Chế độ thời gian">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="month">Theo tháng</SelectItem>
                <SelectItem value="year">Theo năm</SelectItem>
                <SelectItem value="range">Khoảng ngày</SelectItem>
              </SelectContent>
            </Select>

            {periodMode === 'month' && (
              <>
                <Select
                  value={String(selectedMonth)}
                  onValueChange={(val) => setSelectedMonth(Number(val))}
                >
                  <SelectTrigger className="w-32 bg-background" aria-label="Chọn tháng">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Array.from({ length: 12 }, (_, idx) => idx + 1).map((m) => (
                      <SelectItem key={m} value={String(m)}>
                        Tháng {m}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Input
                  type="number"
                  min={2000}
                  max={2100}
                  value={selectedYear}
                  onChange={(e) => {
                    const y = Number(e.target.value);
                    if (y >= 2000 && y <= 2100) setSelectedYear(y);
                  }}
                  className="w-24 bg-background"
                  aria-label="Chọn năm"
                />
              </>
            )}

            {periodMode === 'year' && (
              <Input
                type="number"
                min={2000}
                max={2100}
                value={selectedYear}
                onChange={(e) => {
                  const y = Number(e.target.value);
                  if (y >= 2000 && y <= 2100) setSelectedYear(y);
                }}
                className="w-24 bg-background"
                aria-label="Chọn năm"
              />
            )}

            {periodMode === 'range' && (
              <div className="flex items-center gap-1.5">
                <DateInputVn
                  value={fromDate}
                  onChange={(iso) => {
                    if (iso) setFromDate(iso);
                  }}
                  className="w-36"
                  aria-label="Từ ngày"
                />
                <span className="text-xs text-muted-foreground">–</span>
                <DateInputVn
                  value={toDate}
                  onChange={(iso) => {
                    if (iso) setToDate(iso);
                  }}
                  className="w-36"
                  aria-label="Đến ngày"
                />
              </div>
            )}

            <Badge variant="outline" className="bg-background">
              Kỳ: {formatDdMmYyyy(fromDate)} → {formatDdMmYyyy(toDate)}
            </Badge>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={!isDataComplete || employeeRows.length === 0}
              onClick={handleExportEmployeesCsv}
            >
              <Download className="h-3.5 w-3.5" />
              Xuất CSV nhân viên
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={!isDataComplete || requests.length === 0}
              onClick={handleExportRequestsCsv}
            >
              <Download className="h-3.5 w-3.5" />
              Xuất CSV đơn nghỉ
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Select
            value={typeFilter}
            onValueChange={(val: LeaveType | 'all') => setTypeFilter(val)}
          >
            <SelectTrigger className="w-44 bg-background" aria-label="Lọc loại nghỉ">
              <SelectValue placeholder="Loại nghỉ" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Tất cả loại nghỉ</SelectItem>
              {LEAVE_TYPE_OPTIONS.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select
            value={statusFilter}
            onValueChange={(val: LeaveStatus | 'all') => setStatusFilter(val)}
          >
            <SelectTrigger className="w-44 bg-background" aria-label="Lọc trạng thái">
              <SelectValue placeholder="Trạng thái" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Tất cả trạng thái</SelectItem>
              {LEAVE_STATUS_OPTIONS.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select
            value={employeeFilter}
            onValueChange={(val) => setEmployeeFilter(val)}
          >
            <SelectTrigger className="w-52 bg-background" aria-label="Lọc nhân viên">
              <SelectValue placeholder="Nhân viên" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Tất cả nhân viên</SelectItem>
              {employees.map((emp) => (
                <SelectItem key={emp.id} value={emp.id}>
                  {emp.employeeCode} - {emp.fullName}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          {hasCustomFilters && (
            <Button variant="ghost" size="sm" onClick={handleResetFilters}>
              <RotateCcw className="h-3.5 w-3.5" />
              Xóa bộ lọc
            </Button>
          )}
        </div>
      </div>

      {loading && (
        <div className="rounded-lg border bg-background p-4">
          <LoadingState rows={5} />
        </div>
      )}

      {!loading && errorMessage && (
        <div className="rounded-lg border bg-background p-4">
          <ErrorState
            title="Không thể tải dữ liệu báo cáo"
            message={errorMessage}
            onRetry={() => void fetchReportData()}
          />
        </div>
      )}

      {!loading && !errorMessage && (
        <>
          {/* Báo cáo tổng quan */}
          <div className="grid grid-cols-2 divide-y rounded-lg border bg-background sm:grid-cols-4 sm:divide-x sm:divide-y-0">
            <div className="px-4 py-3">
              <div className="text-xs text-muted-foreground">Tổng yêu cầu trong kỳ</div>
              <div className="mt-1 text-xl font-semibold">{overview.total}</div>
            </div>
            <div className="px-4 py-3">
              <div className="text-xs text-muted-foreground">Được chấp thuận (APPROVED)</div>
              <div className="mt-1 text-xl font-semibold text-emerald-700">
                {overview.approved}
              </div>
            </div>
            <div className="px-4 py-3">
              <div className="text-xs text-muted-foreground">Đang chờ (PENDING)</div>
              <div className="mt-1 text-xl font-semibold text-amber-700">
                {overview.pending}
              </div>
            </div>
            <div className="px-4 py-3">
              <div className="text-xs text-muted-foreground">Bị từ chối (REJECTED)</div>
              <div className="mt-1 text-xl font-semibold text-destructive">
                {overview.rejected}
              </div>
            </div>
          </div>

          {/* Phân bố theo loại nghỉ */}
          <div className="rounded-lg border bg-background p-4 space-y-3">
            <div className="text-xs font-medium text-muted-foreground">
              Phân bố yêu cầu theo loại nghỉ ({fromDate} → {toDate})
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {LEAVE_TYPE_OPTIONS.map((opt) => {
                const count = overview.byType[opt.value];
                const pct = overview.total > 0 ? Math.round((count / overview.total) * 100) : 0;
                return (
                  <div key={opt.value} className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-foreground">{opt.label}</span>
                      <span className="text-muted-foreground">
                        {count} ({pct}%)
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full rounded-full bg-primary transition-all"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Báo cáo chi tiết theo nhân viên / theo tháng */}
          <Tabs defaultValue="employees" className="w-full">
            <TabsList>
              <TabsTrigger value="employees">Theo nhân viên ({employeeRows.length})</TabsTrigger>
              <TabsTrigger value="monthly">Theo tháng ({monthlyRows.length})</TabsTrigger>
            </TabsList>

            <TabsContent value="employees">
              <div className="rounded-lg border bg-background">
                {employeeRows.length === 0 ? (
                  <div className="p-4">
                    <EmptyState
                      className="border-0 py-10"
                      icon={<FileText className="h-5 w-5" />}
                      title="Không có dữ liệu nhân viên"
                      description="Chưa có nhân viên hoặc đơn nghỉ nào phù hợp bộ lọc."
                    />
                  </div>
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow className="hover:bg-transparent">
                        <TableHead>Mã NV</TableHead>
                        <TableHead>Họ tên</TableHead>
                        <TableHead>Chức vụ</TableHead>
                        <TableHead>Phép năm đã dùng</TableHead>
                        <TableHead>Nghỉ tuần</TableHead>
                        <TableHead>Không lương</TableHead>
                        <TableHead>Nghỉ bù</TableHead>
                        <TableHead>Nghỉ khác</TableHead>
                        <TableHead>Còn lại (Năm {balanceYear})</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {employeeRows.map((row) => (
                        <TableRow key={row.employeeId}>
                          <TableCell className="font-medium">{row.employeeCode}</TableCell>
                          <TableCell>{row.fullName}</TableCell>
                          <TableCell className="text-xs text-muted-foreground">
                            {row.position || '—'}
                          </TableCell>
                          <TableCell>{row.approvedAnnualDays} ngày</TableCell>
                          <TableCell>{row.approvedWeeklySessions} buổi</TableCell>
                          <TableCell>{row.approvedUnpaidDays} ngày</TableCell>
                          <TableCell>{row.approvedCompensatoryDays} ngày</TableCell>
                          <TableCell>{row.approvedOtherDays} ngày</TableCell>
                          <TableCell className="font-medium">
                            {row.remainingAnnualDays !== null
                              ? `${row.remainingAnnualDays} ngày`
                              : 'Chưa thiết lập'}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </div>
            </TabsContent>

            <TabsContent value="monthly">
              <div className="rounded-lg border bg-background">
                {monthlyRows.length === 0 ? (
                  <div className="p-4">
                    <EmptyState
                      className="border-0 py-10"
                      icon={<FileText className="h-5 w-5" />}
                      title="Không có dữ liệu trong kỳ"
                      description={`Không có yêu cầu nghỉ nào trong khoảng ${fromDate} → ${toDate}.`}
                    />
                  </div>
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow className="hover:bg-transparent">
                        <TableHead>Tháng</TableHead>
                        <TableHead>Tổng đơn</TableHead>
                        <TableHead>APPROVED</TableHead>
                        <TableHead>PENDING</TableHead>
                        <TableHead>REJECTED</TableHead>
                        <TableHead>Nghỉ tuần</TableHead>
                        <TableHead>Phép năm</TableHead>
                        <TableHead>Không lương</TableHead>
                        <TableHead>Nghỉ bù</TableHead>
                        <TableHead>Nghỉ khác</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {monthlyRows.map((m) => (
                        <TableRow key={m.monthKey}>
                          <TableCell className="font-medium">{m.monthKey}</TableCell>
                          <TableCell>{m.total}</TableCell>
                          <TableCell>{m.approved}</TableCell>
                          <TableCell>{m.pending}</TableCell>
                          <TableCell>{m.rejected}</TableCell>
                          <TableCell>{m.approvedWeeklySessions} buổi</TableCell>
                          <TableCell>{m.approvedAnnualDays} ngày</TableCell>
                          <TableCell>{m.approvedUnpaidDays} ngày</TableCell>
                          <TableCell>{m.approvedCompensatoryDays} ngày</TableCell>
                          <TableCell>{m.approvedOtherDays} ngày</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                )}
              </div>
            </TabsContent>
          </Tabs>
        </>
      )}
    </div>
  );
}
