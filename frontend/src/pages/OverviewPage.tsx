import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Users, Clock, CalendarCheck, CheckCircle2, ArrowRight } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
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
import { LoadingState } from '@/components/common/LoadingState';
import { LeaveRequestStatusBadge } from '@/components/leave-requests/leave-request-status-badge';
import { useAuth } from '@/hooks/use-auth';
import { getTodayVietnamDate } from '@/lib/date-vn';
import { adminUserService } from '@/services/admin-user.service';
import { employeeService } from '@/services/employee.service';
import { leaveRequestService } from '@/services/leave-request.service';
import type { LeaveRequest } from '@/types/leave-request.types';

export function OverviewPage() {
  const { user } = useAuth();
  const isSuperAdmin = user?.role === 'SUPER_ADMIN';
  const todayVn = useMemo(() => getTodayVietnamDate(), []);

  const [departments, setDepartments] = useState<string[]>([]);
  const [departmentFilter, setDepartmentFilter] = useState<string>('all');

  const [loading, setLoading] = useState(true);
  const [totalEmployees, setTotalEmployees] = useState(0);
  const [pendingCount, setPendingCount] = useState(0);
  const [todayCount, setTodayCount] = useState(0);
  const [approvedMonthCount, setApprovedMonthCount] = useState(0);
  const [recentRequests, setRecentRequests] = useState<LeaveRequest[]>([]);
  const [todayLeaves, setTodayLeaves] = useState<LeaveRequest[]>([]);

  useEffect(() => {
    if (!isSuperAdmin) return;
    void adminUserService
      .listDepartments()
      .then(setDepartments)
      .catch(() => {});
  }, [isSuperAdmin]);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const deptParam = isSuperAdmin && departmentFilter !== 'all' ? departmentFilter : undefined;
      const monthStart = `${todayVn.slice(0, 7)}-01`;
      const [empRes, pendingRes, todayRes, monthApprovedRes, recentRes] = await Promise.all([
        employeeService.list({ page: 1, limit: 1, isActive: 'true', department: deptParam }),
        leaveRequestService.list({ page: 1, limit: 1, status: 'PENDING', department: deptParam }),
        leaveRequestService.list({
          page: 1,
          limit: 20,
          status: 'APPROVED',
          from: todayVn,
          to: todayVn,
          department: deptParam,
        }),
        leaveRequestService.list({
          page: 1,
          limit: 1,
          status: 'APPROVED',
          from: monthStart,
          to: todayVn,
          department: deptParam,
        }),
        leaveRequestService.list({ page: 1, limit: 6, department: deptParam }),
      ]);

      setTotalEmployees(empRes.meta.total);
      setPendingCount(pendingRes.meta.total);
      setTodayCount(todayRes.meta.total);
      setApprovedMonthCount(monthApprovedRes.meta.total);
      setTodayLeaves(todayRes.data);
      setRecentRequests(recentRes.data);
    } catch {
      // Fail gracefully with empty metrics
    } finally {
      setLoading(false);
    }
  }, [isSuperAdmin, departmentFilter, todayVn]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const stats = [
    {
      label: 'Nhân sự đang làm việc',
      value: loading ? '—' : String(totalEmployees),
      icon: Users,
      cardClass: 'border-t-4 border-t-pink-500 bg-gradient-to-br from-white to-pink-50/70',
      iconWrapClass: 'bg-pink-100 text-pink-600',
      valueClass: 'text-pink-700',
    },
    {
      label: 'Đơn chờ duyệt',
      value: loading ? '—' : String(pendingCount),
      icon: Clock,
      cardClass: 'border-t-4 border-t-amber-500 bg-gradient-to-br from-white to-amber-50/70',
      iconWrapClass: 'bg-amber-100 text-amber-600',
      valueClass: 'text-amber-700',
    },
    {
      label: 'Nghỉ hôm nay',
      value: loading ? '—' : String(todayCount),
      icon: CalendarCheck,
      cardClass: 'border-t-4 border-t-fuchsia-500 bg-gradient-to-br from-white to-fuchsia-50/70',
      iconWrapClass: 'bg-fuchsia-100 text-fuchsia-600',
      valueClass: 'text-fuchsia-700',
    },
    {
      label: 'Đã duyệt tháng này',
      value: loading ? '—' : String(approvedMonthCount),
      icon: CheckCircle2,
      cardClass: 'border-t-4 border-t-emerald-500 bg-gradient-to-br from-white to-emerald-50/70',
      iconWrapClass: 'bg-emerald-100 text-emerald-600',
      valueClass: 'text-emerald-700',
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-medium text-muted-foreground">
            {isSuperAdmin
              ? 'Bảng điều khiển Admin chính'
              : `Bảng điều khiển Trưởng phòng${user?.department ? ` • ${user.department}` : ''}`}
          </h2>
          {!isSuperAdmin && user?.department && (
            <Badge variant="secondary">Phòng {user.department}</Badge>
          )}
        </div>

        {isSuperAdmin && departments.length > 1 ? (
          <Select value={departmentFilter} onValueChange={setDepartmentFilter}>
            <SelectTrigger className="w-48 bg-background" aria-label="Lọc tổng quan theo phòng ban">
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
            <Badge variant="secondary">Phòng {user?.department ?? departments[0]}</Badge>
          )
        )}
      </div>

      {/* Hàng thống kê tổng quan */}
      <section
        aria-label="Thống kê tổng quan"
        className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4"
      >
        {stats.map((stat) => {
          const Icon = stat.icon;
          return (
            <Card key={stat.label} className={stat.cardClass}>
              <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                <CardTitle className="text-xs font-medium text-muted-foreground">
                  {stat.label}
                </CardTitle>
                <div className={`flex h-8 w-8 items-center justify-center rounded-xl ${stat.iconWrapClass}`}>
                  <Icon className="h-4 w-4" />
                </div>
              </CardHeader>
              <CardContent>
                <div className={`text-2xl font-bold tracking-tight ${stat.valueClass}`}>{stat.value}</div>
              </CardContent>
            </Card>
          );
        })}
      </section>

      {/* Yêu cầu gần đây & Tình hình hôm nay */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <section className="space-y-3 lg:col-span-2">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-foreground">Yêu cầu nghỉ phép gần đây</h2>
            <Link
              to="/leave-requests"
              className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
            >
              Xem tất cả <ArrowRight className="h-3 w-3" />
            </Link>
          </div>
          <div className="rounded-lg border bg-background">
            {loading ? (
              <div className="p-4">
                <LoadingState rows={4} />
              </div>
            ) : recentRequests.length === 0 ? (
              <div className="p-4">
                <EmptyState
                  className="border-0 py-8"
                  title="Chưa có yêu cầu nghỉ phép"
                  description="Các đơn nghỉ mới từ Zalo hoặc Web sẽ hiển thị tại đây."
                />
              </div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead>Nhân viên</TableHead>
                    <TableHead>Chức vụ</TableHead>
                    <TableHead>Loại nghỉ</TableHead>
                    <TableHead>Thời gian</TableHead>
                    <TableHead>Trạng thái</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {recentRequests.map((req) => (
                    <TableRow key={req.id}>
                      <TableCell>
                        <div className="font-medium">
                          {req.employee?.fullName ?? req.employeeId}
                        </div>
                        <div className="text-xs text-muted-foreground">
                          {req.employee?.employeeCode}
                          {req.employee?.department ? ` • ${req.employee.department}` : ''}
                        </div>
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {req.employee?.position || '—'}
                      </TableCell>
                      <TableCell className="text-xs">{req.leaveTypeLabel}</TableCell>
                      <TableCell className="text-xs">
                        {req.startDate === req.endDate
                          ? req.startDate
                          : `${req.startDate} → ${req.endDate}`}
                      </TableCell>
                      <TableCell>
                        <LeaveRequestStatusBadge status={req.status} />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </div>
        </section>

        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-foreground">Tình hình nghỉ hôm nay</h2>
            <Link
              to="/today-leaves"
              className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
            >
              Chi tiết <ArrowRight className="h-3 w-3" />
            </Link>
          </div>
          <div className="rounded-lg border bg-background p-4">
            {loading ? (
              <LoadingState rows={3} />
            ) : todayLeaves.length === 0 ? (
              <EmptyState
                className="border-0 py-8"
                icon={<CalendarCheck className="h-5 w-5" />}
                title="Không có ai nghỉ hôm nay"
                description={`Ngày ${todayVn} toàn bộ nhân sự trong phạm vi đều đi làm.`}
              />
            ) : (
              <ul className="space-y-2.5">
                {todayLeaves.slice(0, 6).map((item) => (
                  <li
                    key={item.id}
                    className="flex items-center justify-between rounded-md border px-3 py-2 text-xs"
                  >
                    <div>
                      <div className="font-medium text-foreground">
                        {item.employee?.fullName ?? item.employeeId}
                      </div>
                      <div className="text-muted-foreground">
                        {item.employee?.employeeCode}
                        {item.employee?.position ? ` • ${item.employee.position}` : ''} • {item.sessionLabel}
                      </div>
                    </div>
                    <Badge variant="outline">{item.leaveTypeLabel}</Badge>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
