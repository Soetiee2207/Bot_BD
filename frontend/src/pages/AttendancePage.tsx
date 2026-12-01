import { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarCheck, Eye, Pencil, Plus, RotateCcw, Trash2 } from 'lucide-react';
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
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
import { useAuth } from '@/hooks/use-auth';
import { computeDailyLeaveStats, getTodayVietnamDate } from '@/lib/date-vn';
import { adminUserService } from '@/services/admin-user.service';
import { normalizeApiError } from '@/services/api.client';
import { employeeService } from '@/services/employee.service';
import { leaveRequestService } from '@/services/leave-request.service';
import type { LeaveType } from '@/types/api.types';
import type { Employee } from '@/types/employee.types';
import type {
  LeaveRequest,
  LeaveRequestListParams,
} from '@/types/leave-request.types';

export function AttendancePage() {
  const { user } = useAuth();
  const isSuperAdmin = user?.role === 'SUPER_ADMIN';
  const todayVn = useMemo(() => getTodayVietnamDate(), []);

  const [selectedDate, setSelectedDate] = useState<string>(todayVn);
  const [typeFilter, setTypeFilter] = useState<LeaveType | 'all'>('all');
  const [departmentFilter, setDepartmentFilter] = useState<string>('all');
  const [employeeFilter, setEmployeeFilter] = useState<string>('all');

  const [departments, setDepartments] = useState<string[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [requests, setRequests] = useState<LeaveRequest[]>([]);
  const [totalMeta, setTotalMeta] = useState<number>(0);

  const [loading, setLoading] = useState<boolean>(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [detailOpen, setDetailOpen] = useState<boolean>(false);
  const [selectedRequestId, setSelectedRequestId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState<boolean>(false);
  const [editingRequest, setEditingRequest] = useState<LeaveRequest | null>(null);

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

  const fetchDailyLeaves = useCallback(async () => {
    if (!selectedDate) return;
    setLoading(true);
    setErrorMessage(null);
    try {
      const params: Omit<LeaveRequestListParams, 'page' | 'limit'> = {
        status: 'APPROVED',
        from: selectedDate,
        to: selectedDate,
      };
      if (typeFilter !== 'all') params.leaveType = typeFilter;
      if (isSuperAdmin && departmentFilter !== 'all') params.department = departmentFilter;
      if (employeeFilter !== 'all') params.employeeId = employeeFilter;

      const res = await leaveRequestService.listAll(params);
      // Defensive client-side filter ensuring only APPROVED requests active on selectedDate
      const valid = res.items.filter(
        (r) =>
          r.status === 'APPROVED' &&
          r.startDate <= selectedDate &&
          r.endDate >= selectedDate
      );
      setRequests(valid);
      setTotalMeta(res.total);
    } catch (error) {
      const normalized = normalizeApiError(error);
      setErrorMessage(normalized.message);
      setRequests([]);
      setTotalMeta(0);
    } finally {
      setLoading(false);
    }
  }, [selectedDate, typeFilter, isSuperAdmin, departmentFilter, employeeFilter]);

  useEffect(() => {
    void fetchDailyLeaves();
  }, [fetchDailyLeaves]);

  const stats = useMemo(
    () => computeDailyLeaveStats(requests, totalMeta),
    [requests, totalMeta]
  );

  const hasCustomFilters =
    selectedDate !== todayVn ||
    typeFilter !== 'all' ||
    departmentFilter !== 'all' ||
    employeeFilter !== 'all';

  const handleResetFilters = () => {
    setSelectedDate(getTodayVietnamDate());
    setTypeFilter('all');
    setDepartmentFilter('all');
    setEmployeeFilter('all');
  };

  const handleDeleteRequest = async (req: LeaveRequest) => {
    const label = req.employee
      ? `${req.employee.employeeCode} - ${req.employee.fullName}`
      : req.employeeId;
    if (!window.confirm(`Xác nhận xóa đơn xin nghỉ của "${label}" (${req.startDate})?`)) {
      return;
    }
    try {
      await leaveRequestService.delete(req.id);
      toast.success('Đã xóa đơn xin nghỉ.');
      await fetchDailyLeaves();
    } catch (error) {
      toast.error(normalizeApiError(error).message);
    }
  };

  return (
    <div className="space-y-5">
      {/* Bộ lọc + Thêm */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
        <Input
          type="date"
          value={selectedDate}
          onChange={(e) => {
            if (e.target.value) setSelectedDate(e.target.value);
          }}
          className="w-40 bg-background"
          aria-label="Ngày cần xem"
        />

        <Select
          value={typeFilter}
          onValueChange={(val: LeaveType | 'all') => setTypeFilter(val)}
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
            onValueChange={(val) => setDepartmentFilter(val)}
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
          value={employeeFilter}
          onValueChange={(val) => setEmployeeFilter(val)}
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

        {hasCustomFilters && (
          <Button variant="ghost" size="sm" onClick={handleResetFilters}>
            <RotateCcw className="h-3.5 w-3.5" />
            Xóa bộ lọc
          </Button>
        )}
        </div>
        <Button
          size="sm"
          onClick={() => {
            setEditingRequest(null);
            setFormOpen(true);
          }}
        >
          <Plus className="h-4 w-4" />
          Thêm đơn xin nghỉ
        </Button>
      </div>

      {/* Thống kê gọn (không lạm dụng Card) */}
      <div className="grid grid-cols-1 divide-y rounded-lg border bg-background sm:grid-cols-3 sm:divide-x sm:divide-y-0">
        <div className="px-4 py-3">
          <div className="text-xs text-muted-foreground">Đơn đã duyệt trong ngày</div>
          <div className="mt-1 text-xl font-semibold">
            {loading ? '—' : stats.totalApprovedRequests}
          </div>
        </div>
        <div className="px-4 py-3">
          <div className="text-xs text-muted-foreground">Nhân viên nghỉ cả ngày</div>
          <div className="mt-1 text-xl font-semibold">
            {loading ? '—' : stats.fullDayEmployees}
          </div>
        </div>
        <div className="px-4 py-3">
          <div className="text-xs text-muted-foreground">Nhân viên nghỉ một buổi</div>
          <div className="mt-1 text-xl font-semibold">
            {loading ? '—' : stats.halfDayEmployees}
          </div>
        </div>
      </div>

      {/* Danh sách nghỉ đã APPROVED trong ngày */}
      <div className="rounded-lg border bg-background">
        {loading && (
          <div className="p-4">
            <LoadingState rows={4} />
          </div>
        )}

        {!loading && errorMessage && (
          <div className="p-4">
            <ErrorState
              title="Không thể tải tình hình nghỉ"
              message={errorMessage}
              onRetry={() => void fetchDailyLeaves()}
            />
          </div>
        )}

        {!loading && !errorMessage && requests.length === 0 && (
          <div className="p-4">
            <EmptyState
              className="border-0 py-12"
              icon={<CalendarCheck className="h-5 w-5" />}
              title="Không có nhân viên nghỉ phép trong ngày"
              description={`Không có yêu cầu nghỉ đã duyệt nào có hiệu lực vào ngày ${selectedDate}.`}
            />
          </div>
        )}

        {!loading && !errorMessage && requests.length > 0 && (
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>Mã nhân viên</TableHead>
                <TableHead>Họ tên</TableHead>
                <TableHead>Chức vụ</TableHead>
                <TableHead>Loại nghỉ</TableHead>
                <TableHead>Buổi nghỉ</TableHead>
                <TableHead>Thời gian nghỉ</TableHead>
                <TableHead>Trạng thái</TableHead>
                <TableHead className="text-right">Thao tác</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {requests.map((req) => (
                <TableRow key={req.id}>
                  <TableCell className="font-medium">
                    {req.employee?.employeeCode ?? '—'}
                  </TableCell>
                  <TableCell>{req.employee?.fullName ?? req.employeeId}</TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {req.employee?.position || '—'}
                  </TableCell>
                  <TableCell>{req.leaveTypeLabel}</TableCell>
                  <TableCell>{req.sessionLabel}</TableCell>
                  <TableCell>
                    <div className="text-sm">
                      {req.startDate === req.endDate
                        ? req.startDate
                        : `${req.startDate} → ${req.endDate}`}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {formatLeaveDuration(req)}
                    </div>
                  </TableCell>
                  <TableCell>
                    <LeaveRequestStatusBadge status={req.status} />
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="inline-flex items-center gap-1">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setSelectedRequestId(req.id);
                          setDetailOpen(true);
                        }}
                      >
                        <Eye className="h-3.5 w-3.5" />
                        Xem
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setEditingRequest(req);
                          setFormOpen(true);
                        }}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                        Sửa
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                        onClick={() => void handleDeleteRequest(req)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Xóa
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </div>

      {/* Chi tiết đơn tái sử dụng từ TASK 05.4 */}
      <LeaveRequestDetailDialog
        open={detailOpen}
        requestId={selectedRequestId}
        onOpenChange={setDetailOpen}
        onUpdated={() => void fetchDailyLeaves()}
      />

      <LeaveRequestFormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        request={editingRequest}
        employees={employees}
        defaultDate={selectedDate}
        onSaved={() => void fetchDailyLeaves()}
      />
    </div>
  );
}
