import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Download,
  FileSpreadsheet,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
  Upload,
} from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingState } from '@/components/common/LoadingState';
import { useAuth } from '@/hooks/use-auth';
import {
  formatDdMmYyyy,
  formatShortDateTimeVn,
  getTodayVietnamDate,
} from '@/lib/date-vn';
import { fileToBase64 } from '@/lib/file-utils';
import { cn } from '@/lib/utils';
import { adminUserService } from '@/services/admin-user.service';
import { normalizeApiError } from '@/services/api.client';
import { timesheetService } from '@/services/timesheet.service';
import type {
  TimesheetDayCell,
  TimesheetPeriodViewResponse,
  TimesheetRow,
} from '@/types/timesheet.types';

const VN_WEEKDAYS = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'] as const;

const QUICK_SYMBOLS = ['+', 'NT', 'NP', '1/2NP', 'OL', 'CT', '-4', '-8', '+2', '+4'] as const;

function getWeekdayShort(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d!));
  return VN_WEEKDAYS[dt.getUTCDay()] ?? '';
}

function getDefaultPeriodYm(todayIso: string): { year: number; month: number } {
  const [y, m, d] = todayIso.split('-').map(Number);
  // 21st of prev month -> 21st of current month. After the 21st, default to next month's payroll period.
  if ((d ?? 1) > 21) {
    return m === 12 ? { year: (y ?? 2026) + 1, month: 1 } : { year: y ?? 2026, month: (m ?? 1) + 1 };
  }
  return { year: y ?? 2026, month: m ?? 1 };
}

function getCellStyleClass(value: string, isSunday: boolean, isPastOrToday: boolean): string {
  const v = value.trim();
  if (!v) {
    return isSunday
      ? 'bg-rose-50/40 text-slate-400'
      : isPastOrToday
        ? 'bg-white text-slate-400'
        : 'bg-slate-50/60 text-slate-400';
  }
  if (v === '+') {
    return isSunday
      ? 'bg-rose-50/50 text-slate-800 font-semibold'
      : 'bg-white text-slate-800 font-semibold';
  }
  if (v === 'NT') {
    return 'bg-emerald-100/80 text-emerald-900 font-bold';
  }
  if (/^\+\d/.test(v)) {
    return 'bg-teal-100/90 text-teal-900 font-bold';
  }
  if (/^-\d/.test(v)) {
    return 'bg-amber-100/90 text-amber-900 font-bold';
  }
  if (v.includes(' +')) {
    return 'bg-sky-100/80 text-sky-900 font-bold';
  }
  return 'bg-yellow-100/90 text-amber-950 font-bold';
}

export function TimesheetsPage() {
  const { user } = useAuth();
  const isSuperAdmin = user?.role === 'SUPER_ADMIN';
  const todayVn = useMemo(() => getTodayVietnamDate(), []);
  const defaultYm = useMemo(() => getDefaultPeriodYm(todayVn), [todayVn]);

  const [departments, setDepartments] = useState<string[]>([]);
  const [selectedDepartment, setSelectedDepartment] = useState<string>(
    isSuperAdmin ? 'BD' : user?.department ?? 'BD'
  );
  const [selectedYear, setSelectedYear] = useState<number>(defaultYm.year);
  const [selectedMonth, setSelectedMonth] = useState<number>(defaultYm.month);
  const [fillFutureWorkdays, setFillFutureWorkdays] = useState<boolean>(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [positionFilter, setPositionFilter] = useState<string>('all');

  const [data, setData] = useState<TimesheetPeriodViewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [uploading, setUploading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [exporting, setExporting] = useState(false);

  const [editingCell, setEditingCell] = useState<{
    row: TimesheetRow;
    cell: TimesheetDayCell;
  } | null>(null);
  const [overrideInput, setOverrideInput] = useState('');
  const [overrideNote, setOverrideNote] = useState('');
  const [savingCell, setSavingCell] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isSuperAdmin) {
      setSelectedDepartment(user?.department ?? 'BD');
      return;
    }
    let cancelled = false;
    void adminUserService
      .listDepartments()
      .catch(() => [] as string[])
      .then((depts) => {
        if (cancelled) return;
        const merged = Array.from(new Set(['BD', ...depts])).sort((a, b) =>
          a.localeCompare(b, 'vi')
        );
        setDepartments(merged);
      });
    return () => {
      cancelled = true;
    };
  }, [isSuperAdmin, user?.department]);

  const periodKey = `${selectedYear}-${String(selectedMonth).padStart(2, '0')}`;

  const fetchTimesheet = useCallback(async () => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const res = await timesheetService.getView({
        department: selectedDepartment || undefined,
        year: selectedYear,
        month: selectedMonth,
        fillFutureWorkdays,
      });
      setData(res);
    } catch (error) {
      const normalized = normalizeApiError(error);
      setErrorMessage(normalized.message);
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [selectedDepartment, selectedYear, selectedMonth, fillFutureWorkdays]);

  useEffect(() => {
    void fetchTimesheet();
  }, [fetchTimesheet]);

  const handleShiftMonth = (delta: number) => {
    const total = selectedYear * 12 + (selectedMonth - 1) + delta;
    const nextYear = Math.floor(total / 12);
    const nextMonth = ((total % 12) + 12) % 12 + 1;
    setSelectedYear(nextYear);
    setSelectedMonth(nextMonth);
  };

  const handleJumpCurrent = () => {
    const ym = getDefaultPeriodYm(todayVn);
    setSelectedYear(ym.year);
    setSelectedMonth(ym.month);
  };

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.xlsx')) {
      toast.error('Vui lòng chọn file Excel định dạng .xlsx.');
      return;
    }
    setUploading(true);
    try {
      const contentBase64 = await fileToBase64(file);
      const summary = await timesheetService.uploadTemplate({
        department: selectedDepartment || 'BD',
        fileName: file.name,
        contentBase64,
      });
      toast.success(
        `Đã tải mẫu bảng chấm công "${summary.originalFileName}" (${summary.employeeCount} nhân viên).`
      );
      await fetchTimesheet();
    } catch (error) {
      toast.error(normalizeApiError(error).message);
    } finally {
      setUploading(false);
    }
  };

  const handleSync = async () => {
    if (syncing) return;
    setSyncing(true);
    try {
      const res = await timesheetService.syncPeriod({
        department: selectedDepartment || 'BD',
        periodKey,
        fillFutureWorkdays,
      });
      toast.success(`Đã đồng bộ bảng chấm công kỳ ${res.periodKey} và sao lưu file Excel.`);
      await fetchTimesheet();
    } catch (error) {
      toast.error(normalizeApiError(error).message);
    } finally {
      setSyncing(false);
    }
  };

  const handleExport = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      await timesheetService.downloadExcel({
        department: selectedDepartment || 'BD',
        periodKey,
        fillFutureWorkdays,
      });
      toast.success(`Đã xuất file Excel Bảng chấm công kỳ ${periodKey}.`);
    } catch (error) {
      toast.error(normalizeApiError(error).message);
    } finally {
      setExporting(false);
    }
  };

  const openCellEditor = (row: TimesheetRow, cell: TimesheetDayCell) => {
    if (!row.employeeId) {
      toast.info('Dòng nhân viên này chưa liên kết với mã nhân viên trong hệ thống.');
      return;
    }
    setEditingCell({ row, cell });
    setOverrideInput(cell.value || '+');
    setOverrideNote(cell.overrideNote ?? '');
  };

  const handleSaveOverride = async () => {
    if (!editingCell?.row.employeeId || savingCell) return;
    const cleanVal = overrideInput.trim();
    if (!cleanVal) {
      toast.error('Vui lòng nhập ký hiệu chấm công.');
      return;
    }
    setSavingCell(true);
    try {
      await timesheetService.setCellOverride({
        department: data?.department ?? selectedDepartment ?? 'BD',
        employeeId: editingCell.row.employeeId,
        workDate: editingCell.cell.date,
        overrideValue: cleanVal,
        note: overrideNote.trim() || null,
      });
      toast.success(
        `Đã cập nhật ô ${formatDdMmYyyy(editingCell.cell.date)} cho ${editingCell.row.fullName} thành "${cleanVal}".`
      );
      setEditingCell(null);
      await fetchTimesheet();
    } catch (error) {
      toast.error(normalizeApiError(error).message);
    } finally {
      setSavingCell(false);
    }
  };

  const handleResetOverride = async () => {
    if (!editingCell?.row.employeeId || savingCell) return;
    setSavingCell(true);
    try {
      await timesheetService.clearCellOverride({
        department: data?.department ?? selectedDepartment ?? 'BD',
        employeeId: editingCell.row.employeeId,
        workDate: editingCell.cell.date,
      });
      toast.success('Đã khôi phục ký hiệu tính tự động từ Lịch làm việc & Tăng ca.');
      setEditingCell(null);
      await fetchTimesheet();
    } catch (error) {
      toast.error(normalizeApiError(error).message);
    } finally {
      setSavingCell(false);
    }
  };

  const positions = useMemo(() => {
    if (!data) return [];
    const seen = new Set<string>();
    const list: string[] = [];
    for (const row of data.rows) {
      const label = (row.teamName || row.position || '').trim();
      if (!label) continue;
      const key = label.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        list.push(label);
      }
    }
    return list;
  }, [data]);

  const filteredRows = useMemo(() => {
    if (!data) return [];
    const q = searchQuery.trim().toLowerCase();
    return data.rows.filter((row) => {
      if (positionFilter !== 'all') {
        const label = (row.teamName || row.position || '').trim().toLowerCase();
        if (label !== positionFilter.toLowerCase()) return false;
      }
      if (!q) return true;
      return (
        row.fullName.toLowerCase().includes(q) ||
        row.employeeCode.toLowerCase().includes(q) ||
        row.position.toLowerCase().includes(q) ||
        (row.teamName ?? '').toLowerCase().includes(q)
      );
    });
  }, [data, searchQuery, positionFilter]);

  const periodTotals = useMemo(() => {
    let totalWorkDays = 0;
    let totalOtHours = 0;
    let totalCompHours = 0;
    for (const r of filteredRows) {
      totalWorkDays += r.summary.workDays;
      totalOtHours += r.summary.overtimeHours;
      totalCompHours += r.summary.compLeaveHours;
    }
    return {
      employees: filteredRows.length,
      workDays: Math.round(totalWorkDays * 10) / 10,
      otHours: Math.round(totalOtHours * 10) / 10,
      compHours: Math.round(totalCompHours * 10) / 10,
    };
  }, [filteredRows]);

  return (
    <div className="space-y-4">
      <input
        ref={fileInputRef}
        type="file"
        accept=".xlsx"
        className="hidden"
        onChange={(e) => void handleFileChange(e)}
      />

      {/* Top Toolbar */}
      <div className="flex flex-col gap-3 rounded-lg border bg-background p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {isSuperAdmin && departments.length > 0 && (
              <Select
                value={selectedDepartment}
                onValueChange={(val) => setSelectedDepartment(val)}
              >
                <SelectTrigger className="w-32 bg-background" aria-label="Phòng ban">
                  <SelectValue placeholder="Phòng ban" />
                </SelectTrigger>
                <SelectContent>
                  {departments.map((dept) => (
                    <SelectItem key={dept} value={dept}>
                      Bộ phận {dept}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}

            <div className="flex items-center rounded-md border bg-background">
              <Button
                variant="ghost"
                size="icon"
                className="h-9 w-8 rounded-r-none"
                onClick={() => handleShiftMonth(-1)}
                aria-label="Kỳ trước"
              >
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <Select
                value={String(selectedMonth)}
                onValueChange={(val) => setSelectedMonth(Number(val))}
              >
                <SelectTrigger className="h-9 w-28 border-0 shadow-none focus:ring-0">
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
                min={2020}
                max={2100}
                value={selectedYear}
                onChange={(e) => {
                  const y = Number(e.target.value);
                  if (y >= 2020 && y <= 2100) setSelectedYear(y);
                }}
                className="h-9 w-20 border-0 border-l rounded-none text-center shadow-none focus-visible:ring-0"
                aria-label="Năm"
              />
              <Button
                variant="ghost"
                size="icon"
                className="h-9 w-8 rounded-l-none border-l"
                onClick={() => handleShiftMonth(1)}
                aria-label="Kỳ sau"
              >
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>

            <Button variant="outline" size="sm" onClick={handleJumpCurrent}>
              <CalendarDays className="h-3.5 w-3.5" />
              Kỳ hiện tại
            </Button>

            {data && (
              <Badge variant="outline" className="bg-muted/40 font-normal">
                Kỳ công: {formatDdMmYyyy(data.period.startDate)} →{' '}
                {formatDdMmYyyy(data.period.endDate)} ({data.period.days.length} ngày)
              </Badge>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
            >
              {uploading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Upload className="h-3.5 w-3.5" />
              )}
              Tải mẫu Excel
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={syncing || loading}
              onClick={() => void handleSync()}
            >
              {syncing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              Đồng bộ
            </Button>
            <Button
              size="sm"
              disabled={exporting || loading}
              onClick={() => void handleExport()}
            >
              {exporting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Download className="h-3.5 w-3.5" />
              )}
              Xuất Excel
            </Button>
          </div>
        </div>

        {/* Filter & Info row */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-56">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Tìm mã NV, họ tên, chức danh..."
                className="h-8 pl-8 text-xs"
              />
            </div>

            {positions.length > 0 && (
              <Select value={positionFilter} onValueChange={setPositionFilter}>
                <SelectTrigger className="h-8 w-44 text-xs">
                  <SelectValue placeholder="Tất cả tổ / chức danh" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Tất cả tổ / chức danh</SelectItem>
                  {positions.map((pos) => (
                    <SelectItem key={pos} value={pos}>
                      {pos}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}

            <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground select-none">
              <input
                type="checkbox"
                checked={fillFutureWorkdays}
                onChange={(e) => setFillFutureWorkdays(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-slate-300"
              />
              Điền trước &quot;+&quot; cho ngày tương lai
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
            {data?.template ? (
              <span className="inline-flex items-center gap-1">
                <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-600" />
                Mẫu: <strong className="text-foreground">{data.template.originalFileName}</strong>
              </span>
            ) : (
              <span className="text-amber-600">Chưa tải file mẫu (đang dùng danh sách NV)</span>
            )}
            <span>•</span>
            <span>
              Đồng bộ gần nhất:{' '}
              <strong className="text-foreground">
                {formatShortDateTimeVn(data?.lastSyncedAt ?? null, 'Chưa đồng bộ')}
              </strong>
            </span>
          </div>
        </div>
      </div>

      {/* Legend & Quick KPIs */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-background px-4 py-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-3">
          <span className="font-medium text-muted-foreground">Ký hiệu:</span>
          <span className="inline-flex items-center gap-1">
            <span className="rounded border bg-white px-1.5 py-0.5 font-bold">+</span> Đi làm
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="rounded border bg-emerald-100 px-1.5 py-0.5 font-bold text-emerald-900">
              NT
            </span>{' '}
            Nghỉ tuần
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="rounded border bg-yellow-100 px-1.5 py-0.5 font-bold text-amber-950">
              NP / 1/2NP / OL
            </span>{' '}
            Nghỉ phép / khác
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="rounded border bg-teal-100 px-1.5 py-0.5 font-bold text-teal-900">
              +[giờ]
            </span>{' '}
            Tăng ca
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="rounded border bg-amber-100 px-1.5 py-0.5 font-bold text-amber-900">
              -[giờ]
            </span>{' '}
            Nghỉ bù
          </span>
          <span className="text-muted-foreground italic">(Nhấn vào ô bất kỳ để chỉnh tay)</span>
        </div>

        <div className="flex flex-wrap items-center gap-3 font-medium">
          <span>NV: {periodTotals.employees}</span>
          <span className="text-slate-700">Tổng công: {periodTotals.workDays}</span>
          <span className="text-teal-700">Tăng ca: +{periodTotals.otHours}h</span>
          <span className="text-amber-700">Nghỉ bù: -{periodTotals.compHours}h</span>
        </div>
      </div>

      {/* Main Grid */}
      {loading && !data && (
        <div className="rounded-lg border bg-background p-4">
          <LoadingState rows={8} />
        </div>
      )}

      {!loading && errorMessage && (
        <div className="rounded-lg border bg-background p-4">
          <ErrorState
            title="Không thể tải bảng chấm công"
            message={errorMessage}
            onRetry={() => void fetchTimesheet()}
          />
        </div>
      )}

      {!errorMessage && data && (
        <div
          className={cn(
            'overflow-hidden rounded-lg border bg-background shadow-sm transition-opacity duration-150',
            loading && 'opacity-60 pointer-events-none'
          )}
        >
          <div className="overflow-x-auto">
            <table className="w-max min-w-full border-collapse text-[11px] text-slate-900">
              <thead>
                <tr className="bg-slate-100 font-bold text-slate-900">
                  <th
                    rowSpan={3}
                    className="sticky left-0 z-30 w-10 min-w-10 border-b border-r border-slate-300 bg-slate-100 px-1.5 py-2 text-center"
                  >
                    STT
                  </th>
                  <th
                    rowSpan={3}
                    className="sticky left-10 z-30 w-44 min-w-44 border-b border-r border-slate-300 bg-slate-100 px-2 py-2 text-left"
                  >
                    Họ và tên
                  </th>
                  <th
                    rowSpan={3}
                    className="sticky left-[216px] z-30 w-36 min-w-36 border-b border-r border-slate-300 bg-slate-100 px-2 py-2 text-left"
                  >
                    Chức danh
                  </th>
                  <th
                    rowSpan={3}
                    className="sticky left-[360px] z-30 w-16 min-w-16 border-b border-r border-slate-300 bg-slate-100 px-1.5 py-2 text-center"
                  >
                    Mã NV
                  </th>

                  {data.period.monthGroups.map((mg) => (
                    <th
                      key={`mg-${mg.year}-${mg.month}`}
                      colSpan={mg.count}
                      className="border-b border-r border-slate-300 bg-slate-200/70 px-2 py-1 text-center text-[10px] uppercase tracking-wide"
                    >
                      {mg.label}
                    </th>
                  ))}

                  <th
                    rowSpan={3}
                    className="w-12 min-w-12 border-b border-r border-slate-300 bg-slate-200/80 px-1.5 py-1 text-center"
                  >
                    Công
                  </th>
                  <th
                    rowSpan={3}
                    className="w-11 min-w-11 border-b border-r border-slate-300 bg-slate-200/80 px-1.5 py-1 text-center"
                  >
                    NP
                  </th>
                  <th
                    rowSpan={3}
                    className="w-11 min-w-11 border-b border-r border-slate-300 bg-slate-200/80 px-1.5 py-1 text-center"
                  >
                    NT
                  </th>
                  <th
                    rowSpan={3}
                    className="w-14 min-w-14 border-b border-r border-slate-300 bg-teal-50 px-1.5 py-1 text-center text-teal-900"
                  >
                    TC (+h)
                  </th>
                  <th
                    rowSpan={3}
                    className="w-14 min-w-14 border-b border-slate-300 bg-amber-50 px-1.5 py-1 text-center text-amber-900"
                  >
                    NB (-h)
                  </th>
                </tr>

                <tr className="bg-slate-100 font-bold text-slate-900">
                  {data.period.days.map((dayMeta) => {
                    const isToday = dayMeta.date === data.today;
                    return (
                      <th
                        key={`d-${dayMeta.date}`}
                        className={cn(
                          'w-10 min-w-10 border-b border-r border-slate-300 px-1 py-1 text-center',
                          dayMeta.isSunday ? 'bg-rose-100/80 text-rose-800' : 'bg-slate-100',
                          isToday && 'ring-2 ring-inset ring-blue-500'
                        )}
                        title={formatDdMmYyyy(dayMeta.date)}
                      >
                        {String(dayMeta.day).padStart(2, '0')}
                      </th>
                    );
                  })}
                </tr>

                <tr className="bg-slate-50 font-semibold text-slate-700">
                  {data.period.days.map((dayMeta) => {
                    const isToday = dayMeta.date === data.today;
                    return (
                      <th
                        key={`w-${dayMeta.date}`}
                        className={cn(
                          'border-b border-r border-slate-300 px-1 py-1 text-center text-[10px]',
                          dayMeta.isSunday && 'bg-rose-50 text-rose-700',
                          isToday && 'bg-blue-50 text-blue-700 font-bold'
                        )}
                      >
                        {dayMeta.weekdayLabel}
                      </th>
                    );
                  })}
                </tr>
              </thead>

              <tbody>
                {filteredRows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={4 + data.period.days.length + 5}
                      className="py-10 text-center text-muted-foreground"
                    >
                      <EmptyState
                        className="border-0 py-4"
                        icon={<FileSpreadsheet className="h-5 w-5" />}
                        title="Không tìm thấy nhân viên phù hợp"
                        description="Thử thay đổi từ khóa tìm kiếm hoặc bộ lọc tổ/chức danh."
                      />
                    </td>
                  </tr>
                ) : (
                  filteredRows.map((row) => (
                    <tr key={`${row.stt}-${row.employeeCode}-${row.fullName}`} className="hover:bg-slate-50/70">
                      <td className="sticky left-0 z-10 border-b border-r border-slate-200 bg-white px-1.5 py-1.5 text-center text-slate-600">
                        {row.stt}
                      </td>
                      <td className="sticky left-10 z-10 border-b border-r border-slate-200 bg-white px-2 py-1.5 font-medium whitespace-nowrap">
                        {row.fullName}
                      </td>
                      <td className="sticky left-[216px] z-10 border-b border-r border-slate-200 bg-white px-2 py-1.5 text-slate-600 whitespace-nowrap">
                        {row.position || row.teamName || '—'}
                      </td>
                      <td className="sticky left-[360px] z-10 border-b border-r border-slate-200 bg-white px-1.5 py-1.5 text-center font-mono text-[10px] text-slate-700">
                        {row.employeeCode || '—'}
                      </td>

                      {row.cells.map((cell) => {
                        const isSun = getWeekdayShort(cell.date) === 'CN';
                        const hasDetails =
                          cell.leaves.length > 0 ||
                          cell.overtimeEntries.length > 0 ||
                          cell.isManualOverride;

                        const tdNode = (
                          <td
                            key={cell.date}
                            onClick={() => openCellEditor(row, cell)}
                            className={cn(
                              'relative cursor-pointer border-b border-r border-slate-200 px-0.5 py-1.5 text-center whitespace-nowrap transition-colors hover:ring-1 hover:ring-inset hover:ring-primary/70',
                              getCellStyleClass(cell.value, isSun, cell.isPastOrToday)
                            )}
                          >
                            <span>{cell.value}</span>
                            {cell.isManualOverride && (
                              <span
                                className="absolute right-0.5 top-0.5 h-1.5 w-1.5 rounded-full bg-blue-600"
                                aria-hidden="true"
                              />
                            )}
                          </td>
                        );

                        if (!hasDetails) return tdNode;

                        return (
                          <Tooltip key={cell.date} delayDuration={150}>
                            <TooltipTrigger asChild>{tdNode}</TooltipTrigger>
                            <TooltipContent className="max-w-xs space-y-1 text-xs">
                              <div className="font-semibold">
                                {row.fullName} • {formatDdMmYyyy(cell.date)}
                              </div>
                              <div>
                                Ký hiệu: <span className="font-bold">{cell.value || '(Trống)'}</span>
                                {cell.isManualOverride && (
                                  <span className="ml-1 text-blue-500">(Chỉnh tay)</span>
                                )}
                              </div>
                              {cell.overrideNote && (
                                <div className="text-muted-foreground">
                                  Ghi chú: {cell.overrideNote}
                                </div>
                              )}
                              {cell.leaves.map((lv) => (
                                <div key={lv.id} className="border-t border-border/50 pt-1">
                                  Nghỉ: <strong>{lv.symbol}</strong> ({lv.leaveTypeLabel} –{' '}
                                  {lv.sessionLabel}
                                  {lv.compHours ? `, ${lv.compHours}h` : ''})
                                  {lv.reason && (
                                    <div className="text-muted-foreground">Lý do: {lv.reason}</div>
                                  )}
                                </div>
                              ))}
                              {cell.overtimeEntries.map((ot) => (
                                <div key={ot.id} className="border-t border-border/50 pt-1">
                                  Tăng ca:{' '}
                                  <strong className="text-teal-600">+{ot.hours}h</strong>
                                  {ot.startTime && ot.endTime ? ` (${ot.startTime}-${ot.endTime})` : ''} –{' '}
                                  {ot.workDescription}
                                </div>
                              ))}
                            </TooltipContent>
                          </Tooltip>
                        );
                      })}

                      <td className="border-b border-r border-slate-200 bg-slate-50/70 px-1.5 py-1.5 text-center font-semibold">
                        {row.summary.workDays > 0 ? row.summary.workDays : ''}
                      </td>
                      <td className="border-b border-r border-slate-200 bg-slate-50/70 px-1.5 py-1.5 text-center">
                        {row.summary.npDays > 0 ? row.summary.npDays : ''}
                      </td>
                      <td className="border-b border-r border-slate-200 bg-slate-50/70 px-1.5 py-1.5 text-center">
                        {row.summary.ntDays > 0 ? row.summary.ntDays : ''}
                      </td>
                      <td className="border-b border-r border-slate-200 bg-teal-50/40 px-1.5 py-1.5 text-center font-semibold text-teal-800">
                        {row.summary.overtimeHours > 0 ? `+${row.summary.overtimeHours}` : ''}
                      </td>
                      <td className="border-b border-slate-200 bg-amber-50/40 px-1.5 py-1.5 text-center font-semibold text-amber-800">
                        {row.summary.compLeaveHours > 0 ? `-${row.summary.compLeaveHours}` : ''}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Cell Override Dialog */}
      <Dialog
        open={Boolean(editingCell)}
        onOpenChange={(open) => {
          if (!open) setEditingCell(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Chi tiết &amp; Chỉnh sửa ô chấm công</DialogTitle>
            <DialogDescription>
              {editingCell
                ? `${editingCell.row.fullName} (${editingCell.row.employeeCode || 'Chưa có mã'}) • Ngày ${formatDdMmYyyy(editingCell.cell.date)}`
                : ''}
            </DialogDescription>
          </DialogHeader>

          {editingCell && (
            <div className="space-y-4 py-1 text-sm">
              {/* Auto-calculated context */}
              {(editingCell.cell.leaves.length > 0 ||
                editingCell.cell.overtimeEntries.length > 0) && (
                <div className="rounded-md border bg-muted/30 p-3 space-y-1.5 text-xs">
                  <div className="font-medium text-muted-foreground">Dữ liệu tự động trong ngày:</div>
                  {editingCell.cell.leaves.map((lv) => (
                    <div key={lv.id}>
                      • Nghỉ <strong>{lv.symbol}</strong>: {lv.leaveTypeLabel} ({lv.sessionLabel}
                      {lv.compHours ? `, ${lv.compHours}h` : ''})
                      {lv.reason ? ` — ${lv.reason}` : ''}
                    </div>
                  ))}
                  {editingCell.cell.overtimeEntries.map((ot) => (
                    <div key={ot.id}>
                      • Tăng ca <strong className="text-teal-700">+{ot.hours}h</strong>
                      {ot.startTime && ot.endTime ? ` (${ot.startTime}-${ot.endTime})` : ''}:{' '}
                      {ot.workDescription}
                    </div>
                  ))}
                </div>
              )}

              <div className="space-y-2">
                <label htmlFor="ts-override-val" className="text-sm font-medium leading-none">
                  Ký hiệu chấm công
                </label>
                <Input
                  id="ts-override-val"
                  value={overrideInput}
                  onChange={(e) => setOverrideInput(e.target.value)}
                  placeholder="VD: +, NT, NP, 1/2NP, -4, +2"
                  maxLength={20}
                />
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {QUICK_SYMBOLS.map((sym) => (
                    <Button
                      key={sym}
                      type="button"
                      variant={overrideInput === sym ? 'default' : 'outline'}
                      size="sm"
                      className="h-7 px-2 text-xs"
                      onClick={() => setOverrideInput(sym)}
                    >
                      {sym}
                    </Button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="ts-override-note" className="text-sm font-medium leading-none">
                  Ghi chú (tùy chọn)
                </label>
                <Input
                  id="ts-override-note"
                  value={overrideNote}
                  onChange={(e) => setOverrideNote(e.target.value)}
                  placeholder="Lý do điều chỉnh thủ công..."
                  maxLength={255}
                />
              </div>
            </div>
          )}

          <DialogFooter className="flex flex-wrap items-center justify-between gap-2 sm:justify-between">
            {editingCell?.cell.isManualOverride ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={savingCell}
                onClick={() => void handleResetOverride()}
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Khôi phục tự động
              </Button>
            ) : (
              <span />
            )}
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setEditingCell(null)}
              >
                Hủy
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={savingCell}
                onClick={() => void handleSaveOverride()}
              >
                {savingCell && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Lưu ký hiệu
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
