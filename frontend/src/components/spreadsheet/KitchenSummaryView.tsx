import { useMemo, useState } from 'react';
import { Copy, Download, UtensilsCrossed } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { formatDdMm, formatDdMmYyyy } from '@/lib/date-vn';
import { evaluateShift } from '@/lib/shift-formula';
import type { DepartmentShiftRule } from '@/types/shift-rule.types';
import type { WorkScheduleRow, WorkScheduleWeekRange } from '@/types/work-schedule.types';

const WEEKDAYS = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'] as const;

interface KitchenSummaryViewProps {
  department: string;
  weekRange: WorkScheduleWeekRange;
  rows: WorkScheduleRow[];
  shiftRules: DepartmentShiftRule[];
  extraLunchPerDay: number;
  extraDinnerPerDay: number;
}

export function KitchenSummaryView({
  department,
  weekRange,
  rows,
  shiftRules,
  extraLunchPerDay,
  extraDinnerPerDay,
}: KitchenSummaryViewProps) {
  const [selectedDayIdx, setSelectedDayIdx] = useState(0);

  const dailyData = useMemo(() => {
    return weekRange.dates.map((dateIso, dayIdx) => {
      const lunchList: Array<{ name: string; code: string; shift: string; manual: boolean }> = [];
      const dinnerList: Array<{ name: string; code: string; shift: string; manual: boolean }> = [];
      const excludedList: Array<{ name: string; code: string; shift: string; reason: string }> = [];
      let workingCount = 0;

      for (const r of rows) {
        const cell = r.cells[dayIdx];
        if (!cell) continue;
        const manualMealOverride =
          cell.isManualMealOverride && cell.hasLunch !== undefined && cell.hasDinner !== undefined
            ? { hasLunch: Boolean(cell.hasLunch), hasDinner: Boolean(cell.hasDinner) }
            : null;
        const ev = evaluateShift({
          department,
          rawShiftCode: cell.effectiveValue,
          rules: shiftRules,
          includeInLunch: r.includeInLunch !== false,
          includeInDinner: r.includeInDinner !== false,
          manualMealOverride,
        });

        if (ev.isWorking) workingCount += 1;
        if (ev.hasLunch) {
          lunchList.push({
            name: r.fullName,
            code: r.employeeCode,
            shift: cell.effectiveValue,
            manual: Boolean(manualMealOverride),
          });
        }
        if (ev.hasDinner) {
          dinnerList.push({
            name: r.fullName,
            code: r.employeeCode,
            shift: cell.effectiveValue,
            manual: Boolean(manualMealOverride),
          });
        }
        if (ev.isWorking && !ev.hasLunch && !ev.hasDinner) {
          const reason =
            r.includeInLunch === false && r.includeInDinner === false
              ? 'Miễn cơm (hồ sơ NV)'
              : manualMealOverride
                ? 'Tắt thủ công trên ô'
                : 'Ca không ăn cơm';
          excludedList.push({
            name: r.fullName,
            code: r.employeeCode,
            shift: cell.effectiveValue,
            reason,
          });
        }
      }

      return {
        dateIso,
        label: `${WEEKDAYS[dayIdx]} ${formatDdMm(dateIso)}`,
        workingCount,
        lunchBase: lunchList.length,
        lunchTotal: lunchList.length + extraLunchPerDay,
        dinnerBase: dinnerList.length,
        dinnerTotal: dinnerList.length + extraDinnerPerDay,
        lunchList,
        dinnerList,
        excludedList,
      };
    });
  }, [department, weekRange.dates, rows, shiftRules, extraLunchPerDay, extraDinnerPerDay]);

  const activeDay = dailyData[selectedDayIdx] ?? dailyData[0];

  const handleCopyZaloReport = async () => {
    const lines = [
      `BÁO BẾP TUẦN ${weekRange.isoWeekNumber} — BP. ${department} (${formatDdMm(weekRange.weekStart)}–${formatDdMmYyyy(weekRange.weekEnd)})`,
      '',
      ...dailyData.map(
        (d) =>
          `• ${d.label}: Đi làm ${d.workingCount} | Trưa ${d.lunchTotal}${extraLunchPerDay > 0 ? ` (+${extraLunchPerDay})` : ''} | Tối ${d.dinnerTotal}${extraDinnerPerDay > 0 ? ` (+${extraDinnerPerDay})` : ''}`,
      ),
      '',
      `Tổng tuần: Trưa ${dailyData.reduce((s, d) => s + d.lunchTotal, 0)} suất | Tối ${dailyData.reduce((s, d) => s + d.dinnerTotal, 0)} suất`,
    ];
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      toast.success('Đã copy nội dung báo bếp để dán vào Zalo!');
    } catch {
      toast.error('Không thể copy vào clipboard.');
    }
  };

  const handleExportCsv = () => {
    const headers = ['Ngày', 'Đi làm', 'Ăn trưa (NV)', 'Cộng thêm trưa', 'Tổng trưa', 'Ăn tối (NV)', 'Cộng thêm tối', 'Tổng tối'];
    const csvRows = dailyData.map((d) =>
      [d.dateIso, d.workingCount, d.lunchBase, extraLunchPerDay, d.lunchTotal, d.dinnerBase, extraDinnerPerDay, d.dinnerTotal].join(','),
    );
    const csv = '\uFEFF' + [headers.join(','), ...csvRows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Bao_Bep_${department}_${weekRange.weekKey}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const totalWeekLunch = dailyData.reduce((s, d) => s + d.lunchTotal, 0);
  const totalWeekDinner = dailyData.reduce((s, d) => s + d.dinnerTotal, 0);

  return (
    <div className="space-y-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <UtensilsCrossed className="h-4 w-4 text-amber-600" />
          <h2 className="text-sm font-semibold text-slate-900">
            Tổng hợp Báo bếp tuần {weekRange.isoWeekNumber} ({formatDdMm(weekRange.weekStart)}–{formatDdMmYyyy(weekRange.weekEnd)})
          </h2>
          <Badge variant="outline" className="border-amber-200 bg-amber-50 text-amber-800 text-[11px]">
            Trưa tuần: {totalWeekLunch} suất
          </Badge>
          <Badge variant="outline" className="border-violet-200 bg-violet-50 text-violet-800 text-[11px]">
            Tối tuần: {totalWeekDinner} suất
          </Badge>
          {(extraLunchPerDay > 0 || extraDinnerPerDay > 0) && (
            <Badge variant="secondary" className="text-[11px]">
              Cố định/ngày: +{extraLunchPerDay} trưa / +{extraDinnerPerDay} tối
            </Badge>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <Button variant="outline" size="sm" className="h-8 text-xs gap-1.5" onClick={() => void handleCopyZaloReport()}>
            <Copy className="h-3.5 w-3.5" /> Copy báo bếp Zalo
          </Button>
          <Button variant="outline" size="sm" className="h-8 text-xs gap-1.5" onClick={handleExportCsv}>
            <Download className="h-3.5 w-3.5" /> Xuất CSV Báo bếp
          </Button>
        </div>
      </div>

      {/* 7-day selector cards */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
        {dailyData.map((d, idx) => (
          <button
            key={d.dateIso}
            type="button"
            onClick={() => setSelectedDayIdx(idx)}
            className={`rounded-lg border p-2.5 text-left transition-all cursor-pointer ${
              selectedDayIdx === idx
                ? 'border-emerald-600 bg-emerald-50/70 ring-1 ring-emerald-600'
                : 'border-slate-200 bg-white hover:border-slate-300'
            }`}
          >
            <div className="text-[11px] font-bold text-slate-800">{d.label}</div>
            <div className="mt-1.5 space-y-0.5 text-[11px] tabular-nums">
              <div className="flex justify-between text-emerald-700">
                <span>Đi làm:</span>
                <strong>{d.workingCount}</strong>
              </div>
              <div className="flex justify-between text-amber-700">
                <span>Trưa:</span>
                <strong>{d.lunchTotal}</strong>
              </div>
              <div className="flex justify-between text-violet-700">
                <span>Tối:</span>
                <strong>{d.dinnerTotal}</strong>
              </div>
            </div>
          </button>
        ))}
      </div>

      {/* Detailed breakdown for selected day */}
      {activeDay && (
        <div className="grid gap-3 md:grid-cols-3">
          <div className="rounded-lg border border-amber-200 bg-white overflow-hidden">
            <div className="flex items-center justify-between border-b border-amber-100 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900">
              <span>Danh sách ăn TRƯA ({activeDay.label})</span>
              <span>{activeDay.lunchBase}{extraLunchPerDay > 0 ? ` + ${extraLunchPerDay}` : ''}</span>
            </div>
            <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 text-xs">
              {activeDay.lunchList.length === 0 ? (
                <div className="p-4 text-center text-slate-400">Không có nhân sự ăn trưa</div>
              ) : (
                activeDay.lunchList.map((p) => (
                  <div key={p.code} className="flex items-center justify-between px-3 py-1.5">
                    <div>
                      <span className="font-medium text-slate-900">{p.name}</span>
                      <span className="ml-1.5 font-mono text-[10px] text-slate-400">{p.code}</span>
                    </div>
                    <Badge variant="outline" className="text-[10px] px-1.5 py-0">
                      {p.shift}{p.manual ? '*' : ''}
                    </Badge>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="rounded-lg border border-violet-200 bg-white overflow-hidden">
            <div className="flex items-center justify-between border-b border-violet-100 bg-violet-50 px-3 py-2 text-xs font-semibold text-violet-900">
              <span>Danh sách ăn TỐI ({activeDay.label})</span>
              <span>{activeDay.dinnerBase}{extraDinnerPerDay > 0 ? ` + ${extraDinnerPerDay}` : ''}</span>
            </div>
            <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 text-xs">
              {activeDay.dinnerList.length === 0 ? (
                <div className="p-4 text-center text-slate-400">Không có nhân sự ăn tối</div>
              ) : (
                activeDay.dinnerList.map((p) => (
                  <div key={p.code} className="flex items-center justify-between px-3 py-1.5">
                    <div>
                      <span className="font-medium text-slate-900">{p.name}</span>
                      <span className="ml-1.5 font-mono text-[10px] text-slate-400">{p.code}</span>
                    </div>
                    <Badge variant="outline" className="text-[10px] px-1.5 py-0">
                      {p.shift}{p.manual ? '*' : ''}
                    </Badge>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700">
              <span>Đi làm nhưng không tính cơm</span>
              <span>{activeDay.excludedList.length}</span>
            </div>
            <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 text-xs">
              {activeDay.excludedList.length === 0 ? (
                <div className="p-4 text-center text-slate-400">Không có</div>
              ) : (
                activeDay.excludedList.map((p) => (
                  <div key={p.code} className="flex items-center justify-between px-3 py-1.5">
                    <div className="truncate pr-2">
                      <div className="font-medium text-slate-800 truncate">{p.name}</div>
                      <div className="text-[10px] text-slate-400">{p.reason}</div>
                    </div>
                    <Badge variant="outline" className="text-[10px] px-1.5 py-0 shrink-0">{p.shift}</Badge>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
