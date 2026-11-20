import { useCallback, useEffect, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Eye,
  Pencil,
  Plus,
  Search,
  Users,
} from 'lucide-react';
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
import { EmployeeDetailDialog } from '@/components/employees/employee-detail-dialog';
import { EmployeeFormDialog } from '@/components/employees/employee-form-dialog';
import { normalizeApiError } from '@/services/api.client';
import { employeeService } from '@/services/employee.service';
import type { Employee, EmployeeListParams } from '@/types/employee.types';

const PAGE_LIMIT = 20;

export function EmployeesPage() {
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);

  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'true' | 'false'>('all');

  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [formOpen, setFormOpen] = useState(false);
  const [editingEmployee, setEditingEmployee] = useState<Employee | null>(null);

  const [detailOpen, setDetailOpen] = useState(false);
  const [detailEmployeeId, setDetailEmployeeId] = useState<string | null>(null);

  // Debounce search input
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const fetchEmployees = useCallback(async () => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const params: EmployeeListParams = {
        page,
        limit: PAGE_LIMIT,
      };
      if (debouncedSearch) {
        params.search = debouncedSearch;
      }
      if (statusFilter !== 'all') {
        params.isActive = statusFilter;
      }
      const res = await employeeService.list(params);
      setEmployees(res.data);
      setTotal(res.meta.total);
    } catch (error) {
      const normalized = normalizeApiError(error);
      setErrorMessage(normalized.message);
    } finally {
      setLoading(false);
    }
  }, [page, debouncedSearch, statusFilter]);

  useEffect(() => {
    void fetchEmployees();
  }, [fetchEmployees]);

  const handleOpenCreate = () => {
    setEditingEmployee(null);
    setFormOpen(true);
  };

  const handleOpenEdit = (employee: Employee) => {
    setEditingEmployee(employee);
    setFormOpen(true);
  };

  const handleOpenDetail = (employeeId: string) => {
    setDetailEmployeeId(employeeId);
    setDetailOpen(true);
  };

  const totalPages = Math.max(1, Math.ceil(total / PAGE_LIMIT));
  const startItem = total === 0 ? 0 : (page - 1) * PAGE_LIMIT + 1;
  const endItem = Math.min(total, page * PAGE_LIMIT);

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-1 flex-col gap-2 sm:flex-row sm:items-center">
          <div className="relative w-full sm:max-w-xs">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Tìm mã NV hoặc họ tên..."
              className="pl-9"
              aria-label="Tìm kiếm nhân viên"
            />
          </div>

          <Select
            value={statusFilter}
            onValueChange={(val: 'all' | 'true' | 'false') => {
              setStatusFilter(val);
              setPage(1);
            }}
          >
            <SelectTrigger className="w-full sm:w-44" aria-label="Lọc theo trạng thái">
              <SelectValue placeholder="Trạng thái" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Tất cả trạng thái</SelectItem>
              <SelectItem value="true">Đang hoạt động</SelectItem>
              <SelectItem value="false">Ngừng hoạt động</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <Button onClick={handleOpenCreate}>
          <Plus className="h-4 w-4" />
          Thêm nhân viên
        </Button>
      </div>

      {/* Table / States */}
      <div className="rounded-lg border bg-background">
        {loading && (
          <div className="p-4">
            <LoadingState rows={5} />
          </div>
        )}

        {!loading && errorMessage && (
          <div className="p-4">
            <ErrorState
              title="Không thể tải danh sách nhân viên"
              message={errorMessage}
              onRetry={() => void fetchEmployees()}
            />
          </div>
        )}

        {!loading && !errorMessage && employees.length === 0 && (
          <div className="p-4">
            <EmptyState
              className="border-0 py-12"
              icon={<Users className="h-5 w-5" />}
              title={
                debouncedSearch || statusFilter !== 'all'
                  ? 'Không tìm thấy nhân viên phù hợp'
                  : 'Chưa có nhân viên nào'
              }
              description={
                debouncedSearch || statusFilter !== 'all'
                  ? 'Thử thay đổi từ khóa tìm kiếm hoặc bộ lọc trạng thái.'
                  : 'Nhấn "Thêm nhân viên" để tạo hồ sơ nhân viên đầu tiên.'
              }
            />
          </div>
        )}

        {!loading && !errorMessage && employees.length > 0 && (
          <>
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>Mã nhân viên</TableHead>
                  <TableHead>Họ và tên</TableHead>
                  <TableHead>Phòng ban</TableHead>
                  <TableHead>Zalo User ID</TableHead>
                  <TableHead>Trạng thái</TableHead>
                  <TableHead className="text-right">Thao tác</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {employees.map((emp) => (
                  <TableRow key={emp.id}>
                    <TableCell className="font-medium">{emp.employeeCode}</TableCell>
                    <TableCell>{emp.fullName}</TableCell>
                    <TableCell>{emp.department || '—'}</TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground">
                      {emp.zaloUserId || '—'}
                    </TableCell>
                    <TableCell>
                      <Badge variant={emp.isActive ? 'default' : 'secondary'}>
                        {emp.isActive ? 'Hoạt động' : 'Ngừng hoạt động'}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="inline-flex items-center gap-1">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => handleOpenDetail(emp.id)}
                          aria-label={`Xem chi tiết ${emp.fullName}`}
                        >
                          <Eye className="h-3.5 w-3.5" />
                          Xem
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => handleOpenEdit(emp)}
                          aria-label={`Chỉnh sửa ${emp.fullName}`}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                          Sửa
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>

            {/* Pagination Footer */}
            <div className="flex items-center justify-between border-t px-4 py-3 text-xs text-muted-foreground">
              <span>
                Hiển thị {startItem}–{endItem} trên {total} nhân viên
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

      {/* Add / Edit Dialog */}
      <EmployeeFormDialog
        open={formOpen}
        employee={editingEmployee}
        onOpenChange={setFormOpen}
        onSaved={() => void fetchEmployees()}
      />

      {/* Detail Dialog */}
      <EmployeeDetailDialog
        open={detailOpen}
        employeeId={detailEmployeeId}
        onOpenChange={setDetailOpen}
        onEdit={handleOpenEdit}
      />
    </div>
  );
}
