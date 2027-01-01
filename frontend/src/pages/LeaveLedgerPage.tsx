import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  CalendarDays,
  CalendarRange,
  Download,
  FileSpreadsheet,
  Loader2,
  MoreHorizontal,
  Search,
} from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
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
import { DateInputVn } from '@/components/ui/date-input-vn';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { EmptyState } from '@/components/common/EmptyState';
import { ErrorState } from '@/components/common/ErrorState';
import { LoadingState } from '@/components/common/LoadingState';
import { LeaveLedgerCellEditor } from '@/components/spreadsheet/LeaveLedgerCellEditor';
import { useRealtimeRefresh } from '@/contexts/RealtimeContext';
import { useAuth } from '@/hooks/use-auth';
import { getTodayVietnamDate } from '@/lib/date-vn';
import { normalizeApiError } from '@/services/api.client';
import {
  leaveLedgerService,
  type LeaveLedgerResponse,
  type LeaveLedgerRow,
} from '@/services/leave-ledger.service';
import { shiftRuleService } from '@/services/shift-rule.service';
import type { DepartmentShiftRule } from '@/types/shift-rule.types';
import { cn } from '@/lib/utils';

function fmt(v: number): string {
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

type RiskFilter = 'ALL' | 'OVERDRAWN' | 'HAS_CARRYOVER' | 'HAS_MONTH_LEAVE';

export function LeaveLedgerPage() {
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const today = useMemo(() => getTodayVietnamDate(), []);

  const [year, setYear] = useState<number>(Number(searchParams.get('year')) || Number(today.slice(0, 4)) || 2026);
  const [month, setMonth] = useState<number>(Number(searchParams.get('month')) || Number(today.slice(5, 7)) || 12);
  const [department] = useState<string>(searchParams.get('dept') || user?.department || 'BD');
  const [search, setSearch] = useState<string>(searchParams.get('q') || '');
  const [riskFilter, setRiskFilter] = useState<RiskFilter>('ALL');

  const [data, setData] = useState<LeaveLedgerResponse | null>(null);
  const [shiftRules, setShiftRules] = useState<DepartmentShiftRule[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const [detailRow, setDetailRow] = useState<LeaveLedgerRow | null>(null);
  const [cfgAnnual, setCfgAnnual] = useState('12');
  const [cfgCarry, setCfgCarry] = useState('0');
  const [cfgContract, setCfgContract] = useState('');
  const [cfgNotes, setCfgNotes] = useState('');
  const [savingCfg, setSavingCfg] = useState(false);

  useEffect(() => {
    const next = new URLSearchParams();
    next.set('year', String(year));
    next.set('month', String(month));
    next.set('dept', department);
    if (search.trim()) next.set('q', search.trim());
    setSearchParams(next, { replace: true });
  }, [year, month, department, search, setSearchParams]);

  const fetchSeqRef = useRef(0);

  const fetchLedger = useCallback(async (silent = false) => {
    const seq = ++fetchSeqRef.current;
    if (!silent) {
      setLoading(true);
      setErrorMessage(null);
    }
    try {
      const [res, rulesBundle] = await Promise.all([
        leaveLedgerService.getLedger({
          year,
          month,
          department,
          status: 'ACTIVE',
        }),
        shiftRuleService.getBundle(department).catch(() => null),
      ]);
      if (seq !== fetchSeqRef.current) return;
      setData(res);
      if (rulesBundle) setShiftRules(rulesBundle.rules);
    } catch (err) {
      if (seq !== fetchSeqRef.current) return;
      if (!silent) {
        setErrorMessage(normalizeApiError(err).message);
        setData(null);
      }
    } finally {
      if (!silent && seq === fetchSeqRef.current) setLoading(false);
    }
  }, [year, month, department]);

  useEffect(() => {
    void fetchLedger();
  }, [fetchLedger]);

  useRealtimeRefresh(
    ['leave_ledger', 'leave_requests', 'work_schedules', 'shift_rules', 'employees'],
    () => fetchLedger(true),
    { paused: Boolean(detailRow) },
  );

  const days = useMemo(
    () => Array.from({ length: data?.daysInMonth ?? 31 }, (_, i) => i + 1),
    [data?.daysInMonth]
  );

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (data?.rows ?? []).filter((r) => {
      if (riskFilter === 'OVERDRAWN' && !r.monthSummary.isOverdrawn) return false;
      if (riskFilter === 'HAS_CARRYOVER' && r.carryOverDays <= 0) return false;
      if (riskFilter === 'HAS_MONTH_LEAVE' && r.monthSummary.TN <= 0) return false;
      if (!q) return true;
      return (
        r.fullName.toLowerCase().includes(q) ||
        r.employeeCode.toLowerCase().includes(q) ||
        (r.position ?? '').toLowerCase().includes(q)
      );
    });
  }, [data?.rows, search, riskFilter]);

  const kpis = useMemo(() => {
    const all = data?.rows ?? [];
    return {
      total: all.length,
      monthTn: all.reduce((s, r) => s + r.monthSummary.TN, 0),
      overdrawn: all.filter((r) => r.monthSummary.isOverdrawn).length,
      hasCarryOver: all.filter((r) => r.carryOverDays > 0).length,
      hasMonthLeave: all.filter((r) => r.monthSummary.TN > 0).length,
    };
  }, [data?.rows]);

  const colTotals = useMemo(() => {
    const daily = days.map((d) => {
      const ymd = `${year}-${pad2(month)}-${pad2(d)}`;
      let cnt = 0;
      for (const r of filteredRows) {
        const up = r.monthDays[ymd]?.shiftCode.trim().toUpperCase() ?? '';
        if (up === 'NP' || up === 'P') cnt += 1;
        else if (up === '1/2NP' || up === '1/2P') cnt += 0.5;
      }
      return cnt;
    });
    return {
      daily,
      TN: filteredRows.reduce((s, r) => s + r.monthSummary.TN, 0),
      TN1x: filteredRows.reduce((s, r) => s + r.ytdSummary.TN, 0),
      PC: filteredRows.reduce((s, r) => s + r.monthSummary.remainingEndOfMonth, 0),
      L: filteredRows.reduce((s, r) => s + r.monthSummary.L, 0),
      BL: filteredRows.reduce((s, r) => s + r.monthSummary.BL, 0),
      NT: filteredRows.reduce((s, r) => s + r.monthSummary.NT, 0),
      BT: filteredRows.reduce((s, r) => s + r.monthSummary.BT, 0),
      NB: filteredRows.reduce((s, r) => s + r.monthSummary.NB, 0),
      OL: filteredRows.reduce((s, r) => s + r.monthSummary.OL, 0),
      BH: filteredRows.reduce((s, r) => s + r.monthSummary.BH, 0),
      TS: filteredRows.reduce((s, r) => s + r.monthSummary.TS, 0),
    };
  }, [filteredRows, days, year, month]);

  const navigateCell = useCallback(
    (rowIdx: number, colIdx: number, dr: number, dc: number) => {
      const nr = rowIdx + dr;
      const nc = colIdx + dc;
      if (nr < 0 || nr >= filteredRows.length || nc < 0 || nc >= days.length) return;
      document.querySelector<HTMLButtonElement>(`button[data-ll-coord="${nr}-${nc}"]`)?.focus();
    },
    [filteredRows.length, days.length]
  );

  const handleSaveCell = async (
    employeeId: string,
    workDate: string,
    payload: { shiftCode: string; cellNote?: string | null }
  ) => {
    try {
      await leaveLedgerService.setCell({
        department,
        employeeId,
        workDate,
        shiftCode: payload.shiftCode,
        cellNote: payload.cellNote,
      });
      await fetchLedger();
    } catch (err) {
      toast.error(normalizeApiError(err).message);
    }
  };

  const openDetail = (row: LeaveLedgerRow) => {
    setDetailRow(row);
    setCfgAnnual(String(row.annualEntitlementDays));
    setCfgCarry(String(row.carryOverDays));
    setCfgContract(row.contractDate ?? '');
    setCfgNotes(row.notes ?? '');
  };

  const handleSaveConfig = async () => {
    if (!detailRow) return;
    setSavingCfg(true);
    try {
      await leaveLedgerService.updateConfig(detailRow.employeeId, {
        year,
        annualEntitlementDays: Number(cfgAnnual) || 12,
        carryOverDays: Math.min(2, Math.max(0, Number(cfgCarry) || 0)),
        contractDate: cfgContract || null,
        notes: cfgNotes.trim() || null,
      });
      toast.success('Đã cập nhật cấu hình quỹ phép.');
      setDetailRow(null);
      await fetchLedger();
    } catch (err) {
      toast.error(normalizeApiError(err).message);
    } finally {
      setSavingCfg(false);
    }
  };

  const handleExport = async () => {
    setExporting(true);
    try {
      await leaveLedgerService.downloadExcel({ year, month, department });
      toast.success(`Đã xuất Bảng phép tháng ${pad2(month)}/${year}.`);
    } catch (err) {
      toast.error(normalizeApiError(err).message);
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="flex h-[calc(100vh-5.5rem)] flex-col overflow-hidden rounded-lg border bg-white shadow-xs">
      {/* Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-white px-3 py-2 shrink-0">
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="flex items-center gap-1.5 pr-2 text-sm font-bold text-slate-900">
            <CalendarRange className="h-4 w-4 text-pink-500" />
            <span>Bảng Phép Năm {year}</span>
          </div>
          <Badge variant="secondary" className="h-8 px-2.5 text-xs">BP. {department}</Badge>

          <Select value={String(year)} onValueChange={(v) => setYear(Number(v))}>
            <SelectTrigger className="h-8 w-24 text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="2026">2026</SelectItem>
              <SelectItem value="2027">2027</SelectItem>
            </SelectContent>
          </Select>

          <Select value={String(month)} onValueChange={(v) => setMonth(Number(v))}>
            <SelectTrigger className="h-8 w-28 text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>
              {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                <SelectItem key={m} value={String(m)}>Tháng {pad2(m)}</SelectItem>
              ))}
            </SelectContent>
          </Select>

          <div className="relative">
            <Search className="pointer-events-none absolute left-2 top-2 h-3.5 w-3.5 text-slate-400" />
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Tìm tên, mã NV..." className="h-8 w-44 pl-7 text-xs" />
          </div>
        </div>

        <Button size="sm" className="h-8 px-2.5 text-xs" disabled={exporting} onClick={() => void handleExport()}>
          {exporting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
          Xuất Excel
        </Button>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-1.5 border-b bg-slate-50/70 px-3 py-1.5 sm:grid-cols-5 shrink-0">
        <button type="button" onClick={() => setRiskFilter('ALL')} className={cn('rounded border bg-white px-2.5 py-1 text-left cursor-pointer', riskFilter === 'ALL' && 'ring-2 ring-pink-500 border-pink-300')}>
          <div className="text-[10px] text-slate-500">Tổng nhân sự</div>
          <div className="text-sm font-bold tabular-nums">{kpis.total}</div>
        </button>
        <button type="button" onClick={() => setRiskFilter('HAS_MONTH_LEAVE')} className={cn('rounded border border-orange-200 bg-orange-50 px-2.5 py-1 text-left text-orange-950 cursor-pointer', riskFilter === 'HAS_MONTH_LEAVE' && 'ring-2 ring-orange-500')}>
          <div className="text-[10px]">Phép nghỉ T{pad2(month)}</div>
          <div className="text-sm font-bold tabular-nums">{fmt(kpis.monthTn)} ngày ({kpis.hasMonthLeave} NV)</div>
        </button>
        <button type="button" onClick={() => setRiskFilter(riskFilter === 'OVERDRAWN' ? 'ALL' : 'OVERDRAWN')} className={cn('rounded border px-2.5 py-1 text-left cursor-pointer', kpis.overdrawn > 0 ? 'border-red-300 bg-red-50 text-red-950' : 'bg-white', riskFilter === 'OVERDRAWN' && 'ring-2 ring-red-500')}>
          <div className="flex items-center gap-1 text-[10px] font-semibold"><AlertTriangle className="h-3 w-3 text-red-600" /> Âm phép</div>
          <div className="text-sm font-bold tabular-nums">{kpis.overdrawn} NV</div>
        </button>
        <button type="button" onClick={() => setRiskFilter(riskFilter === 'HAS_CARRYOVER' ? 'ALL' : 'HAS_CARRYOVER')} className={cn('rounded border border-amber-200 bg-amber-50 px-2.5 py-1 text-left text-amber-950 cursor-pointer', riskFilter === 'HAS_CARRYOVER' && 'ring-2 ring-amber-500')}>
          <div className="text-[10px]">Có phép tồn</div>
          <div className="text-sm font-bold tabular-nums">{kpis.hasCarryOver} NV</div>
        </button>
        <div className="rounded border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-emerald-950">
          <div className="text-[10px]">Phép còn (lọc)</div>
          <div className="text-sm font-bold tabular-nums">{fmt(colTotals.PC)} ngày</div>
        </div>
      </div>

      {/* Dense 31-day Matrix Grid */}
      <div className="flex-1 overflow-auto">
        {loading ? (
          <div className="p-6"><LoadingState rows={10} /></div>
        ) : errorMessage ? (
          <div className="p-6"><ErrorState title="Lỗi tải Bảng phép năm" message={errorMessage} onRetry={() => void fetchLedger()} /></div>
        ) : filteredRows.length === 0 ? (
          <div className="p-6"><EmptyState icon={<CalendarRange className="h-5 w-5" />} title="Không có nhân sự phù hợp" description="Thử xóa bộ lọc để xem toàn bộ danh sách." /></div>
        ) : (
          <table className="w-full border-collapse text-[11px]">
            <thead className="sticky top-0 z-20 bg-pink-50 text-[10px] font-bold uppercase text-rose-950 shadow-[0_1px_0_#f9a8d4]">
              <tr>
                <th className="sticky left-0 z-30 w-8 border-r border-b border-pink-200 bg-pink-50 px-1 py-1.5 text-center">TT</th>
                <th className="sticky left-8 z-30 min-w-[160px] border-r border-b border-pink-200 bg-pink-50 px-2 py-1.5 text-left">Họ và tên</th>
                <th className="min-w-[82px] border-r border-b border-pink-200 px-1.5 py-1.5 text-center whitespace-nowrap">Mã</th>
                <th className="w-10 border-r border-b border-pink-200 px-1 py-1.5 text-center">P.Năm</th>
                <th className="w-10 border-r border-b border-pink-200 px-1 py-1.5 text-center">T.Niên</th>
                <th className="w-10 border-r border-b border-pink-200 px-1 py-1.5 text-center">P.Tồn</th>
                <th className="w-11 border-r border-b border-pink-300 bg-pink-100 px-1 py-1.5 text-center">Tổng</th>
                {days.map((d) => (
                  <th key={d} className="min-w-[32px] border-r border-b border-slate-200 px-0.5 py-1.5 text-center tabular-nums">
                    {d}
                  </th>
                ))}
                <th className="w-10 border-r border-b border-slate-200 bg-orange-100 px-1 py-1.5 text-center">TN</th>
                <th className="w-11 border-r border-b border-slate-200 bg-amber-100 px-1 py-1.5 text-center">TN1-{month}</th>
                <th className="w-11 border-r border-b border-slate-200 bg-emerald-100 px-1 py-1.5 text-center">PC</th>
                <th className="w-8 border-r border-b border-slate-200 px-1 py-1.5 text-center">L</th>
                <th className="w-8 border-r border-b border-slate-200 px-1 py-1.5 text-center">BL</th>
                <th className="w-8 border-r border-b border-slate-200 px-1 py-1.5 text-center">NT</th>
                <th className="w-8 border-r border-b border-slate-200 px-1 py-1.5 text-center">BT</th>
                <th className="w-8 border-r border-b border-slate-200 px-1 py-1.5 text-center">NB</th>
                <th className="w-8 border-r border-b border-slate-200 px-1 py-1.5 text-center">OL</th>
                <th className="w-8 border-r border-b border-slate-200 px-1 py-1.5 text-center">BH</th>
                <th className="w-8 border-r border-b border-slate-200 px-1 py-1.5 text-center">TS</th>
                <th className="w-8 border-b border-slate-200 px-1 py-1.5 text-center">...</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {filteredRows.map((row, rowIdx) => (
                <tr key={row.employeeId} className={cn(row.monthSummary.isOverdrawn ? 'bg-red-50/40' : 'hover:bg-slate-50/60')}>
                  <td className="sticky left-0 z-10 border-r border-slate-200 bg-white px-1 text-center text-[10px] text-slate-500 tabular-nums">{rowIdx + 1}</td>
                  <td className="sticky left-8 z-10 border-r border-slate-200 bg-white px-2 py-0.5 whitespace-nowrap">
                    <button type="button" onClick={() => openDetail(row)} className="text-left font-medium text-emerald-900 hover:underline cursor-pointer">
                      {row.fullName}
                    </button>
                    <div className="text-[9px] text-slate-500">{row.position}</div>
                  </td>
                  <td className="border-r border-slate-200 px-1 text-center font-mono text-[10px] text-slate-500">{row.employeeCode}</td>
                  <td className="border-r border-slate-200 px-1 text-center tabular-nums">{fmt(row.annualEntitlementDays)}</td>
                  <td className="border-r border-slate-200 px-1 text-center tabular-nums">{row.seniorityDays || ''}</td>
                  <td className="border-r border-slate-200 px-1 text-center tabular-nums">{row.carryOverDays || ''}</td>
                  <td className="border-r border-slate-300 bg-emerald-50/60 px-1 text-center font-bold tabular-nums">{fmt(row.totalEntitlementDays)}</td>
                  {days.map((d, colIdx) => {
                    const ymd = `${year}-${pad2(month)}-${pad2(d)}`;
                    return (
                      <td key={ymd} className="border-r border-slate-200 p-0">
                        <LeaveLedgerCellEditor
                          entry={row.monthDays[ymd]}
                          shiftRules={shiftRules}
                          canEdit={true}
                          rowIndex={rowIdx}
                          colIndex={colIdx}
                          onNavigate={(dr, dc) => navigateCell(rowIdx, colIdx, dr, dc)}
                          onSave={(payload) => void handleSaveCell(row.employeeId, ymd, payload)}
                        />
                      </td>
                    );
                  })}
                  <td className="border-r border-slate-200 bg-orange-50/70 px-1 text-center font-bold text-orange-900 tabular-nums">{row.monthSummary.TN || ''}</td>
                  <td className="border-r border-slate-200 bg-amber-50/70 px-1 text-center font-semibold text-amber-900 tabular-nums">{row.ytdSummary.TN || ''}</td>
                  <td className={cn('border-r border-slate-200 px-1 text-center font-bold tabular-nums', row.monthSummary.isOverdrawn ? 'bg-red-100 text-red-900' : 'bg-emerald-50 text-emerald-900')}>
                    {fmt(row.monthSummary.remainingEndOfMonth)}
                  </td>
                  <td className="border-r border-slate-200 px-1 text-center tabular-nums">{row.monthSummary.L || ''}</td>
                  <td className="border-r border-slate-200 px-1 text-center tabular-nums">{row.monthSummary.BL || ''}</td>
                  <td className="border-r border-slate-200 px-1 text-center tabular-nums">{row.monthSummary.NT || ''}</td>
                  <td className="border-r border-slate-200 px-1 text-center tabular-nums">{row.monthSummary.BT || ''}</td>
                  <td className="border-r border-slate-200 px-1 text-center tabular-nums">{row.monthSummary.NB || ''}</td>
                  <td className="border-r border-slate-200 px-1 text-center tabular-nums">{row.monthSummary.OL || ''}</td>
                  <td className="border-r border-slate-200 px-1 text-center tabular-nums">{row.monthSummary.BH || ''}</td>
                  <td className="border-r border-slate-200 px-1 text-center tabular-nums">{row.monthSummary.TS || ''}</td>
                  <td className="px-0.5 text-center">
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <button type="button" className="inline-flex h-6 w-6 items-center justify-center rounded hover:bg-slate-200 cursor-pointer">
                          <MoreHorizontal className="h-3.5 w-3.5 text-slate-500" />
                        </button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-48 text-xs">
                        <DropdownMenuItem asChild>
                          <Link to={`/work-schedules?dept=${encodeURIComponent(department)}&q=${encodeURIComponent(row.employeeCode)}`}>
                            <FileSpreadsheet className="h-3.5 w-3.5 mr-2" /> Xem Lịch tuần
                          </Link>
                        </DropdownMenuItem>
                        <DropdownMenuItem asChild>
                          <Link to={`/timesheets?dept=${encodeURIComponent(department)}&q=${encodeURIComponent(row.employeeCode)}`}>
                            <CalendarDays className="h-3.5 w-3.5 mr-2" /> Xem Bảng chấm công
                          </Link>
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot className="sticky bottom-0 z-20 border-t-2 border-pink-300 bg-pink-50 font-bold text-[10px] text-rose-950">
              <tr>
                <td colSpan={7} className="sticky left-0 z-30 border-r border-pink-300 bg-pink-100 px-2 py-1.5 uppercase">
                  TỔNG PHÒNG {department} ({filteredRows.length} NV)
                </td>
                {colTotals.daily.map((cnt, i) => (
                  <td key={i} className={cn('border-r border-pink-200 px-0.5 py-1.5 text-center tabular-nums', cnt > 0 && 'bg-pink-200')}>
                    {cnt > 0 ? fmt(cnt) : ''}
                  </td>
                ))}
                <td className="border-r border-slate-200 bg-orange-100 px-1 py-1.5 text-center tabular-nums">{fmt(colTotals.TN)}</td>
                <td className="border-r border-slate-200 bg-amber-100 px-1 py-1.5 text-center tabular-nums">{fmt(colTotals.TN1x)}</td>
                <td className="border-r border-slate-200 bg-emerald-100 px-1 py-1.5 text-center tabular-nums">{fmt(colTotals.PC)}</td>
                <td className="border-r border-slate-200 px-1 py-1.5 text-center tabular-nums">{colTotals.L || ''}</td>
                <td className="border-r border-slate-200 px-1 py-1.5 text-center tabular-nums">{colTotals.BL || ''}</td>
                <td className="border-r border-slate-200 px-1 py-1.5 text-center tabular-nums">{colTotals.NT || ''}</td>
                <td className="border-r border-slate-200 px-1 py-1.5 text-center tabular-nums">{colTotals.BT || ''}</td>
                <td className="border-r border-slate-200 px-1 py-1.5 text-center tabular-nums">{colTotals.NB || ''}</td>
                <td className="border-r border-slate-200 px-1 py-1.5 text-center tabular-nums">{colTotals.OL || ''}</td>
                <td className="border-r border-slate-200 px-1 py-1.5 text-center tabular-nums">{colTotals.BH || ''}</td>
                <td className="border-r border-slate-200 px-1 py-1.5 text-center tabular-nums">{colTotals.TS || ''}</td>
                <td />
              </tr>
            </tfoot>
          </table>
        )}
      </div>

      {/* Employee 12-month Detail & Config Modal */}
      <Dialog open={Boolean(detailRow)} onOpenChange={(o) => !o && setDetailRow(null)}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>
              Quỹ phép năm {year} — {detailRow?.fullName} ({detailRow?.employeeCode})
            </DialogTitle>
          </DialogHeader>
          {detailRow && (
            <div className="space-y-4 text-xs">
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="mb-1 block font-medium text-slate-600">Phép năm chuẩn</label>
                  <Input type="number" step="0.5" value={cfgAnnual} onChange={(e) => setCfgAnnual(e.target.value)} className="h-8 text-xs" />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-600">Phép tồn (max 2)</label>
                  <Input type="number" step="0.5" max="2" min="0" value={cfgCarry} onChange={(e) => setCfgCarry(e.target.value)} className="h-8 text-xs" />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-600">Ngày ký HĐLĐ</label>
                  <DateInputVn value={cfgContract} onChange={setCfgContract} className="h-8 w-full" />
                </div>
              </div>
              <div>
                <label className="mb-1 block font-medium text-slate-600">Ghi chú</label>
                <Input value={cfgNotes} onChange={(e) => setCfgNotes(e.target.value)} placeholder="Ghi chú riêng cho năm..." className="h-8 text-xs" />
              </div>

              <div>
                <div className="mb-1.5 font-semibold text-slate-700">Tổng hợp 12 tháng ({year})</div>
                <div className="grid grid-cols-6 gap-1.5">
                  {detailRow.monthlyBreakdown.map((mb) => (
                    <div key={mb.month} className={cn('rounded border p-1.5 text-center', mb.tn > 0 ? 'border-emerald-300 bg-emerald-50' : 'bg-slate-50')}>
                      <div className="text-[10px] font-semibold text-slate-500">T{pad2(mb.month)}</div>
                      <div className="text-xs font-bold tabular-nums">{mb.tn > 0 ? fmt(mb.tn) : '—'}</div>
                      <div className="text-[9px] text-slate-500 tabular-nums">Còn {fmt(mb.remaining)}</div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setDetailRow(null)}>Đóng</Button>
            <Button size="sm" disabled={savingCfg} onClick={() => void handleSaveConfig()}>
              {savingCfg ? 'Đang lưu...' : 'Lưu cấu hình'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
