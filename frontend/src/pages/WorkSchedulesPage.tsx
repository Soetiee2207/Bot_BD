import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  CalendarDays,
  CalendarRange,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  FileSpreadsheet,
  History,
  Loader2,
  Lock,
  MoreHorizontal,
  RefreshCw,
  Search,
  Trash2,
  Undo2,
  Unlock,
  Upload,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { DateInputVn } from '@/components/ui/date-input-vn';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingState } from '@/components/common/LoadingState';
import { KitchenSummaryView } from '@/components/spreadsheet/KitchenSummaryView';
import { ShiftCellEditor } from '@/components/spreadsheet/ShiftCellEditor';
import { useRealtimeRefresh } from '@/contexts/RealtimeContext';
import { useAuth } from '@/hooks/use-auth';
import {
  addDaysIso,
  formatDdMm,
  formatDdMmYyyy,
  formatShortDateTimeVn,
  getTodayVietnamDate,
} from '@/lib/date-vn';
import { fileToBase64 } from '@/lib/file-utils';
import {
  BD_LEAVE_SHIFT_CODES,
  BD_WORK_SHIFT_CODES,
} from '@/lib/grid-colors';
import { evaluateShift } from '@/lib/shift-formula';
import { adminUserService } from '@/services/admin-user.service';
import { normalizeApiError } from '@/services/api.client';
import { shiftRuleService } from '@/services/shift-rule.service';
import { workScheduleService } from '@/services/work-schedule.service';
import { cn } from '@/lib/utils';
import type { DepartmentShiftRule } from '@/types/shift-rule.types';
import type { WorkScheduleWeekResponse } from '@/types/work-schedule.types';

const WEEKDAY_HEADERS = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'] as const;

interface UndoItem {
  employeeId: string;
  employeeName: string;
  workDate: string;
  prevShiftCode: string;
  prevNote: string | null;
}

export function WorkSchedulesPage() {
  const { user } = useAuth();
  const isSuperAdmin = user?.role === 'SUPER_ADMIN';
  const [searchParams, setSearchParams] = useSearchParams();
  const todayVn = useMemo(() => getTodayVietnamDate(), []);

  const [departments, setDepartments] = useState<string[]>([]);
  const [selectedDepartment, setSelectedDepartment] = useState<string>(
    isSuperAdmin ? searchParams.get('dept') || 'BD' : user?.department ?? 'BD'
  );
  const [selectedDate, setSelectedDate] = useState<string>(
    searchParams.get('date') || todayVn
  );
  const [viewMode, setViewMode] = useState<'actual' | 'template'>('actual');
  const [displayMode, setDisplayMode] = useState<'grid' | 'kitchen'>('grid');
  const [shiftRules, setShiftRules] = useState<DepartmentShiftRule[]>([]);
  const [extraLunchPerDay, setExtraLunchPerDay] = useState(0);
  const [extraDinnerPerDay, setExtraDinnerPerDay] = useState(0);
  const [positionFilter, setPositionFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState(searchParams.get('q') || '');

  const [weekData, setWeekData] = useState<WorkScheduleWeekResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [uploading, setUploading] = useState(false);
  const [importingWeek, setImportingWeek] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [busyAction, setBusyAction] = useState(false);

  // Batch edit mode
  const [batchMode, setBatchMode] = useState(false);
  const [selectedCells, setSelectedCells] = useState<Set<string>>(() => new Set());
  const [batchCode, setBatchCode] = useState('L');
  const [batchNote, setBatchNote] = useState('');
  const batchAnchorRef = useRef<{ row: number; col: number } | null>(null);

  // Audit drawer
  const [auditOpen, setAuditOpen] = useState(false);
  const [auditLogs, setAuditLogs] = useState<Array<{
    id: string;
    action: string;
    adminName: string;
    targetId: string | null;
    details: Record<string, unknown> | null;
    createdAt: string;
  }>>([]);

  // Clipboard & Undo (Ctrl+C / Ctrl+V / Ctrl+Z)
  const clipboardRef = useRef<{ shiftCode: string; cellNote: string | null } | null>(null);
  const [undoStack, setUndoStack] = useState<UndoItem[]>([]);
  const activeCoordRef = useRef<{ row: number; col: number } | null>(null);

  const templateFileRef = useRef<HTMLInputElement | null>(null);
  const weekImportFileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const next = new URLSearchParams();
    if (selectedDepartment) next.set('dept', selectedDepartment);
    if (selectedDate !== todayVn) next.set('date', selectedDate);
    if (searchQuery.trim()) next.set('q', searchQuery.trim());
    setSearchParams(next, { replace: true });
  }, [selectedDepartment, selectedDate, searchQuery, todayVn, setSearchParams]);

  useEffect(() => {
    if (!isSuperAdmin) {
      setSelectedDepartment(user?.department ?? 'BD');
      return;
    }
    let cancelled = false;
    void Promise.all([
      adminUserService.listDepartments().catch(() => [] as string[]),
      workScheduleService.listTemplates().catch(() => []),
    ]).then(([depts, templates]) => {
      if (cancelled) return;
      const merged = Array.from(
        new Set(['BD', ...depts, ...templates.map((t) => t.department)])
      ).sort((a, b) => a.localeCompare(b, 'vi'));
      setDepartments(merged);
    });
    return () => {
      cancelled = true;
    };
  }, [isSuperAdmin, user?.department]);

  const fetchSeqRef = useRef(0);

  const fetchWeekSchedule = useCallback(async (silent = false) => {
    const seq = ++fetchSeqRef.current;
    if (!silent) {
      setLoading(true);
      setErrorMessage(null);
    }
    try {
      const [res, rulesBundle] = await Promise.all([
        workScheduleService.getWeek({
          department: selectedDepartment || undefined,
          date: selectedDate,
        }),
        shiftRuleService.getBundle(selectedDepartment || 'BD').catch(() => null),
      ]);
      if (seq !== fetchSeqRef.current) return;
      setWeekData(res);
      if (rulesBundle) {
        setShiftRules(rulesBundle.rules);
        setExtraLunchPerDay(rulesBundle.config.extraLunchPerDay);
        setExtraDinnerPerDay(rulesBundle.config.extraDinnerPerDay);
      } else if (res.mealConfig) {
        setExtraLunchPerDay(res.mealConfig.extraLunchPerDay);
        setExtraDinnerPerDay(res.mealConfig.extraDinnerPerDay);
      }
    } catch (error) {
      if (seq !== fetchSeqRef.current) return;
      if (!silent) {
        setErrorMessage(normalizeApiError(error).message);
        setWeekData(null);
      }
    } finally {
      if (!silent && seq === fetchSeqRef.current) setLoading(false);
    }
  }, [selectedDepartment, selectedDate]);

  useEffect(() => {
    void fetchWeekSchedule();
  }, [fetchWeekSchedule]);

  useRealtimeRefresh(
    ['work_schedules', 'leave_requests', 'overtime', 'shift_rules', 'employees'],
    () => fetchWeekSchedule(true),
    { paused: batchMode || auditOpen },
  );

  useEffect(() => {
    setSelectedCells(new Set());
    batchAnchorRef.current = null;
  }, [selectedDate, selectedDepartment, batchMode]);

  const isLocked = Boolean(weekData?.weekLock?.isLocked);
  const canEdit = viewMode === 'actual' && !isLocked;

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

  // Daily summary stats (Đi làm / Nghỉ / Lễ / Bữa trưa / Bữa tối) computed live via SSOT shift-formula
  const dailyTotals = useMemo(() => {
    const working = [0, 0, 0, 0, 0, 0, 0];
    const off = [0, 0, 0, 0, 0, 0, 0];
    const holiday = [0, 0, 0, 0, 0, 0, 0];
    const lunch = [0, 0, 0, 0, 0, 0, 0];
    const dinner = [0, 0, 0, 0, 0, 0, 0];
    let sumNb = 0;
    let sumNp = 0;
    const dept = weekData?.department || selectedDepartment || 'BD';
    for (const r of filteredRows) {
      sumNb += r.totalNb;
      sumNp += r.totalNp;
      for (let i = 0; i < 7; i += 1) {
        const cell = r.cells[i];
        const val = (viewMode === 'template' ? cell?.defaultValue : cell?.effectiveValue) ?? '';
        if (!val.trim()) continue;
        const manualMealOverride =
          viewMode === 'actual' &&
          cell?.isManualMealOverride &&
          cell.hasLunch !== undefined &&
          cell.hasDinner !== undefined
            ? { hasLunch: Boolean(cell.hasLunch), hasDinner: Boolean(cell.hasDinner) }
            : null;
        const ev = evaluateShift({
          department: dept,
          rawShiftCode: val,
          rules: shiftRules,
          includeInLunch: r.includeInLunch !== false,
          includeInDinner: r.includeInDinner !== false,
          manualMealOverride,
        });
        if (ev.category === 'HOLIDAY') holiday[i] += 1;
        if (ev.isWorking) working[i] += 1;
        else if (ev.matchedTier !== 'EMPTY') off[i] += 1;
        if (ev.hasLunch) lunch[i] += 1;
        if (ev.hasDinner) dinner[i] += 1;
      }
    }
    const lunchTotal = lunch.map((v) => v + (positionFilter === 'all' && !searchQuery.trim() ? extraLunchPerDay : 0));
    const dinnerTotal = dinner.map((v) => v + (positionFilter === 'all' && !searchQuery.trim() ? extraDinnerPerDay : 0));
    return { working, off, holiday, lunch, lunchTotal, dinner, dinnerTotal, sumNb, sumNp };
  }, [filteredRows, viewMode, weekData?.department, selectedDepartment, shiftRules, extraLunchPerDay, extraDinnerPerDay, positionFilter, searchQuery]);

  const positionOptions = useMemo(() => {
    const rows = weekData?.rows ?? [];
    const counts = new Map<string, number>();
    for (const r of rows) {
      const pos = r.position.trim();
      if (!pos) continue;
      counts.set(pos, (counts.get(pos) ?? 0) + 1);
    }
    return Array.from(counts.entries()).map(([name, count]) => ({ name, count }));
  }, [weekData?.rows]);

  const handleSaveCell = useCallback(
    async (
      employeeId: string,
      employeeName: string,
      workDate: string,
      payload: {
        shiftCode: string;
        cellNote?: string | null;
        hasLunch?: boolean | null;
        hasDinner?: boolean | null;
        isManualMealOverride?: boolean;
        resetToTemplate?: boolean;
      },
      skipUndo = false
    ) => {
      if (!weekData) return;
      const prevRow = weekData.rows.find((r) => r.employeeId === employeeId);
      const prevCell = prevRow?.cells.find((c) => c.date === workDate);
      const prevSnapshot = weekData;

      // 0ms Optimistic UI update
      setWeekData((curr) => {
        if (!curr) return curr;
        return {
          ...curr,
          rows: curr.rows.map((r) => {
            if (r.employeeId !== employeeId) return r;
            const nextCells = r.cells.map((c) => {
              if (c.date !== workDate) return c;
              if (payload.resetToTemplate) {
                return {
                  ...c,
                  effectiveValue: c.defaultValue,
                  isManualOverride: false,
                  isOverridden: c.leaves.length > 0,
                  isManualMealOverride: false,
                  hasLunch: undefined,
                  hasDinner: undefined,
                  cellNote: null,
                };
              }
              return {
                ...c,
                effectiveValue: payload.shiftCode,
                isManualOverride: true,
                isOverridden: true,
                isManualMealOverride: Boolean(payload.isManualMealOverride),
                hasLunch: payload.isManualMealOverride ? Boolean(payload.hasLunch) : undefined,
                hasDinner: payload.isManualMealOverride ? Boolean(payload.hasDinner) : undefined,
                cellNote: payload.cellNote ?? null,
              };
            });
            let totalNb = 0;
            let totalNp = 0;
            for (const c of nextCells) {
              const up = c.effectiveValue.trim().toUpperCase();
              if (up === 'NP') totalNp += 1;
              else if (up === '1/2NP' || up === '1/2P') totalNp += 0.5;
              else if (up.startsWith('NB-')) {
                const hrs = Number(up.slice(3));
                totalNb += Number.isFinite(hrs) && hrs > 0 ? (hrs >= 8 ? 1 : 0.5) : 1;
              } else if (up === 'NB') totalNb += 1;
              else if (up === '1/2NB') totalNb += 0.5;
            }
            return { ...r, cells: nextCells, totalNb, totalNp };
          }),
        };
      });

      if (!skipUndo && prevCell) {
        setUndoStack((prev) => [
          {
            employeeId,
            employeeName,
            workDate,
            prevShiftCode: prevCell.effectiveValue,
            prevNote: prevCell.cellNote ?? null,
          },
          ...prev.slice(0, 19),
        ]);
      }

      try {
        await workScheduleService.setCell({
          department: weekData.department,
          employeeId,
          workDate,
          shiftCode: payload.shiftCode,
          cellNote: payload.cellNote ?? null,
          hasLunch: payload.hasLunch ?? null,
          hasDinner: payload.hasDinner ?? null,
          isManualMealOverride: payload.isManualMealOverride,
          resetToTemplate: payload.resetToTemplate,
        });
      } catch (err) {
        setWeekData(prevSnapshot);
        toast.error(normalizeApiError(err).message);
      }
    },
    [weekData]
  );

  const handleUndo = useCallback(async () => {
    const top = undoStack[0];
    if (!top || !canEdit) return;
    setUndoStack((s) => s.slice(1));
    await handleSaveCell(
      top.employeeId,
      top.employeeName,
      top.workDate,
      { shiftCode: top.prevShiftCode, cellNote: top.prevNote },
      true
    );
    toast.info(`Đã hoàn tác: ${top.employeeName} (${formatDdMm(top.workDate)}) → ${top.prevShiftCode || 'trống'}`);
  }, [undoStack, canEdit, handleSaveCell]);

  // Global keyboard shortcuts: Ctrl+Z / Ctrl+C / Ctrl+V
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        void handleUndo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c' && activeCoordRef.current) {
        const { row, col } = activeCoordRef.current;
        const r = filteredRows[row];
        const c = r?.cells[col];
        if (c) {
          clipboardRef.current = { shiftCode: c.effectiveValue, cellNote: c.cellNote ?? null };
          toast.success(`Đã copy ca "${c.effectiveValue}"`, { duration: 1200 });
        }
      } else if (
        (e.ctrlKey || e.metaKey) &&
        e.key.toLowerCase() === 'v' &&
        clipboardRef.current &&
        activeCoordRef.current &&
        canEdit
      ) {
        const { row, col } = activeCoordRef.current;
        const r = filteredRows[row];
        const c = r?.cells[col];
        if (r?.employeeId && c) {
          e.preventDefault();
          void handleSaveCell(r.employeeId, r.fullName, c.date, {
            shiftCode: clipboardRef.current.shiftCode,
            cellNote: clipboardRef.current.cellNote,
          });
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [filteredRows, canEdit, handleUndo, handleSaveCell]);

  const navigateCell = useCallback(
    (fromRow: number, fromCol: number, dRow: number, dCol: number) => {
      let nextRow = fromRow + dRow;
      let nextCol = fromCol + dCol;
      if (nextCol >= 7) {
        nextCol = 0;
        nextRow += 1;
      } else if (nextCol < 0) {
        nextCol = 6;
        nextRow -= 1;
      }
      if (nextRow < 0 || nextRow >= filteredRows.length) return;
      activeCoordRef.current = { row: nextRow, col: nextCol };
      const el = document.querySelector<HTMLButtonElement>(`[data-ws-coord="${nextRow}-${nextCol}"]`);
      el?.focus();
    },
    [filteredRows.length]
  );

  const toggleBatchCell = (employeeId: string, workDate: string, rowIdx: number, colIdx: number, shiftKey: boolean) => {
    setSelectedCells((prev) => {
      const next = new Set(prev);
      if (shiftKey && batchAnchorRef.current && weekData) {
        const r1 = Math.min(batchAnchorRef.current.row, rowIdx);
        const r2 = Math.max(batchAnchorRef.current.row, rowIdx);
        const c1 = Math.min(batchAnchorRef.current.col, colIdx);
        const c2 = Math.max(batchAnchorRef.current.col, colIdx);
        for (let r = r1; r <= r2; r += 1) {
          const empId = filteredRows[r]?.employeeId;
          if (!empId) continue;
          for (let c = c1; c <= c2; c += 1) {
            const d = weekData.weekRange.dates[c];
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

  const toggleBatchColumn = (dateIso: string) => {
    const keys = filteredRows
      .filter((r) => r.employeeId)
      .map((r) => `${r.employeeId}|${dateIso}`);
    setSelectedCells((prev) => {
      const next = new Set(prev);
      const all = keys.length > 0 && keys.every((k) => next.has(k));
      for (const k of keys) {
        if (all) next.delete(k);
        else next.add(k);
      }
      return next;
    });
  };

  const toggleBatchRow = (employeeId: string) => {
    if (!weekData) return;
    const keys = weekData.weekRange.dates.map((d) => `${employeeId}|${d}`);
    setSelectedCells((prev) => {
      const next = new Set(prev);
      const all = keys.every((k) => next.has(k));
      for (const k of keys) {
        if (all) next.delete(k);
        else next.add(k);
      }
      return next;
    });
  };

  const handleApplyBatch = async (resetToTemplate = false) => {
    if (!weekData || selectedCells.size === 0) return;
    const items = Array.from(selectedCells).map((k) => {
      const [employeeId, workDate] = k.split('|');
      return { employeeId: employeeId!, workDate: workDate! };
    });
    setBusyAction(true);
    try {
      const res = await workScheduleService.batchCells({
        department: weekData.department,
        items,
        shiftCode: resetToTemplate ? '' : batchCode.trim(),
        cellNote: batchNote.trim() || null,
        resetToTemplate,
      });
      toast.success(
        resetToTemplate
          ? `Đã khôi phục mẫu gốc cho ${res.updatedCount} ô.`
          : `Đã áp dụng "${batchCode.trim()}" cho ${res.updatedCount} ô.`
      );
      setSelectedCells(new Set());
      setBatchNote('');
      await fetchWeekSchedule();
    } catch (err) {
      toast.error(normalizeApiError(err).message);
    } finally {
      setBusyAction(false);
    }
  };

  const handleRowFill = async (
    employeeId: string,
    mode: 'COPY_PREVIOUS_WEEK' | 'FILL_SHIFT_PATTERN' | 'CLEAR_ROW',
    workShiftCode?: string
  ) => {
    if (!weekData) return;
    setBusyAction(true);
    try {
      await workScheduleService.rowFill({
        department: weekData.department,
        employeeId,
        weekKey: weekData.weekRange.weekKey,
        mode,
        workShiftCode,
      });
      toast.success('Đã cập nhật cả tuần cho nhân sự.');
      await fetchWeekSchedule();
    } catch (err) {
      toast.error(normalizeApiError(err).message);
    } finally {
      setBusyAction(false);
    }
  };

  const handleBulkCopyPrev = async () => {
    if (!weekData) return;
    if (!window.confirm(`Sao chép toàn bộ lịch từ tuần trước sang ${weekData.weekRange.weekKey}?`)) return;
    setBusyAction(true);
    try {
      const res = await workScheduleService.bulkFill({
        department: weekData.department,
        weekKey: weekData.weekRange.weekKey,
        mode: 'COPY_PREVIOUS_WEEK',
      });
      toast.success(`Đã sao chép ${res.affected} ô lịch từ tuần trước.`);
      await fetchWeekSchedule();
    } catch (err) {
      toast.error(normalizeApiError(err).message);
    } finally {
      setBusyAction(false);
    }
  };

  const handleToggleLock = async () => {
    if (!weekData) return;
    const nextLocked = !isLocked;
    const reason = nextLocked ? window.prompt('Lý do khóa tuần (tùy chọn):', 'Chốt sổ tuần') : null;
    if (nextLocked && reason === null) return;
    try {
      await workScheduleService.setWeekLock({
        department: weekData.department,
        weekKey: weekData.weekRange.weekKey,
        isLocked: nextLocked,
        reason,
      });
      toast.success(nextLocked ? `Đã khóa tuần ${weekData.weekRange.weekKey}.` : `Đã mở khóa tuần ${weekData.weekRange.weekKey}.`);
      await fetchWeekSchedule();
    } catch (err) {
      toast.error(normalizeApiError(err).message);
    }
  };

  const handleOpenAudit = async () => {
    setAuditOpen(true);
    if (!weekData) return;
    try {
      const logs = await workScheduleService.listAuditLogs({
        department: weekData.department,
        weekKey: weekData.weekRange.weekKey,
        limit: 100,
      });
      setAuditLogs(logs);
    } catch (err) {
      toast.error(normalizeApiError(err).message);
    }
  };

  const handleTemplateUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploading(true);
    try {
      const contentBase64 = await fileToBase64(file);
      const summary = await workScheduleService.uploadTemplate({
        department: selectedDepartment || 'BD',
        fileName: file.name,
        contentBase64,
      });
      toast.success(`Đã import mẫu "${summary.originalFileName}" (${summary.employeeCount} NV).`);
      await fetchWeekSchedule();
    } catch (err) {
      toast.error(normalizeApiError(err).message);
    } finally {
      setUploading(false);
    }
  };

  const handleWeekImport = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImportingWeek(true);
    try {
      const contentBase64 = await fileToBase64(file);
      const res = await workScheduleService.importWeek({
        department: selectedDepartment || 'BD',
        fileName: file.name,
        contentBase64,
      });
      toast.success(
        `Đã nạp ${res.updatedCells} ô lịch cho ${res.matchedEmployees} NV vào tuần ${res.weekKey} và đồng bộ sang Chấm công!`
      );
      await fetchWeekSchedule();
    } catch (err) {
      toast.error(normalizeApiError(err).message);
    } finally {
      setImportingWeek(false);
    }
  };

  const handleSync = async () => {
    if (!weekData?.weekRange.weekKey) return;
    setSyncing(true);
    try {
      await workScheduleService.syncWeek({
        department: weekData.department,
        weekKey: weekData.weekRange.weekKey,
      });
      toast.success(`Đã đồng bộ file Excel tuần ${weekData.weekRange.weekKey}.`);
      await fetchWeekSchedule();
    } catch (err) {
      toast.error(normalizeApiError(err).message);
    } finally {
      setSyncing(false);
    }
  };

  const handleExport = async () => {
    if (!weekData?.weekRange.weekKey) return;
    setExporting(true);
    try {
      await workScheduleService.downloadWeekExcel({
        department: weekData.department,
        weekKey: weekData.weekRange.weekKey,
      });
    } catch (err) {
      toast.error(normalizeApiError(err).message);
    } finally {
      setExporting(false);
    }
  };

  const weekRange = weekData?.weekRange;

  return (
    <div className="flex h-[calc(100vh-5.5rem)] flex-col overflow-hidden rounded-lg border bg-white shadow-xs">
      <input ref={templateFileRef} type="file" accept=".xlsx" className="hidden" onChange={(e) => void handleTemplateUpload(e)} />
      <input ref={weekImportFileRef} type="file" accept=".xlsx" className="hidden" onChange={(e) => void handleWeekImport(e)} />

      {/* Compact Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-white px-3 py-2 shrink-0">
        <div className="flex flex-wrap items-center gap-1.5">
          {isSuperAdmin && departments.length > 1 ? (
            <Select value={selectedDepartment} onValueChange={setSelectedDepartment}>
              <SelectTrigger className="h-8 w-32 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {departments.map((d) => (
                  <SelectItem key={d} value={d}>Phòng {d}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <Badge variant="secondary" className="h-8 px-2.5 text-xs">BP. {selectedDepartment}</Badge>
          )}

          <div className="flex items-center rounded-md border bg-white">
            <button
              type="button"
              onClick={() => setSelectedDate((p) => addDaysIso(p, -7))}
              className="flex h-8 w-7 items-center justify-center border-r hover:bg-slate-50 cursor-pointer"
              title="Tuần trước"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <DateInputVn
              value={selectedDate}
              onChange={(iso) => iso && setSelectedDate(iso)}
              className="h-8 w-36 border-0"
            />
            <button
              type="button"
              onClick={() => setSelectedDate((p) => addDaysIso(p, 7))}
              className="flex h-8 w-7 items-center justify-center border-l hover:bg-slate-50 cursor-pointer"
              title="Tuần sau"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>

          <Button variant="outline" size="sm" className="h-8 text-xs" onClick={() => setSelectedDate(todayVn)}>
            Tuần này
          </Button>

          {weekRange && (
            <Badge variant="outline" className="h-8 px-2 text-xs font-semibold tabular-nums">
              T{weekRange.isoWeekNumber} ({formatDdMm(weekRange.weekStart)}–{formatDdMmYyyy(weekRange.weekEnd)})
            </Badge>
          )}

          {isLocked && (
            <Badge variant="outline" className="h-8 gap-1 border-amber-300 bg-amber-50 px-2 text-xs text-amber-900">
              <Lock className="h-3 w-3" /> Đã khóa
            </Badge>
          )}

          <div className="relative">
            <Search className="pointer-events-none absolute left-2 top-2 h-3.5 w-3.5 text-slate-400" />
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Tìm tên, mã NV..."
              className="h-8 w-40 pl-7 text-xs"
            />
          </div>

          <Select value={positionFilter} onValueChange={setPositionFilter}>
            <SelectTrigger className="h-8 w-36 text-xs">
              <SelectValue placeholder="Tất cả chức vụ" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Tất cả chức vụ ({weekData?.rows.length ?? 0})</SelectItem>
              {positionOptions.map((p) => (
                <SelectItem key={p.name} value={p.name}>{p.name} ({p.count})</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="flex flex-wrap items-center gap-1">
          <Tabs value={displayMode} onValueChange={(v) => setDisplayMode(v === 'kitchen' ? 'kitchen' : 'grid')}>
            <TabsList className="h-8">
              <TabsTrigger value="grid" className="h-6 px-2 text-[11px]">Lịch tuần</TabsTrigger>
              <TabsTrigger value="kitchen" className="h-6 px-2 text-[11px] gap-1">
                <UtensilsCrossed className="h-3 w-3 text-amber-600" /> Báo bếp
              </TabsTrigger>
            </TabsList>
          </Tabs>

          {displayMode === 'grid' && (
            <Tabs value={viewMode} onValueChange={(v) => setViewMode(v === 'template' ? 'template' : 'actual')}>
              <TabsList className="h-8">
                <TabsTrigger value="actual" className="h-6 px-2 text-[11px]">Thực tế</TabsTrigger>
                <TabsTrigger value="template" className="h-6 px-2 text-[11px]">Mẫu gốc</TabsTrigger>
              </TabsList>
            </Tabs>
          )}

          {undoStack.length > 0 && canEdit && (
            <Button variant="outline" size="sm" className="h-8 px-2 text-xs" onClick={() => void handleUndo()} title="Hoàn tác (Ctrl+Z)">
              <Undo2 className="h-3.5 w-3.5" /> Hoàn tác ({undoStack.length})
            </Button>
          )}

          {canEdit && (
            <Button
              variant={batchMode ? 'default' : 'outline'}
              size="sm"
              className={cn('h-8 px-2 text-xs', batchMode && 'bg-indigo-600 hover:bg-indigo-700 text-white')}
              onClick={() => setBatchMode((b) => !b)}
            >
              <CheckSquare className="h-3.5 w-3.5" />
              {batchMode ? 'Thoát loạt' : 'Sửa loạt'}
            </Button>
          )}

          {canEdit && (
            <Button variant="outline" size="sm" className="h-8 px-2 text-xs" disabled={busyAction} onClick={() => void handleBulkCopyPrev()}>
              <Copy className="h-3.5 w-3.5" /> Copy tuần trước
            </Button>
          )}

          <Button variant="outline" size="sm" className="h-8 px-2 text-xs" onClick={() => void handleToggleLock()}>
            {isLocked ? <Unlock className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
            {isLocked ? 'Mở khóa' : 'Khóa tuần'}
          </Button>

          <Button variant="ghost" size="sm" className="h-8 px-2 text-xs" onClick={() => void handleOpenAudit()}>
            <History className="h-3.5 w-3.5" />
          </Button>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" size="sm" className="h-8 px-2 text-xs">
                <Upload className="h-3.5 w-3.5" /> Excel
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem disabled={importingWeek} onClick={() => weekImportFileRef.current?.click()}>
                <Upload className="h-3.5 w-3.5 mr-2" /> Nạp file lịch tuần (.xlsx)
              </DropdownMenuItem>
              <DropdownMenuItem disabled={uploading} onClick={() => templateFileRef.current?.click()}>
                <FileSpreadsheet className="h-3.5 w-3.5 mr-2" /> Đổi file mẫu cố định
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem disabled={syncing} onClick={() => void handleSync()}>
                <RefreshCw className="h-3.5 w-3.5 mr-2" /> Đồng bộ bản sao Excel
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          <Button size="sm" className="h-8 px-2.5 text-xs" disabled={exporting || !weekData?.hasTemplate} onClick={() => void handleExport()}>
            {exporting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
            Xuất Excel
          </Button>
        </div>
      </div>

      {/* Batch Mode Action Bar */}
      {batchMode && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs shrink-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-indigo-900">
              Đã chọn {selectedCells.size} ô
            </span>
            <span className="text-[11px] text-indigo-700">(Click ô, bấm tiêu đề T2–CN/tên NV, hoặc giữ Shift+Click quét vùng)</span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <select
              value={batchCode}
              onChange={(e) => setBatchCode(e.target.value)}
              className="h-7 rounded border border-indigo-300 bg-white px-2 text-xs font-medium"
            >
              {[...BD_WORK_SHIFT_CODES, ...BD_LEAVE_SHIFT_CODES].map((s) => (
                <option key={s.code} value={s.code}>{s.code} — {s.desc}</option>
              ))}
            </select>
            <Input
              value={batchNote}
              onChange={(e) => setBatchNote(e.target.value)}
              placeholder="Ghi chú (tùy chọn)"
              className="h-7 w-36 bg-white text-xs"
            />
            <Button size="sm" className="h-7 bg-indigo-600 text-xs hover:bg-indigo-700" disabled={selectedCells.size === 0 || busyAction} onClick={() => void handleApplyBatch(false)}>
              Áp dụng
            </Button>
            <Button variant="outline" size="sm" className="h-7 text-xs" disabled={selectedCells.size === 0 || busyAction} onClick={() => void handleApplyBatch(true)}>
              Khôi phục mẫu
            </Button>
            <Button variant="ghost" size="sm" className="h-7 px-1.5" onClick={() => setSelectedCells(new Set())}>
              <X className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      )}

      {/* Main Dense Spreadsheet Grid OR Kitchen Meal Summary */}
      <div className="flex-1 overflow-auto">
        {loading ? (
          <div className="p-6"><LoadingState rows={10} /></div>
        ) : errorMessage ? (
          <div className="p-6"><ErrorState title="Không tải được lịch làm việc" message={errorMessage} onRetry={() => void fetchWeekSchedule()} /></div>
        ) : !weekData?.hasTemplate ? (
          <div className="p-6">
            <EmptyState
              icon={<FileSpreadsheet className="h-5 w-5" />}
              title="Chưa có mẫu lịch làm việc"
              description="Tải lên file Excel mẫu để bắt đầu xếp lịch trực tiếp trên Web."
            />
          </div>
        ) : displayMode === 'kitchen' && weekRange ? (
          <KitchenSummaryView
            department={weekData.department}
            weekRange={weekRange}
            rows={filteredRows}
            shiftRules={shiftRules}
            extraLunchPerDay={extraLunchPerDay}
            extraDinnerPerDay={extraDinnerPerDay}
          />
        ) : (
          <table className="w-full border-collapse text-[11px]">
            <thead className="sticky top-0 z-20 bg-pink-50 text-[10px] font-bold uppercase text-rose-950 shadow-[0_1px_0_#f9a8d4]">
              <tr>
                <th className="sticky left-0 z-30 w-9 border-r border-b border-pink-200 bg-pink-50 px-1 py-1.5 text-center">TT</th>
                <th className="sticky left-9 z-30 min-w-[175px] border-r border-b border-pink-200 bg-pink-50 px-2 py-1.5 text-left">Họ và tên</th>
                <th className="min-w-[66px] border-r border-b border-slate-200 px-1.5 py-1.5 text-center">Mã NV</th>
                <th className="min-w-[115px] border-r border-b border-slate-200 px-2 py-1.5 text-left">Chức vụ</th>
                {weekRange?.dates.map((dateIso, idx) => (
                  <th
                    key={dateIso}
                    onClick={() => batchMode && toggleBatchColumn(dateIso)}
                    className={cn(
                      'min-w-[78px] border-r border-b border-slate-200 px-1 py-1 text-center tabular-nums',
                      idx === 6 && 'bg-rose-50 text-rose-800',
                      batchMode && 'cursor-pointer hover:bg-indigo-100'
                    )}
                  >
                    <div>{WEEKDAY_HEADERS[idx]}</div>
                    <div className="text-[10px] font-medium text-slate-500">{formatDdMm(dateIso)}</div>
                  </th>
                ))}
                <th className="w-12 border-r border-b border-slate-200 bg-amber-50 px-1 py-1.5 text-center text-amber-900">NB</th>
                <th className="w-12 border-r border-b border-slate-200 bg-green-50 px-1 py-1.5 text-center text-green-900">NP</th>
                <th className="w-10 border-b border-slate-200 px-1 py-1.5 text-center" title="Thao tác nhanh">...</th>
              </tr>
              {/* Live Summary Row */}
              <tr className="bg-slate-50 text-[10px] font-semibold text-slate-700 normal-case">
                <td colSpan={4} className="sticky left-0 z-30 border-r border-b border-slate-300 bg-slate-100 px-2 py-1 text-left">
                  Tổng: <strong>{filteredRows.length}</strong> NV · <span className="text-emerald-700">Đi làm</span> / <span className="text-rose-700">Nghỉ</span> / <span className="text-sky-700">Lễ</span>
                </td>
                {[0, 1, 2, 3, 4, 5, 6].map((i) => (
                  <td key={i} className="border-r border-b border-slate-300 px-1 py-1 text-center tabular-nums">
                    <span className="text-emerald-700">{dailyTotals.working[i]}</span>
                    <span className="text-slate-300"> / </span>
                    <span className="text-rose-600">{dailyTotals.off[i]}</span>
                    {dailyTotals.holiday[i] > 0 && (
                      <>
                        <span className="text-slate-300"> / </span>
                        <span className="text-sky-700 font-bold">{dailyTotals.holiday[i]}L</span>
                      </>
                    )}
                  </td>
                ))}
                <td className="border-r border-b border-slate-300 bg-amber-50/70 px-1 py-1 text-center text-amber-900 tabular-nums">
                  {dailyTotals.sumNb || ''}
                </td>
                <td className="border-r border-b border-slate-300 bg-green-50/70 px-1 py-1 text-center text-green-900 tabular-nums">
                  {dailyTotals.sumNp || ''}
                </td>
                <td className="border-b border-slate-300" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {filteredRows.map((row, rowIdx) => (
                <tr key={`${row.rowNumber}-${row.employeeCode}`} className="hover:bg-slate-50/70">
                  <td className="sticky left-0 z-10 border-r border-slate-200 bg-white px-1 text-center text-[10px] text-slate-500 tabular-nums">
                    {rowIdx + 1}
                  </td>
                  <td
                    onClick={() => batchMode && row.employeeId && toggleBatchRow(row.employeeId)}
                    className={cn(
                      'sticky left-9 z-10 border-r border-slate-200 bg-white px-2 py-0.5 font-medium text-slate-900 whitespace-nowrap',
                      batchMode && 'cursor-pointer hover:bg-indigo-50'
                    )}
                  >
                    {row.fullName}
                  </td>
                  <td className="border-r border-slate-200 px-1.5 text-center font-mono text-[10px] text-slate-500 tabular-nums">
                    {row.employeeCode}
                  </td>
                  <td className="border-r border-slate-200 px-2 text-[10px] text-slate-600 whitespace-nowrap">
                    {row.position}
                  </td>
                  {row.cells.map((cell, colIdx) => {
                    const key = row.employeeId ? `${row.employeeId}|${cell.date}` : '';
                    const isSelected = Boolean(key && selectedCells.has(key));
                    return (
                      <td key={cell.date} className="border-r border-slate-200 p-0">
                        <ShiftCellEditor
                          value={viewMode === 'template' ? cell.defaultValue : cell.effectiveValue}
                          defaultValue={cell.defaultValue}
                          department={weekData.department}
                          shiftRules={shiftRules}
                          includeInLunch={row.includeInLunch !== false}
                          includeInDinner={row.includeInDinner !== false}
                          hasLunch={cell.hasLunch}
                          hasDinner={cell.hasDinner}
                          isManualMealOverride={cell.isManualMealOverride}
                          cellNote={cell.cellNote}
                          isManualOverride={viewMode === 'actual' && cell.isManualOverride}
                          isLeaveOverride={viewMode === 'actual' && cell.leaves.length > 0}
                          overtimeHours={viewMode === 'actual' ? cell.overtimeHours : 0}
                          canEdit={canEdit && Boolean(row.employeeId)}
                          batchMode={batchMode}
                          isSelected={isSelected}
                          rowIndex={rowIdx}
                          colIndex={colIdx}
                          onNavigate={(dr, dc) => navigateCell(rowIdx, colIdx, dr, dc)}
                          onBatchToggle={(shiftKey) => {
                            if (row.employeeId) toggleBatchCell(row.employeeId, cell.date, rowIdx, colIdx, shiftKey);
                          }}
                          onSave={(payload) => {
                            if (row.employeeId) {
                              activeCoordRef.current = { row: rowIdx, col: colIdx };
                              void handleSaveCell(row.employeeId, row.fullName, cell.date, payload);
                            }
                          }}
                        />
                      </td>
                    );
                  })}
                  <td className="border-r border-slate-200 bg-amber-50/40 px-1 text-center font-semibold text-amber-900 tabular-nums">
                    {row.totalNb > 0 ? row.totalNb : ''}
                  </td>
                  <td className="border-r border-slate-200 bg-green-50/40 px-1 text-center font-semibold text-green-900 tabular-nums">
                    {row.totalNp > 0 ? row.totalNp : ''}
                  </td>
                  <td className="px-0.5 text-center">
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <button type="button" className="inline-flex h-6 w-6 items-center justify-center rounded hover:bg-slate-200 cursor-pointer">
                          <MoreHorizontal className="h-3.5 w-3.5 text-slate-500" />
                        </button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-52 text-xs">
                        {row.employeeId && canEdit && (
                          <>
                            <DropdownMenuItem onClick={() => void handleRowFill(row.employeeId!, 'COPY_PREVIOUS_WEEK')}>
                              <Copy className="h-3.5 w-3.5 mr-2" /> Copy tuần trước
                            </DropdownMenuItem>
                            <DropdownMenuItem onClick={() => void handleRowFill(row.employeeId!, 'FILL_SHIFT_PATTERN', 'G4.5')}>
                              Điền nhanh G4.5 + CN NT
                            </DropdownMenuItem>
                            <DropdownMenuItem onClick={() => void handleRowFill(row.employeeId!, 'FILL_SHIFT_PATTERN', 'HC')}>
                              Điền nhanh HC + CN NT
                            </DropdownMenuItem>
                            <DropdownMenuItem className="text-rose-600" onClick={() => void handleRowFill(row.employeeId!, 'CLEAR_ROW')}>
                              <Trash2 className="h-3.5 w-3.5 mr-2" /> Xóa chỉnh tay tuần này
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                          </>
                        )}
                        <DropdownMenuItem asChild>
                          <Link to={`/timesheets?dept=${encodeURIComponent(weekData.department)}&q=${encodeURIComponent(row.employeeCode)}`}>
                            <CalendarDays className="h-3.5 w-3.5 mr-2" /> Xem Bảng chấm công
                          </Link>
                        </DropdownMenuItem>
                        <DropdownMenuItem asChild>
                          <Link to={`/leave-ledger?dept=${encodeURIComponent(weekData.department)}&q=${encodeURIComponent(row.employeeCode)}`}>
                            <CalendarRange className="h-3.5 w-3.5 mr-2" /> Xem Bảng phép năm
                          </Link>
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot className="sticky bottom-0 z-20 text-[10px] font-bold shadow-[0_-1px_0_#cbd5e1]">
              <tr className="bg-pink-50 text-pink-900">
                <td colSpan={4} className="sticky left-0 z-30 border-r border-t border-pink-200 bg-pink-50 px-2 py-1 text-left uppercase">
                  ĐI LÀM
                </td>
                {[0, 1, 2, 3, 4, 5, 6].map((i) => (
                  <td key={i} className="border-r border-t border-pink-200 px-1 py-1 text-center tabular-nums">
                    {dailyTotals.working[i]}
                  </td>
                ))}
                <td colSpan={3} className="border-t border-pink-200 bg-pink-50/70 px-2 text-center text-[10px] font-normal text-pink-800">
                  Theo công thức ca
                </td>
              </tr>
              <tr className="bg-amber-50 text-amber-900">
                <td colSpan={4} className="sticky left-0 z-30 border-r border-t border-slate-200 bg-amber-50 px-2 py-1 text-left uppercase">
                  BỮA TRƯA {extraLunchPerDay > 0 && positionFilter === 'all' && !searchQuery.trim() ? `(+${extraLunchPerDay})` : ''}
                </td>
                {[0, 1, 2, 3, 4, 5, 6].map((i) => (
                  <td key={i} className="border-r border-t border-slate-200 px-1 py-1 text-center tabular-nums">
                    {dailyTotals.lunchTotal[i]}
                  </td>
                ))}
                <td colSpan={3} className="border-t border-slate-200 bg-amber-50/70 px-2 text-center text-[10px] font-normal text-amber-800">
                  Tổng: {dailyTotals.lunchTotal.reduce((a, b) => a + b, 0)} suất
                </td>
              </tr>
              <tr className="bg-violet-50 text-violet-900">
                <td colSpan={4} className="sticky left-0 z-30 border-r border-t border-slate-200 bg-violet-50 px-2 py-1 text-left uppercase">
                  BỮA TỐI {extraDinnerPerDay > 0 && positionFilter === 'all' && !searchQuery.trim() ? `(+${extraDinnerPerDay})` : ''}
                </td>
                {[0, 1, 2, 3, 4, 5, 6].map((i) => (
                  <td key={i} className="border-r border-t border-slate-200 px-1 py-1 text-center tabular-nums">
                    {dailyTotals.dinnerTotal[i]}
                  </td>
                ))}
                <td colSpan={3} className="border-t border-slate-200 bg-violet-50/70 px-2 text-center text-[10px] font-normal text-violet-800">
                  Tổng: {dailyTotals.dinnerTotal.reduce((a, b) => a + b, 0)} suất
                </td>
              </tr>
            </tfoot>
          </table>
        )}
      </div>

      {/* Compact Footer Status Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t bg-slate-50 px-3 py-1 text-[10px] text-slate-600 shrink-0">
        <div className="flex flex-wrap items-center gap-3">
          <span><strong>Phím tắt:</strong> Mũi tên/Tab chuyển ô · Enter/gõ thẳng sửa ca · Del khôi phục · Ctrl+C/V dán · Ctrl+Z hoàn tác</span>
          <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-violet-600" /> Đã sửa trực tiếp</span>
        </div>
        <span>Đồng bộ file Excel gần nhất: {formatShortDateTimeVn(weekData?.lastSyncedAt ?? null, 'Chưa đồng bộ')}</span>
      </div>

      {/* Audit Log Drawer */}
      <Sheet open={auditOpen} onOpenChange={setAuditOpen}>
        <SheetContent side="right" className="w-[420px] sm:max-w-[420px] p-5 overflow-y-auto">
          <SheetHeader>
            <SheetTitle>Lịch sử chỉnh sửa Lịch tuần</SheetTitle>
            <SheetDescription>
              Phòng {weekData?.department} · Tuần {weekRange?.weekKey}
            </SheetDescription>
          </SheetHeader>
          <div className="mt-4 space-y-2 text-xs">
            {auditLogs.length === 0 ? (
              <div className="py-8 text-center text-slate-500">Chưa có thao tác chỉnh sửa nào trong tuần này.</div>
            ) : (
              auditLogs.map((log) => (
                <div key={log.id} className="rounded-md border p-2.5 space-y-0.5">
                  <div className="flex items-center justify-between font-medium">
                    <span>{log.adminName}</span>
                    <span className="text-[10px] text-slate-400">{formatShortDateTimeVn(log.createdAt)}</span>
                  </div>
                  <div className="font-mono text-[10px] text-pink-700">{log.action}</div>
                  {log.details && (
                    <div className="text-[11px] text-slate-600 break-words">
                      {JSON.stringify(log.details)}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
