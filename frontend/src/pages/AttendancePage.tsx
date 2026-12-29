import { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarCheck, Copy, RotateCcw, Search, Users, UtensilsCrossed } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { DateInputVn } from '@/components/ui/date-input-vn';
import { Input } from '@/components/ui/input';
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
import { useRealtimeRefresh } from '@/contexts/RealtimeContext';
import { useAuth } from '@/hooks/use-auth';
import { getTodayVietnamDate } from '@/lib/date-vn';
import { getScheduleCellClass } from '@/lib/grid-colors';
import { evaluateShift, SHIFT_CATEGORY_LABELS } from '@/lib/shift-formula';
import { normalizeApiError } from '@/services/api.client';
import { employeeService } from '@/services/employee.service';
import { leaveRequestService } from '@/services/leave-request.service';
import { shiftRuleService } from '@/services/shift-rule.service';
import { workScheduleService } from '@/services/work-schedule.service';
import { cn } from '@/lib/utils';
import type { LeaveRequest } from '@/types/leave-request.types';
import type { DepartmentShiftRule } from '@/types/shift-rule.types';

interface RosterEntry {
  employeeCode: string;
  fullName: string;
  position: string;
  shiftCode: string;
  category: string;
  isWorking: boolean;
  workUnits: number;
  hasLunch: boolean;
  hasDinner: boolean;
  note: string | null;
}

export function AttendancePage() {
  const { user } = useAuth();
  const department = user?.department ?? 'BD';
  const todayVn = useMemo(() => getTodayVietnamDate(), []);

  const [selectedDate, setSelectedDate] = useState(todayVn);
  const [activeTab, setActiveTab] = useState<'roster' | 'leaves'>('roster');
  const [rosterFilter, setRosterFilter] = useState<'all' | 'working' | 'off' | 'lunch' | 'dinner'>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const [roster, setRoster] = useState<RosterEntry[]>([]);
  const [leaves, setLeaves] = useState<LeaveRequest[]>([]);
  const [empTeamMap, setEmpTeamMap] = useState<Map<string, string>>(() => new Map());
  const [extraLunch, setExtraLunch] = useState(0);
  const [extraDinner, setExtraDinner] = useState(0);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const loadData = useCallback(async (silent = false) => {
    if (!silent) {
      setLoading(true);
      setErrorMessage(null);
    }
    try {
      const [weekRes, rulesBundle, leaveRes, allEmps] = await Promise.all([
        workScheduleService.getWeek({ department, date: selectedDate }),
        shiftRuleService.getBundle(department).catch(() => null),
        leaveRequestService.listAll({ status: 'APPROVED', from: selectedDate, to: selectedDate }),
        employeeService.listAll({ isActive: 'true' }).catch(() => []),
      ]);
      const rules: DepartmentShiftRule[] = rulesBundle?.rules ?? [];
      setExtraLunch(rulesBundle?.config.extraLunchPerDay ?? 0);
      setExtraDinner(rulesBundle?.config.extraDinnerPerDay ?? 0);
      setLeaves(leaveRes.items);
      const tMap = new Map<string, string>();
      for (const e of allEmps) {
        tMap.set(e.id, e.teamName?.trim() || e.position?.trim() || 'Chưa phân tổ');
      }
      setEmpTeamMap(tMap);

      if (weekRes.hasTemplate) {
        const dayIdx = weekRes.weekRange.dates.indexOf(selectedDate);
        const list: RosterEntry[] = weekRes.rows.map((r) => {
          const cell = dayIdx >= 0 ? r.cells[dayIdx] : undefined;
          const manualMealOverride =
            cell?.isManualMealOverride && cell.hasLunch !== undefined && cell.hasDinner !== undefined
              ? { hasLunch: Boolean(cell.hasLunch), hasDinner: Boolean(cell.hasDinner) }
              : null;
          const ev = evaluateShift({
            department,
            rawShiftCode: cell?.effectiveValue ?? '',
            rules,
            includeInLunch: r.includeInLunch !== false,
            includeInDinner: r.includeInDinner !== false,
            manualMealOverride,
          });
          return {
            employeeCode: r.employeeCode,
            fullName: r.fullName,
            position: r.position,
            shiftCode: cell?.effectiveValue ?? '',
            category: SHIFT_CATEGORY_LABELS[ev.category],
            isWorking: ev.isWorking,
            workUnits: ev.workUnits,
            hasLunch: ev.hasLunch,
            hasDinner: ev.hasDinner,
            note: cell?.cellNote ?? null,
          };
        });
        setRoster(list);
      } else {
        setRoster([]);
      }
    } catch (err) {
      if (!silent) setErrorMessage(normalizeApiError(err).message);
    } finally {
      if (!silent) setLoading(false);
    }
  }, [department, selectedDate]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useRealtimeRefresh(
    ['leave_requests', 'work_schedules', 'employees', 'shift_rules'],
    () => loadData(true),
  );

  const stats = useMemo(() => {
    const working = roster.filter((r) => r.isWorking).length;
    const off = roster.filter((r) => !r.isWorking && r.shiftCode.trim()).length;
    const lunch = roster.filter((r) => r.hasLunch).length + extraLunch;
    const dinner = roster.filter((r) => r.hasDinner).length + extraDinner;
    return { total: roster.length, working, off, lunch, dinner };
  }, [roster, extraLunch, extraDinner]);

  const filteredRoster = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return roster.filter((r) => {
      if (rosterFilter === 'working' && !r.isWorking) return false;
      if (rosterFilter === 'off' && r.isWorking) return false;
      if (rosterFilter === 'lunch' && !r.hasLunch) return false;
      if (rosterFilter === 'dinner' && !r.hasDinner) return false;
      if (!q) return true;
      return (
        r.fullName.toLowerCase().includes(q) ||
        r.employeeCode.toLowerCase().includes(q) ||
        r.position.toLowerCase().includes(q) ||
        r.shiftCode.toLowerCase().includes(q)
      );
    });
  }, [roster, rosterFilter, searchQuery]);

  const groupedLeaves = useMemo(() => {
    const groups = new Map<string, LeaveRequest[]>();
    for (const l of leaves) {
      const label = empTeamMap.get(l.employeeId) || l.employee?.position?.trim() || 'Chưa phân tổ';
      const list = groups.get(label) ?? [];
      list.push(l);
      groups.set(label, list);
    }
    return Array.from(groups.entries()).sort((a, b) => a[0].localeCompare(b[0], 'vi'));
  }, [leaves, empTeamMap]);

  const handleCopyZalo = async () => {
    const offNames = roster
      .filter((r) => !r.isWorking && r.shiftCode.trim())
      .map((r) => `  - ${r.fullName} (${r.shiftCode})`);
    const lines = [
      `BÁO CÁO QUÂN SỐ NGÀY ${selectedDate} — BP. ${department}`,
      `• Tổng quân số: ${stats.total} NV`,
      `• Đi làm: ${stats.working} NV | Nghỉ: ${stats.off} NV`,
      `• Suất ăn: Trưa ${stats.lunch} suất | Tối ${stats.dinner} suất`,
      offNames.length > 0 ? '\nDanh sách nghỉ:' : '',
      ...offNames,
    ].filter(Boolean);
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      toast.success('Đã copy báo cáo quân số & suất ăn để gửi Zalo!');
    } catch {
      toast.error('Không thể copy vào clipboard.');
    }
  };

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-white px-3 py-2 shadow-xs">
        <div className="flex flex-wrap items-center gap-2">
          <DateInputVn
            value={selectedDate}
            onChange={(iso) => iso && setSelectedDate(iso)}
            className="h-8 w-36"
          />
          <Button variant="outline" size="sm" className="h-8 text-xs gap-1" onClick={() => setSelectedDate(todayVn)}>
            <RotateCcw className="h-3.5 w-3.5" /> Hôm nay
          </Button>
          <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v === 'leaves' ? 'leaves' : 'roster')}>
            <TabsList className="h-8">
              <TabsTrigger value="roster" className="h-6 px-2.5 text-[11px]">Quân số theo Lịch ({roster.length})</TabsTrigger>
              <TabsTrigger value="leaves" className="h-6 px-2.5 text-[11px]">Đơn nghỉ duyệt ({leaves.length})</TabsTrigger>
            </TabsList>
          </Tabs>
        </div>
        <Button variant="outline" size="sm" className="h-8 text-xs gap-1.5" onClick={() => void handleCopyZalo()}>
          <Copy className="h-3.5 w-3.5" /> Copy báo cáo Zalo
        </Button>
      </div>

      {/* 4 Daily KPI Cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card className="bg-white shadow-xs">
          <CardContent className="p-3 flex items-center justify-between">
            <div>
              <div className="text-[11px] text-slate-500">Đi làm</div>
              <div className="text-xl font-bold text-pink-600 tabular-nums">{stats.working} / {stats.total}</div>
            </div>
            <CalendarCheck className="h-5 w-5 text-pink-500" />
          </CardContent>
        </Card>
        <Card className="bg-white shadow-xs">
          <CardContent className="p-3 flex items-center justify-between">
            <div>
              <div className="text-[11px] text-slate-500">Nghỉ (NT / Phép / Lễ)</div>
              <div className="text-xl font-bold text-rose-600 tabular-nums">{stats.off}</div>
            </div>
            <Users className="h-5 w-5 text-rose-500" />
          </CardContent>
        </Card>
        <Card className="bg-white shadow-xs">
          <CardContent className="p-3 flex items-center justify-between">
            <div>
              <div className="text-[11px] text-slate-500">Suất cơm TRƯA</div>
              <div className="text-xl font-bold text-amber-600 tabular-nums">{stats.lunch}</div>
            </div>
            <UtensilsCrossed className="h-5 w-5 text-amber-500" />
          </CardContent>
        </Card>
        <Card className="bg-white shadow-xs">
          <CardContent className="p-3 flex items-center justify-between">
            <div>
              <div className="text-[11px] text-slate-500">Suất cơm TỐI</div>
              <div className="text-xl font-bold text-violet-600 tabular-nums">{stats.dinner}</div>
            </div>
            <UtensilsCrossed className="h-5 w-5 text-violet-500" />
          </CardContent>
        </Card>
      </div>

      {/* Main Card */}
      <div className="rounded-lg border bg-white shadow-xs overflow-hidden">
        {loading ? (
          <div className="p-6"><LoadingState rows={8} /></div>
        ) : errorMessage ? (
          <div className="p-6"><ErrorState title="Không tải được dữ liệu ngày" message={errorMessage} onRetry={() => void loadData()} /></div>
        ) : activeTab === 'roster' ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-slate-50 px-3 py-2">
              <div className="flex flex-wrap gap-1">
                {(
                  [
                    ['all', `Tất cả (${stats.total})`],
                    ['working', `Đi làm (${stats.working})`],
                    ['off', `Nghỉ (${stats.off})`],
                    ['lunch', `Ăn trưa`],
                    ['dinner', `Ăn tối`],
                  ] as const
                ).map(([k, label]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setRosterFilter(k)}
                    className={cn(
                      'rounded-full px-2.5 py-1 text-[11px] font-medium cursor-pointer transition-colors',
                      rosterFilter === k
                        ? 'bg-gradient-to-r from-pink-500 to-fuchsia-500 text-white'
                        : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-100',
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="relative">
                <Search className="pointer-events-none absolute left-2 top-2 h-3.5 w-3.5 text-slate-400" />
                <Input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Tìm nhân viên, ca..."
                  className="h-8 w-48 pl-7 text-xs bg-white"
                />
              </div>
            </div>
            <Table>
              <TableHeader>
                <TableRow className="text-[11px] bg-slate-50/50">
                  <TableHead className="w-12 text-center">TT</TableHead>
                  <TableHead className="w-24">Mã NV</TableHead>
                  <TableHead>Họ và tên</TableHead>
                  <TableHead>Chức vụ</TableHead>
                  <TableHead className="text-center w-24">Ca trực</TableHead>
                  <TableHead>Phân loại</TableHead>
                  <TableHead className="text-center w-20">Công</TableHead>
                  <TableHead className="text-center w-24">Suất ăn</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredRoster.map((r, i) => (
                  <TableRow key={`${r.employeeCode}-${i}`} className="text-xs">
                    <TableCell className="py-1.5 text-center text-slate-400 tabular-nums">{i + 1}</TableCell>
                    <TableCell className="py-1.5 font-mono text-[11px]">{r.employeeCode}</TableCell>
                    <TableCell className="py-1.5 font-medium">{r.fullName}</TableCell>
                    <TableCell className="py-1.5 text-slate-500">{r.position}</TableCell>
                    <TableCell className="py-1.5 text-center">
                      <span className={cn('inline-block rounded border border-slate-200 px-2 py-0.5 font-bold text-[11px]', getScheduleCellClass(r.shiftCode))}>
                        {r.shiftCode || '—'}
                      </span>
                    </TableCell>
                    <TableCell className="py-1.5 text-[11px] text-slate-600">{r.category}</TableCell>
                    <TableCell className="py-1.5 text-center font-semibold tabular-nums">{r.workUnits}</TableCell>
                    <TableCell className="py-1.5 text-center">
                      <div className="inline-flex gap-1">
                        {r.hasLunch && <Badge className="bg-amber-100 text-amber-800 border-amber-200 text-[10px] px-1.5 py-0">Trưa</Badge>}
                        {r.hasDinner && <Badge className="bg-violet-100 text-violet-800 border-violet-200 text-[10px] px-1.5 py-0">Tối</Badge>}
                        {!r.hasLunch && !r.hasDinner && <span className="text-slate-300">—</span>}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </>
        ) : leaves.length === 0 ? (
          <div className="p-6">
            <EmptyState title="Không có đơn nghỉ đã duyệt trong ngày này" description="Các ca nghỉ tuần (NT) hoặc nghỉ lễ xếp trực tiếp trên lịch vẫn hiển thị đầy đủ ở tab Quân số." />
          </div>
        ) : (
          <div className="divide-y divide-pink-100">
            {groupedLeaves.map(([teamName, items]) => (
              <div key={teamName}>
                <div className="flex items-center justify-between bg-pink-50 px-4 py-1.5 text-xs font-bold text-pink-900 border-b border-pink-100">
                  <span>{teamName}</span>
                  <Badge variant="outline" className="border-pink-300 bg-white text-pink-700 text-[10px]">
                    {items.length} người nghỉ
                  </Badge>
                </div>
                <Table>
                  <TableBody>
                    {items.map((l) => (
                      <TableRow key={l.id} className="text-xs hover:bg-pink-50/40">
                        <TableCell className="py-1.5 font-mono w-24">{l.employee?.employeeCode ?? '—'}</TableCell>
                        <TableCell className="py-1.5 font-medium w-48">{l.employee?.fullName ?? l.employeeId}</TableCell>
                        <TableCell className="py-1.5 w-36"><Badge variant="outline" className="border-pink-200 text-pink-700">{l.leaveTypeLabel}</Badge></TableCell>
                        <TableCell className="py-1.5 w-24">{l.sessionLabel}</TableCell>
                        <TableCell className="py-1.5 text-slate-600">{l.reason || '—'}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
