import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  Pencil,
  Plus,
  Search,
  Trash2,
  Users,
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
import { useRealtimeRefresh } from '@/contexts/RealtimeContext';
import { useAuth } from '@/hooks/use-auth';
import { adminUserService } from '@/services/admin-user.service';
import { normalizeApiError } from '@/services/api.client';
import { employeeService } from '@/services/employee.service';
import type { Employee, EmployeeListParams } from '@/types/employee.types';

const PAGE_LIMIT = 60;

export function EmployeesPage() {
  const { user } = useAuth();
  const isSuperAdmin = user?.role === 'SUPER_ADMIN';

  const [employees, setEmployees] = useState<Employee[]>([]);
  const [departments, setDepartments] = useState<string[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);

  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [departmentFilter, setDepartmentFilter] = useState<string>('all');
  const [positions, setPositions] = useState<string[]>([]);
  const [positionFilter, setPositionFilter] = useState<string>('all');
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

  useEffect(() => {
    if (!isSuperAdmin) return;
    void adminUserService
      .listDepartments()
      .then(setDepartments)
      .catch(() => {});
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

  const fetchSeqRef = useRef(0);

  const fetchEmployees = useCallback(async (silent = false) => {
    const seq = ++fetchSeqRef.current;
    if (!silent) {
      setLoading(true);
      setErrorMessage(null);
    }
    try {
      const params: EmployeeListParams = {
        page,
        limit: PAGE_LIMIT,
      };
      if (debouncedSearch) {
        params.search = debouncedSearch;
      }
      if (isSuperAdmin && departmentFilter !== 'all') {
        params.department = departmentFilter;
      }
      if (positionFilter !== 'all') {
        params.position = positionFilter;
      }
      if (statusFilter !== 'all') {
        params.isActive = statusFilter;
      }
      const res = await employeeService.list(params);
      if (seq !== fetchSeqRef.current) return;
      setEmployees(res.data);
      setTotal(res.meta.total);
    } catch (error) {
      if (seq !== fetchSeqRef.current) return;
      if (!silent) {
        const normalized = normalizeApiError(error);
        setErrorMessage(normalized.message);
      }
    } finally {
      if (!silent && seq === fetchSeqRef.current) setLoading(false);
    }
  }, [page, debouncedSearch, isSuperAdmin, departmentFilter, positionFilter, statusFilter]);

  useEffect(() => {
    void fetchEmployees();
  }, [fetchEmployees]);

  useRealtimeRefresh(
    ['employees'],
    () => fetchEmployees(true),
    { paused: formOpen || detailOpen },
  );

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

  const handleToggleCanRegisterZalo = async (emp: Employee) => {
    const nextVal = !emp.canRegisterZalo;
    try {
      const updated = await employeeService.update(emp.id, { canRegisterZalo: nextVal });
      setEmployees((prev) => prev.map((item) => (item.id === emp.id ? { ...item, ...updated } : item)));
      toast.success(
        nextVal
          ? `Đã cấp quyền dk cho ${emp.fullName}.`
          : `Đã gỡ quyền dk của ${emp.fullName}.`,
      );
    } catch (error) {
      toast.error(normalizeApiError(error).message);
    }
  };

  const handleToggleMeal = async (emp: Employee, field: 'includeInLunch' | 'includeInDinner') => {
    const prev = emp[field] !== false;
    const nextVal = !prev;
    setEmployees((curr) =>
      curr.map((item) => (item.id === emp.id ? { ...item, [field]: nextVal } : item)),
    );
    try {
      await employeeService.update(emp.id, { [field]: nextVal });
      toast.success(
        `${emp.fullName}: ${nextVal ? 'Đã bật' : 'Đã miễn'} ăn ${field === 'includeInLunch' ? 'trưa' : 'tối'}.`,
      );
    } catch (error) {
      setEmployees((curr) =>
        curr.map((item) => (item.id === emp.id ? { ...item, [field]: prev } : item)),
      );
      toast.error(normalizeApiError(error).message);
    }
  };

  const handleExportCsv = () => {
    const headers = ['Mã NV', 'Họ tên', 'Tổ', 'Chức vụ', 'SĐT', 'Ăn trưa', 'Ăn tối', 'Trạng thái'];
    const rows = employees.map((e) => [
      e.employeeCode,
      `"${e.fullName.replace(/"/g, '""')}"`,
      `"${(e.teamName ?? '').replace(/"/g, '""')}"`,
      `"${(e.position ?? '').replace(/"/g, '""')}"`,
      e.phone ?? '',
      e.includeInLunch !== false ? 'Có' : 'Miễn',
      e.includeInDinner !== false ? 'Có' : 'Miễn',
      e.isActive ? 'Hoạt động' : 'Ngừng',
    ].join(','));
    const csv = '\uFEFF' + [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Danh_Sach_Nhan_Vien_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDeleteEmployee = async (emp: Employee) => {
    if (!window.confirm(`Xác nhận xóa nhân viên "${emp.employeeCode} - ${emp.fullName}"?`)) {
      return;
    }
    try {
      await employeeService.delete(emp.id);
      toast.success(`Đã xóa nhân viên ${emp.employeeCode} - ${emp.fullName}.`);
      await fetchEmployees();
    } catch (error) {
      toast.error(normalizeApiError(error).message);
    }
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

          {isSuperAdmin && departments.length > 1 ? (
            <Select
              value={departmentFilter}
              onValueChange={(val) => {
                setDepartmentFilter(val);
                setPositionFilter('all');
                setPage(1);
              }}
            >
              <SelectTrigger className="w-full sm:w-44" aria-label="Lọc theo phòng ban">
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
            <SelectTrigger className="w-full sm:w-48" aria-label="Lọc theo chức vụ">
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

        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={handleExportCsv} disabled={employees.length === 0}>
            <Download className="h-4 w-4" />
            Xuất CSV
          </Button>
          <Button size="sm" onClick={handleOpenCreate}>
            <Plus className="h-4 w-4" />
            Thêm nhân viên
          </Button>
        </div>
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
                debouncedSearch || positionFilter !== 'all' || statusFilter !== 'all'
                  ? 'Không tìm thấy nhân viên phù hợp'
                  : 'Chưa có nhân viên nào'
              }
              description={
                debouncedSearch || positionFilter !== 'all' || statusFilter !== 'all'
                  ? 'Thử thay đổi từ khóa tìm kiếm hoặc bộ lọc chức vụ, trạng thái.'
                  : 'Nhấn "Thêm nhân viên" để tạo hồ sơ nhân viên đầu tiên.'
              }
            />
          </div>
        )}

        {!loading && !errorMessage && employees.length > 0 && (
          <>
            {/* Mobile Card Layout */}
            <div className="divide-y divide-pink-100 md:hidden">
              {employees.map((emp) => (
                <div key={emp.id} className="p-3 space-y-2 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900 truncate">
                        {emp.fullName}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        <span className="font-mono">{emp.employeeCode}</span>
                        {emp.teamName ? ` • ${emp.teamName}` : ''}
                        {emp.position ? ` • ${emp.position}` : ''}
                      </div>
                    </div>
                    <Badge variant={emp.isActive ? 'default' : 'secondary'} className="shrink-0 text-[10px]">
                      {emp.isActive ? 'Hoạt động' : 'Ngừng'}
                    </Badge>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleToggleMeal(emp, 'includeInLunch')}
                        className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold cursor-pointer ${
                          emp.includeInLunch !== false
                            ? 'border-amber-300 bg-amber-50 text-amber-800'
                            : 'border-slate-200 bg-slate-50 text-slate-400 line-through'
                        }`}
                      >
                        Trưa
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleToggleMeal(emp, 'includeInDinner')}
                        className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold cursor-pointer ${
                          emp.includeInDinner !== false
                            ? 'border-violet-300 bg-violet-50 text-violet-800'
                            : 'border-slate-200 bg-slate-50 text-slate-400 line-through'
                        }`}
                      >
                        Tối
                      </button>
                      <span className="text-[10px] text-slate-500">NB: {emp.compHoursAvailable ?? 0}h</span>
                    </div>
                    <div className="inline-flex items-center gap-1">
                      <Button variant="outline" size="sm" className="h-7 px-2 text-[11px]" onClick={() => handleOpenDetail(emp.id)}>
                        <Eye className="h-3 w-3" /> Xem
                      </Button>
                      <Button variant="outline" size="sm" className="h-7 px-2 text-[11px]" onClick={() => handleOpenEdit(emp)}>
                        <Pencil className="h-3 w-3" /> Sửa
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-7 px-1.5 text-destructive hover:bg-destructive/10"
                        onClick={() => void handleDeleteEmployee(emp)}
                      >
                        <Trash2 className="h-3 w-3" />
                      </Button>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {/* Desktop Table Layout */}
            <div className="hidden md:block">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>Mã nhân viên</TableHead>
                  <TableHead>Họ và tên</TableHead>
                  <TableHead>Tổ</TableHead>
                  <TableHead>Chức vụ</TableHead>
                  <TableHead className="text-center">Suất ăn (Trưa/Tối)</TableHead>
                  <TableHead>dk</TableHead>
                  <TableHead>Giờ nghỉ bù</TableHead>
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
                    <TableCell className="text-xs text-muted-foreground">{emp.teamName || '—'}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">{emp.position || '—'}</TableCell>
                    <TableCell className="text-center">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => void handleToggleMeal(emp, 'includeInLunch')}
                          className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold cursor-pointer ${
                            emp.includeInLunch !== false
                              ? 'border-amber-300 bg-amber-50 text-amber-800'
                              : 'border-slate-200 bg-slate-50 text-slate-400 line-through'
                          }`}
                          title="Nhấn để bật/miễn cơm trưa"
                        >
                          Trưa
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleToggleMeal(emp, 'includeInDinner')}
                          className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold cursor-pointer ${
                            emp.includeInDinner !== false
                              ? 'border-violet-300 bg-violet-50 text-violet-800'
                              : 'border-slate-200 bg-slate-50 text-slate-400 line-through'
                          }`}
                          title="Nhấn để bật/miễn cơm tối"
                        >
                          Tối
                        </button>
                      </div>
                    </TableCell>
                    <TableCell>
                      <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs">
                        <input
                          type="checkbox"
                          checked={emp.canRegisterZalo}
                          onChange={() => void handleToggleCanRegisterZalo(emp)}
                          aria-label={`Cho phép định danh ${emp.fullName}`}
                        />
                        <span className={emp.canRegisterZalo ? 'font-medium text-primary' : 'text-muted-foreground'}>
                          {emp.canRegisterZalo ? 'dk' : 'Không'}
                        </span>
                      </label>
                    </TableCell>
                    <TableCell className="text-xs font-medium">
                      {emp.compHoursAvailable ?? 0}h
                      {(emp.compHoursPending ?? 0) > 0 && (
                        <span className="ml-1 text-[11px] text-muted-foreground">
                          (chờ {emp.compHoursPending}h)
                        </span>
                      )}
                    </TableCell>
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
                        <Button
                          variant="ghost"
                          size="sm"
                          className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                          onClick={() => void handleDeleteEmployee(emp)}
                          aria-label={`Xóa ${emp.fullName}`}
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
            </div>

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
