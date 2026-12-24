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

type MismatchFilter =
  | 'ALL'
  | 'MISMATCH'
  | 'UNDER'
  | 'OVER'
  | 'MATCH'
  | 'HAS_LEAVE'
  | 'MANUAL_ONLY';

const QUICK_SYMBOL_OPTIONS: ReadonlyArray<{
  symbol: string;
  sourceCode: string | null;
  label: string;
  title: string;
}> = [
  { symbol: '+', sourceCode: '+', label: '+', title: 'Đi làm đủ ngày (1.0 công)' },
  { symbol: '+2', sourceCode: '+2', label: '+2', title: 'Đi làm + tăng ca 2h (1.0 công)' },
  { symbol: '+4', sourceCode: '+4', label: '+4', title: 'Đi làm + tăng ca 4h (1.0 công)' },
  { symbol: '-2', sourceCode: 'NB-2', label: '-2', title: 'Nghỉ bù 2h từ quỹ OT (1.0 công)' },
  { symbol: '-4', sourceCode: 'NB-4', label: '-4', title: 'Nghỉ bù 4h từ quỹ OT (1.0 công)' },
  { symbol: '-8', sourceCode: 'NB-8', label: '-8', title: 'Nghỉ bù 8h từ quỹ OT (1.0 công)' },
  { symbol: '1/2', sourceCode: '1/2', label: '1/2', title: 'Đi làm nửa ngày (0.5 công)' },
  { symbol: 'P', sourceCode: 'NP', label: 'P', title: 'Nghỉ phép năm (1.0 phép)' },
  { symbol: '1/2P', sourceCode: '1/2P', label: '1/2P', title: 'Làm 0.5 công + Phép 0.5 ngày' },
  { symbol: 'O', sourceCode: 'NT', label: 'O (NT)', title: 'Nghỉ tuần (không tính công)' },
  { symbol: 'O', sourceCode: 'NBH', label: 'O (BH)', title: 'Nghỉ bảo hiểm (không tính công)' },
  { symbol: 'O', sourceCode: 'NỐ', label: 'O (Ố)', title: 'Nghỉ ốm (không tính công)' },
  { symbol: 'O', sourceCode: 'NCỐ', label: 'O (CỐ)', title: 'Nghỉ con ốm (không tính công)' },
  { symbol: 'O', sourceCode: 'NTS', label: 'O (TS)', title: 'Nghỉ thai sản (không tính công)' },
  { symbol: 'O', sourceCode: 'NKL', label: 'O (KL)', title: 'Nghỉ không lương (không tính công)' },
  { symbol: 'L', sourceCode: 'NL', label: 'L', title: 'Nghỉ lễ hưởng nguyên lương (1.0 công)' },
  { symbol: 'BL', sourceCode: 'NBL', label: 'BL', title: 'Nghỉ bù lễ' },
  { symbol: 'BT', sourceCode: 'NBT', label: 'BT', title: 'Nghỉ bù tuần' },
  { symbol: 'B', sourceCode: 'NBG', label: 'B', title: 'Nghỉ bù chung (không ghi giờ)' },
];

const SOURCE_CODE_LABELS: Record<string, string> = {
  NT: 'Nghỉ tuần',
  NBH: 'Nghỉ bảo hiểm',
  BH: 'Nghỉ bảo hiểm',
  'NỐ': 'Nghỉ ốm',
  'Ố': 'Nghỉ ốm',
  'NCỐ': 'Nghỉ con ốm',
  'CỐ': 'Nghỉ con ốm',
  NTS: 'Nghỉ thai sản',
  TS: 'Nghỉ thai sản',
  NKL: 'Nghỉ không lương',
  KL: 'Nghỉ không lương',
  OL: 'Nghỉ không lương',
  NP: 'Nghỉ phép năm',
  NL: 'Nghỉ lễ',
  NBL: 'Nghỉ bù lễ',
  NBT: 'Nghỉ bù tuần',
  NBG: 'Nghỉ bù giờ',
  CT: 'Đi công tác',
};

function getWeekdayShort(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d!));
  return VN_WEEKDAYS[dt.getUTCDay()] ?? '';
}

function getDefaultPeriodYm(todayIso: string): { year: number; month: number } {
  const [y, m, d] = todayIso.split('-').map(Number);
  // 21st of prev month -> 20th of current month. From the 21st onward, move to next month's payroll period.
  if ((d ?? 1) >= 21) {
    return m === 12 ? { year: (y ?? 2026) + 1, month: 1 } : { year: y ?? 2026, month: (m ?? 1) + 1 };
  }
  return { year: y ?? 2026, month: m ?? 1 };
}

function getCellStyleClass(
  value: string,
  sourceCode: string | null | undefined,
  isSunday: boolean,
  isMismatchRow: boolean
): string {
  const v = value.trim().toUpperCase();
  const src = (sourceCode ?? '').trim().toUpperCase();

  if (!v) {
    if (isMismatchRow) return 'bg-red-50/70 text-red-400';
    return isSunday ? 'bg-rose-50/40 text-slate-400' : 'bg-white text-slate-400';
  }
  if (v === '+') {
    if (isMismatchRow) return 'bg-red-50/70 text-slate-900 font-semibold';
    return isSunday
      ? 'bg-rose-50/50 text-slate-900 font-semibold'
      : 'bg-white text-slate-900 font-semibold';
  }
  if (/^1\/2P/.test(v)) return 'bg-green-500 text-white font-bold';
  if (/^P(?:\s|$)/.test(v)) return 'bg-green-600 text-white font-bold';
  if (/^O(?:\s|$)/.test(v) && src === 'NT') return 'bg-green-600 text-white font-bold';
  if (/^O(?:\s|$)/.test(v)) return 'bg-rose-200 text-rose-950 font-semibold';
  if (/^(?:L|1\/2L|BL)(?:\s|$)/.test(v)) return 'bg-sky-200 text-sky-950 font-bold';
  if (/^(?:BT|B)(?:\s|$)/.test(v)) return 'bg-amber-200 text-amber-950 font-semibold';
  if (/^-\d+(?:\.\d+)?\s+\+\d+(?:\.\d+)?/.test(v)) return 'bg-sky-100 text-sky-900 font-bold';
  if (/^\+\d/.test(v)) return 'bg-teal-100 text-teal-900 font-bold';
  if (/^-\d/.test(v)) return 'bg-amber-100 text-amber-900 font-bold';
  if (/^1\/2(?:\s|$)/.test(v)) return 'bg-slate-100 text-slate-900 font-semibold';
  return isMismatchRow ? 'bg-red-50/70 text-slate-800' : 'bg-white text-slate-800';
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
  const [mismatchFilter, setMismatchFilter] = useState<MismatchFilter>('ALL');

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
  const [overrideSourceCode, setOverrideSourceCode] = useState<string | null>(null);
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
    setOverrideSourceCode(cell.sourceCode ?? (cell.value ? null : '+'));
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
        sourceCode: overrideSourceCode,
        note: overrideNote.trim() || null,
      });
      toast.success(
        `Đã cập nhật ô ${formatDdMmYyyy(editingCell.cell.date)} cho ${editingCell.row.fullName} thành "${cleanVal}"${overrideSourceCode ? ` (${overrideSourceCode})` : ''}.`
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
      if (mismatchFilter === 'MISMATCH' && row.summary.mismatchStatus === 'MATCH') return false;
      if (mismatchFilter === 'UNDER' && row.summary.mismatchStatus !== 'UNDER') return false;
      if (mismatchFilter === 'OVER' && row.summary.mismatchStatus !== 'OVER') return false;
      if (mismatchFilter === 'MATCH' && row.summary.mismatchStatus !== 'MATCH') return false;
      if (mismatchFilter === 'HAS_LEAVE' && row.summary.paidLeaveDays <= 0) return false;
      if (mismatchFilter === 'MANUAL_ONLY' && !row.hasManualOverride) return false;
      if (!q) return true;
      return (
        row.fullName.toLowerCase().includes(q) ||
        row.employeeCode.toLowerCase().includes(q) ||
        row.position.toLowerCase().includes(q) ||
        (row.teamName ?? '').toLowerCase().includes(q)
      );
    });
  }, [data, searchQuery, positionFilter, mismatchFilter]);

  const periodTotals = useMemo(() => {
    let totalWorkDays = 0;
    let totalActualDays = 0;
    let totalPaidLeave = 0;
    let totalOtHours = 0;
    let totalCompHours = 0;
    let matchCount = 0;
    let mismatchCount = 0;
    for (const r of filteredRows) {
      totalWorkDays += r.summary.workedDays;
      totalActualDays += r.summary.actualWorkDays;
      totalPaidLeave += r.summary.paidLeaveDays;
      totalOtHours += r.summary.overtimeHours;
      totalCompHours += r.summary.compLeaveHours;
      if (r.summary.mismatchStatus === 'MATCH') matchCount += 1;
      else mismatchCount += 1;
    }
    return {
      employees: filteredRows.length,
      workDays: Math.round(totalWorkDays * 100) / 100,
      actualDays: Math.round(totalActualDays * 100) / 100,
      paidLeaveDays: Math.round(totalPaidLeave * 100) / 100,
      otHours: Math.round(totalOtHours * 100) / 100,
      compHours: Math.round(totalCompHours * 100) / 100,
      matchCount,
      mismatchCount,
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
              <>
                <Badge variant="outline" className="bg-muted/40 font-normal">
                  Kỳ công: {formatDdMmYyyy(data.period.startDate)} →{' '}
                  {formatDdMmYyyy(data.period.endDate)} ({data.period.totalDays} ngày)
                </Badge>
                <Badge
                  variant="outline"
                  className="border-emerald-300 bg-emerald-50 font-semibold text-emerald-800"
                >
                  Công tiêu chuẩn: {data.period.standardWorkDays} công ({data.period.totalDays} ngày −{' '}
                  {data.period.sundayCount} CN)
                </Badge>
              </>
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

            <Select
              value={mismatchFilter}
              onValueChange={(val) => setMismatchFilter(val as MismatchFilter)}
            >
              <SelectTrigger className="h-8 w-48 text-xs">
                <SelectValue placeholder="Bộ lọc rà soát công" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">Tất cả nhân sự</SelectItem>
                <SelectItem value="MISMATCH">Lệch công chuẩn (Dòng đỏ)</SelectItem>
                <SelectItem value="UNDER">Thiếu công (&lt; chuẩn)</SelectItem>
                <SelectItem value="OVER">Thừa công (&gt; chuẩn)</SelectItem>
                <SelectItem value="MATCH">Đủ công chuẩn</SelectItem>
                <SelectItem value="HAS_LEAVE">Có nghỉ phép (P &gt; 0)</SelectItem>
                <SelectItem value="MANUAL_ONLY">Có chỉnh tay</SelectItem>
              </SelectContent>
            </Select>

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
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="font-medium text-muted-foreground">Ký hiệu:</span>
          <span className="inline-flex items-center gap-1">
            <span className="rounded border bg-white px-1.5 py-0.5 font-bold">+ / 1/2</span> Đi làm
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="rounded border border-teal-200 bg-teal-100 px-1.5 py-0.5 font-bold text-teal-900">
              +X
            </span>{' '}
            Tăng ca (1 công)
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="rounded border border-amber-200 bg-amber-100 px-1.5 py-0.5 font-bold text-amber-900">
              -X
            </span>{' '}
            Nghỉ bù giờ (1 công)
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="rounded border border-sky-200 bg-sky-100 px-1.5 py-0.5 font-bold text-sky-900">
              -Y +X
            </span>{' '}
            Bù + Tăng ca (1 công)
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="rounded bg-green-600 px-1.5 py-0.5 font-bold text-white">P / 1/2P</span>{' '}
            Phép năm
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="rounded bg-green-600 px-1.5 py-0.5 font-bold text-white">O</span>{' '}
            Nghỉ tuần (NT)
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="rounded bg-rose-200 px-1.5 py-0.5 font-bold text-rose-950">O</span>{' '}
            BH/Ố/CỐ/TS/KL
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="rounded bg-sky-200 px-1.5 py-0.5 font-bold text-sky-950">L / BL</span>{' '}
            Lễ / Bù lễ
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="rounded bg-amber-200 px-1.5 py-0.5 font-bold text-amber-950">BT / B</span>{' '}
            Bù tuần / chung
          </span>
          <span className="text-muted-foreground italic">(Nhấn ô để chỉnh tay)</span>
        </div>

        <div className="flex flex-wrap items-center gap-2 font-medium tabular-nums">
          <span>NV: {data?.companySummary.totalEmployees ?? periodTotals.employees}</span>
          <button
            type="button"
            onClick={() => setMismatchFilter(mismatchFilter === 'MATCH' ? 'ALL' : 'MATCH')}
            className={cn(
              'rounded border px-1.5 py-0.5 transition-colors',
              mismatchFilter === 'MATCH'
                ? 'border-emerald-600 bg-emerald-600 text-white'
                : 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
            )}
          >
            Đủ chuẩn: {data?.companySummary.matchCount ?? periodTotals.matchCount}
          </button>
          <button
            type="button"
            onClick={() => setMismatchFilter(mismatchFilter === 'MISMATCH' ? 'ALL' : 'MISMATCH')}
            className={cn(
              'rounded border px-1.5 py-0.5 transition-colors',
              mismatchFilter === 'MISMATCH'
                ? 'border-red-600 bg-red-600 text-white'
                : 'border-red-200 bg-red-50 text-red-700 hover:bg-red-100'
            )}
          >
            Lệch chuẩn: {data?.companySummary.mismatchCount ?? periodTotals.mismatchCount}
          </button>
          <span className="text-green-700">
            Tổng P: {data?.companySummary.totalPaidLeaveDays ?? periodTotals.paidLeaveDays}
          </span>
          <span className="text-teal-700">
            TC: +{data?.companySummary.totalOvertimeHours ?? periodTotals.otHours}h
          </span>
          <span className="text-amber-700">
            NB: -{data?.companySummary.totalCompLeaveHours ?? periodTotals.compHours}h
          </span>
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
          <div className="max-h-[70vh] overflow-auto">
            <table className="w-max min-w-full border-collapse text-[11px] text-slate-900">
              <thead className="sticky top-0 z-20">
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
                    className="sticky left-[360px] z-30 w-16 min-w-16 border-b border-r border-slate-300 bg-slate-100 px-1.5 py-2 text-center shadow-[2px_0_4px_-2px_rgba(0,0,0,0.08)]"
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
                    className="w-12 min-w-12 border-b border-r border-slate-300 bg-slate-200/80 px-1 py-1 text-center"
                  >
                    Chuẩn
                  </th>
                  <th
                    rowSpan={3}
                    className="w-12 min-w-12 border-b border-r border-slate-300 bg-slate-200/80 px-1 py-1 text-center"
                  >
                    Làm (+)
                  </th>
                  <th
                    rowSpan={3}
                    className="w-12 min-w-12 border-b border-r border-slate-300 bg-green-50 px-1 py-1 text-center text-green-900"
                  >
                    Tổng P
                  </th>
                  <th
                    rowSpan={3}
                    className="w-11 min-w-11 border-b border-r border-slate-300 bg-sky-50 px-1 py-1 text-center text-sky-900"
                  >
                    Lễ (L)
                  </th>
                  <th
                    rowSpan={3}
                    className="w-11 min-w-11 border-b border-r border-slate-300 bg-rose-50 px-1 py-1 text-center text-rose-900"
                  >
                    Nghỉ O
                  </th>
                  <th
                    rowSpan={3}
                    className="w-14 min-w-14 border-b border-r border-slate-300 bg-emerald-100/80 px-1 py-1 text-center text-emerald-950"
                  >
                    Thực tế
                  </th>
                  <th
                    rowSpan={3}
                    className="w-14 min-w-14 border-b border-r border-slate-300 bg-slate-200/80 px-1 py-1 text-center"
                  >
                    Lệch
                  </th>
                  <th
                    rowSpan={3}
                    className="w-14 min-w-14 border-b border-r border-slate-300 bg-teal-50 px-1 py-1 text-center text-teal-900"
                  >
                    TC (+h)
                  </th>
                  <th
                    rowSpan={3}
                    className="w-14 min-w-14 border-b border-slate-300 bg-amber-50 px-1 py-1 text-center text-amber-900"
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
                      colSpan={4 + data.period.days.length + 9}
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
                  filteredRows.map((row) => {
                    const isMismatch = row.summary.mismatchStatus !== 'MATCH';
                    const stickyBg = isMismatch
                      ? 'bg-red-50 group-hover:bg-red-100'
                      : 'bg-white group-hover:bg-slate-50';
                    return (
                    <tr
                      key={`${row.stt}-${row.employeeCode}-${row.fullName}`}
                      className={cn(
                        'group',
                        isMismatch
                          ? 'bg-red-50/90 hover:bg-red-100/80'
                          : 'hover:bg-slate-50/80'
                      )}
                    >
                      <td
                        className={cn(
                          'sticky left-0 z-10 border-b border-r border-slate-200 px-1.5 py-1.5 text-center text-slate-600',
                          stickyBg,
                          isMismatch && 'border-l-4 border-l-red-600 font-semibold text-red-900'
                        )}
                      >
                        {row.stt}
                      </td>
                      <td
                        className={cn(
                          'sticky left-10 z-10 border-b border-r border-slate-200 px-2 py-1.5 font-medium whitespace-nowrap',
                          stickyBg,
                          isMismatch && 'text-red-950'
                        )}
                      >
                        {row.fullName}
                      </td>
                      <td
                        className={cn(
                          'sticky left-[216px] z-10 border-b border-r border-slate-200 px-2 py-1.5 text-slate-600 whitespace-nowrap',
                          stickyBg
                        )}
                      >
                        {row.position || row.teamName || '—'}
                      </td>
                      <td
                        className={cn(
                          'sticky left-[360px] z-10 border-b border-r border-slate-200 px-1.5 py-1.5 text-center font-mono text-[10px] text-slate-700 shadow-[2px_0_4px_-2px_rgba(0,0,0,0.06)]',
                          stickyBg
                        )}
                      >
                        {row.employeeCode || '—'}
                      </td>

                      {row.cells.map((cell) => {
                        const isSun = getWeekdayShort(cell.date) === 'CN';
                        const hasDetails =
                          cell.leaves.length > 0 ||
                          cell.overtimeEntries.length > 0 ||
                          cell.isManualOverride ||
                          Boolean(cell.sourceCode && cell.value === 'O');

                        const tdNode = (
                          <td
                            key={cell.date}
                            onClick={() => openCellEditor(row, cell)}
                            className={cn(
                              'relative cursor-pointer border-b border-r border-slate-200 px-0.5 py-1 text-center whitespace-nowrap transition-colors hover:ring-1 hover:ring-inset hover:ring-primary/70',
                              getCellStyleClass(cell.value, cell.sourceCode, isSun, isMismatch)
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

                        const srcLabel = cell.sourceCode
                          ? SOURCE_CODE_LABELS[cell.sourceCode.toUpperCase()] ?? cell.sourceCode
                          : null;

                        return (
                          <Tooltip key={cell.date} delayDuration={150}>
                            <TooltipTrigger asChild>{tdNode}</TooltipTrigger>
                            <TooltipContent className="max-w-xs space-y-1 text-xs">
                              <div className="font-semibold">
                                {row.fullName} • {formatDdMmYyyy(cell.date)}
                              </div>
                              <div>
                                Ký hiệu: <span className="font-bold">{cell.value || '(Trống)'}</span>
                                {cell.sourceCode && cell.sourceCode !== cell.value && (
                                  <span className="ml-1 text-muted-foreground">
                                    — {srcLabel} ({cell.sourceCode})
                                  </span>
                                )}
                                {cell.isManualOverride && (
                                  <span className="ml-1 text-blue-500">(Chỉnh tay)</span>
                                )}
                              </div>
                              <div className="text-[11px] text-muted-foreground tabular-nums">
                                Công: {cell.workValue} • Phép: {cell.leaveValue} • Lễ:{' '}
                                {cell.holidayValue}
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

                      <td
                        className={cn(
                          'border-b border-r border-slate-200 px-1 py-1.5 text-center tabular-nums',
                          isMismatch ? 'bg-red-50/90 text-red-900' : 'bg-slate-50/70'
                        )}
                      >
                        {row.summary.standardWorkDays}
                      </td>
                      <td
                        className={cn(
                          'border-b border-r border-slate-200 px-1 py-1.5 text-center font-semibold tabular-nums',
                          isMismatch ? 'bg-red-50/90 text-slate-900' : 'bg-slate-50/70'
                        )}
                      >
                        {row.summary.workedDays > 0 ? row.summary.workedDays : ''}
                      </td>
                      <td
                        className={cn(
                          'border-b border-r border-slate-200 px-1 py-1.5 text-center tabular-nums',
                          isMismatch ? 'bg-red-50/90 text-green-800' : 'bg-green-50/40 text-green-800'
                        )}
                      >
                        {row.summary.paidLeaveDays > 0 ? row.summary.paidLeaveDays : ''}
                      </td>
                      <td
                        className={cn(
                          'border-b border-r border-slate-200 px-1 py-1.5 text-center tabular-nums',
                          isMismatch ? 'bg-red-50/90 text-sky-900' : 'bg-sky-50/40 text-sky-900'
                        )}
                      >
                        {row.summary.holidayDays > 0 ? row.summary.holidayDays : ''}
                      </td>
                      <td
                        className={cn(
                          'border-b border-r border-slate-200 px-1 py-1.5 text-center tabular-nums',
                          isMismatch ? 'bg-red-50/90 text-rose-900' : 'bg-rose-50/40 text-rose-900'
                        )}
                      >
                        {row.summary.unpaidOffDays > 0 ? row.summary.unpaidOffDays : ''}
                      </td>
                      <td
                        className={cn(
                          'border-b border-r border-slate-200 px-1 py-1.5 text-center font-bold tabular-nums',
                          isMismatch
                            ? 'bg-red-100 text-red-800'
                            : 'bg-emerald-50/70 text-emerald-900'
                        )}
                      >
                        {row.summary.actualWorkDays}
                      </td>
                      <td
                        className={cn(
                          'border-b border-r border-slate-200 px-1 py-1.5 text-center font-bold tabular-nums',
                          isMismatch
                            ? 'bg-red-100 text-red-800'
                            : 'bg-emerald-50/50 text-emerald-700'
                        )}
                      >
                        {row.summary.variance === 0
                          ? '0'
                          : row.summary.variance > 0
                            ? `+${row.summary.variance}`
                            : String(row.summary.variance)}
                      </td>
                      <td
                        className={cn(
                          'border-b border-r border-slate-200 px-1 py-1.5 text-center font-semibold tabular-nums text-teal-800',
                          isMismatch ? 'bg-red-50/90' : 'bg-teal-50/40'
                        )}
                      >
                        {row.summary.overtimeHours > 0 ? `+${row.summary.overtimeHours}` : ''}
                      </td>
                      <td
                        className={cn(
                          'border-b border-slate-200 px-1 py-1.5 text-center font-semibold tabular-nums text-amber-800',
                          isMismatch ? 'bg-red-50/90' : 'bg-amber-50/40'
                        )}
                      >
                        {row.summary.compLeaveHours > 0 ? `-${row.summary.compLeaveHours}` : ''}
                      </td>
                    </tr>
                    );
                  })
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
                  onChange={(e) => {
                    setOverrideInput(e.target.value);
                    setOverrideSourceCode(null);
                  }}
                  placeholder="VD: +, +2, -2, -4, -4 +2, 1/2, P, 1/2P, O, L, BL, BT, B"
                  maxLength={20}
                />
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {QUICK_SYMBOL_OPTIONS.map((opt) => {
                    const isSelected =
                      overrideInput.trim().toUpperCase() === opt.symbol &&
                      ((opt.sourceCode &&
                        (overrideSourceCode ?? '').toUpperCase() === opt.sourceCode.toUpperCase()) ||
                        (!overrideSourceCode && opt.symbol !== 'O'));
                    return (
                      <Button
                        key={`${opt.symbol}-${opt.sourceCode ?? opt.label}`}
                        type="button"
                        variant={isSelected ? 'default' : 'outline'}
                        size="sm"
                        title={opt.title}
                        className="h-7 px-2 text-xs"
                        onClick={() => {
                          setOverrideInput(opt.symbol);
                          setOverrideSourceCode(opt.sourceCode);
                        }}
                      >
                        {opt.label}
                      </Button>
                    );
                  })}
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
