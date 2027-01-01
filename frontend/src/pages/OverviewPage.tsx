import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  CalendarCheck,
  CalendarDays,
  CalendarRange,
  CheckSquare,
  Clock,
  FileSpreadsheet,
  SlidersHorizontal,
  Timer,
  Users,
  UtensilsCrossed,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { EmptyState } from '@/components/common/EmptyState';
import { HrmSyncPanel } from '@/components/common/HrmSyncPanel';
import { LoadingState } from '@/components/common/LoadingState';
import { LeaveRequestStatusBadge } from '@/components/leave-requests/leave-request-status-badge';
import { useRealtimeRefresh } from '@/contexts/RealtimeContext';
import { useAuth } from '@/hooks/use-auth';
import { formatDdMmYyyy, getTodayVietnamDate } from '@/lib/date-vn';
import { evaluateShift } from '@/lib/shift-formula';
import { employeeService } from '@/services/employee.service';
import { leaveRequestService } from '@/services/leave-request.service';
import { overtimeService } from '@/services/overtime.service';
import { shiftRuleService } from '@/services/shift-rule.service';
import { workScheduleService } from '@/services/work-schedule.service';
import type { LeaveRequest } from '@/types/leave-request.types';

export function OverviewPage() {
  const { user } = useAuth();
  const department = user?.department ?? 'BD';
  const todayVn = useMemo(() => getTodayVietnamDate(), []);

  const [loading, setLoading] = useState(true);
  const [totalEmployees, setTotalEmployees] = useState(0);
  const [empTeamMap, setEmpTeamMap] = useState<Map<string, { teamName: string | null; position: string | null }>>(() => new Map());
  const [pendingLeaveCount, setPendingLeaveCount] = useState(0);
  const [pendingOtCount, setPendingOtCount] = useState(0);
  const [workingToday, setWorkingToday] = useState(0);
  const [offToday, setOffToday] = useState(0);
  const [lunchToday, setLunchToday] = useState(0);
  const [dinnerToday, setDinnerToday] = useState(0);
  const [todayLeaves, setTodayLeaves] = useState<LeaveRequest[]>([]);
  const [recentRequests, setRecentRequests] = useState<LeaveRequest[]>([]);

  const loadSeqRef = useRef(0);

  const loadOverview = useCallback(async (silent = false) => {
    const seq = ++loadSeqRef.current;
    if (!silent) setLoading(true);
    try {
      const [allEmps, pendingRes, otRes, todayRes, recentRes, weekRes, rulesBundle] =
        await Promise.all([
          employeeService.listAll({ isActive: 'true' }),
          leaveRequestService.list({ page: 1, limit: 1, status: 'PENDING' }),
          overtimeService.list({ page: 1, limit: 1, status: 'PENDING' }).catch(() => ({ meta: { total: 0 } })),
          leaveRequestService.list({ page: 1, limit: 100, status: 'APPROVED', from: todayVn, to: todayVn }),
          leaveRequestService.list({ page: 1, limit: 6 }),
          workScheduleService.getWeek({ department, date: todayVn }).catch(() => null),
          shiftRuleService.getBundle(department).catch(() => null),
        ]);

      if (seq !== loadSeqRef.current) return;
      setTotalEmployees(allEmps.length);
      const tMap = new Map<string, { teamName: string | null; position: string | null }>();
      for (const e of allEmps) {
        tMap.set(e.id, { teamName: e.teamName, position: e.position });
      }
      setEmpTeamMap(tMap);
      setPendingLeaveCount(pendingRes.meta.total);
      setPendingOtCount(otRes.meta.total);
      setTodayLeaves(todayRes.data);
      setRecentRequests(recentRes.data);

      if (weekRes?.hasTemplate) {
        const dayIdx = weekRes.weekRange.dates.indexOf(todayVn);
        if (dayIdx >= 0) {
          let w = 0;
          let o = 0;
          let l = rulesBundle?.config.extraLunchPerDay ?? 0;
          let d = rulesBundle?.config.extraDinnerPerDay ?? 0;
          for (const r of weekRes.rows) {
            const cell = r.cells[dayIdx];
            if (!cell) continue;
            const manualMealOverride =
              cell.isManualMealOverride && cell.hasLunch !== undefined && cell.hasDinner !== undefined
                ? { hasLunch: Boolean(cell.hasLunch), hasDinner: Boolean(cell.hasDinner) }
                : null;
            const ev = evaluateShift({
              department,
              rawShiftCode: cell.effectiveValue,
              rules: rulesBundle?.rules,
              includeInLunch: r.includeInLunch !== false,
              includeInDinner: r.includeInDinner !== false,
              manualMealOverride,
            });
            if (ev.isWorking) w += 1;
            else if (ev.matchedTier !== 'EMPTY') o += 1;
            if (ev.hasLunch) l += 1;
            if (ev.hasDinner) d += 1;
          }
          setWorkingToday(w);
          setOffToday(o);
          setLunchToday(l);
          setDinnerToday(d);
        }
      }
    } finally {
      if (!silent && seq === loadSeqRef.current) setLoading(false);
    }
  }, [department, todayVn]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  useRealtimeRefresh(
    ['leave_requests', 'overtime', 'work_reports', 'employees', 'work_schedules', 'shift_rules'],
    () => loadOverview(true),
  );

  const groupedTodayLeaves = useMemo(() => {
    const groups = new Map<string, LeaveRequest[]>();
    for (const r of todayLeaves) {
      const meta = empTeamMap.get(r.employeeId);
      const teamLabel =
        meta?.teamName?.trim() ||
        r.employee?.position?.trim() ||
        meta?.position?.trim() ||
        'Chưa phân tổ';
      const list = groups.get(teamLabel) ?? [];
      list.push(r);
      groups.set(teamLabel, list);
    }
    return Array.from(groups.entries()).sort((a, b) => a[0].localeCompare(b[0], 'vi'));
  }, [todayLeaves, empTeamMap]);

  const stats = [
    {
      label: 'Quân số đang làm',
      value: loading ? '—' : String(totalEmployees),
      sub: `Bộ phận ${department}`,
      icon: Users,
      accent: 'text-pink-700 bg-pink-50 border-pink-200',
    },
    {
      label: 'Đi làm hôm nay',
      value: loading ? '—' : String(workingToday),
      sub: `${offToday} nghỉ theo lịch`,
      icon: CalendarCheck,
      accent: 'text-sky-700 bg-sky-50 border-sky-200',
    },
    {
      label: 'Suất cơm hôm nay',
      value: loading ? '—' : `${lunchToday} / ${dinnerToday}`,
      sub: 'Trưa / Tối (theo công thức)',
      icon: UtensilsCrossed,
      accent: 'text-amber-700 bg-amber-50 border-amber-200',
    },
    {
      label: 'Đơn nghỉ chờ duyệt',
      value: loading ? '—' : String(pendingLeaveCount),
      sub: 'Cần xử lý',
      icon: Clock,
      accent: pendingLeaveCount > 0 ? 'text-rose-700 bg-rose-50 border-rose-200' : 'text-slate-700 bg-slate-50 border-slate-200',
      href: '/leave-requests',
    },
    {
      label: 'Tăng ca chờ duyệt',
      value: loading ? '—' : String(pendingOtCount),
      sub: 'Phiếu OT mới',
      icon: Timer,
      accent: pendingOtCount > 0 ? 'text-orange-700 bg-orange-50 border-orange-200' : 'text-slate-700 bg-slate-50 border-slate-200',
      href: '/overtime',
    },
  ];

  return (
    <div className="space-y-4">
      {/* Quick Actions */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-white px-4 py-2.5 shadow-xs">
        <div className="text-xs text-slate-600">
          Ngày làm việc: <strong className="text-slate-900">{todayVn}</strong> · BP. <strong>{department}</strong>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button variant="outline" size="sm" asChild className="h-7 text-xs gap-1.5">
            <Link to="/work-schedules"><FileSpreadsheet className="h-3.5 w-3.5 text-pink-600" /> Lịch làm việc & Báo bếp</Link>
          </Button>
          <Button variant="outline" size="sm" asChild className="h-7 text-xs gap-1.5">
            <Link to="/timesheets"><CalendarDays className="h-3.5 w-3.5 text-sky-600" /> Bảng chấm công</Link>
          </Button>
          <Button variant="outline" size="sm" asChild className="h-7 text-xs gap-1.5">
            <Link to="/leave-ledger"><CalendarRange className="h-3.5 w-3.5 text-green-600" /> Bảng phép năm</Link>
          </Button>
          <Button variant="outline" size="sm" asChild className="h-7 text-xs gap-1.5">
            <Link to="/shift-rules"><SlidersHorizontal className="h-3.5 w-3.5 text-amber-600" /> Công thức ca</Link>
          </Button>
          <Button size="sm" asChild className="h-7 text-xs gap-1.5 bg-gradient-to-r from-pink-500 via-rose-500 to-fuchsia-500 hover:opacity-95 text-white border-0 shadow-xs">
            <Link to="/leave-requests"><CheckSquare className="h-3.5 w-3.5" /> Duyệt đơn ({pendingLeaveCount})</Link>
          </Button>
        </div>
      </div>

      {/* 5 Operational KPI Cards */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {stats.map((s) => {
          const Icon = s.icon;
          const card = (
            <Card key={s.label} className="border bg-white shadow-xs hover:shadow-sm transition-shadow">
              <CardContent className="p-3.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-slate-500">{s.label}</span>
                  <span className={`flex h-7 w-7 items-center justify-center rounded-md border ${s.accent}`}>
                    <Icon className="h-3.5 w-3.5" />
                  </span>
                </div>
                <div className="mt-1.5 text-2xl font-bold tracking-tight text-slate-900 tabular-nums">
                  {s.value}
                </div>
                <div className="text-[10px] text-slate-500">{s.sub}</div>
              </CardContent>
            </Card>
          );
          return s.href ? <Link key={s.label} to={s.href}>{card}</Link> : card;
        })}
      </div>

      {/* Tables */}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="bg-white shadow-xs">
          <CardHeader className="flex flex-row items-center justify-between py-3 px-4 border-b">
            <CardTitle className="text-xs font-semibold uppercase tracking-wide text-slate-700">
              Đơn nghỉ được duyệt hôm nay ({todayLeaves.length})
            </CardTitle>
            <Link to="/today-leaves" className="inline-flex items-center gap-1 text-[11px] font-medium text-pink-600 hover:underline">
              Xem quân số <ArrowRight className="h-3 w-3" />
            </Link>
          </CardHeader>
          <CardContent className="p-0">
            {loading ? (
              <div className="p-4"><LoadingState rows={3} /></div>
            ) : todayLeaves.length === 0 ? (
              <div className="p-4"><EmptyState title="Không có đơn nghỉ duyệt hôm nay" description="Kiểm tra thêm tab Tình hình hôm nay để xem ca nghỉ tuần (NT) trên lịch." /></div>
            ) : (
              <div className="divide-y divide-pink-100">
                {groupedTodayLeaves.map(([teamName, items]) => (
                  <div key={teamName}>
                    <div className="flex items-center justify-between bg-pink-50/80 px-4 py-1.5 text-[11px] font-bold text-pink-900 border-b border-pink-100">
                      <span>{teamName}</span>
                      <Badge variant="outline" className="border-pink-300 bg-white text-pink-700 text-[10px] px-1.5 py-0">
                        {items.length} người nghỉ
                      </Badge>
                    </div>
                    <Table>
                      <TableBody>
                        {items.map((r) => {
                          const pos = r.employee?.position || empTeamMap.get(r.employeeId)?.position || '';
                          return (
                            <TableRow key={r.id} className="text-xs hover:bg-pink-50/40">
                              <TableCell className="py-1.5 pl-4">
                                <div className="font-medium text-slate-900">
                                  {r.employee?.fullName ?? r.employeeId}
                                  <span className="ml-1.5 font-mono text-[10px] text-slate-400">{r.employee?.employeeCode}</span>
                                </div>
                                {pos && pos !== teamName && (
                                  <div className="text-[10px] text-slate-400">{pos}</div>
                                )}
                              </TableCell>
                              <TableCell className="py-1.5 w-32">
                                <Badge variant="outline" className="border-pink-200 bg-white text-pink-700 text-[10px]">
                                  {r.leaveTypeLabel}
                                </Badge>
                              </TableCell>
                              <TableCell className="py-1.5 w-20 text-right pr-4 text-slate-600 whitespace-nowrap">
                                {r.sessionLabel}
                              </TableCell>
                            </TableRow>
                          );
                        })}
                      </TableBody>
                    </Table>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="bg-white shadow-xs">
          <CardHeader className="flex flex-row items-center justify-between py-3 px-4 border-b">
            <CardTitle className="text-xs font-semibold uppercase tracking-wide text-slate-700">
              Đơn xin nghỉ gần đây
            </CardTitle>
            <Link to="/leave-requests" className="inline-flex items-center gap-1 text-[11px] font-medium text-pink-600 hover:underline">
              Tất cả <ArrowRight className="h-3 w-3" />
            </Link>
          </CardHeader>
          <CardContent className="p-0">
            {loading ? (
              <div className="p-4"><LoadingState rows={3} /></div>
            ) : recentRequests.length === 0 ? (
              <div className="p-4"><EmptyState title="Chưa có đơn nghỉ nào" description="Đơn từ Zalo hoặc nhập tay sẽ hiện ở đây." /></div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow className="text-[11px]">
                    <TableHead>Nhân viên</TableHead>
                    <TableHead>Ngày</TableHead>
                    <TableHead>Trạng thái</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {recentRequests.map((r) => (
                    <TableRow key={r.id} className="text-xs">
                      <TableCell className="py-1.5">
                        <div className="font-medium">{r.employee?.fullName ?? r.employeeId}</div>
                        <div className="text-[10px] text-slate-400">{r.leaveTypeLabel}</div>
                      </TableCell>
                      <TableCell className="py-1.5 tabular-nums text-slate-600">{formatDdMmYyyy(r.startDate)}</TableCell>
                      <TableCell className="py-1.5"><LeaveRequestStatusBadge status={r.status} /></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      </div>

      <HrmSyncPanel />
    </div>
  );
}
