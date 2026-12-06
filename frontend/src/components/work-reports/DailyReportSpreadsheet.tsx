import { Fragment } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { formatDdMmYyyy } from '@/lib/date-vn';
import {
  WORK_REPORT_TEAM_LABELS,
  WORK_REPORT_TEAM_SECTION_PREFIXES,
  type DailyWorkReportEntry,
  type DailyWorkViewResponse,
  type WorkReportEntryType,
  type WorkReportTeamKey,
} from '@/types/work-report.types';
import { ExcelCell } from './ExcelCell';

const TEAM_KEYS: WorkReportTeamKey[] = ['TO_MAY', 'TO_CANH_QUAN', 'TO_BVTV', 'TO_PHUN_TUOI'];

export interface DailyReportSheetProps {
  data: DailyWorkViewResponse;
  onAddEntry: (teamKey: WorkReportTeamKey, entryType: WorkReportEntryType) => void;
  onQuickCreateEntry: (
    teamKey: WorkReportTeamKey,
    entryType: WorkReportEntryType,
    content: string,
  ) => Promise<void>;
  onEditEntry: (entry: DailyWorkReportEntry) => void;
  onQuickUpdateEntry: (
    entry: DailyWorkReportEntry,
    patch: { content?: string; adjustmentNote?: string | null; completionPct?: string | null },
  ) => Promise<void>;
  onDeleteEntry: (id: string) => void;
}

export function DailyReportSpreadsheet({
  data,
  onAddEntry,
  onQuickCreateEntry,
  onEditEntry,
  onQuickUpdateEntry,
  onDeleteEntry,
}: DailyReportSheetProps) {
  const hcMap = new Map(data.headcounts.map((h) => [h.teamKey, h]));
  const nextHcMap = new Map((data.nextDateHeadcounts ?? data.headcounts).map((h) => [h.teamKey, h]));

  let excelRow = 1;
  const colHeaders = ['A', 'B', 'C', 'D', 'E', 'F', 'G'];

  return (
    <div className="overflow-x-auto rounded-lg border border-slate-400 bg-white shadow-sm">
      <div className="min-w-[1040px] text-xs text-slate-900">
        {/* Excel Column Letter Bar */}
        <table className="w-full border-collapse">
          <thead>
            <tr className="border-b border-slate-300 bg-slate-200/80 text-[10px] font-semibold text-slate-600">
              <th className="w-9 border-r border-slate-300 py-1 text-center">#</th>
              <th className="w-11 border-r border-slate-300 py-1 text-center">{colHeaders[0]}</th>
              <th className="border-r border-slate-300 py-1 text-center">{colHeaders[1]}</th>
              <th className="w-36 border-r border-slate-300 py-1 text-center">{colHeaders[2]}</th>
              <th className="w-24 border-r border-slate-300 py-1 text-center">{colHeaders[3]}</th>
              <th className="w-11 border-r-2 border-slate-400 py-1 text-center" title="Thao tác cột Báo cáo">
                ×
              </th>
              <th className="w-11 border-r border-slate-300 py-1 text-center">{colHeaders[4]}</th>
              <th className="border-r border-slate-300 py-1 text-center">{colHeaders[5]}</th>
              <th className="w-14 py-1 text-center">{colHeaders[6]}</th>
            </tr>
          </thead>

          <tbody>
            {/* Row 1: Title Banner matching #153D50 dark teal from original template */}
            <tr className="border-b border-slate-400 bg-[#153D50] text-white">
              <td className="border-r border-slate-300 bg-slate-100 py-2 text-center text-[10px] text-slate-500">
                {excelRow++}
              </td>
              <td colSpan={8} className="py-2 text-center text-sm font-bold tracking-wide">
                BÁO CÁO CÔNG VIỆC HẰNG NGÀY – BỘ PHẬN BẢO DƯỠNG
              </td>
            </tr>

            {/* Row 2: Subtitle (#EAF2F5) */}
            <tr className="border-b border-slate-300 bg-[#EAF2F5] text-[#153D50]">
              <td className="border-r border-slate-300 bg-slate-100 py-1 text-center text-[10px] text-slate-500">
                {excelRow++}
              </td>
              <td colSpan={8} className="py-1 text-center text-[11px] font-bold">
                CƠ CẤU 03 TỔ – 04 NHÓM TÁC NGHIỆP
              </td>
            </tr>

            {/* Row 3: Dates (Report D vs Plan D+1) */}
            <tr className="border-b border-slate-300">
              <td className="border-r border-slate-300 bg-slate-100 py-1.5 text-center text-[10px] text-slate-500">
                {excelRow++}
              </td>
              <td colSpan={2} className="border-r border-slate-300 bg-slate-50 px-2.5 py-1.5 font-semibold">
                Ngày báo cáo: <span className="ml-1 font-bold text-emerald-700">{formatDdMmYyyy(data.date)}</span>
              </td>
              <td colSpan={3} className="border-r-2 border-slate-400 px-2.5 py-1.5 text-slate-700">
                Người lập: <strong>Nguyễn Thị Kim Ngân</strong>
              </td>
              <td colSpan={3} className="bg-sky-50/60 px-2.5 py-1.5 font-semibold">
                Ngày kế hoạch tiếp: <span className="ml-1 font-bold text-sky-700">{formatDdMmYyyy(data.nextDate)}</span>
                <span className="ml-3 font-normal text-slate-600">
                  | Trưởng BP: <strong>Bùi Văn Tiền</strong>
                </span>
              </td>
            </tr>

            {/* Rows 4-6: Headcounts for Report Date D and Plan Date D+1 (3 HR Teams) */}
            {(
              [
                {
                  key: 'TO_MAY',
                  label: 'Tổ Máy',
                  hc: hcMap.get('TO_MAY'),
                  nextHc: nextHcMap.get('TO_MAY'),
                },
                {
                  key: 'TO_CANH_QUAN',
                  label: 'Tổ Cảnh quan',
                  hc: hcMap.get('TO_CANH_QUAN'),
                  nextHc: nextHcMap.get('TO_CANH_QUAN'),
                },
                {
                  key: 'TO_PHUN_TUOI_COMBINED',
                  label: 'Tổ Phun tưới & BVTV',
                  hc: {
                    totalEmployees:
                      (hcMap.get('TO_BVTV')?.totalEmployees ?? 0) +
                      (hcMap.get('TO_PHUN_TUOI')?.totalEmployees ?? 0),
                    morningPresent:
                      (hcMap.get('TO_BVTV')?.morningPresent ?? 0) +
                      (hcMap.get('TO_PHUN_TUOI')?.morningPresent ?? 0),
                    afternoonPresent:
                      (hcMap.get('TO_BVTV')?.afternoonPresent ?? 0) +
                      (hcMap.get('TO_PHUN_TUOI')?.afternoonPresent ?? 0),
                    leaveNamesText: [
                      hcMap.get('TO_BVTV')?.leaveNamesText,
                      hcMap.get('TO_PHUN_TUOI')?.leaveNamesText,
                    ]
                      .filter(Boolean)
                      .join('; '),
                  },
                  nextHc: {
                    totalEmployees:
                      (nextHcMap.get('TO_BVTV')?.totalEmployees ?? 0) +
                      (nextHcMap.get('TO_PHUN_TUOI')?.totalEmployees ?? 0),
                    morningPresent:
                      (nextHcMap.get('TO_BVTV')?.morningPresent ?? 0) +
                      (nextHcMap.get('TO_PHUN_TUOI')?.morningPresent ?? 0),
                    afternoonPresent:
                      (nextHcMap.get('TO_BVTV')?.afternoonPresent ?? 0) +
                      (nextHcMap.get('TO_PHUN_TUOI')?.afternoonPresent ?? 0),
                    leaveNamesText: [
                      nextHcMap.get('TO_BVTV')?.leaveNamesText,
                      nextHcMap.get('TO_PHUN_TUOI')?.leaveNamesText,
                    ]
                      .filter(Boolean)
                      .join('; '),
                  },
                },
              ] as const
            ).map(({ key, label, hc, nextHc }) => (
              <tr key={`hc-${key}`} className="border-b border-slate-300">
                <td className="border-r border-slate-300 bg-slate-100 py-1 text-center text-[10px] text-slate-500">
                  {excelRow++}
                </td>
                <td className="border-r border-slate-300 bg-slate-50 px-1.5 py-1 text-center font-medium text-slate-700">
                  Nhân sự
                </td>
                <td colSpan={4} className="border-r-2 border-slate-400 px-2 py-1">
                  <strong>{label}:</strong> Sáng{' '}
                  <strong>
                    {hc?.morningPresent ?? 0}/{hc?.totalEmployees ?? 0}
                  </strong>
                  , chiều{' '}
                  <strong>
                    {hc?.afternoonPresent ?? 0}/{hc?.totalEmployees ?? 0}
                  </strong>
                  {hc?.leaveNamesText ? (
                    <span className="ml-2 text-amber-700">(Nghỉ: {hc.leaveNamesText})</span>
                  ) : null}
                </td>
                <td colSpan={3} className="bg-slate-50/40 px-2 py-1 text-[11px] text-slate-700">
                  <strong>
                    {label} ({formatDdMmYyyy(data.nextDate)}):
                  </strong>{' '}
                  Sáng {nextHc?.morningPresent ?? 0}/{nextHc?.totalEmployees ?? 0}, chiều{' '}
                  {nextHc?.afternoonPresent ?? 0}/{nextHc?.totalEmployees ?? 0}
                  {nextHc?.leaveNamesText ? (
                    <span className="ml-2 text-amber-700">(Nghỉ: {nextHc.leaveNamesText})</span>
                  ) : null}
                </td>
              </tr>
            ))}

            {/* 4 Group Blocks (1. Tổ Máy, 2. Tổ Cảnh quan, 3A. Nhóm BVTV, 3B. Nhóm Tưới nước) */}
            {TEAM_KEYS.map((teamKey) => {
              const doneItems = data.entries.filter(
                (e) => e.teamKey === teamKey && e.entryType === 'DONE',
              );
              const nextItems = data.entries.filter(
                (e) => e.teamKey === teamKey && e.entryType === 'NEXT_PLAN',
              );
              const hc = hcMap.get(teamKey);
              const nextHc = nextHcMap.get(teamKey);
              const rowCount = Math.max(doneItems.length + 1, nextItems.length + 1, 4);

              return (
                <Fragment key={teamKey}>
                  {/* Section Title Row (#225C6D) */}
                  <tr key={`${teamKey}-title`} className="border-t-2 border-slate-400 border-b border-slate-300 bg-[#225C6D] text-white">
                    <td className="border-r border-slate-300 bg-slate-100 py-1.5 text-center text-[10px] text-slate-500">
                      {excelRow++}
                    </td>
                    <td colSpan={8} className="px-2.5 py-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-bold uppercase text-white">
                          {WORK_REPORT_TEAM_SECTION_PREFIXES[teamKey]} {WORK_REPORT_TEAM_LABELS[teamKey]}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            className="h-6 bg-white/95 px-2 text-[11px] font-semibold text-[#153D50] hover:bg-white"
                            onClick={() => onAddEntry(teamKey, 'DONE')}
                          >
                            <Plus className="h-3 w-3" />
                            Thêm việc {formatDdMmYyyy(data.date).slice(0, 5)}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            className="h-6 bg-white/95 px-2 text-[11px] font-semibold text-[#153D50] hover:bg-white"
                            onClick={() => onAddEntry(teamKey, 'NEXT_PLAN')}
                          >
                            <Plus className="h-3 w-3" />
                            Thêm KH {formatDdMmYyyy(data.nextDate).slice(0, 5)}
                          </Button>
                        </div>
                      </div>
                    </td>
                  </tr>

                  {/* Section Column Header Row (#DDEBF1) */}
                  <tr key={`${teamKey}-hdr`} className="border-b border-slate-300 bg-[#DDEBF1] text-[11px] font-bold text-[#153D50]">
                    <td className="border-r border-slate-300 py-1.5 text-center text-[10px] font-normal text-slate-500">
                      {excelRow++}
                    </td>
                    <td className="border-r border-slate-300 px-1 py-1.5 text-center">STT</td>
                    <td className="border-r border-slate-300 px-2 py-1.5">
                      BÁO CÁO CÔNG VIỆC NGÀY {formatDdMmYyyy(data.date).slice(0, 5)}
                    </td>
                    <td className="border-r border-slate-300 px-2 py-1.5">Đ.chỉnh / P.sinh</td>
                    <td className="border-r border-slate-300 px-1.5 py-1.5 text-center">Mức độ HT</td>
                    <td className="border-r-2 border-slate-400 px-1 py-1.5 text-center">Thao tác</td>
                    <td className="border-r border-slate-300 px-1 py-1.5 text-center">STT</td>
                    <td className="border-r border-slate-300 px-2 py-1.5">
                      KẾ HOẠCH NGÀY {formatDdMmYyyy(data.nextDate).slice(0, 5)}
                    </td>
                    <td className="px-1 py-1.5 text-center">Thao tác</td>
                  </tr>

                  {/* Data + Inline Add Rows */}
                  {Array.from({ length: rowCount }).map((_, idx) => {
                    const done = doneItems[idx];
                    const next = nextItems[idx];
                    const isFirstBlankDone = !done && idx === doneItems.length;
                    const isFirstBlankNext = !next && idx === nextItems.length;

                    return (
                      <tr key={`${teamKey}-r-${idx}`} className="border-b border-slate-200 hover:bg-slate-50/70">
                        <td className="border-r border-slate-300 bg-slate-100/80 py-1 text-center text-[10px] text-slate-500">
                          {excelRow++}
                        </td>
                        <td className="border-r border-slate-300 px-1 text-center text-slate-500">
                          {done ? idx + 1 : isFirstBlankDone ? '+' : ''}
                        </td>
                        <td className="border-r border-slate-300 p-0">
                          {done ? (
                            <ExcelCell
                              value={done.content}
                              onSave={(val) => onQuickUpdateEntry(done, { content: val })}
                            />
                          ) : isFirstBlankDone ? (
                            <ExcelCell
                              value=""
                              placeholder="+ Nhấp gõ thêm công việc..."
                              onSave={async (val) => {
                                if (val) await onQuickCreateEntry(teamKey, 'DONE', val);
                              }}
                            />
                          ) : null}
                        </td>
                        <td className="border-r border-slate-300 p-0">
                          {done ? (
                            <ExcelCell
                              value={done.adjustmentNote}
                              placeholder="—"
                              onSave={(val) =>
                                onQuickUpdateEntry(done, { adjustmentNote: val || null })
                              }
                            />
                          ) : null}
                        </td>
                        <td className="border-r border-slate-300 p-0">
                          {done ? (
                            <ExcelCell
                              value={done.completionPct}
                              placeholder="—"
                              align="center"
                              onSave={(val) =>
                                onQuickUpdateEntry(done, { completionPct: val || null })
                              }
                            />
                          ) : null}
                        </td>
                        <td className="border-r-2 border-slate-400 px-1 text-center">
                          {done && (
                            <div className="inline-flex items-center gap-0.5">
                              <button
                                type="button"
                                className="rounded p-0.5 text-slate-500 hover:bg-slate-200 hover:text-slate-900"
                                title="Sửa chi tiết"
                                onClick={() => onEditEntry(done)}
                              >
                                <Pencil className="h-3 w-3" />
                              </button>
                              <button
                                type="button"
                                className="rounded p-0.5 text-destructive/80 hover:bg-red-50 hover:text-destructive"
                                title="Xóa dòng"
                                onClick={() => onDeleteEntry(done.id)}
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            </div>
                          )}
                        </td>
                        <td className="border-r border-slate-300 px-1 text-center text-slate-500">
                          {next ? idx + 1 : isFirstBlankNext ? '+' : ''}
                        </td>
                        <td className="border-r border-slate-300 p-0">
                          {next ? (
                            <ExcelCell
                              value={next.content}
                              onSave={(val) => onQuickUpdateEntry(next, { content: val })}
                            />
                          ) : isFirstBlankNext ? (
                            <ExcelCell
                              value=""
                              placeholder={`+ Nhấp gõ kế hoạch ${formatDdMmYyyy(data.nextDate).slice(0, 5)}...`}
                              onSave={async (val) => {
                                if (val) await onQuickCreateEntry(teamKey, 'NEXT_PLAN', val);
                              }}
                            />
                          ) : null}
                        </td>
                        <td className="px-1 text-center">
                          {next && (
                            <div className="inline-flex items-center gap-0.5">
                              <button
                                type="button"
                                className="rounded p-0.5 text-slate-500 hover:bg-slate-200 hover:text-slate-900"
                                title="Sửa chi tiết"
                                onClick={() => onEditEntry(next)}
                              >
                                <Pencil className="h-3 w-3" />
                              </button>
                              <button
                                type="button"
                                className="rounded p-0.5 text-destructive/80 hover:bg-red-50 hover:text-destructive"
                                title="Xóa dòng"
                                onClick={() => onDeleteEntry(next.id)}
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}

                  {/* Leave Row ("NGHỈ") matching Excel template */}
                  <tr key={`${teamKey}-nghi`} className="border-b border-slate-300 bg-amber-50/80">
                    <td className="border-r border-slate-300 bg-slate-100 py-1 text-center text-[10px] text-slate-500">
                      {excelRow++}
                    </td>
                    <td className="border-r border-slate-300 px-1 py-1 text-center font-bold text-amber-900">
                      NGHỈ
                    </td>
                    <td colSpan={4} className="border-r-2 border-slate-400 px-2 py-1 text-amber-900">
                      {hc?.leaveNamesText || 'Đủ quân số'}
                    </td>
                    <td className="border-r border-slate-300 px-1 py-1 text-center font-bold text-amber-900">
                      NGHỈ
                    </td>
                    <td colSpan={2} className="px-2 py-1 text-amber-900">
                      {nextHc?.leaveNamesText || 'Đủ quân số'}
                    </td>
                  </tr>
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
