import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Download,
  FileSpreadsheet,
  Loader2,
  RefreshCw,
  Search,
  Upload,
} from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingState } from '@/components/common/LoadingState';
import { useAuth } from '@/hooks/use-auth';
import {
  addDaysIso,
  formatDdMm as formatShortDdMm,
  formatDdMmYyyy as formatFullDdMmYyyy,
  formatShortDateTimeVn,
  getTodayVietnamDate,
} from '@/lib/date-vn';
import { fileToBase64 } from '@/lib/file-utils';
import { adminUserService } from '@/services/admin-user.service';
import { normalizeApiError } from '@/services/api.client';
import { workScheduleService } from '@/services/work-schedule.service';
import { cn } from '@/lib/utils';
import type { WorkScheduleWeekResponse } from '@/types/work-schedule.types';

const WEEKDAY_HEADERS = [
  'THỨ 2',
  'THỨ 3',
  'THỨ 4',
  'THỨ 5',
  'THỨ 6',
  'THỨ 7',
  'CHỦ NHẬT',
] as const;

const STANDARD_LEAVE_CODES = [
  { code: 'NP', label: 'Nghỉ phép (1/2NP = nửa buổi)' },
  { code: 'NT', label: 'Nghỉ tuần' },
  { code: 'OL', label: 'Nghỉ không lương (1/2OL = nửa buổi)' },
  { code: 'NB', label: 'Nghỉ bù (1/2NB = nửa buổi)' },
  { code: 'BL', label: 'Nghỉ bù lễ (1/2BL = nửa buổi)' },
  { code: 'BT', label: 'Bù tuần (1/2BT = nửa buổi)' },
  { code: 'BH', label: 'Nghỉ bảo hiểm (1/2BH = nửa buổi)' },
  { code: 'TS', label: 'Nghỉ thai sản (1/2TS = nửa buổi)' },
  { code: 'CT', label: 'Công tác (1/2CT = nửa buổi)' },
  { code: 'L', label: 'Nghỉ lễ (1/2L = nửa buổi)' },
] as const;

function formatDateTimeVn(iso: string | null): string {
  return formatShortDateTimeVn(iso, 'Chưa đồng bộ');
}

export function WorkSchedulesPage() {
  const { user } = useAuth();
  const isSuperAdmin = user?.role === 'SUPER_ADMIN';
  const todayVn = useMemo(() => getTodayVietnamDate(), []);

  const [departments, setDepartments] = useState<string[]>([]);
  const [selectedDepartment, setSelectedDepartment] = useState<string>(
    isSuperAdmin ? '' : user?.department ?? ''
  );
  const [selectedDate, setSelectedDate] = useState<string>(todayVn);
  const [viewMode, setViewMode] = useState<'actual' | 'template'>('actual');
  const [positionFilter, setPositionFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [legendExpanded, setLegendExpanded] = useState(true);

  const [weekData, setWeekData] = useState<WorkScheduleWeekResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [uploading, setUploading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [exporting, setExporting] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isSuperAdmin) {
      setSelectedDepartment(user?.department ?? '');
      return;
    }

    let cancelled = false;
    void Promise.all([
      adminUserService.listDepartments().catch(() => [] as string[]),
      workScheduleService.listTemplates().catch(() => []),
    ]).then(([depts, templates]) => {
      if (cancelled) return;
      const merged = Array.from(
        new Set([
          ...depts,
          ...templates.map((t) => t.department),
        ])
      ).sort((a, b) => a.localeCompare(b, 'vi'));

      setDepartments(merged);
      setSelectedDepartment((prev) => {
        if (prev) return prev;
        return templates[0]?.department ?? merged[0] ?? '';
      });
    });

    return () => {
      cancelled = true;
    };
  }, [isSuperAdmin, user?.department]);

  const fetchWeekSchedule = useCallback(async () => {
    if (!selectedDepartment && !isSuperAdmin) return;
    setLoading(true);
    setErrorMessage(null);
    try {
      const res = await workScheduleService.getWeek({
        department: selectedDepartment || undefined,
        date: selectedDate,
      });
      setWeekData(res);
      if (isSuperAdmin && !selectedDepartment && res.department) {
        setSelectedDepartment(res.department);
      }
    } catch (error) {
      const normalized = normalizeApiError(error);
      setErrorMessage(normalized.message);
      setWeekData(null);
    } finally {
      setLoading(false);
    }
  }, [selectedDepartment, selectedDate, isSuperAdmin]);

  useEffect(() => {
    void fetchWeekSchedule();
  }, [fetchWeekSchedule]);

  const handleShiftWeek = (deltaDays: number) => {
    setSelectedDate((prev) => addDaysIso(prev, deltaDays));
  };

  const handleJumpToday = () => {
    setSelectedDate(todayVn);
  };

  const handleTriggerUpload = () => {
    fileInputRef.current?.click();
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (!file.name.toLowerCase().endsWith('.xlsx')) {
      toast.error('Vui lòng chọn file Excel định dạng .xlsx.');
      return;
    }
    const targetDept = isSuperAdmin ? selectedDepartment : user?.department ?? '';
    if (!targetDept) {
      toast.error('Vui lòng chọn phòng ban trước khi import mẫu.');
      return;
    }

    setUploading(true);
    try {
      const contentBase64 = await fileToBase64(file);
      const summary = await workScheduleService.uploadTemplate({
        department: targetDept,
        fileName: file.name,
        contentBase64,
      });
      toast.success(
        `Đã import mẫu "${summary.originalFileName}" cho phòng ${summary.department} (${summary.employeeCount} nhân viên).`
      );
      setPositionFilter('all');
      await fetchWeekSchedule();
    } catch (error) {
      toast.error(normalizeApiError(error).message);
    } finally {
      setUploading(false);
    }
  };

  const handleSync = async () => {
    if (!weekData?.hasTemplate || !weekData.weekRange.weekKey) return;
    setSyncing(true);
    try {
      const res = await workScheduleService.syncWeek({
        department: weekData.department,
        weekKey: weekData.weekRange.weekKey,
      });
      toast.success(`Đã đồng bộ bản sao lịch tuần ${res.weekKey}.`);
      await fetchWeekSchedule();
    } catch (error) {
      toast.error(normalizeApiError(error).message);
    } finally {
      setSyncing(false);
    }
  };

  const handleExport = async () => {
    if (!weekData?.hasTemplate || !weekData.weekRange.weekKey) return;
    setExporting(true);
    try {
      await workScheduleService.downloadWeekExcel({
        department: weekData.department,
        weekKey: weekData.weekRange.weekKey,
      });
    } catch (error) {
      toast.error(normalizeApiError(error).message);
    } finally {
      setExporting(false);
    }
  };

  const positionOptions = useMemo(() => {
    const rows = weekData?.rows ?? [];
    const counts = new Map<string, number>();
    for (const r of rows) {
      const pos = r.position.trim();
      if (!pos) continue;
      counts.set(pos, (counts.get(pos) ?? 0) + 1);
    }
    const baseOrder = weekData?.positions ?? [];
    const extras = Array.from(counts.keys())
      .filter((pos) => !baseOrder.includes(pos))
      .sort((a, b) => a.localeCompare(b, 'vi'));
    return [...baseOrder, ...extras]
      .filter((name) => counts.has(name) || baseOrder.includes(name))
      .map((name) => ({ name, count: counts.get(name) ?? 0 }));
  }, [weekData?.rows, weekData?.positions]);

  const filteredRows = useMemo(() => {
    let rows = weekData?.rows ?? [];
    if (positionFilter !== 'all') {
      rows = rows.filter((r) => r.position.trim() === positionFilter);
    }
    const q = searchQuery.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter(
      (r) =>
        r.fullName.toLowerCase().includes(q) ||
        r.employeeCode.toLowerCase().includes(q) ||
        r.position.toLowerCase().includes(q)
    );
  }, [weekData?.rows, positionFilter, searchQuery]);

  const effectiveWeekRange = weekData?.weekRange;
  const weekMonthLabel = effectiveWeekRange
    ? `Lịch tháng ${effectiveWeekRange.weekStart.slice(5, 7)}/${effectiveWeekRange.weekStart.slice(0, 4)}`
    : '';

  const dynamicTitleLines = useMemo(() => {
    if (!weekData?.header || !effectiveWeekRange) return [];
    const raw = weekData.header.scheduleTitle || `LỊCH LÀM VIỆC PHÒNG ${weekData.department}`;
    const newWeekLine = `TUẦN ${effectiveWeekRange.isoWeekNumber}. Từ ngày ${formatShortDdMm(
      effectiveWeekRange.weekStart
    )} - ${formatFullDdMmYyyy(effectiveWeekRange.weekEnd)}`;
    const lines = raw.split('\n');
    const idx = lines.findIndex((l) => /tu[ầa]n\s*\d+/i.test(l));
    if (idx >= 0) {
      lines[idx] = newWeekLine;
      return lines;
    }
    return [lines[0] ?? raw, newWeekLine];
  }, [weekData?.header, weekData?.department, effectiveWeekRange]);

  const overrideCount = useMemo(() => {
    if (!weekData?.rows) return 0;
    let count = 0;
    for (const r of weekData.rows) {
      for (const c of r.cells) {
        if (c.isOverridden) count += 1;
      }
    }
    return count;
  }, [weekData?.rows]);

  return (
    <div className="space-y-4">
      <input
        ref={fileInputRef}
        type="file"
        accept=".xlsx"
        className="hidden"
        onChange={(e) => void handleFileChange(e)}
      />

      {/* Toolbar */}
      <div className="flex flex-col gap-3 rounded-lg border bg-background p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            {isSuperAdmin && departments.length > 1 ? (
              <Select
                value={selectedDepartment}
                onValueChange={(val) => {
                  setSelectedDepartment(val);
                  setPositionFilter('all');
                }}
              >
                <SelectTrigger className="w-44 bg-background" aria-label="Chọn phòng ban">
                  <SelectValue placeholder="Chọn phòng ban" />
                </SelectTrigger>
                <SelectContent>
                  {departments.map((d) => (
                    <SelectItem key={d} value={d}>
                      Phòng {d}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              (user?.department || departments[0]) && (
                <Badge variant="secondary" className="h-9 px-3 text-xs">
                  Phòng ban: {user?.department ?? departments[0]}
                </Badge>
              )
            )}

            {/* Week switcher */}
            <div className="flex items-center gap-1">
              <Button
                variant="outline"
                size="icon"
                className="h-9 w-9"
                onClick={() => handleShiftWeek(-7)}
                aria-label="Tuần trước"
              >
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <Input
                type="date"
                value={selectedDate}
                onChange={(e) => {
                  if (e.target.value) setSelectedDate(e.target.value);
                }}
                className="h-9 w-36 bg-background text-xs"
                aria-label="Chọn ngày trong tuần"
              />
              <Button
                variant="outline"
                size="icon"
                className="h-9 w-9"
                onClick={() => handleShiftWeek(7)}
                aria-label="Tuần sau"
              >
                <ChevronRight className="h-4 w-4" />
              </Button>
              <Button variant="ghost" size="sm" onClick={handleJumpToday}>
                Tuần này
              </Button>
            </div>

            {effectiveWeekRange && (
              <Badge variant="outline" className="h-9 px-3 text-xs font-medium">
                Tuần {effectiveWeekRange.isoWeekNumber} ({formatShortDdMm(effectiveWeekRange.weekStart)} –{' '}
                {formatFullDdMmYyyy(effectiveWeekRange.weekEnd)})
              </Badge>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={uploading || (!selectedDepartment && isSuperAdmin)}
              onClick={handleTriggerUpload}
            >
              {uploading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Upload className="h-3.5 w-3.5" />
              )}
              Import mẫu Excel (.xlsx)
            </Button>

            {weekData?.hasTemplate && (
              <>
                <Tooltip delayDuration={150}>
                  <TooltipTrigger asChild>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={syncing}
                      onClick={() => void handleSync()}
                    >
                      {syncing ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="h-3.5 w-3.5" />
                      )}
                      Đồng bộ
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent className="max-w-xs text-xs">
                    Tái tạo lại file Excel (.xlsx) bản sao của tuần đang chọn từ mẫu cố định và toàn bộ đơn nghỉ đã duyệt mới nhất.
                  </TooltipContent>
                </Tooltip>
                <Button
                  size="sm"
                  disabled={exporting}
                  onClick={() => void handleExport()}
                >
                  {exporting ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Download className="h-3.5 w-3.5" />
                  )}
                  Xuất Excel (.xlsx)
                </Button>
              </>
            )}
          </div>
        </div>

        {weekData?.hasTemplate && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2.5">
            <Tabs
              value={viewMode}
              onValueChange={(v) => setViewMode(v === 'template' ? 'template' : 'actual')}
            >
              <TabsList>
                <TabsTrigger value="actual">
                  Lịch tuần thực tế{overrideCount > 0 ? ` (${overrideCount} ô nghỉ đã duyệt)` : ''}
                </TabsTrigger>
                <TabsTrigger value="template">Mẫu cố định (Bản gốc)</TabsTrigger>
              </TabsList>
            </Tabs>

            <div className="flex flex-wrap items-center gap-2">
              <Select
                value={positionFilter}
                onValueChange={(val) => setPositionFilter(val)}
              >
                <SelectTrigger className="h-8 w-52 text-xs" aria-label="Lọc theo chức vụ">
                  <SelectValue placeholder="Tất cả chức vụ" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">
                    Tất cả chức vụ ({weekData.rows.length})
                  </SelectItem>
                  {positionOptions.map((pos) => (
                    <SelectItem key={pos.name} value={pos.name}>
                      {pos.name} ({pos.count})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <div className="relative w-full sm:w-64">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Lọc mã NV, họ tên, chức vụ..."
                  className="h-8 pl-8 text-xs"
                  aria-label="Lọc nhân viên trong lịch"
                />
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Content */}
      {loading && !weekData && (
        <div className="rounded-lg border bg-background p-4">
          <LoadingState rows={8} />
        </div>
      )}

      {!loading && errorMessage && (
        <div className="rounded-lg border bg-background p-4">
          <ErrorState
            title="Không thể tải lịch làm việc"
            message={errorMessage}
            onRetry={() => void fetchWeekSchedule()}
          />
        </div>
      )}

      {!errorMessage && weekData && !weekData.hasTemplate && (
        <div className="rounded-lg border bg-background p-6">
          <EmptyState
            className="border-0 py-10"
            icon={<FileSpreadsheet className="h-6 w-6" />}
            title={
              weekData.department
                ? `Phòng ${weekData.department} chưa có mẫu lịch làm việc cố định`
                : 'Chưa có phòng ban nào được cấu hình'
            }
            description="Import file .xlsx mẫu lịch làm việc mặc định của phòng ban (gồm sẵn ca làm việc và ngày nghỉ tuần NT). Hệ thống sẽ giữ nguyên 100% định dạng gốc khi tạo bản sao theo tuần và chỉ cập nhật các đơn nghỉ đã được duyệt (APPROVED)."
            action={
              weekData.department ? (
                <Button onClick={handleTriggerUpload} disabled={uploading}>
                  {uploading ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Upload className="h-4 w-4" />
                  )}
                  Import mẫu Excel (.xlsx)
                </Button>
              ) : undefined
            }
          />
        </div>
      )}

      {!errorMessage && weekData && weekData.hasTemplate && effectiveWeekRange && (
        <>
          {/* Spreadsheet Card */}
          <div
            className={cn(
              'rounded-lg border bg-white text-slate-900 shadow-xs transition-opacity duration-150',
              loading && 'opacity-60 pointer-events-none'
            )}
          >
            {/* Sheet Title Header (mirrors Excel top block) */}
            <div className="flex flex-wrap items-start justify-between gap-2 border-b bg-slate-50/70 px-4 py-3">
              <div>
                {weekData.header?.companyName && (
                  <div className="text-xs font-semibold text-slate-700">
                    {weekData.header.companyName}
                  </div>
                )}
                <div className="mt-0.5 space-y-0.5">
                  {dynamicTitleLines.map((line, i) => (
                    <div key={i} className="text-sm font-bold tracking-tight text-slate-900">
                      {line}
                    </div>
                  ))}
                </div>
              </div>
              <div className="text-right text-[11px] text-slate-500">
                <div>
                  File mẫu: <span className="font-medium text-slate-700">{weekData.template?.originalFileName}</span> ({weekData.rows.length} NV)
                </div>
                <div>Đồng bộ bản sao: {formatDateTimeVn(weekData.lastSyncedAt)}</div>
              </div>
            </div>

            {/* Excel-like scrollable grid */}
            <div className="max-h-[68vh] overflow-auto">
              <table className="w-full border-separate border-spacing-0 text-xs">
                <thead className="sticky top-0 z-20 bg-[#FFFF00]">
                  {/* Row 1 of yellow Excel header */}
                  <tr className="bg-[#FFFF00] font-bold text-slate-950">
                    <th
                      rowSpan={3}
                      className="sticky left-0 z-30 w-10 min-w-10 border-t border-b border-l border-r border-slate-400 bg-[#FFFF00] px-1.5 py-1.5 text-center"
                    >
                      TT
                    </th>
                    <th
                      rowSpan={3}
                      className="sticky left-10 z-30 w-44 min-w-44 border-t border-b border-r border-slate-400 bg-[#FFFF00] px-2 py-1.5 text-left"
                    >
                      HỌ VÀ TÊN
                    </th>
                    <th
                      rowSpan={3}
                      className="sticky left-[216px] z-30 w-24 min-w-24 border-t border-b border-r border-slate-400 bg-[#FFFF00] px-2 py-1.5 text-center"
                    >
                      MÃ NV
                    </th>
                    <th
                      rowSpan={3}
                      className="sticky left-[312px] z-30 w-40 min-w-40 border-t border-b border-r border-slate-400 bg-[#FFFF00] px-2 py-1.5 text-left shadow-[2px_0_4px_-2px_rgba(0,0,0,0.08)]"
                    >
                      CHỨC VỤ
                    </th>
                    <th
                      colSpan={7}
                      className="border-t border-b border-r border-slate-400 bg-[#FFFF00] px-2 py-1 text-center"
                    >
                      {weekMonthLabel}
                    </th>
                    {weekData.header?.hasTotalNb && (
                      <th
                        rowSpan={3}
                        className="w-20 min-w-20 border-t border-b border-r border-slate-400 bg-[#FFFF00] px-1.5 py-1 text-center leading-tight"
                      >
                        Tổng ngày/h NB
                      </th>
                    )}
                    {weekData.header?.hasTotalNp && (
                      <th
                        rowSpan={3}
                        className="w-20 min-w-20 border-t border-b border-r border-slate-400 bg-[#FFFF00] px-1.5 py-1 text-center leading-tight"
                      >
                        Tổng ngày NP
                      </th>
                    )}
                    {weekData.header?.hasNote && (
                      <th
                        rowSpan={3}
                        className="min-w-48 border-t border-b border-r border-slate-400 bg-[#FFFF00] px-2 py-1 text-center"
                      >
                        GHI CHÚ
                      </th>
                    )}
                  </tr>

                  {/* Row 2: Weekdays */}
                  <tr className="bg-[#FFFF00] font-bold text-slate-950">
                    {WEEKDAY_HEADERS.map((label) => (
                      <th
                        key={label}
                        className="min-w-20 border-b border-r border-slate-400 bg-[#FFFF00] px-1.5 py-1 text-center"
                      >
                        {label}
                      </th>
                    ))}
                  </tr>

                  {/* Row 3: Dates */}
                  <tr className="bg-[#FFFF00] font-bold text-slate-950">
                    {effectiveWeekRange.dates.map((iso) => (
                      <th
                        key={iso}
                        className="min-w-20 border-b border-r border-slate-400 bg-[#FFFF00] px-1.5 py-1 text-center text-[11px]"
                      >
                        {formatShortDdMm(iso)}
                      </th>
                    ))}
                  </tr>
                </thead>

                <tbody>
                  {filteredRows.length === 0 ? (
                    <tr>
                      <td
                        colSpan={
                          11 +
                          (weekData.header?.hasTotalNb ? 1 : 0) +
                          (weekData.header?.hasTotalNp ? 1 : 0) +
                          (weekData.header?.hasNote ? 1 : 0)
                        }
                        className="border-b border-l border-r border-slate-300 py-8 text-center text-slate-500"
                      >
                        Không tìm thấy nhân viên phù hợp với bộ lọc hiện tại.
                      </td>
                    </tr>
                  ) : (
                    filteredRows.map((row) => (
                      <tr key={row.rowNumber} className="group hover:bg-sky-50/60">
                        <td className="sticky left-0 z-10 border-b border-l border-r border-slate-300 bg-white px-1.5 py-1.5 text-center group-hover:bg-sky-50/80">
                          {row.stt}
                        </td>
                        <td className="sticky left-10 z-10 border-b border-r border-slate-300 bg-white px-2 py-1.5 font-medium whitespace-nowrap group-hover:bg-sky-50/80">
                          <span className="inline-flex items-center gap-1.5">
                            <span>{row.fullName}</span>
                            {row.isDynamicEmployee && (
                              <Badge
                                variant="secondary"
                                className="border-pink-300 bg-pink-100 px-1.5 py-0 text-[10px] font-semibold text-pink-700"
                                title="Nhân viên mới thêm từ mục Nhân viên — tự động đồng bộ vào lịch với ca mặc định theo chức vụ/tổ"
                              >
                                Mới
                              </Badge>
                            )}
                          </span>
                        </td>
                        <td className="sticky left-[216px] z-10 border-b border-r border-slate-300 bg-white px-2 py-1.5 text-center group-hover:bg-sky-50/80">
                          {row.employeeCode || '—'}
                        </td>
                        <td className="sticky left-[312px] z-10 border-b border-r border-slate-300 bg-white px-2 py-1.5 text-slate-700 whitespace-nowrap shadow-[2px_0_4px_-2px_rgba(0,0,0,0.06)] group-hover:bg-sky-50/80">
                          {row.position || '—'}
                        </td>

                        {row.cells.map((cell) => {
                          const showOverride = viewMode === 'actual' && cell.isOverridden;
                          const showWeeklySwapped =
                            viewMode === 'actual' &&
                            !showOverride &&
                            Boolean(cell.isWeeklySwapped);
                          const showWeekendRotated =
                            viewMode === 'actual' &&
                            !showOverride &&
                            !showWeeklySwapped &&
                            Boolean(cell.isWeekendRotated);
                          const displayVal =
                            viewMode === 'template' ? cell.defaultValue : cell.effectiveValue;
                          const isWeeklyOverride =
                            showOverride && cell.leaves.every((l) => l.leaveType === 'WEEKLY');
                          const isCompensatoryOverride =
                            showOverride &&
                            cell.leaves.every((l) => l.leaveType === 'COMPENSATORY');
                          const isNtDisplay = displayVal.trim().toUpperCase() === 'NT';

                          const bgColor = showOverride
                            ? isWeeklyOverride
                              ? '#A8DFBA'
                              : isCompensatoryOverride
                                ? '#FFF2CC'
                                : '#F5B7C0'
                            : showWeeklySwapped
                              ? isNtDisplay
                                ? '#A8DFBA'
                                : cell.swappedBgColor ?? '#FFF2CC'
                              : isNtDisplay
                                ? '#A8DFBA'
                                : cell.defaultBgColor ?? '#FFF2CC';

                          const showOvertime =
                            viewMode === 'actual' && (cell.overtimeHours ?? 0) > 0;

                          const cellNode = (
                            <td
                              key={cell.date}
                              style={{ backgroundColor: bgColor }}
                              className={cn(
                                'relative border-b border-r border-slate-300 px-1.5 py-1.5 text-center whitespace-nowrap',
                                (cell.defaultBold ||
                                  showOverride ||
                                  showWeeklySwapped ||
                                  showWeekendRotated) &&
                                  'font-bold',
                                showOverride &&
                                  (isWeeklyOverride
                                    ? 'ring-1 ring-inset ring-emerald-500/60'
                                    : isCompensatoryOverride
                                      ? 'ring-1 ring-inset ring-amber-500/60'
                                      : 'ring-1 ring-inset ring-rose-400/70'),
                                showWeeklySwapped && 'ring-1 ring-inset ring-sky-500/60',
                                showWeekendRotated && 'ring-1 ring-inset ring-teal-500/45'
                              )}
                            >
                              <span>{displayVal}</span>
                              {showOvertime && (
                                <span className="ml-1 inline-block rounded bg-teal-600 px-1 py-0.5 text-[10px] font-bold leading-none text-white">
                                  +{cell.overtimeHours}h
                                </span>
                              )}
                              {(showOverride || showWeeklySwapped || showWeekendRotated) && (
                                <span
                                  className={cn(
                                    'absolute right-0.5 top-0.5 h-1.5 w-1.5 rounded-full',
                                    showOverride
                                      ? 'bg-pink-600'
                                      : showWeeklySwapped
                                        ? 'bg-sky-600'
                                        : 'bg-teal-600'
                                  )}
                                  aria-hidden="true"
                                />
                              )}
                            </td>
                          );

                          if (
                            (!showOverride || cell.leaves.length === 0) &&
                            !showWeeklySwapped &&
                            !showWeekendRotated &&
                            !showOvertime
                          ) {
                            return cellNode;
                          }

                          return (
                            <Tooltip key={cell.date} delayDuration={120}>
                              <TooltipTrigger asChild>{cellNode}</TooltipTrigger>
                              <TooltipContent className="max-w-xs space-y-1 text-xs">
                                <div className="font-semibold">
                                  {row.fullName} • {formatFullDdMmYyyy(cell.date)}
                                </div>
                                <div>
                                  Ca mặc định:{' '}
                                  <span className="font-medium">
                                    {cell.defaultValue || 'Trống'}
                                  </span>
                                </div>
                                {showWeekendRotated && (
                                  <div className="border-t border-border/50 pt-1 text-teal-700">
                                    Tự động đảo lịch nghỉ tuần T7 ↔ CN luân phiên theo tuần chẵn/lẻ (mốc chuẩn 21/12–27/12/2026).
                                  </div>
                                )}
                                {showWeeklySwapped ? (
                                  <div className="border-t border-border/50 pt-1">
                                    Đổi sang ca làm bù cuối tuần:{' '}
                                    <span className="font-semibold">{cell.effectiveValue}</span>{' '}
                                    (do nhân viên đã chọn ngày Nghỉ tuần NT khác trong tuần)
                                  </div>
                                ) : (
                                  cell.leaves.map((lv) => (
                                    <div key={lv.id} className="border-t border-border/50 pt-1">
                                      <div>
                                        Đã duyệt: <span className="font-semibold">{lv.symbol}</span> ({lv.leaveTypeLabel} – {lv.sessionLabel})
                                      </div>
                                      {lv.reason && (
                                        <div className="text-muted-foreground">Lý do: {lv.reason}</div>
                                      )}
                                    </div>
                                  ))
                                )}
                                {showOvertime &&
                                  (cell.overtimeEntries ?? []).map((ot) => (
                                    <div key={ot.id} className="border-t border-border/50 pt-1">
                                      Tăng ca:{' '}
                                      <span className="font-semibold text-teal-600">
                                        +{ot.hours}h
                                      </span>
                                      {ot.startTime && ot.endTime ? ` (${ot.startTime}-${ot.endTime})` : ''}{' '}
                                      – {ot.workDescription}
                                    </div>
                                  ))}
                              </TooltipContent>
                            </Tooltip>
                          );
                        })}

                        {weekData.header?.hasTotalNb && (
                          <td className="border-b border-r border-slate-300 px-1.5 py-1.5 text-center font-bold">
                            {viewMode === 'actual' && row.totalNb > 0 ? row.totalNb : ''}
                          </td>
                        )}
                        {weekData.header?.hasTotalNp && (
                          <td className="border-b border-r border-slate-300 px-1.5 py-1.5 text-center font-bold">
                            {viewMode === 'actual' && row.totalNp > 0 ? row.totalNp : ''}
                          </td>
                        )}
                        {weekData.header?.hasNote && (
                          <td className="border-b border-r border-slate-300 px-2 py-1.5 text-[11px] text-slate-700">
                            {row.note}
                          </td>
                        )}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Legend & Notes Panel */}
          <div className="rounded-lg border bg-background">
            <button
              type="button"
              onClick={() => setLegendExpanded((prev) => !prev)}
              className="flex w-full items-center justify-between px-4 py-2.5 text-left text-xs font-semibold text-foreground hover:bg-muted/40"
            >
              <span>Bảng Ký hiệu & Lưu ý của mẫu lịch</span>
              {legendExpanded ? (
                <ChevronUp className="h-4 w-4 text-muted-foreground" />
              ) : (
                <ChevronDown className="h-4 w-4 text-muted-foreground" />
              )}
            </button>

            {legendExpanded && (
              <div className="space-y-4 border-t p-4 text-xs">
                <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                  {/* Parsed legend from uploaded Excel */}
                  {weekData.legend && weekData.legend.items.length > 0 && (
                    <div className="space-y-2">
                      <div className="font-semibold text-foreground">Ký hiệu từ file mẫu</div>
                      <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                        {weekData.legend.items.map((item, idx) => (
                          <div
                            key={`${item.code}-${idx}`}
                            className="flex items-center justify-between gap-2 rounded border px-2.5 py-1.5"
                          >
                            <span className="text-muted-foreground">{item.description}</span>
                            <span
                              style={
                                item.bgColor ? { backgroundColor: item.bgColor } : undefined
                              }
                              className="shrink-0 rounded border px-1.5 py-0.5 font-bold text-slate-900"
                            >
                              {item.code}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Standard leave codes */}
                  <div className="space-y-2">
                    <div className="font-semibold text-foreground">
                      Ký hiệu nghỉ phép chuẩn tự động đồng bộ (APPROVED)
                    </div>
                    <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                      {STANDARD_LEAVE_CODES.map((item) => {
                        const swatchBg =
                          item.code === 'NT'
                            ? '#A8DFBA'
                            : item.code === 'NB'
                              ? '#FFF2CC'
                              : '#F5B7C0';
                        return (
                          <div
                            key={item.code}
                            className="flex items-center justify-between gap-2 rounded border px-2.5 py-1.5"
                          >
                            <span className="text-muted-foreground">{item.label}</span>
                            <span
                              style={{ backgroundColor: swatchBg }}
                              className="shrink-0 rounded border border-slate-300 px-1.5 py-0.5 font-bold text-slate-900"
                            >
                              {item.code}
                            </span>
                          </div>
                        );
                      })}
                      <div className="flex items-center justify-between gap-2 rounded border px-2.5 py-1.5">
                        <span className="text-muted-foreground">Ca làm việc thường</span>
                        <span
                          style={{ backgroundColor: '#FFF2CC' }}
                          className="shrink-0 rounded border border-slate-300 px-1.5 py-0.5 font-bold text-slate-900"
                        >
                          HC / G5
                        </span>
                      </div>
                    </div>
                  </div>
                </div>

                {weekData.legend && weekData.legend.notes.length > 0 && (
                  <div className="rounded-md bg-muted/50 p-3 space-y-1 text-muted-foreground">
                    {weekData.legend.notes.map((n, i) => (
                      <div key={i}>{n}</div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
