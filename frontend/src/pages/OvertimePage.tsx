import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  Eye,
  Loader2,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { DateInputVn } from '@/components/ui/date-input-vn';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingState } from '@/components/common/LoadingState';
import { OvertimeDetailDialog } from '@/components/overtime/overtime-detail-dialog';
import { OvertimeRejectDialog } from '@/components/overtime/overtime-reject-dialog';
import {
  OVERTIME_PROCESSED_STATUS_OPTIONS,
  OvertimeStatusBadge,
} from '@/components/overtime/overtime-status-badge';
import { emitLocalMutation, useRealtimeRefresh } from '@/contexts/RealtimeContext';
import {
  addDaysIso,
  formatDdMmYyyy,
  formatShortDateTimeVn,
  getTodayVietnamDate,
} from '@/lib/date-vn';
import { adminUserService } from '@/services/admin-user.service';
import { normalizeApiError } from '@/services/api.client';
import { employeeService } from '@/services/employee.service';
import { overtimeService } from '@/services/overtime.service';
import type { Employee } from '@/types/employee.types';
import type {
  OvertimeListParams,
  OvertimeListSummary,
  OvertimeRecordItem,
  OvertimeSortBy,
  OvertimeSortDir,
} from '@/types/overtime.types';

const EMPTY_SUMMARY: OvertimeListSummary = {
  totalRecords: 0,
  totalHours: 0,
  approvedHours: 0,
  pendingHours: 0,
  employeeCount: 0,
};

function normalizeSearchText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .trim();
}

function matchesEmployeeQuery(emp: Employee, rawQuery: string): boolean {
  const q = normalizeSearchText(rawQuery);
  if (!q) return true;
  const hay = normalizeSearchText(`${emp.employeeCode} ${emp.fullName} ${emp.teamName ?? ''}`);
  return q.split(/\s+/).every((token) => hay.includes(token));
}

function calculateOvertimeDuration(
  startTime: string,
  endTime: string,
): { hours: number; overnight: boolean } | null {
  const re = /^(\d{2}):(\d{2})$/;
  const m1 = re.exec(startTime.trim());
  const m2 = re.exec(endTime.trim());
  if (!m1 || !m2) return null;
  const sh = Number(m1[1]);
  const sm = Number(m1[2]);
  const eh = Number(m2[1]);
  const em = Number(m2[2]);
  if (sh < 0 || sh > 23 || sm < 0 || sm > 59 || em < 0 || em > 59) return null;
  if (eh < 0 || eh > 24 || (eh === 24 && em > 0)) return null;
  const startMin = sh * 60 + sm;
  const endMin = eh * 60 + em;
  if (startMin === endMin) return null;
  const overnight = endMin < startMin;
  const diffMin = overnight ? 24 * 60 - startMin + endMin : endMin - startMin;
  const hours = Math.round((diffMin / 60) * 100) / 100;
  if (!Number.isFinite(hours) || hours <= 0 || hours > 24) return null;
  return { hours, overnight };
}

function getDateRangePreset(preset: 'today' | 'week' | 'month' | 'payroll'): {
  from: string;
  to: string;
} {
  const today = getTodayVietnamDate();
  const [yStr, mStr, dStr] = today.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  const d = Number(dStr);

  if (preset === 'today') {
    return { from: today, to: today };
  }
  if (preset === 'week') {
    const dt = new Date(Date.UTC(y, m - 1, d));
    const dayOfWeek = dt.getUTCDay() === 0 ? 7 : dt.getUTCDay();
    const monday = addDaysIso(today, -(dayOfWeek - 1));
    return { from: monday, to: addDaysIso(monday, 6) };
  }
  if (preset === 'month') {
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return {
      from: `${yStr}-${mStr}-01`,
      to: `${yStr}-${mStr}-${String(lastDay).padStart(2, '0')}`,
    };
  }
  // Kỳ công 21 -> 21
  if (d > 21) {
    const nextMonth = m === 12 ? 1 : m + 1;
    const nextYear = m === 12 ? y + 1 : y;
    return {
      from: `${yStr}-${mStr}-21`,
      to: `${nextYear}-${String(nextMonth).padStart(2, '0')}-21`,
    };
  }
  const prevMonth = m === 1 ? 12 : m - 1;
  const prevYear = m === 1 ? y - 1 : y;
  return {
    from: `${prevYear}-${String(prevMonth).padStart(2, '0')}-21`,
    to: `${yStr}-${mStr}-21`,
  };
}

export function OvertimePage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [activeTab, setActiveTab] = useState<'pending' | 'processed'>(() =>
    searchParams.get('tab') === 'processed' ? 'processed' : 'pending',
  );
  const [processedStatusFilter, setProcessedStatusFilter] = useState<
    'PROCESSED' | 'APPROVED' | 'REJECTED'
  >(() => {
    const s = searchParams.get('status');
    return s === 'PROCESSED' || s === 'REJECTED' || s === 'APPROVED' ? s : 'APPROVED';
  });

  const [records, setRecords] = useState<OvertimeRecordItem[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [positions, setPositions] = useState<string[]>([]);
  const [total, setTotal] = useState(0);
  const [pendingTotal, setPendingTotal] = useState<number>(0);
  const [summary, setSummary] = useState<OvertimeListSummary>(EMPTY_SUMMARY);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(20);

  const [searchInput, setSearchInput] = useState(() => searchParams.get('q') || '');
  const [debouncedSearch, setDebouncedSearch] = useState(() => searchParams.get('q') || '');
  const [exportStatusFilter, setExportStatusFilter] = useState<'all' | 'unexported' | 'exported'>(() => {
    const e = searchParams.get('exportStatus');
    return e === 'unexported' || e === 'exported' ? e : 'all';
  });
  const [teamFilter, setTeamFilter] = useState(() => searchParams.get('team') || 'all');
  const [positionFilter, setPositionFilter] = useState(() => searchParams.get('position') || 'all');
  const [employeeFilter, setEmployeeFilter] = useState(() => searchParams.get('employeeId') || 'all');
  const [sourceFilter, setSourceFilter] = useState<'all' | 'ZALO' | 'ADMIN'>(() => {
    const src = searchParams.get('source');
    return src === 'ZALO' || src === 'ADMIN' ? src : 'all';
  });
  const [fromDate, setFromDate] = useState(() => searchParams.get('from') || '');
  const [toDate, setToDate] = useState(() => searchParams.get('to') || '');
  const [sortBy, setSortBy] = useState<OvertimeSortBy>('workDate');
  const [sortDir, setSortDir] = useState<OvertimeSortDir>('desc');

  // Keep key filters persisted in URL so F5 preserves view state
  useEffect(() => {
    const next = new URLSearchParams();
    if (activeTab !== 'pending') next.set('tab', activeTab);
    if (activeTab === 'processed' && processedStatusFilter !== 'APPROVED') {
      next.set('status', processedStatusFilter);
    }
    if (debouncedSearch) next.set('q', debouncedSearch);
    if (exportStatusFilter !== 'all') next.set('exportStatus', exportStatusFilter);
    if (teamFilter !== 'all') next.set('team', teamFilter);
    if (positionFilter !== 'all') next.set('position', positionFilter);
    if (employeeFilter !== 'all') next.set('employeeId', employeeFilter);
    if (sourceFilter !== 'all') next.set('source', sourceFilter);
    if (fromDate) next.set('from', fromDate);
    if (toDate) next.set('to', toDate);
    setSearchParams(next, { replace: true });
  }, [
    activeTab,
    processedStatusFilter,
    debouncedSearch,
    exportStatusFilter,
    teamFilter,
    positionFilter,
    employeeFilter,
    sourceFilter,
    fromDate,
    toDate,
    setSearchParams,
  ]);

  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [resettingExportId, setResettingExportId] = useState<string | null>(null);
  const loadSeqRef = useRef(0);

  // Selection & approval state
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [approvingId, setApprovingId] = useState<string | null>(null);
  const [batchApproving, setBatchApproving] = useState(false);

  // Detail & Reject dialogs
  const [detailRecord, setDetailRecord] = useState<OvertimeRecordItem | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [rejectRecord, setRejectRecord] = useState<OvertimeRecordItem | null>(null);
  const [rejectOpen, setRejectOpen] = useState(false);

  // Add overtime modal
  const [addOpen, setAddOpen] = useState(false);
  const [selectedCodes, setSelectedCodes] = useState<string[]>([]);
  const [empFilter, setEmpFilter] = useState('');
  const [codesText, setCodesText] = useState('');
  const [workDate, setWorkDate] = useState(getTodayVietnamDate());
  const [startTime, setStartTime] = useState('17:00');
  const [endTime, setEndTime] = useState('21:00');
  const [workDesc, setWorkDesc] = useState('');
  const [saving, setSaving] = useState(false);

  // Edit overtime modal
  const [editingRec, setEditingRec] = useState<OvertimeRecordItem | null>(null);
  const [editDate, setEditDate] = useState('');
  const [editStartTime, setEditStartTime] = useState('');
  const [editEndTime, setEditEndTime] = useState('');
  const [editHours, setEditHours] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editSaving, setEditSaving] = useState(false);

  // Adjust comp hours modal
  const [adjustOpen, setAdjustOpen] = useState(false);
  const [adjustEmpId, setAdjustEmpId] = useState('');
  const [adjustEmpFilter, setAdjustEmpFilter] = useState('');
  const [deltaHours, setDeltaHours] = useState('1');
  const [adjustReason, setAdjustReason] = useState('');
  const [adjusting, setAdjusting] = useState(false);

  useEffect(() => {
    const trimmed = searchInput.trim();
    const timer = window.setTimeout(() => {
      setDebouncedSearch((prev) => {
        if (prev !== trimmed) {
          setPage(1);
        }
        return trimmed;
      });
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const refreshEmployees = useCallback(async () => {
    try {
      const empRes = await employeeService.listAll({ isActive: 'true' });
      setEmployees(empRes);
      if (empRes.length > 0) {
        setAdjustEmpId((prev) => prev || empRes[0]!.id);
      }
    } catch {
      // Ignore silent refresh failures
    }
  }, []);

  useEffect(() => {
    void refreshEmployees();

    void adminUserService
      .listPositions()
      .then(setPositions)
      .catch(() => setPositions([]));
  }, [refreshEmployees]);

  const teams = useMemo(() => {
    const set = new Set<string>();
    for (const emp of employees) {
      if (emp.teamName && emp.teamName.trim()) {
        set.add(emp.teamName.trim());
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'vi'));
  }, [employees]);

  const addDuration = useMemo(
    () => calculateOvertimeDuration(startTime, endTime),
    [startTime, endTime],
  );
  const editDuration = useMemo(
    () =>
      editStartTime && editEndTime
        ? calculateOvertimeDuration(editStartTime, editEndTime)
        : null,
    [editStartTime, editEndTime],
  );
  const selectedAdjustEmp = useMemo(
    () => employees.find((e) => e.id === adjustEmpId) ?? null,
    [employees, adjustEmpId],
  );
  const filteredAdjustEmployees = useMemo(
    () => employees.filter((emp) => matchesEmployeeQuery(emp, adjustEmpFilter)),
    [employees, adjustEmpFilter],
  );

  const loadData = useCallback(async (silent = false) => {
    const seq = ++loadSeqRef.current;
    if (!silent) {
      setLoading(true);
      setErrorMessage(null);
    }
    try {
      const params: OvertimeListParams = {
        status: activeTab === 'pending' ? 'PENDING' : processedStatusFilter,
        page,
        limit,
        sortBy,
        sortDir,
      };
      if (debouncedSearch) params.search = debouncedSearch;
      if (teamFilter !== 'all') params.teamName = teamFilter;
      if (positionFilter !== 'all') params.position = positionFilter;
      if (employeeFilter !== 'all') params.employeeId = employeeFilter;
      if (sourceFilter !== 'all') params.source = sourceFilter;
      if (fromDate) params.from = fromDate;
      if (toDate) params.to = toDate;
      if (activeTab === 'processed' && exportStatusFilter !== 'all') {
        params.exportStatus = exportStatusFilter;
      }

      const otRes = await overtimeService.list(params);
      if (seq !== loadSeqRef.current) return;

      const nextData = Array.isArray(otRes.data) ? otRes.data : [];
      const nextTotal = otRes.meta?.total ?? 0;

      if (nextData.length === 0 && page > 1 && nextTotal > 0) {
        setPage(Math.max(1, Math.ceil(nextTotal / limit)));
        return;
      }

      setRecords(nextData);
      setTotal(nextTotal);
      setSummary(otRes.meta?.summary ?? EMPTY_SUMMARY);
      setPendingTotal(otRes.meta?.pendingTotal ?? 0);
      if (silent) {
        const nextIdSet = new Set(nextData.map((r) => r.id));
        setSelectedIds((prev) => {
          const filtered = prev.filter((id) => nextIdSet.has(id));
          return filtered.length === prev.length ? prev : filtered;
        });
      } else {
        setSelectedIds([]);
      }
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      if (!silent) setErrorMessage(normalizeApiError(err).message);
    } finally {
      if (!silent && seq === loadSeqRef.current) {
        setLoading(false);
      }
    }
  }, [
    activeTab,
    processedStatusFilter,
    page,
    limit,
    sortBy,
    sortDir,
    debouncedSearch,
    teamFilter,
    positionFilter,
    employeeFilter,
    sourceFilter,
    fromDate,
    toDate,
    exportStatusFilter,
  ]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useRealtimeRefresh(
    ['overtime'],
    () => loadData(true),
    {
      paused:
        detailOpen ||
        rejectOpen ||
        addOpen ||
        adjustOpen ||
        Boolean(editingRec) ||
        batchApproving ||
        Boolean(approvingId) ||
        selectedIds.length > 0,
    },
  );

  const removeRecordsLocally = useCallback(
    (ids: Iterable<string>) => {
      const idSet = new Set(ids);
      if (idSet.size === 0) return;
      let removedCount = 0;
      setRecords((prev) => {
        const next = prev.filter((r) => {
          if (idSet.has(r.id)) {
            removedCount += 1;
            return false;
          }
          return true;
        });
        return removedCount > 0 ? next : prev;
      });
      setSelectedIds((prev) => prev.filter((id) => !idSet.has(id)));
      setTotal((prev) => Math.max(0, prev - idSet.size));
      if (activeTab === 'pending') {
        setPendingTotal((prev) => Math.max(0, prev - idSet.size));
      }
    },
    [activeTab],
  );

  const hasActiveFilters =
    (activeTab === 'processed' && processedStatusFilter !== 'APPROVED') ||
    (activeTab === 'processed' && exportStatusFilter !== 'all') ||
    searchInput.trim() !== '' ||
    teamFilter !== 'all' ||
    positionFilter !== 'all' ||
    employeeFilter !== 'all' ||
    sourceFilter !== 'all' ||
    fromDate !== '' ||
    toDate !== '';

  const handleClearFilters = () => {
    setProcessedStatusFilter('APPROVED');
    setExportStatusFilter('all');
    setSearchInput('');
    setDebouncedSearch('');
    setTeamFilter('all');
    setPositionFilter('all');
    setEmployeeFilter('all');
    setSourceFilter('all');
    setFromDate('');
    setToDate('');
    setPage(1);
  };

  const handleApplyPreset = (preset: 'today' | 'week' | 'month' | 'payroll') => {
    const range = getDateRangePreset(preset);
    setFromDate(range.from);
    setToDate(range.to);
    setPage(1);
  };

  const handleTabChange = (val: string) => {
    setActiveTab(val === 'processed' ? 'processed' : 'pending');
    setSelectedIds([]);
    setPage(1);
  };

  const handleSort = (column: OvertimeSortBy) => {
    if (sortBy === column) {
      setSortDir((prev) => (prev === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortBy(column);
      setSortDir(column === 'employeeName' ? 'asc' : 'desc');
    }
    setPage(1);
  };

  const renderSortIcon = (column: OvertimeSortBy) => {
    if (sortBy !== column) {
      return <ArrowUpDown className="ml-1 inline h-3.5 w-3.5 text-muted-foreground/70" />;
    }
    return sortDir === 'asc' ? (
      <ArrowUp className="ml-1 inline h-3.5 w-3.5 text-primary" />
    ) : (
      <ArrowDown className="ml-1 inline h-3.5 w-3.5 text-primary" />
    );
  };

  const allCurrentSelected =
    activeTab === 'pending' &&
    records.length > 0 &&
    records.every((r) => selectedIds.includes(r.id));

  const toggleSelectAll = () => {
    if (allCurrentSelected) {
      setSelectedIds([]);
    } else {
      setSelectedIds(records.map((r) => r.id));
    }
  };

  const toggleSelectOne = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const handleApproveOne = async (rec: OvertimeRecordItem) => {
    if (approvingId) return;
    setApprovingId(rec.id);
    try {
      await overtimeService.approve(rec.id);
      const label = rec.employee ? `${rec.employee.employeeCode} - ${rec.employee.fullName}` : rec.employeeId;
      toast.success(`Đã duyệt tăng ca +${rec.hours}h cho ${label} và cộng quỹ nghỉ bù.`);
      if (activeTab === 'pending') {
        removeRecordsLocally([rec.id]);
      }
      emitLocalMutation(['overtime', 'work_schedules', 'timesheets', 'employees']);
      await loadData(true);
    } catch (err) {
      toast.error(normalizeApiError(err).message);
    } finally {
      setApprovingId(null);
    }
  };

  const handleBatchApprove = async () => {
    if (selectedIds.length === 0 || batchApproving) return;
    setBatchApproving(true);
    try {
      const res = await overtimeService.batchApprove(selectedIds);
      if (res.approvedCount > 0) {
        toast.success(`Đã duyệt thành công ${res.approvedCount} bản ghi tăng ca.`);
        if (activeTab === 'pending') {
          removeRecordsLocally(res.approved.map((item) => item.id));
        }
        emitLocalMutation(['overtime', 'work_schedules', 'timesheets', 'employees']);
      }
      if (res.failedCount > 0) {
        toast.error(
          `${res.failedCount} bản ghi không thể duyệt: ${res.failed[0]?.message ?? 'Lỗi nghiệp vụ'}`,
        );
      }
      await loadData(true);
    } catch (err) {
      toast.error(normalizeApiError(err).message);
    } finally {
      setBatchApproving(false);
    }
  };

  const toggleSelectedEmployee = (employeeCode: string) => {
    setSelectedCodes((prev) =>
      prev.includes(employeeCode) ? prev.filter((c) => c !== employeeCode) : [...prev, employeeCode],
    );
  };

  const handleCreateOvertime = async (e: FormEvent) => {
    e.preventDefault();
    const typedRefs = codesText
      .split(/[,;]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const employeeCodes = [...new Set([...selectedCodes, ...typedRefs])];
    const computed = calculateOvertimeDuration(startTime, endTime);
    if (employeeCodes.length === 0 || !workDate || !computed || !workDesc.trim()) {
      toast.error('Vui lòng chọn hoặc nhập tên/mã nhân viên, ngày, khung giờ hợp lệ và công việc.');
      return;
    }

    setSaving(true);
    try {
      const res = await overtimeService.create({
        employeeCodes,
        workDate,
        startTime,
        endTime,
        workDescription: workDesc.trim(),
      });
      if (res.succeeded.length > 0) {
        toast.success(
          `Đã ghi nhận tăng ca cho ${res.succeeded.length} nhân viên (${startTime}-${endTime}, +${computed.hours}h) và cộng giờ nghỉ bù.`,
        );
      }
      if (res.failed.length > 0) {
        const preview = res.failed
          .slice(0, 3)
          .map((f) => `${f.employeeCode}: ${f.reason}`)
          .join('; ');
        const suffix = res.failed.length > 3 ? ` (+${res.failed.length - 3} lỗi khác)` : '';
        toast.error(`${res.failed.length} nhân viên chưa ghi nhận được: ${preview}${suffix}`);
      }
      setAddOpen(false);
      setSelectedCodes([]);
      setEmpFilter('');
      setCodesText('');
      setWorkDesc('');
      emitLocalMutation(['overtime', 'work_schedules', 'timesheets', 'employees']);
      await Promise.all([loadData(true), refreshEmployees()]);
    } catch (err) {
      toast.error(normalizeApiError(err).message);
    } finally {
      setSaving(false);
    }
  };

  const handleAdjust = async (e: FormEvent) => {
    e.preventDefault();
    const num = Number(deltaHours.replace(',', '.'));
    if (!adjustEmpId || !Number.isFinite(num) || num === 0 || !adjustReason.trim()) {
      toast.error('Vui lòng chọn nhân viên, nhập số giờ khác 0 và lý do.');
      return;
    }
    setAdjusting(true);
    try {
      const res = await overtimeService.adjustEmployee(adjustEmpId, {
        deltaHours: num,
        reason: adjustReason.trim(),
      });
      setEmployees((prev) =>
        prev.map((emp) =>
          emp.id === adjustEmpId
            ? { ...emp, compHoursAvailable: res.summary.availableHours }
            : emp,
        ),
      );
      toast.success('Đã điều chỉnh quỹ giờ nghỉ bù.');
      setAdjustOpen(false);
      setAdjustEmpFilter('');
      setAdjustReason('');
      emitLocalMutation(['overtime', 'employees']);
      await Promise.all([loadData(true), refreshEmployees()]);
    } catch (err) {
      toast.error(normalizeApiError(err).message);
    } finally {
      setAdjusting(false);
    }
  };

  const openEditModal = (rec: OvertimeRecordItem) => {
    setEditingRec(rec);
    setEditDate(rec.workDate);
    setEditStartTime(rec.startTime ?? '');
    setEditEndTime(rec.endTime ?? '');
    setEditHours(String(rec.hours));
    setEditDesc(rec.workDescription);
  };

  const handleUpdateOvertime = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingRec) return;
    const hasStart = editStartTime.trim().length > 0;
    const hasEnd = editEndTime.trim().length > 0;
    if (hasStart !== hasEnd) {
      toast.error('Vui lòng nhập đầy đủ cả giờ bắt đầu và giờ kết thúc.');
      return;
    }

    let payload: {
      workDate: string;
      startTime?: string | null;
      endTime?: string | null;
      hours?: number;
      workDescription: string;
    };

    if (hasStart && hasEnd) {
      const computed = calculateOvertimeDuration(editStartTime, editEndTime);
      if (!editDate || !computed || !editDesc.trim()) {
        toast.error('Vui lòng nhập đầy đủ ngày, khung giờ hợp lệ và nội dung công việc.');
        return;
      }
      payload = {
        workDate: editDate,
        startTime: editStartTime,
        endTime: editEndTime,
        workDescription: editDesc.trim(),
      };
    } else {
      const numHours = Number(editHours.replace(',', '.'));
      if (!editDate || !Number.isFinite(numHours) || numHours <= 0 || !editDesc.trim()) {
        toast.error('Vui lòng nhập đầy đủ ngày, khung giờ hoặc số giờ (> 0) và nội dung công việc.');
        return;
      }
      payload = {
        workDate: editDate,
        startTime: null,
        endTime: null,
        hours: numHours,
        workDescription: editDesc.trim(),
      };
    }

    setEditSaving(true);
    try {
      await overtimeService.update(editingRec.id, payload);
      toast.success('Đã cập nhật bản ghi tăng ca.');
      setEditingRec(null);
      emitLocalMutation(['overtime', 'work_schedules', 'timesheets', 'employees']);
      await loadData(true);
    } catch (err) {
      toast.error(normalizeApiError(err).message);
    } finally {
      setEditSaving(false);
    }
  };

  const handleDeleteOvertime = async (rec: OvertimeRecordItem) => {
    const label = rec.employee
      ? `${rec.employee.employeeCode} - ${rec.employee.fullName}`
      : rec.employeeId;
    const rangeText = rec.startTime && rec.endTime ? ` (${rec.startTime}-${rec.endTime})` : '';
    if (
      !window.confirm(
        `Xác nhận xóa bản ghi tăng ca +${rec.hours}h${rangeText} ngày ${formatDdMmYyyy(rec.workDate)} của ${label}?`,
      )
    ) {
      return;
    }
    try {
      await overtimeService.delete(rec.id);
      toast.success(
        rec.status === 'APPROVED'
          ? 'Đã xóa bản ghi tăng ca và cập nhật quỹ giờ nghỉ bù.'
          : 'Đã xóa bản ghi tăng ca.',
      );
      removeRecordsLocally([rec.id]);
      emitLocalMutation(['overtime', 'work_schedules', 'timesheets', 'employees']);
      await loadData(true);
    } catch (err) {
      toast.error(normalizeApiError(err).message);
    }
  };

  const handleExportExcel = async (onlyUnexported: boolean) => {
    if (fromDate && toDate && fromDate > toDate) {
      toast.error('Ngày bắt đầu không được lớn hơn ngày kết thúc.');
      return;
    }
    setExporting(true);
    try {
      const { exportedCount } = await overtimeService.downloadExcel({
        search: debouncedSearch || undefined,
        teamName: teamFilter !== 'all' ? teamFilter : undefined,
        position: positionFilter !== 'all' ? positionFilter : undefined,
        employeeId: employeeFilter !== 'all' ? employeeFilter : undefined,
        source: sourceFilter !== 'all' ? sourceFilter : undefined,
        from: fromDate || undefined,
        to: toDate || undefined,
        onlyUnexported,
      });
      toast.success(
        onlyUnexported
          ? `Đã xuất ${exportedCount} lượt tăng ca mới và đánh dấu đã xuất.`
          : `Đã xuất tất cả ${exportedCount} lượt tăng ca đã duyệt.`,
      );
      emitLocalMutation(['overtime']);
      await loadData(true);
    } catch (err) {
      toast.error(normalizeApiError(err).message);
    } finally {
      setExporting(false);
    }
  };

  const handleResetExportStatus = async (rec: OvertimeRecordItem) => {
    setResettingExportId(rec.id);
    try {
      await overtimeService.resetExport([rec.id]);
      toast.success('Đã đặt lại trạng thái "Chưa xuất" cho lượt tăng ca.');
      emitLocalMutation(['overtime']);
      await loadData(true);
    } catch (err) {
      toast.error(normalizeApiError(err).message);
    } finally {
      setResettingExportId(null);
    }
  };

  const totalPages = Math.max(1, Math.ceil(total / limit));
  const startItem = total === 0 ? 0 : (page - 1) * limit + 1;
  const endItem = Math.min(total, page * limit);

  return (
    <div className="space-y-4">
      {/* Top Bar: Tabs + Bulk Action + Primary Buttons */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs value={activeTab} onValueChange={handleTabChange}>
          <TabsList>
            <TabsTrigger value="pending">Chờ duyệt ({pendingTotal})</TabsTrigger>
            <TabsTrigger value="processed">Lịch sử / Đã xử lý</TabsTrigger>
          </TabsList>
        </Tabs>

        <div className="flex flex-wrap items-center gap-2">
          {activeTab === 'pending' && selectedIds.length > 0 && (
            <div className="flex items-center gap-2 rounded-md border bg-muted/40 px-3 py-1">
              <span className="text-xs font-medium">Đã chọn {selectedIds.length} bản ghi</span>
              <Button
                variant="ghost"
                size="sm"
                disabled={batchApproving}
                onClick={() => setSelectedIds([])}
              >
                Bỏ chọn
              </Button>
              <Button
                size="sm"
                disabled={batchApproving}
                onClick={() => void handleBatchApprove()}
              >
                {batchApproving ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <CheckCircle2 className="h-3.5 w-3.5" />
                )}
                Duyệt đã chọn ({selectedIds.length})
              </Button>
            </div>
          )}

          <div className="inline-flex items-center">
            <Button
              variant="outline"
              size="sm"
              className="rounded-r-none border-r-0"
              onClick={() => void handleExportExcel(true)}
              disabled={exporting || loading}
            >
              {exporting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Download className="h-3.5 w-3.5" />
              )}
              {exporting ? 'Đang xuất...' : 'Xuất đơn mới (chưa xuất)'}
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="outline"
                  size="sm"
                  className="rounded-l-none px-2"
                  disabled={exporting || loading}
                  aria-label="Tùy chọn xuất Excel tăng ca"
                >
                  <ChevronDown className="h-3.5 w-3.5" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onClick={() => void handleExportExcel(true)}>
                  <Download className="h-4 w-4" />
                  Xuất đơn mới (chưa xuất)
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => void handleExportExcel(false)}>
                  <Download className="h-4 w-4" />
                  Xuất tất cả (kể cả đã xuất)
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setAdjustOpen(true);
              void refreshEmployees();
            }}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            Điều chỉnh giờ nghỉ bù
          </Button>
          <Button size="sm" onClick={() => setAddOpen(true)}>
            <Plus className="h-3.5 w-3.5" />
            Ghi nhận tăng ca (tc)
          </Button>
        </div>
      </div>

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card className="border-t-4 border-t-pink-500 bg-gradient-to-br from-white to-pink-50/70">
          <CardContent className="p-4">
            <div className="text-xs font-medium text-muted-foreground">Tổng số bản ghi</div>
            <div className="mt-1 text-2xl font-bold tracking-tight text-pink-700">{summary.totalRecords}</div>
          </CardContent>
        </Card>
        <Card
          className="cursor-pointer border-t-4 border-t-amber-500 bg-gradient-to-br from-white to-amber-50/70 transition-all hover:shadow-md hover:shadow-amber-200/50"
          onClick={() => handleTabChange('pending')}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') handleTabChange('pending');
          }}
        >
          <CardContent className="p-4">
            <div className="text-xs font-medium text-muted-foreground">Giờ chờ duyệt</div>
            <div className="mt-1 text-2xl font-bold tracking-tight text-amber-700">
              {summary.pendingHours}h
            </div>
          </CardContent>
        </Card>
        <Card className="border-t-4 border-t-emerald-500 bg-gradient-to-br from-white to-emerald-50/70">
          <CardContent className="p-4">
            <div className="text-xs font-medium text-muted-foreground">Giờ đã duyệt</div>
            <div className="mt-1 text-2xl font-bold tracking-tight text-emerald-700">
              {summary.approvedHours}h
            </div>
          </CardContent>
        </Card>
        <Card className="border-t-4 border-t-fuchsia-500 bg-gradient-to-br from-white to-fuchsia-50/70">
          <CardContent className="p-4">
            <div className="text-xs font-medium text-muted-foreground">Nhân sự tăng ca</div>
            <div className="mt-1 text-2xl font-bold tracking-tight text-fuchsia-700">
              {summary.employeeCount} người
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Filter Bar */}
      <div className="space-y-2 rounded-lg border bg-background p-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[220px] flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
            <Input
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Tìm tên NV, mã NV hoặc công việc..."
              className="pl-8 bg-background"
              aria-label="Tìm kiếm tăng ca"
            />
          </div>

          {activeTab === 'processed' && (
            <>
              <Select
                value={processedStatusFilter}
                onValueChange={(val: 'PROCESSED' | 'APPROVED' | 'REJECTED') => {
                  setProcessedStatusFilter(val);
                  setPage(1);
                }}
              >
                <SelectTrigger className="w-44 bg-background" aria-label="Lọc trạng thái">
                  <SelectValue placeholder="Trạng thái" />
                </SelectTrigger>
                <SelectContent>
                  {OVERTIME_PROCESSED_STATUS_OPTIONS.map((opt) => (
                    <SelectItem key={opt.value} value={opt.value}>
                      {opt.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Select
                value={exportStatusFilter}
                onValueChange={(val: 'all' | 'unexported' | 'exported') => {
                  setExportStatusFilter(val);
                  setPage(1);
                }}
              >
                <SelectTrigger className="w-44 bg-background" aria-label="Lọc trạng thái xuất Excel">
                  <SelectValue placeholder="Trạng thái xuất" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Tất cả trạng thái xuất</SelectItem>
                  <SelectItem value="unexported">Chưa xuất Excel</SelectItem>
                  <SelectItem value="exported">Đã xuất Excel</SelectItem>
                </SelectContent>
              </Select>
            </>
          )}

          <Select
            value={teamFilter}
            onValueChange={(val) => {
              setTeamFilter(val);
              setPage(1);
            }}
          >
            <SelectTrigger className="w-44 bg-background" aria-label="Lọc theo tổ">
              <SelectValue placeholder="Tổ" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Tất cả tổ</SelectItem>
              {teams.map((t) => (
                <SelectItem key={t} value={t}>
                  {t}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select
            value={positionFilter}
            onValueChange={(val) => {
              setPositionFilter(val);
              setPage(1);
            }}
          >
            <SelectTrigger className="w-44 bg-background" aria-label="Lọc theo chức vụ">
              <SelectValue placeholder="Chức vụ" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Tất cả chức vụ</SelectItem>
              {positions.map((pos) => (
                <SelectItem key={pos} value={pos}>
                  {pos}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select
            value={employeeFilter}
            onValueChange={(val) => {
              setEmployeeFilter(val);
              setPage(1);
            }}
          >
            <SelectTrigger className="w-48 bg-background" aria-label="Lọc theo nhân viên">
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

          <Select
            value={sourceFilter}
            onValueChange={(val: 'all' | 'ZALO' | 'ADMIN') => {
              setSourceFilter(val);
              setPage(1);
            }}
          >
            <SelectTrigger className="w-36 bg-background" aria-label="Lọc theo nguồn">
              <SelectValue placeholder="Nguồn" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Tất cả nguồn</SelectItem>
              <SelectItem value="ZALO">Zalo</SelectItem>
              <SelectItem value="ADMIN">Web Admin</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <DateInputVn
              value={fromDate}
              onChange={(iso) => {
                setFromDate(iso);
                setPage(1);
              }}
              className="w-36"
              aria-label="Từ ngày"
            />
            <span className="text-xs text-muted-foreground">→</span>
            <DateInputVn
              value={toDate}
              onChange={(iso) => {
                setToDate(iso);
                setPage(1);
              }}
              className="w-36"
              aria-label="Đến ngày"
            />
            <div className="flex flex-wrap items-center gap-1 pl-1">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 px-2.5 text-xs"
                onClick={() => handleApplyPreset('today')}
              >
                Hôm nay
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 px-2.5 text-xs"
                onClick={() => handleApplyPreset('week')}
              >
                Tuần này
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 px-2.5 text-xs"
                onClick={() => handleApplyPreset('month')}
              >
                Tháng này
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 px-2.5 text-xs"
                onClick={() => handleApplyPreset('payroll')}
              >
                Kỳ công 21→21
              </Button>
            </div>
          </div>

          {hasActiveFilters && (
            <Button variant="ghost" size="sm" onClick={handleClearFilters}>
              <RotateCcw className="h-3.5 w-3.5" />
              Xóa bộ lọc
            </Button>
          )}
        </div>
      </div>

      {/* Data Table */}
      <div className="rounded-lg border bg-background">
        {loading ? (
          <div className="p-4">
            <LoadingState rows={5} />
          </div>
        ) : errorMessage ? (
          <div className="p-4">
            <ErrorState
              title="Không tải được lịch sử tăng ca"
              message={errorMessage}
              onRetry={() => void loadData()}
            />
          </div>
        ) : records.length === 0 ? (
          <EmptyState
            className="border-0 py-12"
            icon={<Clock className="h-5 w-5" />}
            title={
              hasActiveFilters
                ? 'Không tìm thấy bản ghi tăng ca phù hợp'
                : activeTab === 'pending'
                  ? 'Không có bản ghi tăng ca nào đang chờ duyệt'
                  : 'Chưa có bản ghi tăng ca nào'
            }
            description={
              hasActiveFilters
                ? 'Thử điều chỉnh hoặc xóa bộ lọc để xem các bản ghi khác.'
                : 'Nhân sự có quyền dk có thể nhắn "tc [Tên 1, Tên 2] [Ngày] [Từ giờ-Đến giờ] [Công việc]" (vd: tc Lưu Văn Công 28/11 17:00-21:00 Sửa máy) trên Zalo hoặc thêm trực tiếp tại đây.'
            }
          />
        ) : (
          <>
            {/* Mobile card list (< md) for thumb-friendly approval */}
            <div className="divide-y md:hidden">
              {records.map((rec) => {
                const isApprovingThis = approvingId === rec.id;
                return (
                  <div key={`mo-${rec.id}`} className="space-y-2 p-3.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-start gap-2.5 min-w-0">
                        {activeTab === 'pending' && (
                          <input
                            type="checkbox"
                            className="mt-1 h-4 w-4 shrink-0 cursor-pointer rounded border-input accent-primary"
                            checked={selectedIds.includes(rec.id)}
                            onChange={() => toggleSelectOne(rec.id)}
                            aria-label={`Chọn bản ghi tăng ca của ${rec.employee?.fullName ?? rec.employeeId}`}
                          />
                        )}
                        <div className="min-w-0">
                          <div className="truncate text-sm font-semibold">{rec.employee?.fullName ?? rec.employeeId}</div>
                          <div className="text-xs text-muted-foreground">
                            {rec.employee?.employeeCode ?? '—'} • {formatDdMmYyyy(rec.workDate)}
                          </div>
                        </div>
                      </div>
                      <Badge variant="default">+{rec.hours}h</Badge>
                    </div>
                    <div className="line-clamp-2 text-xs text-slate-700">{rec.workDescription}</div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <OvertimeStatusBadge status={rec.status} />
                      <Badge variant="outline" className="text-[10px]">
                        {rec.source}
                      </Badge>
                    </div>
                    {rec.status === 'PENDING' && (
                      <div className="flex items-center gap-2 pt-1">
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-9 flex-1 border-emerald-300 text-xs text-emerald-700 hover:bg-emerald-50"
                          disabled={Boolean(approvingId) || batchApproving}
                          onClick={() => void handleApproveOne(rec)}
                        >
                          {isApprovingThis ? (
                            <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Check className="mr-1 h-3.5 w-3.5" />
                          )}
                          Duyệt
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-9 flex-1 border-destructive/40 text-xs text-destructive hover:bg-destructive/10"
                          disabled={Boolean(approvingId) || batchApproving}
                          onClick={() => {
                            setRejectRecord(rec);
                            setRejectOpen(true);
                          }}
                        >
                          <X className="mr-1 h-3.5 w-3.5" />
                          Từ chối
                        </Button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="hidden md:block">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  {activeTab === 'pending' && (
                    <TableHead className="w-10">
                      <input
                        type="checkbox"
                        className="h-4 w-4 cursor-pointer rounded border-input accent-primary"
                        checked={allCurrentSelected}
                        onChange={toggleSelectAll}
                        aria-label="Chọn tất cả bản ghi trên trang"
                      />
                    </TableHead>
                  )}
                  <TableHead>
                    <button
                      type="button"
                      onClick={() => handleSort('workDate')}
                      className="inline-flex items-center font-medium hover:text-foreground"
                    >
                      Ngày tăng ca
                      {renderSortIcon('workDate')}
                    </button>
                  </TableHead>
                  <TableHead>Mã NV</TableHead>
                  <TableHead>
                    <button
                      type="button"
                      onClick={() => handleSort('employeeName')}
                      className="inline-flex items-center font-medium hover:text-foreground"
                    >
                      Họ và tên
                      {renderSortIcon('employeeName')}
                    </button>
                  </TableHead>
                  <TableHead>Tổ</TableHead>
                  <TableHead>Khung giờ</TableHead>
                  <TableHead>
                    <button
                      type="button"
                      onClick={() => handleSort('hours')}
                      className="inline-flex items-center font-medium hover:text-foreground"
                    >
                      Số giờ
                      {renderSortIcon('hours')}
                    </button>
                  </TableHead>
                  <TableHead>Nội dung công việc</TableHead>
                  <TableHead>Nguồn</TableHead>
                  <TableHead>
                    <button
                      type="button"
                      onClick={() => handleSort('createdAt')}
                      className="inline-flex items-center font-medium hover:text-foreground"
                    >
                      Ngày tạo
                      {renderSortIcon('createdAt')}
                    </button>
                  </TableHead>
                  <TableHead>Trạng thái</TableHead>
                  <TableHead className="text-right">Thao tác</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {records.map((rec) => {
                  const isApprovingThis = approvingId === rec.id;
                  return (
                    <TableRow key={rec.id}>
                      {activeTab === 'pending' && (
                        <TableCell>
                          <input
                            type="checkbox"
                            className="h-4 w-4 cursor-pointer rounded border-input accent-primary"
                            checked={selectedIds.includes(rec.id)}
                            onChange={() => toggleSelectOne(rec.id)}
                            aria-label={`Chọn bản ghi tăng ca của ${rec.employee?.fullName ?? rec.employeeId}`}
                          />
                        </TableCell>
                      )}
                      <TableCell className="whitespace-nowrap text-xs font-medium">
                        {formatDdMmYyyy(rec.workDate)}
                      </TableCell>
                      <TableCell className="font-medium">
                        {rec.employee?.employeeCode ?? '—'}
                      </TableCell>
                      <TableCell>{rec.employee?.fullName ?? rec.employeeId}</TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {rec.employee?.teamName || '—'}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-xs font-medium">
                        {rec.startTime && rec.endTime ? `${rec.startTime} - ${rec.endTime}` : '—'}
                      </TableCell>
                      <TableCell>
                        <Badge variant="default">+{rec.hours}h</Badge>
                      </TableCell>
                      <TableCell className="max-w-xs text-sm">
                        <span className="line-clamp-2" title={rec.workDescription}>
                          {rec.workDescription}
                        </span>
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline">{rec.source}</Badge>
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                        {formatShortDateTimeVn(rec.createdAt)}
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-col items-start gap-1">
                          <OvertimeStatusBadge status={rec.status} />
                          {rec.status === 'APPROVED' && (
                            rec.exportedAt ? (
                              <div className="flex items-center gap-1">
                                <Badge
                                  variant="outline"
                                  className="border-emerald-300 bg-emerald-50 px-1.5 py-0 text-[10px] font-medium text-emerald-700"
                                  title={`Đã xuất lúc ${formatShortDateTimeVn(rec.exportedAt)}${rec.exportedByName ? ` bởi ${rec.exportedByName}` : ''}`}
                                >
                                  Đã xuất
                                </Badge>
                                <button
                                  type="button"
                                  disabled={resettingExportId === rec.id}
                                  onClick={() => void handleResetExportStatus(rec)}
                                  className="rounded p-0.5 text-muted-foreground transition-colors hover:bg-pink-100 hover:text-pink-700 disabled:opacity-50"
                                  title="Đặt lại chưa xuất"
                                  aria-label={`Đặt lại chưa xuất cho bản ghi ${rec.id}`}
                                >
                                  {resettingExportId === rec.id ? (
                                    <Loader2 className="h-3 w-3 animate-spin" />
                                  ) : (
                                    <RotateCcw className="h-3 w-3" />
                                  )}
                                </button>
                              </div>
                            ) : (
                              <Badge
                                variant="outline"
                                className="border-rose-300 bg-rose-50 px-1.5 py-0 text-[10px] font-medium text-rose-700"
                              >
                                Chưa xuất
                              </Badge>
                            )
                          )}
                        </div>
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="inline-flex items-center gap-1">
                          {rec.status === 'PENDING' && (
                            <>
                              <Button
                                variant="ghost"
                                size="sm"
                                className="text-emerald-700 hover:bg-emerald-50 hover:text-emerald-800"
                                disabled={Boolean(approvingId) || batchApproving}
                                onClick={() => void handleApproveOne(rec)}
                                aria-label={`Duyệt tăng ca ${rec.id}`}
                              >
                                {isApprovingThis ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <Check className="h-3.5 w-3.5" />
                                )}
                                Duyệt
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                                disabled={Boolean(approvingId) || batchApproving}
                                onClick={() => {
                                  setRejectRecord(rec);
                                  setRejectOpen(true);
                                }}
                                aria-label={`Từ chối tăng ca ${rec.id}`}
                              >
                                <X className="h-3.5 w-3.5" />
                                Từ chối
                              </Button>
                            </>
                          )}
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => {
                              setDetailRecord(rec);
                              setDetailOpen(true);
                            }}
                            aria-label={`Chi tiết tăng ca ${rec.id}`}
                          >
                            <Eye className="h-3.5 w-3.5" />
                            Chi tiết
                          </Button>
                          {rec.status !== 'REJECTED' && (
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => openEditModal(rec)}
                              aria-label={`Sửa tăng ca ${rec.id}`}
                            >
                              <Pencil className="h-3.5 w-3.5" />
                              Sửa
                            </Button>
                          )}
                          <Button
                            variant="ghost"
                            size="sm"
                            className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                            onClick={() => void handleDeleteOvertime(rec)}
                            aria-label={`Xóa tăng ca ${rec.id}`}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            Xóa
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
            </div>
          </>
        )}

        {!loading && !errorMessage && total > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-3 text-xs text-muted-foreground">
            <span>
              Hiển thị {startItem}–{endItem} trên tổng {total} bản ghi
            </span>
            <div className="flex items-center gap-2">
              <Select
                value={String(limit)}
                onValueChange={(val) => {
                  setLimit(Number(val));
                  setPage(1);
                }}
              >
                <SelectTrigger className="h-8 w-24 bg-background" aria-label="Số dòng mỗi trang">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="20">20 / trang</SelectItem>
                  <SelectItem value="50">50 / trang</SelectItem>
                  <SelectItem value="100">100 / trang</SelectItem>
                </SelectContent>
              </Select>
              <Button
                variant="outline"
                size="sm"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                Trước
              </Button>
              <span className="px-1">
                Trang {page} / {totalPages}
              </span>
              <Button
                variant="outline"
                size="sm"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              >
                Sau
                <ChevronRight className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        )}
      </div>

      {/* DETAIL DIALOG */}
      <OvertimeDetailDialog
        record={detailRecord}
        open={detailOpen}
        onOpenChange={setDetailOpen}
        onApproved={(recordId) => {
          if (activeTab === 'pending') removeRecordsLocally([recordId]);
          emitLocalMutation(['overtime', 'work_schedules', 'timesheets', 'employees']);
          void loadData(true);
        }}
        onRequestReject={(rec) => {
          setRejectRecord(rec);
          setRejectOpen(true);
        }}
      />

      {/* REJECT DIALOG */}
      <OvertimeRejectDialog
        record={rejectRecord}
        open={rejectOpen}
        onOpenChange={setRejectOpen}
        onRejected={(recordId) => {
          if (activeTab === 'pending') removeRecordsLocally([recordId]);
          emitLocalMutation(['overtime', 'work_schedules', 'timesheets', 'employees']);
          void loadData(true);
        }}
      />

      {/* ADD OVERTIME MODAL */}
      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Ghi nhận Tăng ca (cộng giờ nghỉ bù)</DialogTitle>
          </DialogHeader>
          <form onSubmit={(e) => void handleCreateOvertime(e)} className="space-y-3">
            <div className="rounded-md border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs text-emerald-800">
              Quản lý ghi nhận trực tiếp trên Web sẽ tự động duyệt và cộng giờ vào quỹ nghỉ bù ngay.
            </div>
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="block text-xs font-medium">
                  Chọn nhân viên ({selectedCodes.length} đã chọn) *
                </label>
                {selectedCodes.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedCodes([])}
                    className="text-xs text-muted-foreground hover:text-foreground"
                  >
                    Bỏ chọn tất cả
                  </button>
                )}
              </div>
              <Input
                value={empFilter}
                onChange={(e) => setEmpFilter(e.target.value)}
                placeholder="Tìm nhanh theo tên, tổ hoặc mã NV..."
              />
              <div className="max-h-40 overflow-y-auto rounded-md border p-2 space-y-1">
                {employees
                  .filter((emp) => matchesEmployeeQuery(emp, empFilter))
                  .map((emp) => {
                    const checked = selectedCodes.includes(emp.employeeCode);
                    return (
                      <label
                        key={emp.id}
                        className="flex items-center gap-2 rounded px-1.5 py-1 text-xs cursor-pointer hover:bg-muted/50"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleSelectedEmployee(emp.employeeCode)}
                          className="h-3.5 w-3.5"
                        />
                        <span className="font-medium">{emp.fullName}</span>
                        <span className="text-muted-foreground">
                          ({emp.employeeCode}
                          {emp.teamName ? ` • ${emp.teamName}` : ''})
                        </span>
                      </label>
                    );
                  })}
              </div>
              <Input
                value={codesText}
                onChange={(e) => setCodesText(e.target.value)}
                placeholder="Hoặc gõ thêm Tên / Mã NV cách nhau dấu phẩy (vd: Lưu Văn Công, Hoàng Văn Thiết)"
              />
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-1">
                <label className="block text-xs font-medium">Ngày tăng ca *</label>
                <DateInputVn
                  value={workDate}
                  onChange={setWorkDate}
                  className="w-full"
                  required
                />
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-medium">Từ giờ *</label>
                <Input
                  type="time"
                  value={startTime}
                  onChange={(e) => setStartTime(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-medium">Đến giờ *</label>
                <Input
                  type="time"
                  value={endTime}
                  onChange={(e) => setEndTime(e.target.value)}
                  required
                />
              </div>
            </div>
            <div className="flex items-center justify-between rounded-md border bg-muted/40 px-3 py-2 text-xs">
              <span className="text-muted-foreground">Thời gian tăng ca (tự động tính):</span>
              {addDuration ? (
                <span className="font-semibold text-primary">
                  +{addDuration.hours}h{addDuration.overnight ? ' (qua đêm)' : ''}
                </span>
              ) : (
                <span className="text-destructive">Giờ kết thúc phải khác giờ bắt đầu</span>
              )}
            </div>
            <div className="space-y-1">
              <label className="block text-xs font-medium">Công việc thực hiện *</label>
              <Input
                value={workDesc}
                onChange={(e) => setWorkDesc(e.target.value)}
                placeholder="vd: Sửa máy cắt green hố 7"
                required
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setAddOpen(false)}>
                Hủy
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? 'Đang lưu...' : 'Lưu tăng ca'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* ADJUST COMP HOURS MODAL */}
      <Dialog
        open={adjustOpen}
        onOpenChange={(open) => {
          setAdjustOpen(open);
          if (!open) setAdjustEmpFilter('');
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Điều chỉnh quỹ giờ nghỉ bù</DialogTitle>
          </DialogHeader>
          <form onSubmit={(e) => void handleAdjust(e)} className="space-y-3">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className="block text-xs font-medium">Nhân viên *</label>
                {selectedAdjustEmp && (
                  <span className="text-xs font-medium text-primary truncate">
                    Đang chọn: {selectedAdjustEmp.employeeCode} - {selectedAdjustEmp.fullName} (
                    {selectedAdjustEmp.compHoursAvailable ?? 0}h)
                  </span>
                )}
              </div>
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
                <Input
                  value={adjustEmpFilter}
                  onChange={(e) => {
                    const next = e.target.value;
                    setAdjustEmpFilter(next);
                    const matches = employees.filter((emp) => matchesEmployeeQuery(emp, next));
                    if (matches.length === 1) {
                      setAdjustEmpId(matches[0]!.id);
                    }
                  }}
                  placeholder="Nhập tên, mã NV hoặc tổ để tìm nhanh (không dấu được)..."
                  className="pl-8"
                  autoFocus
                />
              </div>
              <div className="max-h-44 overflow-y-auto rounded-md border p-1 space-y-0.5">
                {filteredAdjustEmployees.length === 0 ? (
                  <p className="px-2 py-3 text-center text-xs text-muted-foreground">
                    Không tìm thấy nhân viên phù hợp.
                  </p>
                ) : (
                  filteredAdjustEmployees.map((emp) => {
                    const isSelected = emp.id === adjustEmpId;
                    return (
                      <button
                        key={emp.id}
                        type="button"
                        onClick={() => setAdjustEmpId(emp.id)}
                        className={`flex w-full items-center justify-between rounded px-2 py-1.5 text-left text-xs transition-colors ${
                          isSelected
                            ? 'bg-primary/10 font-medium text-primary'
                            : 'hover:bg-muted/60 text-foreground'
                        }`}
                      >
                        <span className="flex items-center gap-1.5 truncate">
                          <Check
                            className={`h-3.5 w-3.5 shrink-0 ${isSelected ? 'opacity-100' : 'opacity-0'}`}
                          />
                          <span className="truncate">
                            {emp.employeeCode} - {emp.fullName}
                            {emp.teamName ? ` (${emp.teamName})` : ''}
                          </span>
                        </span>
                        <span className="ml-2 shrink-0 text-muted-foreground">
                          Hiện còn: {emp.compHoursAvailable ?? 0}h
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </div>
            <div className="space-y-1">
              <label className="block text-xs font-medium">Số giờ điều chỉnh (+ tăng / - giảm) *</label>
              <Input
                value={deltaHours}
                onChange={(e) => setDeltaHours(e.target.value)}
                placeholder="vd: 2 hoặc -1.5"
                required
              />
            </div>
            <div className="space-y-1">
              <label className="block text-xs font-medium">Lý do điều chỉnh *</label>
              <Input
                value={adjustReason}
                onChange={(e) => setAdjustReason(e.target.value)}
                placeholder="vd: Nhập số dư giờ nghỉ bù đầu kỳ"
                required
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setAdjustOpen(false)}>
                Hủy
              </Button>
              <Button type="submit" disabled={adjusting}>
                {adjusting ? 'Đang lưu...' : 'Xác nhận'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* EDIT OVERTIME MODAL */}
      <Dialog open={Boolean(editingRec)} onOpenChange={(o) => !o && setEditingRec(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              Sửa bản ghi tăng ca (
              {editingRec?.employee
                ? `${editingRec.employee.employeeCode} - ${editingRec.employee.fullName}`
                : (editingRec?.employeeId ?? '')}
              )
            </DialogTitle>
          </DialogHeader>
          <form onSubmit={(e) => void handleUpdateOvertime(e)} className="space-y-3">
            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-1">
                <label className="block text-xs font-medium">Ngày tăng ca *</label>
                <DateInputVn
                  value={editDate}
                  onChange={setEditDate}
                  className="w-full"
                  required
                />
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-medium">Từ giờ</label>
                <Input
                  type="time"
                  value={editStartTime}
                  onChange={(e) => setEditStartTime(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <label className="block text-xs font-medium">Đến giờ</label>
                <Input
                  type="time"
                  value={editEndTime}
                  onChange={(e) => setEditEndTime(e.target.value)}
                />
              </div>
            </div>
            {editStartTime || editEndTime ? (
              <div className="flex items-center justify-between rounded-md border bg-muted/40 px-3 py-2 text-xs">
                <span className="text-muted-foreground">Thời gian tăng ca (tự động tính):</span>
                {editDuration ? (
                  <span className="font-semibold text-primary">
                    +{editDuration.hours}h{editDuration.overnight ? ' (qua đêm)' : ''}
                  </span>
                ) : (
                  <span className="text-destructive">Cần nhập đủ Từ giờ và Đến giờ khác nhau</span>
                )}
              </div>
            ) : (
              <div className="space-y-1">
                <label className="block text-xs font-medium">Số giờ tăng ca (bản ghi cũ) *</label>
                <Input
                  value={editHours}
                  onChange={(e) => setEditHours(e.target.value)}
                  required
                />
              </div>
            )}
            <div className="space-y-1">
              <label className="block text-xs font-medium">Công việc thực hiện *</label>
              <Input
                value={editDesc}
                onChange={(e) => setEditDesc(e.target.value)}
                required
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setEditingRec(null)}>
                Hủy
              </Button>
              <Button type="submit" disabled={editSaving}>
                {editSaving ? 'Đang lưu...' : 'Lưu thay đổi'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
