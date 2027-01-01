import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Ban,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  Loader2,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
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
import { DateInputVn } from '@/components/ui/date-input-vn';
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
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingState } from '@/components/common/LoadingState';
import { LeaveRequestDetailDialog } from '@/components/leave-requests/leave-request-detail-dialog';
import { LeaveRequestFormDialog } from '@/components/leave-requests/leave-request-form-dialog';
import {
  formatLeaveDuration,
  LEAVE_TYPE_OPTIONS,
  LeaveRequestStatusBadge,
} from '@/components/leave-requests/leave-request-status-badge';
import { emitLocalMutation, useRealtimeRefresh } from '@/contexts/RealtimeContext';
import { useAuth } from '@/hooks/use-auth';
import { formatShortDateTimeVn as formatShortDateTime } from '@/lib/date-vn';
import { adminUserService } from '@/services/admin-user.service';
import { normalizeApiError } from '@/services/api.client';
import { employeeService } from '@/services/employee.service';
import { leaveRequestService } from '@/services/leave-request.service';
import { workScheduleService } from '@/services/work-schedule.service';
import type { LeaveStatus, LeaveType } from '@/types/api.types';
import type { Employee } from '@/types/employee.types';
import type {
  LeaveRequest,
  LeaveRequestListParams,
} from '@/types/leave-request.types';

const PAGE_LIMIT = 50;

type LeaveTabKey = 'pending' | 'approved' | 'rejected' | 'cancelled';

function parseLeaveTab(raw: string | null): LeaveTabKey {
  if (raw === 'approved') return 'approved';
  if (raw === 'rejected') return 'rejected';
  if (raw === 'cancelled') return 'cancelled';
  return 'pending';
}

export function LeaveRequestsPage() {
  const { user } = useAuth();
  const isSuperAdmin = user?.role === 'SUPER_ADMIN';
  const [searchParams, setSearchParams] = useSearchParams();

  const [activeTab, setActiveTab] = useState<LeaveTabKey>(() => {
    const t = searchParams.get('tab');
    if (t === 'approved' && searchParams.get('status') === 'REJECTED') return 'rejected';
    return parseLeaveTab(t);
  });
  const [requests, setRequests] = useState<LeaveRequest[]>([]);
  const [departments, setDepartments] = useState<string[]>([]);
  const [positions, setPositions] = useState<string[]>([]);
  const [total, setTotal] = useState(0);
  const [tabCounts, setTabCounts] = useState<{
    pending: number;
    approved: number;
    rejected: number;
    cancelled: number;
  } | null>(null);
  const [page, setPage] = useState(1);

  const [exportStatusFilter, setExportStatusFilter] = useState<'all' | 'unexported' | 'exported'>(() => {
    const e = searchParams.get('exportStatus');
    return e === 'unexported' || e === 'exported' ? e : 'all';
  });
  const [typeFilter, setTypeFilter] = useState<LeaveType | 'all'>(
    () => (searchParams.get('type') as LeaveType | null) || 'all',
  );
  const [departmentFilter, setDepartmentFilter] = useState<string>(
    () => searchParams.get('department') || 'all',
  );
  const [positionFilter, setPositionFilter] = useState<string>(
    () => searchParams.get('position') || 'all',
  );
  const [employeeFilter, setEmployeeFilter] = useState<string>(
    () => searchParams.get('employeeId') || 'all',
  );
  const [fromDate, setFromDate] = useState(() => searchParams.get('from') || '');
  const [toDate, setToDate] = useState(() => searchParams.get('to') || '');

  // Keep key filters persisted in URL so F5 preserves view state
  useEffect(() => {
    const next = new URLSearchParams();
    if (activeTab !== 'pending') next.set('tab', activeTab);
    if (exportStatusFilter !== 'all') next.set('exportStatus', exportStatusFilter);
    if (typeFilter !== 'all') next.set('type', typeFilter);
    if (departmentFilter !== 'all') next.set('department', departmentFilter);
    if (positionFilter !== 'all') next.set('position', positionFilter);
    if (employeeFilter !== 'all') next.set('employeeId', employeeFilter);
    if (fromDate) next.set('from', fromDate);
    if (toDate) next.set('to', toDate);
    setSearchParams(next, { replace: true });
  }, [
    activeTab,
    exportStatusFilter,
    typeFilter,
    departmentFilter,
    positionFilter,
    employeeFilter,
    fromDate,
    toDate,
    setSearchParams,
  ]);

  const [employees, setEmployees] = useState<Employee[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [batchApproving, setBatchApproving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [resettingExportId, setResettingExportId] = useState<string | null>(null);

  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const fetchSeqRef = useRef(0);

  const [detailOpen, setDetailOpen] = useState(false);
  const [selectedRequestId, setSelectedRequestId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editingRequest, setEditingRequest] = useState<LeaveRequest | null>(null);
  const [scheduleCellMap, setScheduleCellMap] = useState<Map<string, { value: string; isManual: boolean }>>(() => new Map());

  // Load employees & departments for filters
  useEffect(() => {
    void employeeService
      .listAll({ isActive: 'true' })
      .then(setEmployees)
      .catch(() => {
        // Non-critical for initial page render
      });
    if (isSuperAdmin) {
      void adminUserService
        .listDepartments()
        .then(setDepartments)
        .catch(() => {});
    }
  }, [isSuperAdmin]);

  useEffect(() => {
    let cancelled = false;
    const deptParam =
      isSuperAdmin && departmentFilter !== 'all' ? departmentFilter : undefined;
    void adminUserService
      .listPositions(deptParam)
      .then((list) => {
        if (!cancelled) setPositions(list);
      })
      .catch(() => {
        if (!cancelled) setPositions([]);
      });
    return () => {
      cancelled = true;
    };
  }, [isSuperAdmin, departmentFilter]);

  const fetchRequests = useCallback(async (silent = false) => {
    const seq = ++fetchSeqRef.current;
    if (!silent) {
      setLoading(true);
      setErrorMessage(null);
    }
    try {
      const effectiveStatus: LeaveStatus =
        activeTab === 'pending'
          ? 'PENDING'
          : activeTab === 'approved'
            ? 'APPROVED'
            : activeTab === 'rejected'
              ? 'REJECTED'
              : 'CANCELLED';
      const params: LeaveRequestListParams = {
        page,
        limit: PAGE_LIMIT,
        status: effectiveStatus,
      };
      if (typeFilter !== 'all') params.leaveType = typeFilter;
      if (isSuperAdmin && departmentFilter !== 'all') params.department = departmentFilter;
      if (positionFilter !== 'all') params.position = positionFilter;
      if (employeeFilter !== 'all') params.employeeId = employeeFilter;
      if (fromDate) params.from = fromDate;
      if (toDate) params.to = toDate;
      if (activeTab === 'approved' && exportStatusFilter !== 'all') {
        params.exportStatus = exportStatusFilter;
      }

      const res = await leaveRequestService.list(params);
      if (seq !== fetchSeqRef.current) return;

      const nextData = Array.isArray(res.data) ? res.data : [];
      const nextTotal = res.meta?.total ?? 0;

      if (nextData.length === 0 && page > 1 && nextTotal > 0) {
        setPage(Math.max(1, Math.ceil(nextTotal / PAGE_LIMIT)));
        return;
      }

      setRequests(nextData);
      setTotal(nextTotal);
      if (silent) {
        const nextIdSet = new Set(nextData.map((r) => r.id));
        setSelectedIds((prev) => {
          const filtered = prev.filter((id) => nextIdSet.has(id));
          return filtered.length === prev.length ? prev : filtered;
        });
      } else {
        setSelectedIds([]);
      }
      if (res.meta?.counts) {
        setTabCounts(res.meta.counts);
      }
    } catch (error) {
      if (seq !== fetchSeqRef.current) return;
      if (!silent) {
        const normalized = normalizeApiError(error);
        setErrorMessage(normalized.message);
      }
    } finally {
      if (!silent && seq === fetchSeqRef.current) {
        setLoading(false);
      }
    }
  }, [
    activeTab,
    page,
    typeFilter,
    isSuperAdmin,
    departmentFilter,
    positionFilter,
    employeeFilter,
    fromDate,
    toDate,
    exportStatusFilter,
  ]);

  useEffect(() => {
    void fetchRequests();
  }, [fetchRequests]);

  useRealtimeRefresh(
    ['leave_requests', 'work_schedules'],
    () => fetchRequests(true),
    { paused: detailOpen || formOpen || batchApproving || selectedIds.length > 0 },
  );

  // Cross-check pending requests against actual Work Schedule cells to flag already-scheduled duplicates
  // Deduplicated by ISO weekKey so multiple requests in the same week only fetch once.
  useEffect(() => {
    if (activeTab !== 'pending' || requests.length === 0) {
      setScheduleCellMap(new Map());
      return;
    }
    const toIsoWeekKey = (isoDate: string): string => {
      const [y, m, d] = isoDate.split('-').map(Number);
      const dt = new Date(Date.UTC(y || 2026, (m || 1) - 1, d || 1));
      const dayNum = dt.getUTCDay() || 7;
      dt.setUTCDate(dt.getUTCDate() + 4 - dayNum);
      const yearStart = new Date(Date.UTC(dt.getUTCFullYear(), 0, 1));
      const weekNo = Math.ceil((((dt.getTime() - yearStart.getTime()) / 86400000) + 1) / 7);
      return `${dt.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
    };
    const weekRepresentativeDate = new Map<string, string>();
    for (const r of requests) {
      const wk = toIsoWeekKey(r.startDate);
      if (!weekRepresentativeDate.has(wk)) {
        weekRepresentativeDate.set(wk, r.startDate);
      }
    }
    const repDates = Array.from(weekRepresentativeDate.values()).slice(0, 3);
    let cancelled = false;
    void Promise.all(
      repDates.map((date) =>
        workScheduleService
          .getWeek({ department: user?.department ?? 'BD', date })
          .catch(() => null),
      ),
    ).then((weeks) => {
      if (cancelled) return;
      const map = new Map<string, { value: string; isManual: boolean }>();
      for (const wk of weeks) {
        if (!wk || !wk.hasTemplate) continue;
        for (const r of wk.rows) {
          for (const c of r.cells) {
            const val = c.effectiveValue.trim();
            if (!val) continue;
            if (r.employeeId) {
              map.set(`${r.employeeId}|${c.date}`, { value: val, isManual: Boolean(c.isManualOverride) });
            }
            if (r.employeeCode) {
              map.set(`code:${r.employeeCode.toUpperCase()}|${c.date}`, { value: val, isManual: Boolean(c.isManualOverride) });
            }
          }
        }
      }
      setScheduleCellMap(map);
    });
    return () => {
      cancelled = true;
    };
  }, [activeTab, requests, user?.department]);

  const hasActiveFilters =
    (activeTab === 'approved' && exportStatusFilter !== 'all') ||
    typeFilter !== 'all' ||
    departmentFilter !== 'all' ||
    positionFilter !== 'all' ||
    employeeFilter !== 'all' ||
    fromDate !== '' ||
    toDate !== '';

  const handleClearFilters = () => {
    setExportStatusFilter('all');
    setTypeFilter('all');
    setDepartmentFilter('all');
    setPositionFilter('all');
    setEmployeeFilter('all');
    setFromDate('');
    setToDate('');
    setPage(1);
  };

  const handleTabChange = (val: string) => {
    const next = parseLeaveTab(val);
    setActiveTab(next);
    setSelectedIds([]);
    setPage(1);
  };

  const handleOpenDetail = (id: string) => {
    setSelectedRequestId(id);
    setDetailOpen(true);
  };

  const handleOpenCreate = () => {
    setEditingRequest(null);
    setFormOpen(true);
  };

  const handleOpenEdit = (req: LeaveRequest) => {
    setEditingRequest(req);
    setFormOpen(true);
  };

  const handleCancelRequest = async (req: LeaveRequest) => {
    const label = req.employee
      ? `${req.employee.employeeCode} - ${req.employee.fullName}`
      : req.employeeId;
    const reason = window.prompt(
      `Nhập lý do hủy đơn nghỉ của "${label}" (${formatDdMmYyyy(req.startDate)}):`,
      'Quản trị viên hủy đơn',
    );
    if (reason === null) return;
    try {
      await leaveRequestService.cancel(req.id, reason.trim() || 'Quản trị viên hủy đơn');
      toast.success('Đã hủy đơn và chuyển sang tab "Đã hủy".');
      if (activeTab !== 'cancelled') {
        setRequests((prev) => prev.filter((r) => r.id !== req.id));
        setSelectedIds((prev) => prev.filter((id) => id !== req.id));
        setTotal((prev) => Math.max(0, prev - 1));
      }
      emitLocalMutation(['leave_requests', 'work_schedules', 'timesheets', 'leave_ledger', 'employees']);
      await fetchRequests(true);
    } catch (error) {
      toast.error(normalizeApiError(error).message);
    }
  };

  const handleDeleteRequest = async (req: LeaveRequest) => {
    const label = req.employee
      ? `${req.employee.employeeCode} - ${req.employee.fullName}`
      : req.employeeId;
    if (!window.confirm(`Xác nhận xóa đơn xin nghỉ của "${label}" (${formatDdMmYyyy(req.startDate)})?`)) {
      return;
    }
    try {
      await leaveRequestService.delete(req.id);
      toast.success('Đã xóa đơn xin nghỉ.');
      setRequests((prev) => prev.filter((r) => r.id !== req.id));
      setSelectedIds((prev) => prev.filter((id) => id !== req.id));
      setTotal((prev) => Math.max(0, prev - 1));
      emitLocalMutation(['leave_requests', 'work_schedules', 'timesheets', 'leave_ledger', 'employees']);
      await fetchRequests(true);
    } catch (error) {
      toast.error(normalizeApiError(error).message);
    }
  };

  const allCurrentSelected =
    activeTab === 'pending' &&
    requests.length > 0 &&
    requests.every((r) => selectedIds.includes(r.id));

  const toggleSelectAll = () => {
    if (allCurrentSelected) {
      setSelectedIds([]);
    } else {
      setSelectedIds(requests.map((r) => r.id));
    }
  };

  const toggleSelectOne = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleBatchApprove = async () => {
    if (selectedIds.length === 0 || batchApproving) return;
    setBatchApproving(true);
    try {
      const res = await leaveRequestService.batchApprove(selectedIds);
      if (res.approvedCount > 0) {
        toast.success(`Đã duyệt thành công ${res.approvedCount} đơn nghỉ.`);
        const approvedIdSet = new Set(res.approved.map((item) => item.id));
        if (activeTab === 'pending' && approvedIdSet.size > 0) {
          setRequests((prev) => prev.filter((r) => !approvedIdSet.has(r.id)));
          setSelectedIds((prev) => prev.filter((id) => !approvedIdSet.has(id)));
          setTotal((prev) => Math.max(0, prev - approvedIdSet.size));
          setTabCounts((prev) =>
            prev
              ? {
                  ...prev,
                  pending: Math.max(0, prev.pending - approvedIdSet.size),
                  approved: prev.approved + approvedIdSet.size,
                }
              : prev,
          );
        }
        emitLocalMutation(['leave_requests', 'work_schedules', 'timesheets', 'leave_ledger', 'employees']);
      }
      if (res.failedCount > 0) {
        toast.error(
          `${res.failedCount} đơn không thể duyệt: ${res.failed[0]?.message ?? 'Lỗi nghiệp vụ'}`
        );
      }
      await fetchRequests(true);
    } catch (error) {
      toast.error(normalizeApiError(error).message);
    } finally {
      setBatchApproving(false);
    }
  };

  const handleExportApprovedExcel = async (onlyUnexported: boolean) => {
    if (exporting) return;
    if (fromDate && toDate && fromDate > toDate) {
      toast.error('Ngày bắt đầu không được lớn hơn ngày kết thúc.');
      return;
    }
    setExporting(true);
    try {
      const { exportedCount } = await leaveRequestService.downloadApprovedExcel({
        leaveType: typeFilter !== 'all' ? typeFilter : undefined,
        department: isSuperAdmin && departmentFilter !== 'all' ? departmentFilter : undefined,
        position: positionFilter !== 'all' ? positionFilter : undefined,
        employeeId: employeeFilter !== 'all' ? employeeFilter : undefined,
        from: fromDate || undefined,
        to: toDate || undefined,
        onlyUnexported,
      });
      toast.success(
        onlyUnexported
          ? `Đã xuất ${exportedCount} đơn mới và đánh dấu đã xuất.`
          : `Đã xuất tất cả ${exportedCount} đơn xin nghỉ đã duyệt.`,
      );
      emitLocalMutation(['leave_requests']);
      await fetchRequests(true);
    } catch (error) {
      toast.error(normalizeApiError(error).message);
    } finally {
      setExporting(false);
    }
  };

  const handleResetExportStatus = async (req: LeaveRequest) => {
    setResettingExportId(req.id);
    try {
      await leaveRequestService.resetExport([req.id]);
      toast.success('Đã đặt lại trạng thái "Chưa xuất" cho đơn nghỉ.');
      emitLocalMutation(['leave_requests']);
      await fetchRequests(true);
    } catch (error) {
      toast.error(normalizeApiError(error).message);
    } finally {
      setResettingExportId(null);
    }
  };

  const totalPages = Math.max(1, Math.ceil(total / PAGE_LIMIT));
  const startItem = total === 0 ? 0 : (page - 1) * PAGE_LIMIT + 1;
  const endItem = Math.min(total, page * PAGE_LIMIT);

  return (
    <div className="space-y-4">
      {/* Tabs + Create + Bulk Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs value={activeTab} onValueChange={handleTabChange}>
          <TabsList>
            <TabsTrigger value="pending">
              Chờ duyệt{tabCounts ? ` (${tabCounts.pending})` : ''}
            </TabsTrigger>
            <TabsTrigger value="approved">
              Đã duyệt{tabCounts ? ` (${tabCounts.approved})` : ''}
            </TabsTrigger>
            <TabsTrigger value="rejected">
              Bị từ chối{tabCounts ? ` (${tabCounts.rejected})` : ''}
            </TabsTrigger>
            <TabsTrigger value="cancelled">
              Đã hủy{tabCounts ? ` (${tabCounts.cancelled})` : ''}
            </TabsTrigger>
          </TabsList>
        </Tabs>

        <div className="flex flex-wrap items-center gap-2">
          {activeTab === 'pending' && selectedIds.length > 0 && (
            <div className="flex items-center gap-2 rounded-md border bg-muted/40 px-3 py-1.5">
              <span className="text-sm font-medium">
                Đã chọn {selectedIds.length} đơn
              </span>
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
                Duyệt hàng loạt ({selectedIds.length})
              </Button>
            </div>
          )}
          {activeTab === 'approved' && (
            <div className="inline-flex items-center">
              <Button
                variant="outline"
                size="sm"
                className="rounded-r-none border-r-0"
                disabled={exporting || loading}
                onClick={() => void handleExportApprovedExcel(true)}
              >
                {exporting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Download className="h-4 w-4" />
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
                    aria-label="Tùy chọn xuất Excel"
                  >
                    <ChevronDown className="h-4 w-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onClick={() => void handleExportApprovedExcel(true)}>
                    <Download className="h-4 w-4" />
                    Xuất đơn mới (chưa xuất)
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => void handleExportApprovedExcel(false)}>
                    <Download className="h-4 w-4" />
                    Xuất tất cả (kể cả đã xuất)
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          )}
          <Button size="sm" onClick={handleOpenCreate}>
            <Plus className="h-4 w-4" />
            Thêm đơn xin nghỉ
          </Button>
        </div>
      </div>

      {/* Filters Bar */}
      <div className="flex flex-wrap items-center gap-2">
        {activeTab === 'approved' && (
          <Select
            value={exportStatusFilter}
            onValueChange={(val: 'all' | 'unexported' | 'exported') => {
              setExportStatusFilter(val);
              setPage(1);
            }}
          >
            <SelectTrigger className="w-44 bg-background" aria-label="Lọc theo trạng thái xuất Excel">
              <SelectValue placeholder="Trạng thái xuất" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Tất cả trạng thái xuất</SelectItem>
              <SelectItem value="unexported">Chưa xuất Excel</SelectItem>
              <SelectItem value="exported">Đã xuất Excel</SelectItem>
            </SelectContent>
          </Select>
        )}

        <Select
          value={typeFilter}
          onValueChange={(val: LeaveType | 'all') => {
            setTypeFilter(val);
            setPage(1);
          }}
        >
          <SelectTrigger className="w-44 bg-background" aria-label="Lọc theo loại nghỉ">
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

        {isSuperAdmin && departments.length > 1 ? (
          <Select
            value={departmentFilter}
            onValueChange={(val) => {
              setDepartmentFilter(val);
              setPositionFilter('all');
              setPage(1);
            }}
          >
            <SelectTrigger className="w-44 bg-background" aria-label="Lọc theo phòng ban">
              <SelectValue placeholder="Phòng ban" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Tất cả phòng ban</SelectItem>
              {departments.map((d) => (
                <SelectItem key={d} value={d}>
                  {d}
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

        <Select
          value={positionFilter}
          onValueChange={(val) => {
            setPositionFilter(val);
            setPage(1);
          }}
        >
          <SelectTrigger className="w-48 bg-background" aria-label="Lọc theo chức vụ">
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
          <SelectTrigger className="w-52 bg-background" aria-label="Lọc theo nhân viên">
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

        <div className="flex items-center gap-1.5">
          <DateInputVn
            value={fromDate}
            onChange={(iso) => {
              setFromDate(iso);
              setPage(1);
            }}
            className="w-36"
            aria-label="Từ ngày"
          />
          <span className="text-xs text-muted-foreground">–</span>
          <DateInputVn
            value={toDate}
            onChange={(iso) => {
              setToDate(iso);
              setPage(1);
            }}
            className="w-36"
            aria-label="Đến ngày"
          />
        </div>

        {hasActiveFilters && (
          <Button variant="ghost" size="sm" onClick={handleClearFilters}>
            <RotateCcw className="h-3.5 w-3.5" />
            Xóa bộ lọc
          </Button>
        )}
      </div>

      {/* Data Table */}
      <div className="rounded-lg border bg-background">
        {loading && (
          <div className="p-4">
            <LoadingState rows={5} />
          </div>
        )}

        {!loading && errorMessage && (
          <div className="p-4">
            <ErrorState
              title="Không thể tải danh sách yêu cầu nghỉ"
              message={errorMessage}
              onRetry={() => void fetchRequests()}
            />
          </div>
        )}

        {!loading && !errorMessage && requests.length === 0 && (
          <div className="p-4">
            <EmptyState
              className="border-0 py-12"
              icon={<CheckSquare className="h-5 w-5" />}
              title={
                hasActiveFilters
                  ? 'Không tìm thấy đơn xin nghỉ phù hợp'
                  : 'Chưa có đơn xin nghỉ nào'
              }
              description={
                hasActiveFilters
                  ? 'Thử điều chỉnh hoặc xóa bộ lọc để xem các đơn xin nghỉ khác.'
                  : 'Tất cả đơn xin nghỉ (nghỉ phép, nghỉ tuần, nghỉ bù, nghỉ không lương...) từ Zalo Bot hoặc quản trị viên sẽ hiển thị tại đây.'
              }
            />
          </div>
        )}

        {!loading && !errorMessage && requests.length > 0 && (
          <>
            {/* Mobile card list (< md) for thumb-friendly review */}
            <div className="divide-y md:hidden">
              {requests.map((req) => (
                <div key={`m-${req.id}`} className="space-y-2 p-3.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2.5 min-w-0">
                      {activeTab === 'pending' && (
                        <input
                          type="checkbox"
                          className="mt-1 h-4 w-4 shrink-0 cursor-pointer rounded border-input accent-primary"
                          checked={selectedIds.includes(req.id)}
                          onChange={() => toggleSelectOne(req.id)}
                          aria-label={`Chọn đơn của ${req.employee?.fullName ?? req.employeeId}`}
                        />
                      )}
                      <div className="min-w-0">
                        <div className="truncate font-semibold text-sm">
                          {req.employee?.fullName ?? req.employeeId}
                        </div>
                        <div className="text-xs text-muted-foreground">
                          {req.employee?.employeeCode ?? '—'}
                          {req.employee?.position ? ` • ${req.employee.position}` : ''}
                        </div>
                      </div>
                    </div>
                    <LeaveRequestStatusBadge status={req.status} />
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    <Badge variant="outline">{req.leaveTypeLabel}</Badge>
                    <Badge variant="secondary">{formatLeaveDuration(req)}</Badge>
                    <span className="text-muted-foreground">
                      {req.startDate === req.endDate
                        ? formatDdMmYyyy(req.startDate)
                        : `${formatDdMmYyyy(req.startDate)} → ${formatDdMmYyyy(req.endDate)}`}{' '}
                      ({req.sessionLabel})
                    </span>
                  </div>
                  {req.reason?.trim() && (
                    <div className="line-clamp-2 text-xs text-muted-foreground">
                      Lý do: {req.reason}
                    </div>
                  )}
                  <div className="flex items-center gap-2 pt-1">
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-9 flex-1 text-xs"
                      onClick={() => handleOpenDetail(req.id)}
                    >
                      <Eye className="h-3.5 w-3.5 mr-1" />
                      Chi tiết / Duyệt
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-9 px-3 text-xs"
                      onClick={() => handleOpenEdit(req)}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              ))}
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
                        aria-label="Chọn tất cả đơn trên trang"
                      />
                    </TableHead>
                  )}
                  <TableHead>Mã NV</TableHead>
                  <TableHead>Nhân viên</TableHead>
                  <TableHead>Chức vụ</TableHead>
                  <TableHead>Loại nghỉ</TableHead>
                  <TableHead>Thời gian nghỉ</TableHead>
                  <TableHead>Số lượng</TableHead>
                  {activeTab === 'pending' && (
                    <TableHead className="h-9 text-xs">Trên lịch hiện tại</TableHead>
                  )}
                  <TableHead className="h-9 text-xs">Lý do</TableHead>
                  {(activeTab === 'rejected' || activeTab === 'cancelled') && (
                    <TableHead className="h-9 text-xs">
                      {activeTab === 'rejected' ? 'Lý do từ chối / Người xử lý' : 'Lý do hủy / Người hủy'}
                    </TableHead>
                  )}
                  <TableHead className="h-9 text-xs">Ngày gửi</TableHead>
                  <TableHead className="h-9 text-xs">Trạng thái</TableHead>
                  <TableHead className="h-9 text-xs text-right">Thao tác</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {requests.map((req) => (
                  <TableRow key={req.id} className="text-xs">
                    {activeTab === 'pending' && (
                      <TableCell className="py-1.5">
                        <input
                          type="checkbox"
                          className="h-4 w-4 cursor-pointer rounded border-input accent-primary"
                          checked={selectedIds.includes(req.id)}
                          onChange={() => toggleSelectOne(req.id)}
                          aria-label={`Chọn đơn của ${req.employee?.fullName ?? req.employeeId}`}
                        />
                      </TableCell>
                    )}
                    <TableCell className="py-1.5 font-medium tabular-nums">
                      {req.employee?.employeeCode ?? '—'}
                    </TableCell>
                    <TableCell className="py-1.5 font-medium whitespace-nowrap">
                      {req.employee?.fullName ?? req.employeeId}
                    </TableCell>
                    <TableCell className="py-1.5 text-[11px] text-muted-foreground whitespace-nowrap">
                      {req.employee?.position || '—'}
                    </TableCell>
                    <TableCell className="py-1.5">
                      <div className="flex flex-wrap items-center gap-1">
                        <span className="font-medium">{req.leaveTypeLabel}</span>
                        {req.excelSymbol && (
                          <Badge variant="outline" className="font-mono text-[10px] px-1 py-0">
                            {req.excelSymbol}
                          </Badge>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="py-1.5 tabular-nums whitespace-nowrap">
                      <div>
                        {req.startDate === req.endDate
                          ? formatDdMmYyyy(req.startDate)
                          : `${formatDdMmYyyy(req.startDate)} → ${formatDdMmYyyy(req.endDate)}`}
                      </div>
                      <div className="text-[10px] text-muted-foreground">{req.sessionLabel}</div>
                    </TableCell>
                    <TableCell className="py-1.5 tabular-nums whitespace-nowrap">{formatLeaveDuration(req)}</TableCell>
                    {activeTab === 'pending' && (() => {
                      const info =
                        scheduleCellMap.get(`${req.employeeId}|${req.startDate}`) ??
                        (req.employee?.employeeCode
                          ? scheduleCellMap.get(`code:${req.employee.employeeCode.toUpperCase()}|${req.startDate}`)
                          : undefined);
                      const reqSymbol = (req.excelSymbol || '').toUpperCase().replace(/\s+/g, '');
                      const schedVal = (info?.value || '').toUpperCase().replace(/\s+/g, '');
                      const looksMatched =
                        Boolean(info) &&
                        (schedVal === reqSymbol ||
                          (schedVal === 'L' && req.leaveType === 'HOLIDAY') ||
                          (schedVal === 'NP' && req.leaveType === 'ANNUAL') ||
                          (schedVal === 'OL' && req.leaveType === 'UNPAID') ||
                          (info?.isManual && schedVal.startsWith('1/2') && req.session !== 'FULL_DAY'));
                      return (
                        <TableCell className="py-1.5 whitespace-nowrap">
                          {info ? (
                            <Badge
                              variant="outline"
                              className={
                                looksMatched
                                  ? 'border-rose-300 bg-rose-50 text-rose-800 text-[10px] font-semibold'
                                  : 'border-slate-200 bg-slate-50 text-slate-700 text-[10px]'
                              }
                              title={looksMatched ? 'Cảnh báo: Có vẻ đã xếp nghỉ trên lịch làm việc!' : 'Ca hiện tại trên lịch'}
                            >
                              {looksMatched ? '⚠ ' : ''}{info.value}{info.isManual ? '*' : ''}
                            </Badge>
                          ) : (
                            <span className="text-[10px] text-slate-400">—</span>
                          )}
                        </TableCell>
                      );
                    })()}
                    <TableCell className="py-1.5 max-w-[180px] text-muted-foreground">
                      <span className="line-clamp-2" title={req.reason ?? undefined}>
                        {req.reason?.trim() ? req.reason : '—'}
                      </span>
                    </TableCell>
                    {activeTab === 'rejected' && (
                      <TableCell className="py-1.5 max-w-[200px]">
                        <div className="font-medium text-rose-700 line-clamp-2" title={req.rejectionReason ?? undefined}>
                          {req.rejectionReason || '—'}
                        </div>
                        <div className="text-[10px] text-muted-foreground">
                          {req.decidedByName || 'Hệ thống'} · {formatShortDateTime(req.decidedAt)}
                        </div>
                      </TableCell>
                    )}
                    {activeTab === 'cancelled' && (
                      <TableCell className="py-1.5 max-w-[200px]">
                        <div className="font-medium text-slate-700 line-clamp-2" title={req.cancelReason ?? undefined}>
                          {req.cancelReason || '—'}
                        </div>
                        <div className="text-[10px] text-muted-foreground">
                          {req.cancelledByName || 'Nhân viên (Zalo)'} · {formatShortDateTime(req.cancelledAt || req.updatedAt)}
                        </div>
                      </TableCell>
                    )}
                    <TableCell className="py-1.5 whitespace-nowrap text-[11px] text-muted-foreground tabular-nums">
                      {formatShortDateTime(req.createdAt)}
                    </TableCell>
                    <TableCell className="py-1.5">
                      <div className="flex flex-col items-start gap-1">
                        <LeaveRequestStatusBadge status={req.status} />
                        {req.status === 'APPROVED' && (
                          req.exportedAt ? (
                            <div className="flex items-center gap-1">
                              <Badge
                                variant="outline"
                                className="border-emerald-300 bg-emerald-50 px-1.5 py-0 text-[10px] font-medium text-emerald-700"
                                title={`Đã xuất lúc ${formatShortDateTime(req.exportedAt)}${req.exportedByName ? ` bởi ${req.exportedByName}` : ''}`}
                              >
                                Đã xuất
                              </Badge>
                              <button
                                type="button"
                                disabled={resettingExportId === req.id}
                                onClick={() => void handleResetExportStatus(req)}
                                className="rounded p-0.5 text-muted-foreground transition-colors hover:bg-pink-100 hover:text-pink-700 disabled:opacity-50"
                                title="Đặt lại chưa xuất"
                                aria-label={`Đặt lại chưa xuất cho đơn ${req.id}`}
                              >
                                {resettingExportId === req.id ? (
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
                    <TableCell className="py-1.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-0.5">
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-7 px-2 text-xs"
                          onClick={() => handleOpenDetail(req.id)}
                          aria-label={`Xem chi tiết đơn ${req.id}`}
                        >
                          <Eye className="h-3.5 w-3.5" />
                          Xem
                        </Button>
                        {activeTab !== 'cancelled' && activeTab !== 'rejected' && (
                          <>
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-7 px-2 text-xs"
                              onClick={() => handleOpenEdit(req)}
                              aria-label={`Chỉnh sửa đơn ${req.id}`}
                            >
                              <Pencil className="h-3.5 w-3.5" />
                              Sửa
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-7 px-2 text-xs text-amber-700 hover:bg-amber-50 hover:text-amber-800"
                              onClick={() => void handleCancelRequest(req)}
                              aria-label={`Hủy đơn ${req.id}`}
                              title="Hủy đơn (lưu lại ở tab Đã hủy và hoàn phép nếu đã duyệt)"
                            >
                              <Ban className="h-3.5 w-3.5" />
                              Hủy
                            </Button>
                          </>
                        )}
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-7 px-2 text-xs text-destructive hover:bg-destructive/10 hover:text-destructive"
                          onClick={() => void handleDeleteRequest(req)}
                          aria-label={`Xóa đơn ${req.id}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            </div>
          </>
        )}

        {!loading && !errorMessage && total > 0 && (
          <div className="flex items-center justify-between border-t px-4 py-3 text-xs text-muted-foreground">
            <span>
              Hiển thị {startItem}–{endItem} trên {total} yêu cầu
            </span>
            <div className="flex items-center gap-2">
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

      {/* Detail Dialog */}
      <LeaveRequestDetailDialog
        open={detailOpen}
        requestId={selectedRequestId}
        onOpenChange={setDetailOpen}
        onUpdated={() => {
          emitLocalMutation(['leave_requests', 'work_schedules', 'timesheets', 'leave_ledger', 'employees']);
          void fetchRequests(true);
        }}
      />

      {/* Create / Edit Dialog */}
      <LeaveRequestFormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        request={editingRequest}
        employees={employees}
        onSaved={() => {
          emitLocalMutation(['leave_requests', 'work_schedules', 'timesheets', 'leave_ledger', 'employees']);
          void fetchRequests(true);
        }}
      />
    </div>
  );
}
