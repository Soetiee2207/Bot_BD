import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  CalendarRange,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Download,
  FileSpreadsheet,
  History,
  Loader2,
  Lock,
  MoreHorizontal,
  RefreshCw,
  Search,
  Undo2,
  Unlock,
  Upload,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingState } from '@/components/common/LoadingState';
import { TimesheetCellEditor } from '@/components/spreadsheet/TimesheetCellEditor';
import { useRealtimeRefresh } from '@/contexts/RealtimeContext';
import { useAuth } from '@/hooks/use-auth';
import {
  formatShortDateTimeVn,
  getTodayVietnamDate,
} from '@/lib/date-vn';
import { fileToBase64 } from '@/lib/file-utils';
import { adminUserService } from '@/services/admin-user.service';
import { normalizeApiError } from '@/services/api.client';
import { timesheetService } from '@/services/timesheet.service';
import { cn } from '@/lib/utils';
import type { TimesheetPeriodViewResponse } from '@/types/timesheet.types';

const VN_WEEKDAYS = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'] as const;

type MismatchFilter = 'ALL' | 'MISMATCH' | 'UNDER' | 'OVER' | 'MATCH' | 'HAS_LEAVE' | 'MANUAL_ONLY';

function getWeekdayShort(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  return VN_WEEKDAYS[new Date(Date.UTC(y!, m! - 1, d!)).getUTCDay()] ?? '';
}

function getDefaultPeriodYm(todayIso: string): { year: number; month: number } {
  const [y, m, d] = todayIso.split('-').map(Number);
  if ((d ?? 1) >= 21) {
    return m === 12 ? { year: (y ?? 2026) + 1, month: 1 } : { year: y ?? 2026, month: (m ?? 1) + 1 };
  }
  return { year: y ?? 2026, month: m ?? 1 };
}

function fmtNum(v: number): string {
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}

interface UndoEntry {
  employeeId: string;
  employeeName: string;
  workDate: string;
  prevVal: string;
  prevSource: string | null;
}

export function TimesheetsPage() {
  const { user } = useAuth();
  const isSuperAdmin = user?.role === 'SUPER_ADMIN';
  const [searchParams, setSearchParams] = useSearchParams();
  const todayVn = useMemo(() => getTodayVietnamDate(), []);
  const defaultYm = useMemo(() => getDefaultPeriodYm(todayVn), [todayVn]);

  const [departments, setDepartments] = useState<string[]>([]);
  const [selectedDepartment, setSelectedDepartment] = useState<string>(
    isSuperAdmin ? searchParams.get('dept') || 'BD' : user?.department ?? 'BD'
  );
  const [selectedYear, setSelectedYear] = useState<number>(
    Number(searchParams.get('year')) || defaultYm.year
  );
  const [selectedMonth, setSelectedMonth] = useState<number>(
    Number(searchParams.get('month')) || defaultYm.month
  );
  const [fillFutureWorkdays, setFillFutureWorkdays] = useState(false);

  const [searchQuery, setSearchQuery] = useState(searchParams.get('q') || '');
  const [positionFilter, setPositionFilter] = useState('all');
  const [mismatchFilter, setMismatchFilter] = useState<MismatchFilter>('ALL');

  const [data, setData] = useState<TimesheetPeriodViewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [uploading, setUploading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [busyBatch, setBusyBatch] = useState(false);

  // Batch edit mode
  const [batchMode, setBatchMode] = useState(false);
  const [selectedCells, setSelectedCells] = useState<Set<string>>(() => new Set());
  const [batchSymbol, setBatchSymbol] = useState('L');
  const batchAnchorRef = useRef<{ row: number; col: number } | null>(null);

  // Undo & Audit
  const [undoStack, setUndoStack] = useState<UndoEntry[]>([]);
  const [auditOpen, setAuditOpen] = useState(false);
  const [auditLogs, setAuditLogs] = useState<Array<{
    id: string;
    action: string;
    adminName: string;
    targetId: string | null;
    details: Record<string, unknown> | null;
    createdAt: string;
  }>>([]);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const periodKey = `${selectedYear}-${String(selectedMonth).padStart(2, '0')}`;

  useEffect(() => {
    const next = new URLSearchParams();
    if (selectedDepartment) next.set('dept', selectedDepartment);
    next.set('year', String(selectedYear));
    next.set('month', String(selectedMonth));
    if (searchQuery.trim()) next.set('q', searchQuery.trim());
    setSearchParams(next, { replace: true });
  }, [selectedDepartment, selectedYear, selectedMonth, searchQuery, setSearchParams]);

  useEffect(() => {
    if (!isSuperAdmin) return;
    void adminUserService
      .listDepartments()
      .catch(() => [] as string[])
      .then((depts) => setDepartments(Array.from(new Set(['BD', ...depts])).sort((a, b) => a.localeCompare(b, 'vi'))));
  }, [isSuperAdmin]);

  const fetchSeqRef = useRef(0);

  const fetchTimesheet = useCallback(async (silent = false) => {
    const seq = ++fetchSeqRef.current;
    if (!silent) {
      setLoading(true);
      setErrorMessage(null);
    }
    try {
      const res = await timesheetService.getView({
        department: selectedDepartment || undefined,
        year: selectedYear,
        month: selectedMonth,
        fillFutureWorkdays,
      });
      if (seq !== fetchSeqRef.current) return;
      setData(res);
    } catch (err) {
      if (seq !== fetchSeqRef.current) return;
      if (!silent) {
        setErrorMessage(normalizeApiError(err).message);
        setData(null);
      }
    } finally {
      if (!silent && seq === fetchSeqRef.current) setLoading(false);
    }
  }, [selectedDepartment, selectedYear, selectedMonth, fillFutureWorkdays]);

  useEffect(() => {
    void fetchTimesheet();
  }, [fetchTimesheet]);

  useRealtimeRefresh(
    ['timesheets', 'work_schedules', 'leave_requests', 'overtime', 'shift_rules', 'employees'],
    () => fetchTimesheet(true),
    { paused: batchMode || auditOpen },
  );

  useEffect(() => {
    setSelectedCells(new Set());
    batchAnchorRef.current = null;
  }, [selectedYear, selectedMonth, selectedDepartment, batchMode]);

  const isLocked = Boolean(data?.lock?.isLocked);
  const canEdit = !isLocked;

  const positions = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const row of data?.rows ?? []) {
      const label = (row.teamName || row.position || '').trim();
      if (!label) continue;
      if (!seen.has(label.toLowerCase())) {
        seen.add(label.toLowerCase());
        list.push(label);
      }
    }
    return list;
  }, [data]);

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return (data?.rows ?? []).filter((row) => {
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
        row.position.toLowerCase().includes(q)
      );
    });
  }, [data, searchQuery, positionFilter, mismatchFilter]);

  const handleSaveCell = useCallback(
    async (
      employeeId: string,
      employeeName: string,
      workDate: string,
      payload: { symbol: string; sourceCode?: string | null; note?: string | null; resetToSchedule?: boolean },
      skipUndo = false
    ) => {
      if (!data) return;
      const prevRow = data.rows.find((r) => r.employeeId === employeeId);
      const prevCell = prevRow?.cells.find((c) => c.date === workDate);
      const snapshot = data;

      // 0ms Optimistic UI update for fast keyboard entry
      if (!payload.resetToSchedule && payload.symbol.trim()) {
        const sym = payload.symbol.trim().toUpperCase();
        let wv = 0;
        let lv = 0;
        let hv = 0;
        if (sym === '+' || sym.startsWith('+') || sym.startsWith('-')) wv = 1;
        else if (sym === '1/2') wv = 0.5;
        else if (sym === 'P') lv = 1;
        else if (sym === '1/2P') { wv = 0.5; lv = 0.5; }
        else if (sym === 'L') hv = 1;
        else if (sym === '1/2L') { wv = 0.5; hv = 0.5; }

        setData((curr) => {
          if (!curr) return curr;
          return {
            ...curr,
            rows: curr.rows.map((r) => {
              if (r.employeeId !== employeeId) return r;
              const nextCells = r.cells.map((c) =>
                c.date === workDate
                  ? {
                      ...c,
                      value: sym,
                      sourceCode: payload.sourceCode ?? c.sourceCode,
                      workValue: wv,
                      leaveValue: lv,
                      holidayValue: hv,
                      isManualOverride: true,
                      overrideNote: payload.note ?? null,
                    }
                  : c
              );
              let worked = 0;
              let paidLeave = 0;
              let holiday = 0;
              for (const c of nextCells) {
                worked += c.workValue;
                paidLeave += c.leaveValue;
                holiday += c.holidayValue;
              }
              const actual = Math.round((worked + paidLeave + holiday) * 100) / 100;
              const variance = Math.round((actual - r.summary.standardWorkDays) * 100) / 100;
              return {
                ...r,
                hasManualOverride: true,
                cells: nextCells,
                summary: {
                  ...r.summary,
                  workedDays: worked,
                  paidLeaveDays: paidLeave,
                  holidayDays: holiday,
                  actualWorkDays: actual,
                  variance,
                  mismatchStatus: variance < 0 ? 'UNDER' : variance > 0 ? 'OVER' : 'MATCH',
                },
              };
            }),
          };
        });
      }

      if (!skipUndo && prevCell) {
        setUndoStack((s) => [
          {
            employeeId,
            employeeName,
            workDate,
            prevVal: prevCell.value,
            prevSource: prevCell.sourceCode,
          },
          ...s.slice(0, 19),
        ]);
      }

      try {
        if (payload.resetToSchedule) {
          await timesheetService.clearCellOverride({
            department: data.department,
            employeeId,
            workDate,
          });
          await fetchTimesheet();
        } else {
          await timesheetService.setCellOverride({
            department: data.department,
            employeeId,
            workDate,
            overrideValue: payload.symbol,
            sourceCode: payload.sourceCode ?? null,
            note: payload.note ?? null,
          });
        }
      } catch (err) {
        setData(snapshot);
        toast.error(normalizeApiError(err).message);
      }
    },
    [data, fetchTimesheet]
  );

  const handleUndo = useCallback(async () => {
    const top = undoStack[0];
    if (!top || !canEdit) return;
    setUndoStack((s) => s.slice(1));
    await handleSaveCell(
      top.employeeId,
      top.employeeName,
      top.workDate,
      { symbol: top.prevVal || '+', sourceCode: top.prevSource },
      true
    );
    toast.info(`Đã hoàn tác: ${top.employeeName} (${top.workDate.slice(8)}/${top.workDate.slice(5, 7)})`);
  }, [undoStack, canEdit, handleSaveCell]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        void handleUndo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handleUndo]);

  const navigateCell = useCallback(
    (rowIdx: number, colIdx: number, dr: number, dc: number) => {
      const daysLen = data?.period.days.length ?? 0;
      const nr = rowIdx + dr;
      const nc = colIdx + dc;
      if (nr < 0 || nr >= filteredRows.length || nc < 0 || nc >= daysLen) return;
      const el = document.querySelector<HTMLButtonElement>(`button[data-ts-coord="${nr}-${nc}"]`);
      el?.focus();
    },
    [data?.period.days.length, filteredRows.length]
  );

  const toggleBatchCell = (employeeId: string, workDate: string, rowIdx: number, colIdx: number, shiftKey: boolean) => {
    setSelectedCells((prev) => {
      const next = new Set(prev);
      if (shiftKey && batchAnchorRef.current && data) {
        const r1 = Math.min(batchAnchorRef.current.row, rowIdx);
        const r2 = Math.max(batchAnchorRef.current.row, rowIdx);
        const c1 = Math.min(batchAnchorRef.current.col, colIdx);
        const c2 = Math.max(batchAnchorRef.current.col, colIdx);
        for (let r = r1; r <= r2; r += 1) {
          const empId = filteredRows[r]?.employeeId;
          if (!empId) continue;
          for (let c = c1; c <= c2; c += 1) {
            const d = data.period.days[c]?.date;
            if (d) next.add(`${empId}|${d}`);
          }
        }
        return next;
      }
      const key = `${employeeId}|${workDate}`;
      if (next.has(key)) next.delete(key);
      else next.add(key);
      batchAnchorRef.current = { row: rowIdx, col: colIdx };
      return next;
    });
  };

  const handleApplyBatch = async (resetToSchedule = false) => {
    if (!data || selectedCells.size === 0) return;
    const items = Array.from(selectedCells).map((k) => {
      const [employeeId, workDate] = k.split('|');
      return { employeeId: employeeId!, workDate: workDate! };
    });
    setBusyBatch(true);
    try {
      const [symbol, src] = batchSymbol.split('|');
      const res = await timesheetService.batchCells({
        department: data.department,
        items,
        overrideValue: resetToSchedule ? undefined : symbol,
        sourceCode: resetToSchedule ? null : (src || null),
        resetToSchedule,
      });
      toast.success(
        resetToSchedule
          ? `Đã khôi phục ${res.updatedCount} ô theo Lịch ca.`
          : `Đã gán "${symbol}" cho ${res.updatedCount} ô.`
      );
      setSelectedCells(new Set());
      await fetchTimesheet();
    } catch (err) {
      toast.error(normalizeApiError(err).message);
    } finally {
      setBusyBatch(false);
    }
  };

  const handleToggleLock = async () => {
    if (!data) return;
    const nextLocked = !isLocked;
    try {
      await timesheetService.setLock({
        department: data.department,
        periodKey,
        isLocked: nextLocked,
      });
      toast.success(nextLocked ? `Đã chốt sổ kỳ ${periodKey}.` : `Đã mở khóa kỳ ${periodKey}.`);
      await fetchTimesheet();
    } catch (err) {
      toast.error(normalizeApiError(err).message);
    }
  };

  const handleOpenAudit = async () => {
    setAuditOpen(true);
    try {
      const logs = await timesheetService.listAuditLogs({ department: selectedDepartment, limit: 100 });
      setAuditLogs(logs);
    } catch (err) {
      toast.error(normalizeApiError(err).message);
    }
  };

  const handleShiftMonth = (delta: number) => {
    const total = selectedYear * 12 + (selectedMonth - 1) + delta;
    setSelectedYear(Math.floor(total / 12));
    setSelectedMonth((((total % 12) + 12) % 12) + 1);
  };

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setUploading(true);
    try {
      const contentBase64 = await fileToBase64(file);
      await timesheetService.uploadTemplate({
        department: selectedDepartment || 'BD',
        fileName: file.name,
        contentBase64,
      });
      toast.success('Đã tải mẫu bảng chấm công.');
      await fetchTimesheet();
    } catch (err) {
      toast.error(normalizeApiError(err).message);
    } finally {
      setUploading(false);
    }
  };

  const handleSync = async () => {
    setSyncing(true);
    try {
      await timesheetService.syncPeriod({ department: selectedDepartment || 'BD', periodKey, fillFutureWorkdays });
      toast.success(`Đã đồng bộ bảng chấm công kỳ ${periodKey}.`);
      await fetchTimesheet();
    } catch (err) {
      toast.error(normalizeApiError(err).message);
    } finally {
      setSyncing(false);
    }
  };

  const handleExport = async () => {
    setExporting(true);
    try {
      await timesheetService.downloadExcel({ department: selectedDepartment || 'BD', periodKey, fillFutureWorkdays });
    } catch (err) {
      toast.error(normalizeApiError(err).message);
    } finally {
      setExporting(false);
    }
  };

  const summary = data?.companySummary;

  return (
    <div className="flex h-[calc(100vh-5.5rem)] flex-col overflow-hidden rounded-lg border bg-white shadow-xs">
      <input ref={fileInputRef} type="file" accept=".xlsx" className="hidden" onChange={(e) => void handleFileChange(e)} />

      {/* Compact Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-white px-3 py-2 shrink-0">
        <div className="flex flex-wrap items-center gap-1.5">
          {isSuperAdmin && departments.length > 1 ? (
            <Select value={selectedDepartment} onValueChange={setSelectedDepartment}>
              <SelectTrigger className="h-8 w-28 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>
                {departments.map((d) => <SelectItem key={d} value={d}>Phòng {d}</SelectItem>)}
              </SelectContent>
            </Select>
          ) : (
            <Badge variant="secondary" className="h-8 px-2.5 text-xs">BP. {selectedDepartment}</Badge>
          )}

          <div className="flex items-center rounded-md border bg-white">
            <button type="button" onClick={() => handleShiftMonth(-1)} className="flex h-8 w-7 items-center justify-center border-r hover:bg-slate-50 cursor-pointer">
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <span className="px-2.5 text-xs font-bold tabular-nums">
              T{String(selectedMonth).padStart(2, '0')}/{selectedYear}
            </span>
            <button type="button" onClick={() => handleShiftMonth(1)} className="flex h-8 w-7 items-center justify-center border-l hover:bg-slate-50 cursor-pointer">
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>

          {data?.period && (
            <Badge variant="outline" className="h-8 px-2 text-[11px] tabular-nums">
              {data.period.headerRangeLabel} · Chuẩn {data.period.standardWorkDays}
            </Badge>
          )}

          {isLocked && (
            <Badge variant="outline" className="h-8 gap-1 border-rose-300 bg-rose-50 px-2 text-xs text-rose-800">
              <Lock className="h-3 w-3" /> Đã chốt sổ
            </Badge>
          )}

          <div className="relative">
            <Search className="pointer-events-none absolute left-2 top-2 h-3.5 w-3.5 text-slate-400" />
            <Input value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} placeholder="Tìm tên, mã NV..." className="h-8 w-36 pl-7 text-xs" />
          </div>

          <Select value={positionFilter} onValueChange={setPositionFilter}>
            <SelectTrigger className="h-8 w-32 text-xs"><SelectValue placeholder="Chức vụ" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Mọi chức vụ</SelectItem>
              {positions.map((p) => <SelectItem key={p} value={p}>{p}</SelectItem>)}
            </SelectContent>
          </Select>

          <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 cursor-pointer">
            <input type="checkbox" checked={fillFutureWorkdays} onChange={(e) => setFillFutureWorkdays(e.target.checked)} className="rounded" />
            Điền đủ (+)
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-1">
          {undoStack.length > 0 && canEdit && (
            <Button variant="outline" size="sm" className="h-8 px-2 text-xs" onClick={() => void handleUndo()}>
              <Undo2 className="h-3.5 w-3.5" /> ({undoStack.length})
            </Button>
          )}
          {canEdit && (
            <Button
              variant={batchMode ? 'default' : 'outline'}
              size="sm"
              className={cn('h-8 px-2 text-xs', batchMode && 'bg-indigo-600 text-white hover:bg-indigo-700')}
              onClick={() => setBatchMode((b) => !b)}
            >
              <CheckSquare className="h-3.5 w-3.5" /> {batchMode ? 'Thoát loạt' : 'Sửa loạt'}
            </Button>
          )}
          <Button variant="outline" size="sm" className="h-8 px-2 text-xs" onClick={() => void handleToggleLock()}>
            {isLocked ? <Unlock className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
            {isLocked ? 'Mở khóa' : 'Chốt sổ'}
          </Button>
          <Button variant="ghost" size="sm" className="h-8 px-2" onClick={() => void handleOpenAudit()}>
            <History className="h-3.5 w-3.5" />
          </Button>
          <Button variant="outline" size="sm" className="h-8 px-2 text-xs" disabled={uploading} onClick={() => fileInputRef.current?.click()}>
            <Upload className="h-3.5 w-3.5" /> Mẫu
          </Button>
          <Button variant="outline" size="sm" className="h-8 px-2 text-xs" disabled={syncing} onClick={() => void handleSync()}>
            <RefreshCw className={cn('h-3.5 w-3.5', syncing && 'animate-spin')} /> Đồng bộ
          </Button>
          <Button size="sm" className="h-8 px-2.5 text-xs" disabled={exporting} onClick={() => void handleExport()}>
            {exporting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />} Xuất Excel
          </Button>
        </div>
      </div>

      {/* KPI Strip (1-Click Filters like HRM_System) */}
      {summary && data && (
        <div className="grid grid-cols-3 gap-1.5 border-b bg-slate-50/70 px-3 py-1.5 sm:grid-cols-6 shrink-0">
          <button type="button" onClick={() => setMismatchFilter('ALL')} className={cn('rounded border px-2.5 py-1 text-left cursor-pointer bg-white', mismatchFilter === 'ALL' && 'ring-2 ring-pink-500 border-pink-300')}>
            <div className="text-[10px] text-slate-500">Tổng NV</div>
            <div className="text-sm font-bold tabular-nums">{summary.totalEmployees}</div>
          </button>
          <button type="button" onClick={() => setMismatchFilter('MATCH')} className={cn('rounded border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-left text-emerald-950 cursor-pointer', mismatchFilter === 'MATCH' && 'ring-2 ring-emerald-600')}>
            <div className="text-[10px]">Đủ công</div>
            <div className="text-sm font-bold tabular-nums">{summary.matchCount}</div>
          </button>
          <button type="button" onClick={() => setMismatchFilter(mismatchFilter === 'MISMATCH' ? 'ALL' : 'MISMATCH')} className={cn('rounded border px-2.5 py-1 text-left cursor-pointer', summary.mismatchCount > 0 ? 'border-red-300 bg-red-50 text-red-950' : 'bg-white', mismatchFilter === 'MISMATCH' && 'ring-2 ring-red-500')}>
            <div className="flex items-center gap-1 text-[10px] font-semibold"><AlertTriangle className="h-3 w-3 text-red-600" /> Lệch công</div>
            <div className="text-sm font-bold tabular-nums">{summary.mismatchCount} <span className="text-[10px] font-normal">({summary.underCount}↓ / {summary.overCount}↑)</span></div>
          </button>
          <button type="button" onClick={() => setMismatchFilter('HAS_LEAVE')} className={cn('rounded border border-orange-200 bg-orange-50 px-2.5 py-1 text-left text-orange-950 cursor-pointer', mismatchFilter === 'HAS_LEAVE' && 'ring-2 ring-orange-500')}>
            <div className="text-[10px]">Phép đã nghỉ</div>
            <div className="text-sm font-bold tabular-nums">{fmtNum(summary.totalPaidLeaveDays)}</div>
          </button>
          <button type="button" onClick={() => setMismatchFilter('MANUAL_ONLY')} className={cn('rounded border border-violet-200 bg-violet-50 px-2.5 py-1 text-left text-violet-950 cursor-pointer', mismatchFilter === 'MANUAL_ONLY' && 'ring-2 ring-violet-500')}>
            <div className="text-[10px]">Có chỉnh tay</div>
            <div className="text-sm font-bold tabular-nums">{data.rows.filter((r) => r.hasManualOverride).length}</div>
          </button>
          <div className="rounded border border-sky-200 bg-sky-50 px-2.5 py-1 text-sky-950">
            <div className="text-[10px]">Tổng giờ OT</div>
            <div className="text-sm font-bold tabular-nums">{summary.totalOvertimeHours.toFixed(1)}h</div>
          </div>
        </div>
      )}

      {/* Batch Toolbar */}
      {batchMode && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs shrink-0">
          <span className="font-semibold text-indigo-900">Đã chọn {selectedCells.size} ô (Shift+Click quét vùng)</span>
          <div className="flex items-center gap-1.5">
            <select value={batchSymbol} onChange={(e) => setBatchSymbol(e.target.value)} className="h-7 rounded border border-indigo-300 bg-white px-2 text-xs">
              <option value="+|+">+ (Đi làm đủ)</option>
              <option value="1/2|1/2">1/2 (Nửa công)</option>
              <option value="L|NL">L (Nghỉ lễ)</option>
              <option value="1/2L|1/2L">1/2L (Nửa lễ)</option>
              <option value="P|NP">P (Phép năm)</option>
              <option value="1/2P|1/2P">1/2P (Nửa phép)</option>
              <option value="O|NT">O (Nghỉ tuần)</option>
              <option value="O|NKL">O (Không lương)</option>
              <option value="BL|NBL">BL (Bù lễ)</option>
              <option value="BT|NBT">BT (Bù tuần)</option>
            </select>
            <Button size="sm" className="h-7 bg-indigo-600 text-xs hover:bg-indigo-700" disabled={selectedCells.size === 0 || busyBatch} onClick={() => void handleApplyBatch(false)}>
              Áp dụng
            </Button>
            <Button variant="outline" size="sm" className="h-7 text-xs" disabled={selectedCells.size === 0 || busyBatch} onClick={() => void handleApplyBatch(true)}>
              Khôi phục lịch
            </Button>
            <Button variant="ghost" size="sm" className="h-7 px-1" onClick={() => setSelectedCells(new Set())}>
              <X className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      )}

      {/* Main Dense Grid */}
      <div className="flex-1 overflow-auto">
        {loading ? (
          <div className="p-6"><LoadingState rows={10} /></div>
        ) : errorMessage ? (
          <div className="p-6"><ErrorState title="Lỗi tải Bảng chấm công" message={errorMessage} onRetry={() => void fetchTimesheet()} /></div>
        ) : !data || data.rows.length === 0 ? (
          <div className="p-6"><EmptyState icon={<FileSpreadsheet className="h-5 w-5" />} title="Chưa có dữ liệu chấm công" description="Hãy kiểm tra lại bộ lọc hoặc tải mẫu bảng chấm công." /></div>
        ) : (
          <table className="w-full border-collapse text-[11px]">
            <thead className="sticky top-0 z-20 bg-pink-50 text-[10px] font-bold uppercase text-rose-950 shadow-[0_1px_0_#f9a8d4]">
              <tr>
                <th className="sticky left-0 z-30 w-8 border-r border-b border-pink-200 bg-pink-50 px-1 py-1.5 text-center">TT</th>
                <th className="sticky left-8 z-30 min-w-[165px] border-r border-b border-pink-200 bg-pink-50 px-2 py-1.5 text-left">Họ và tên</th>
                <th className="min-w-[82px] border-r border-b border-pink-200 px-1.5 py-1.5 text-center whitespace-nowrap">Mã NV</th>
                {data.period.days.map((d) => (
                  <th
                    key={d.date}
                    className={cn(
                      'min-w-[36px] border-r border-b border-slate-200 px-0.5 py-1 text-center tabular-nums',
                      d.isSunday && 'bg-rose-100/80 text-rose-900'
                    )}
                  >
                    <div>{d.day}</div>
                    <div className="text-[9px] font-normal">{getWeekdayShort(d.date)}</div>
                  </th>
                ))}
                <th className="w-10 border-r border-b border-slate-200 bg-slate-100 px-1 py-1 text-center">Chuẩn</th>
                <th className="w-10 border-r border-b border-slate-200 bg-emerald-100 px-1 py-1 text-center">Làm</th>
                <th className="w-9 border-r border-b border-slate-200 bg-green-100 px-1 py-1 text-center">P</th>
                <th className="w-9 border-r border-b border-slate-200 bg-sky-100 px-1 py-1 text-center">L</th>
                <th className="w-11 border-r border-b border-slate-200 bg-indigo-100 px-1 py-1 text-center">Tổng</th>
                <th className="w-11 border-r border-b border-slate-200 bg-amber-100 px-1 py-1 text-center">OT</th>
                <th className="w-8 border-b border-slate-200 px-1 py-1 text-center">...</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {filteredRows.map((row, rowIdx) => {
                const isMismatch = row.summary.mismatchStatus !== 'MATCH';
                return (
                  <tr key={`${row.employeeCode}-${rowIdx}`} className={cn(isMismatch ? 'bg-red-50/40' : 'hover:bg-slate-50/70')}>
                    <td className="sticky left-0 z-10 border-r border-slate-200 bg-white px-1 text-center text-[10px] text-slate-500 tabular-nums">
                      {rowIdx + 1}
                    </td>
                    <td className={cn('sticky left-8 z-10 border-r border-slate-200 px-2 py-0.5 font-medium whitespace-nowrap', isMismatch ? 'bg-red-50 text-red-950' : 'bg-white text-slate-900')}>
                      <div className="leading-tight">{row.fullName}</div>
                      <div className="text-[9px] font-normal text-slate-500">{row.position}</div>
                    </td>
                    <td className="border-r border-slate-200 px-1.5 text-center font-mono text-[10px] text-slate-500 tabular-nums whitespace-nowrap">
                      {row.employeeCode}
                    </td>
                    {row.cells.map((cell, colIdx) => {
                      const dMeta = data.period.days[colIdx]!;
                      const key = row.employeeId ? `${row.employeeId}|${cell.date}` : '';
                      return (
                        <td key={cell.date} className="border-r border-slate-200 p-0">
                          <TimesheetCellEditor
                            cell={cell}
                            isSunday={dMeta.isSunday}
                            isMismatchRow={isMismatch}
                            canEdit={canEdit && Boolean(row.employeeId)}
                            batchMode={batchMode}
                            isSelected={Boolean(key && selectedCells.has(key))}
                            rowIndex={rowIdx}
                            colIndex={colIdx}
                            onNavigate={(dr, dc) => navigateCell(rowIdx, colIdx, dr, dc)}
                            onBatchToggle={(shiftKey) => row.employeeId && toggleBatchCell(row.employeeId, cell.date, rowIdx, colIdx, shiftKey)}
                            onSave={(payload) => row.employeeId && void handleSaveCell(row.employeeId, row.fullName, cell.date, payload)}
                          />
                        </td>
                      );
                    })}
                    <td className="border-r border-slate-200 bg-slate-50 px-1 text-center tabular-nums">{row.summary.standardWorkDays}</td>
                    <td className="border-r border-slate-200 px-1 text-center font-semibold tabular-nums">{fmtNum(row.summary.workedDays)}</td>
                    <td className="border-r border-slate-200 px-1 text-center text-green-800 font-semibold tabular-nums">{row.summary.paidLeaveDays || ''}</td>
                    <td className="border-r border-slate-200 px-1 text-center text-sky-800 font-semibold tabular-nums">{row.summary.holidayDays || ''}</td>
                    <td className={cn('border-r border-slate-200 px-1 text-center font-bold tabular-nums', isMismatch ? 'bg-red-100 text-red-900' : 'bg-emerald-50 text-emerald-900')}>
                      {fmtNum(row.summary.actualWorkDays)}
                    </td>
                    <td className="border-r border-slate-200 px-1 text-center text-amber-800 tabular-nums">{row.summary.overtimeHours > 0 ? `${row.summary.overtimeHours}h` : ''}</td>
                    <td className="px-0.5 text-center">
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <button type="button" className="inline-flex h-6 w-6 items-center justify-center rounded hover:bg-slate-200 cursor-pointer">
                            <MoreHorizontal className="h-3.5 w-3.5 text-slate-500" />
                          </button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-48 text-xs">
                          <DropdownMenuItem asChild>
                            <Link to={`/work-schedules?dept=${encodeURIComponent(data.department)}&q=${encodeURIComponent(row.employeeCode)}`}>
                              <FileSpreadsheet className="h-3.5 w-3.5 mr-2" /> Xem Lịch tuần
                            </Link>
                          </DropdownMenuItem>
                          <DropdownMenuItem asChild>
                            <Link to={`/leave-ledger?dept=${encodeURIComponent(data.department)}&q=${encodeURIComponent(row.employeeCode)}`}>
                              <CalendarRange className="h-3.5 w-3.5 mr-2" /> Xem Bảng phép năm
                            </Link>
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Footer */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t bg-slate-50 px-3 py-1 text-[10px] text-slate-600 shrink-0">
        <div className="flex flex-wrap items-center gap-3">
          <span><strong>Phím tắt:</strong> + (đi làm) · O (nghỉ tuần) · P (phép) · L (lễ) · Mũi tên/Tab · Del (khôi phục lịch) · Ctrl+Z</span>
          <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-violet-600" /> Chỉnh tay</span>
        </div>
        <span>Đồng bộ gần nhất: {formatShortDateTimeVn(data?.lastSyncedAt ?? null, 'Chưa đồng bộ')}</span>
      </div>

      {/* Audit Drawer */}
      <Sheet open={auditOpen} onOpenChange={setAuditOpen}>
        <SheetContent side="right" className="w-[420px] sm:max-w-[420px] p-5 overflow-y-auto">
          <SheetHeader>
            <SheetTitle>Lịch sử chỉnh sửa Chấm công</SheetTitle>
            <SheetDescription>Phòng {selectedDepartment}</SheetDescription>
          </SheetHeader>
          <div className="mt-4 space-y-2 text-xs">
            {auditLogs.length === 0 ? (
              <div className="py-8 text-center text-slate-500">Chưa có thao tác nào.</div>
            ) : (
              auditLogs.map((l) => (
                <div key={l.id} className="rounded-md border p-2.5 space-y-0.5">
                  <div className="flex items-center justify-between font-medium">
                    <span>{l.adminName}</span>
                    <span className="text-[10px] text-slate-400">{formatShortDateTimeVn(l.createdAt)}</span>
                  </div>
                  <div className="font-mono text-[10px] text-emerald-700">{l.action}</div>
                  {l.details && <div className="text-[11px] text-slate-600 break-words">{JSON.stringify(l.details)}</div>}
                </div>
              ))
            )}
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
