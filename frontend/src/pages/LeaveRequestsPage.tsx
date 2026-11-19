import { useCallback, useEffect, useState } from 'react';
import {
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Eye,
  RotateCcw,
} from 'lucide-react';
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
import {
  formatLeaveDuration,
  LEAVE_STATUS_OPTIONS,
  LEAVE_TYPE_OPTIONS,
  LeaveRequestStatusBadge,
} from '@/components/leave-requests/leave-request-status-badge';
import { normalizeApiError } from '@/services/api.client';
import { employeeService } from '@/services/employee.service';
import { leaveRequestService } from '@/services/leave-request.service';
import type { LeaveStatus, LeaveType } from '@/types/api.types';
import type { Employee } from '@/types/employee.types';
import type {
  LeaveRequest,
  LeaveRequestListParams,
} from '@/types/leave-request.types';

const PAGE_LIMIT = 20;

function formatShortDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function LeaveRequestsPage() {
  const [requests, setRequests] = useState<LeaveRequest[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);

  const [statusFilter, setStatusFilter] = useState<LeaveStatus | 'all'>('all');
  const [typeFilter, setTypeFilter] = useState<LeaveType | 'all'>('all');
  const [employeeFilter, setEmployeeFilter] = useState<string>('all');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  const [employees, setEmployees] = useState<Employee[]>([]);

  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [detailOpen, setDetailOpen] = useState(false);
  const [selectedRequestId, setSelectedRequestId] = useState<string | null>(null);

  // Load employees list once for the employee filter dropdown
  useEffect(() => {
    void employeeService
      .list({ page: 1, limit: 200 })
      .then((res) => setEmployees(res.data))
      .catch(() => {
        // Non-critical for initial page render
      });
  }, []);

  const fetchRequests = useCallback(async () => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const params: LeaveRequestListParams = {
        page,
        limit: PAGE_LIMIT,
      };
      if (statusFilter !== 'all') params.status = statusFilter;
      if (typeFilter !== 'all') params.leaveType = typeFilter;
      if (employeeFilter !== 'all') params.employeeId = employeeFilter;
      if (fromDate) params.from = fromDate;
      if (toDate) params.to = toDate;

      const res = await leaveRequestService.list(params);
      setRequests(res.data);
      setTotal(res.meta.total);
    } catch (error) {
      const normalized = normalizeApiError(error);
      setErrorMessage(normalized.message);
    } finally {
      setLoading(false);
    }
  }, [page, statusFilter, typeFilter, employeeFilter, fromDate, toDate]);

  useEffect(() => {
    void fetchRequests();
  }, [fetchRequests]);

  const hasActiveFilters =
    statusFilter !== 'all' ||
    typeFilter !== 'all' ||
    employeeFilter !== 'all' ||
    fromDate !== '' ||
    toDate !== '';

  const handleClearFilters = () => {
    setStatusFilter('all');
    setTypeFilter('all');
    setEmployeeFilter('all');
    setFromDate('');
    setToDate('');
    setPage(1);
  };

  const handleOpenDetail = (id: string) => {
    setSelectedRequestId(id);
    setDetailOpen(true);
  };

  const totalPages = Math.max(1, Math.ceil(total / PAGE_LIMIT));
  const startItem = total === 0 ? 0 : (page - 1) * PAGE_LIMIT + 1;
  const endItem = Math.min(total, page * PAGE_LIMIT);

  return (
    <div className="space-y-4">
      {/* Filters Bar */}
      <div className="flex flex-wrap items-center gap-2">
        <Select
          value={statusFilter}
          onValueChange={(val: LeaveStatus | 'all') => {
            setStatusFilter(val);
            setPage(1);
          }}
        >
          <SelectTrigger className="w-44 bg-background" aria-label="Lọc theo trạng thái">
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
          <Input
            type="date"
            value={fromDate}
            onChange={(e) => {
              setFromDate(e.target.value);
              setPage(1);
            }}
            className="w-36 bg-background"
            aria-label="Từ ngày"
          />
          <span className="text-xs text-muted-foreground">–</span>
          <Input
            type="date"
            value={toDate}
            onChange={(e) => {
              setToDate(e.target.value);
              setPage(1);
            }}
            className="w-36 bg-background"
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
                  ? 'Không tìm thấy yêu cầu phù hợp'
                  : 'Chưa có yêu cầu nghỉ phép nào'
              }
              description={
                hasActiveFilters
                  ? 'Thử điều chỉnh hoặc xóa bộ lọc để xem các yêu cầu khác.'
                  : 'Các yêu cầu nghỉ phép từ Zalo Bot hoặc quản trị viên sẽ hiển thị tại đây.'
              }
            />
          </div>
        )}

        {!loading && !errorMessage && requests.length > 0 && (
          <>
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>Mã NV</TableHead>
                  <TableHead>Nhân viên</TableHead>
                  <TableHead>Loại nghỉ</TableHead>
                  <TableHead>Thời gian nghỉ</TableHead>
                  <TableHead>Số lượng</TableHead>
                  <TableHead>Ngày gửi</TableHead>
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
                    <TableCell>{req.leaveTypeLabel}</TableCell>
                    <TableCell>
                      <div className="text-sm">
                        {req.startDate === req.endDate
                          ? req.startDate
                          : `${req.startDate} → ${req.endDate}`}
                      </div>
                      <div className="text-xs text-muted-foreground">{req.sessionLabel}</div>
                    </TableCell>
                    <TableCell>{formatLeaveDuration(req)}</TableCell>
                    <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                      {formatShortDateTime(req.createdAt)}
                    </TableCell>
                    <TableCell>
                      <LeaveRequestStatusBadge status={req.status} />
                    </TableCell>
                    <TableCell className="text-right">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => handleOpenDetail(req.id)}
                        aria-label={`Xem chi tiết đơn ${req.id}`}
                      >
                        <Eye className="h-3.5 w-3.5" />
                        Xem
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>

            {/* Pagination Footer */}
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
          </>
        )}
      </div>

      {/* Detail Dialog */}
      <LeaveRequestDetailDialog
        open={detailOpen}
        requestId={selectedRequestId}
        onOpenChange={setDetailOpen}
        onUpdated={() => void fetchRequests()}
      />
    </div>
  );
}
