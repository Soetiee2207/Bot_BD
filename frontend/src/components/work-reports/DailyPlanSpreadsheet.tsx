import { Fragment, useState, type KeyboardEvent } from 'react';
import { Lock, Pencil, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { formatDdMmYyyy } from '@/lib/date-vn';
import type {
  DailyPlanLayout,
  DailyPlanLayoutBlock,
  DailyPlanTemplateRowDef,
  DailyWorkApprovedLeave,
  DailyWorkPlanItem,
  WorkReportTeamKey,
} from '@/types/work-report.types';
import { ExcelCell } from './ExcelCell';

const EXCEL_PLAN_TEAM_LABELS: Record<WorkReportTeamKey, string> = {
  TO_MAY: 'TỔ LÁI MÁY',
  TO_CANH_QUAN: 'TỔ CẢNH QUAN',
  TO_BVTV: 'BẢO VỆ THỰC VẬT',
  TO_PHUN_TUOI: 'TỔ PHUN TƯỚI',
};

export interface QuickCreatePlanPayload {
  planDate: string;
  teamKey: WorkReportTeamKey;
  employeeCode?: string | null;
  employeeDisplayName: string;
  shiftTime: string;
  task1?: string | null;
  task1Pct?: string | null;
  task2?: string | null;
  task2Pct?: string | null;
  task3?: string | null;
  task3Pct?: string | null;
  note?: string | null;
}

export interface DailyPlanSheetProps {
  reportDate: string;
  planDate: string;
  planItems: DailyWorkPlanItem[];
  approvedLeaves: DailyWorkApprovedLeave[];
  layout?: DailyPlanLayout;
  onAddPlanModal: () => void;
  onQuickCreatePlan: (payload: QuickCreatePlanPayload) => Promise<void>;
  onEditPlan: (item: DailyWorkPlanItem) => void;
  onQuickUpdatePlan: (
    item: DailyWorkPlanItem,
    patch: Partial<
      Pick<
        DailyWorkPlanItem,
        | 'teamKey'
        | 'shiftTime'
        | 'employeeDisplayName'
        | 'task1'
        | 'task1Pct'
        | 'task2'
        | 'task2Pct'
        | 'task3'
        | 'task3Pct'
        | 'note'
      >
    >,
  ) => Promise<void>;
  onDeletePlan: (id: string) => void;
}

const LEAVE_LABELS_SHORT: Record<string, string> = {
  WEEKLY: 'Nghỉ tuần',
  ANNUAL: 'Nghỉ phép',
  UNPAID: 'Nghỉ không lương',
  COMPENSATORY: 'Nghỉ bù',
  HOLIDAY_COMP: 'Nghỉ bù lễ',
  WEEKLY_COMP: 'Bù tuần',
  INSURANCE: 'Nghỉ BHXH',
  MATERNITY: 'Nghỉ thai sản',
  BUSINESS_TRIP: 'Công tác',
  HOLIDAY: 'Nghỉ lễ',
};

const DEFAULT_FALLBACK_BLOCKS: DailyPlanLayoutBlock[] = [
  {
    teamKey: 'TO_MAY',
    teamDisplayName: 'TỔ LÁI MÁY',
    shiftTime: '4h30-9h30 và 14h30–17h30',
    teamBgHex: '#548235',
    teamTextDark: false,
    timeBgHex: '#B7DDA0',
    task1Header: 'Công việc 1 (4h30-7h00)',
    task2Header: 'Công việc 2 (7h00-9h30)',
    task3Header: 'Công việc 3 (14h30-17h30)',
    noteHeader: 'Ghi chú',
    rows: [],
  },
  {
    teamKey: 'TO_CANH_QUAN',
    teamDisplayName: 'TỔ CẢNH QUAN',
    shiftTime: '3h00-8h00 và 14h30–17h30',
    teamBgHex: '#92D050',
    teamTextDark: true,
    timeBgHex: '#D5EDC4',
    task1Header: 'Công việc 1 (3h00-5h00)',
    task2Header: 'Công việc 2 (5h00-8h00)',
    task3Header: 'Công việc 3 (14h30-17h30)',
    noteHeader: 'Ghi chú',
    rows: [],
  },
  {
    teamKey: 'TO_PHUN_TUOI',
    teamDisplayName: 'TỔ PHUN TƯỚI',
    shiftTime: '3h00-8h00 và 14h30–17h30',
    teamBgHex: '#B7E1A1',
    teamTextDark: true,
    timeBgHex: '#E2F2D6',
    task1Header: 'Công việc 1 (3h00-5h00)',
    task2Header: 'Công việc 2 (5h00-8h00)',
    task3Header: 'Công việc 3 (14h30-17h30)',
    noteHeader: 'Ghi chú',
    rows: [],
  },
  {
    teamKey: 'TO_BVTV',
    teamDisplayName: 'BẢO VỆ THỰC VẬT',
    shiftTime: '3h00-7h00 và 14h30–17h30',
    teamBgHex: '#E2F0D9',
    teamTextDark: true,
    timeBgHex: '#F0F7EA',
    task1Header: 'Công việc 1 (3h00-5h00)',
    task2Header: 'Công việc 2 (5h00-7h00)',
    task3Header: 'Công việc 3 (14h30-17h30)',
    noteHeader: 'Ghi chú',
    rows: [],
  },
];

function normalizePlanName(s: string | null | undefined): string {
  return (s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function formatShortPlanName(rawName: string | null | undefined): string {
  const trimmed = (rawName ?? '').trim();
  if (!trimmed) return '';
  if (/^(a|c|anh|chị|chi)\.?\s+/i.test(trimmed) || /^đầu\s+việc\b/i.test(trimmed)) {
    return trimmed;
  }
  const withoutCode = trimmed.replace(/^[A-Za-z0-9_]+\s*-\s*/, '').trim();
  if (!withoutCode) return trimmed;
  if (/^(a|c|anh|chị|chi)\.?\s+/i.test(withoutCode)) {
    return withoutCode;
  }
  const parts = withoutCode.split(/\s+/).filter(Boolean);
  if (parts.length <= 1) return withoutCode;
  const last = parts[parts.length - 1]!;
  const givenName =
    parts.length >= 2 && /^[A-Za-z0-9]$/.test(last)
      ? `${parts[parts.length - 2]} ${last}`
      : last;
  const norm = normalizePlanName(withoutCode);
  const prefix = norm.includes(' thi ') ? 'C.' : 'A.';
  return `${prefix} ${givenName}`;
}

function formatLeaveBadgeText(lv: DailyWorkApprovedLeave): string {
  const base =
    lv.leaveType === 'COMPENSATORY' && lv.compHours
      ? `Nghỉ bù (NB-${lv.compHours})`
      : LEAVE_LABELS_SHORT[lv.leaveType] ?? lv.leaveType;
  if (lv.session === 'MORNING') return `${base} (Sáng)`;
  if (lv.session === 'AFTERNOON') return `${base} (Chiều)`;
  return base;
}

function exactAccentedNameKey(raw: string | null | undefined): string {
  return (raw ?? '').normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
}

const LEAVE_ONLY_PLAN_TEXT_RE =
  /^(?:nghi(?:\s+(?:tuan|phep|le|bu(?:\s*le|\s*tuan)?|khong\s*luong|bhxh|thai\s*san|che\s*do|om|phep\s*nam|nam))?(?:\s*\([^)]*\))?|bu\s*tuan|cong\s*tac|off|nt|np|nl|nb|nkl|nbg|ncd|ol|p|l)$/i;

function isLeaveOnlyPlanText(raw: string | null | undefined): boolean {
  const cleaned = normalizePlanName(raw).replace(/[.!?,;:]+$/g, '').trim();
  if (!cleaned) return false;
  return LEAVE_ONLY_PLAN_TEXT_RE.test(cleaned);
}

function planItemHasActualWork(item: DailyWorkPlanItem | null | undefined): boolean {
  if (!item) return false;
  return [item.task1, item.task2, item.task3].some((slot) => {
    const trimmed = (slot ?? '').trim();
    return trimmed.length > 0 && !isLeaveOnlyPlanText(trimmed);
  });
}

function isScheduleDefaultWeeklyLeave(lv: DailyWorkApprovedLeave): boolean {
  return (
    lv.leaveType === 'WEEKLY' &&
    Boolean(lv.isScheduleDefault || lv.id?.startsWith('schedule-nt-'))
  );
}

function filterEffectiveLeavesForRow(
  rowLeaves: DailyWorkApprovedLeave[],
  savedItem: DailyWorkPlanItem | null | undefined,
): {
  effectiveLeaves: DailyWorkApprovedLeave[];
  overriddenWeeklyLeaves: DailyWorkApprovedLeave[];
} {
  if (rowLeaves.length === 0 || !planItemHasActualWork(savedItem)) {
    return { effectiveLeaves: rowLeaves, overriddenWeeklyLeaves: [] };
  }
  const effectiveLeaves: DailyWorkApprovedLeave[] = [];
  const overriddenWeeklyLeaves: DailyWorkApprovedLeave[] = [];
  for (const lv of rowLeaves) {
    if (isScheduleDefaultWeeklyLeave(lv)) overriddenWeeklyLeaves.push(lv);
    else effectiveLeaves.push(lv);
  }
  return { effectiveLeaves, overriddenWeeklyLeaves };
}

function findLeavesForRow(
  rowDef: DailyPlanTemplateRowDef | null,
  savedItem: DailyWorkPlanItem | null,
  approvedLeaves: DailyWorkApprovedLeave[],
): DailyWorkApprovedLeave[] {
  const empId = savedItem?.employeeId ?? rowDef?.employeeId;
  if (empId) {
    // Strict match by employeeId — NEVER fall back to unaccented/substring name matching (prevents Lê vs Lệ collision)
    return approvedLeaves.filter((l) => l.employeeId === empId);
  }
  const code = rowDef?.employeeCode?.trim();
  if (code) {
    const codeLower = code.toLowerCase();
    return approvedLeaves.filter((l) => l.employeeCode?.trim().toLowerCase() === codeLower);
  }
  // Free-text row without employeeId/code: require exact accented full-name match only
  const targetKey = exactAccentedNameKey(
    savedItem?.employeeDisplayName ?? rowDef?.employeeDisplayName,
  );
  if (!targetKey) return [];
  return approvedLeaves.filter((l) => exactAccentedNameKey(l.fullName) === targetKey);
}

function PlanInlineAddRow({
  rowNumber,
  planDate,
  teamKey,
  shiftTime,
  onQuickCreatePlan,
}: {
  rowNumber: number;
  planDate: string;
  teamKey: WorkReportTeamKey;
  shiftTime: string;
  onQuickCreatePlan: (payload: QuickCreatePlanPayload) => Promise<void>;
}) {
  const [empName, setEmpName] = useState('');
  const [task1, setTask1] = useState('');
  const [task2, setTask2] = useState('');
  const [task3, setTask3] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);

  const handleAdd = async () => {
    if (saving) return;
    if (!empName.trim() && !task1.trim() && !task2.trim() && !task3.trim()) return;
    setSaving(true);
    try {
      await onQuickCreatePlan({
        planDate,
        teamKey,
        employeeDisplayName: empName.trim() || EXCEL_PLAN_TEAM_LABELS[teamKey],
        shiftTime,
        task1: task1.trim() || null,
        task2: task2.trim() || null,
        task3: task3.trim() || null,
        note: note.trim() || null,
      });
      setEmpName('');
      setTask1('');
      setTask2('');
      setTask3('');
      setNote('');
    } finally {
      setSaving(false);
    }
  };

  const onEnterAdd = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      void handleAdd();
    }
  };

  return (
    <tr className="border-b border-slate-300 bg-emerald-50/30">
      <td className="border-r border-slate-300 bg-slate-100 py-1 text-center text-[10px] font-bold text-emerald-700">
        {rowNumber}
      </td>
      <td className="border-r border-slate-300 p-0">
        <Input
          value={empName}
          onChange={(e) => setEmpName(e.target.value)}
          onKeyDown={onEnterAdd}
          placeholder="+ Thêm NV / Hạng mục..."
          className="h-6 rounded-none border-0 bg-transparent px-1.5 text-[11px] shadow-none focus-visible:ring-1"
        />
      </td>
      <td className="border-r border-slate-300 p-0">
        <Input
          value={task1}
          onChange={(e) => setTask1(e.target.value)}
          onKeyDown={onEnterAdd}
          placeholder="CV1..."
          className="h-6 rounded-none border-0 bg-transparent px-1.5 text-[11px] shadow-none focus-visible:ring-1"
        />
      </td>
      <td className="border-r border-slate-300 px-1 text-center text-[11px] text-muted-foreground">—</td>
      <td className="border-r border-slate-300 p-0">
        <Input
          value={task2}
          onChange={(e) => setTask2(e.target.value)}
          onKeyDown={onEnterAdd}
          placeholder="CV2..."
          className="h-6 rounded-none border-0 bg-transparent px-1.5 text-[11px] shadow-none focus-visible:ring-1"
        />
      </td>
      <td className="border-r border-slate-300 px-1 text-center text-[11px] text-muted-foreground">—</td>
      <td className="border-r border-slate-300 p-0">
        <Input
          value={task3}
          onChange={(e) => setTask3(e.target.value)}
          onKeyDown={onEnterAdd}
          placeholder="CV3..."
          className="h-6 rounded-none border-0 bg-transparent px-1.5 text-[11px] shadow-none focus-visible:ring-1"
        />
      </td>
      <td className="border-r border-slate-300 px-1 text-center text-[11px] text-muted-foreground">—</td>
      <td className="border-r border-slate-300 p-0">
        <Input
          value={note}
          onChange={(e) => setNote(e.target.value)}
          onKeyDown={onEnterAdd}
          placeholder="Ghi chú..."
          className="h-6 rounded-none border-0 bg-transparent px-1.5 text-[11px] shadow-none focus-visible:ring-1"
        />
      </td>
      <td className="px-1 text-center">
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={saving || (!empName.trim() && !task1.trim() && !task2.trim() && !task3.trim())}
          className="h-6 px-1.5 text-[10px] font-semibold text-emerald-700 hover:bg-emerald-100"
          onClick={() => void handleAdd()}
        >
          Lưu
        </Button>
      </td>
    </tr>
  );
}

export function DailyPlanSpreadsheet({
  reportDate,
  planDate,
  planItems,
  approvedLeaves,
  layout,
  onAddPlanModal,
  onQuickCreatePlan,
  onEditPlan,
  onQuickUpdatePlan,
  onDeletePlan,
}: DailyPlanSheetProps) {
  const blocks = layout?.blocks?.length ? layout.blocks : DEFAULT_FALLBACK_BLOCKS;
  const responsiblePerson = layout?.responsiblePerson || 'BÙI VĂN TIỀN';
  const weatherText = layout?.weatherText || 'Thời tiết: Nắng - Nhiều mây';
  const rainText = layout?.rainText || 'Không mưa';

  const usedPlanIds = new Set<string>();
  const renderedLeaveEmpIds = new Set<string>();

  const saveCellField = async (
    block: DailyPlanLayoutBlock,
    rowDef: DailyPlanTemplateRowDef | null,
    savedItem: DailyWorkPlanItem | null,
    field: 'task1' | 'task1Pct' | 'task2' | 'task2Pct' | 'task3' | 'task3Pct' | 'note',
    val: string,
  ) => {
    const normalized = val.trim() || null;
    if (savedItem) {
      await onQuickUpdatePlan(savedItem, { [field]: normalized });
      return;
    }
    if (!rowDef || normalized === null) return;
    await onQuickCreatePlan({
      planDate,
      teamKey: block.teamKey,
      employeeCode: rowDef.employeeCode,
      employeeDisplayName: rowDef.employeeDisplayName,
      shiftTime: block.shiftTime,
      [field]: normalized,
    });
  };

  interface MergedBlockRow {
    key: string;
    rowDef: DailyPlanTemplateRowDef | null;
    savedItem: DailyWorkPlanItem | null;
  }

  const blockRowsMap = blocks.map((block) => {
    const matchedRows: MergedBlockRow[] = block.rows.map((rowDef, idx) => {
      const targetNorm = normalizePlanName(rowDef.employeeDisplayName);
      const matched =
        planItems.find((item) => {
          if (usedPlanIds.has(item.id) || item.teamKey !== block.teamKey) return false;
          if (rowDef.employeeId && item.employeeId === rowDef.employeeId) return true;
          const itemNorm = normalizePlanName(item.employeeDisplayName);
          return Boolean(targetNorm && (itemNorm === targetNorm || itemNorm.includes(targetNorm)));
        }) ?? null;

      if (matched) usedPlanIds.add(matched.id);
      return {
        key: `${block.teamDisplayName}-${rowDef.employeeId ?? rowDef.employeeCode ?? idx}`,
        rowDef,
        savedItem: matched,
      };
    });
    return { block, rows: matchedRows };
  });

  for (let bIdx = 0; bIdx < blockRowsMap.length; bIdx++) {
    const entry = blockRowsMap[bIdx]!;
    const isBvtv = entry.block.teamDisplayName === 'BẢO VỆ THỰC VẬT';
    if (isBvtv && blockRowsMap.some((b) => b.block.teamKey === entry.block.teamKey && b.block.teamDisplayName !== 'BẢO VỆ THỰC VẬT')) {
      continue;
    }
    for (const item of planItems) {
      if (usedPlanIds.has(item.id) || item.teamKey !== entry.block.teamKey) continue;
      usedPlanIds.add(item.id);
      entry.rows.push({
        key: `saved-${item.id}`,
        rowDef: null,
        savedItem: item,
      });
    }
  }

  const preMatchedLeaveEmpIds = new Set<string>();
  for (const entry of blockRowsMap) {
    for (const r of entry.rows) {
      const lvs = findLeavesForRow(r.rowDef, r.savedItem, approvedLeaves);
      for (const lv of lvs) preMatchedLeaveEmpIds.add(lv.employeeId);
    }
  }
  for (const lv of approvedLeaves) {
    if (preMatchedLeaveEmpIds.has(lv.employeeId)) continue;
    const tNorm = normalizePlanName(lv.teamName);
    if (!tNorm) continue;
    const hasBvtv = tNorm.includes('bvtv') || tNorm.includes('bao ve thuc vat');
    const hasTuoi = tNorm.includes('phun') || tNorm.includes('tuoi');
    const lvTeamKey: WorkReportTeamKey = tNorm.includes('canh quan')
      ? 'TO_CANH_QUAN'
      : hasBvtv && (!hasTuoi || tNorm.includes('bao ve thuc vat') || tNorm.includes('nhom'))
        ? 'TO_BVTV'
        : hasTuoi
          ? 'TO_PHUN_TUOI'
          : hasBvtv
            ? 'TO_BVTV'
            : 'TO_MAY';
    const targetBlockEntry =
      blockRowsMap.find(
        (b) => b.block.teamKey === lvTeamKey && b.block.teamDisplayName !== 'BẢO VỆ THỰC VẬT',
      ) ?? blockRowsMap.find((b) => b.block.teamKey === lvTeamKey);
    if (targetBlockEntry) {
      preMatchedLeaveEmpIds.add(lv.employeeId);
      targetBlockEntry.rows.push({
        key: `team-leave-${lv.employeeId}`,
        rowDef: {
          employeeId: lv.employeeId,
          employeeCode: lv.employeeCode,
          employeeDisplayName: formatShortPlanName(lv.fullName),
        },
        savedItem: null,
      });
    }
  }

  const workingPlanEmpIds = new Set<string>();
  for (const item of planItems) {
    if (item.employeeId && planItemHasActualWork(item)) {
      workingPlanEmpIds.add(item.employeeId);
    }
  }
  const uniqueHeaderLeaves = Array.from(
    new Map(
      approvedLeaves
        .filter((l) => {
          const code = (l.employeeCode ?? '').trim().toLowerCase();
          if (code === 'admin') return false;
          if (isScheduleDefaultWeeklyLeave(l) && workingPlanEmpIds.has(l.employeeId)) return false;
          return true;
        })
        .map((l) => [l.employeeId, l]),
    ).values(),
  );

  let excelRow = 1;
  const colHeaders = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'];

  return (
    <div className="overflow-x-auto rounded-lg border border-slate-400 bg-white shadow-sm">
      <div className="min-w-[1160px] text-xs text-slate-900">
        <table className="w-full border-collapse">
          <thead>
            <tr className="border-b border-slate-300 bg-slate-200/80 text-[10px] font-semibold text-slate-600">
              <th className="w-9 border-r border-slate-300 py-1 text-center">#</th>
              {colHeaders.map((ch) => (
                <th key={ch} className="border-r border-slate-300 py-1 text-center">
                  {ch}
                </th>
              ))}
              <th className="w-16 py-1 text-center">×</th>
            </tr>
          </thead>
          <tbody>
            {/* Row 1: Dark-Blue Excel Title Banner */}
            <tr className="border-b border-slate-400 bg-[#1F4E8C] text-white">
              <td className="border-r border-slate-300 bg-slate-100 py-2 text-center text-[10px] text-slate-500">
                {excelRow++}
              </td>
              <td colSpan={10} className="px-3 py-2 text-center">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="w-28" />
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <span className="text-base font-bold tracking-wide">
                      KẾ HOẠCH CÔNG VIỆC NGÀY {formatDdMmYyyy(planDate)}
                    </span>
                    <span className="rounded bg-white/15 px-2 py-0.5 text-[11px] font-medium text-sky-100">
                      Sau báo cáo {formatDdMmYyyy(reportDate)}
                    </span>
                  </div>
                  <Button
                    size="sm"
                    variant="secondary"
                    className="h-7 bg-white text-xs font-semibold text-[#1F4E8C] hover:bg-sky-50"
                    onClick={onAddPlanModal}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Thêm bằng form
                  </Button>
                </div>
              </td>
              <td className="border-l border-blue-800 px-1 py-2 text-center text-[10px] text-blue-100">
                Excel
              </td>
            </tr>

            {/* Row 2: Responsible Person + Weather + Approved Leaves */}
            <tr className="border-b border-slate-400 bg-slate-50 text-[11px]">
              <td className="border-r border-slate-300 bg-slate-100 py-1 text-center text-[10px] text-slate-500">
                {excelRow++}
              </td>
              <td colSpan={2} className="border-r border-slate-300 px-2 py-1 font-semibold">
                Chịu TN chính:
              </td>
              <td className="border-r border-slate-300 px-2 py-1 font-bold text-slate-900">
                {responsiblePerson}
              </td>
              <td colSpan={3} className="border-r border-slate-300 px-2 py-1 text-slate-700">
                {weatherText}
              </td>
              <td colSpan={5} className="px-2 py-1 text-slate-700">
                <span className="mr-3">{rainText}</span>
                <span className="text-slate-500">|</span>{' '}
                <span className="ml-1">
                  Nghỉ đã duyệt ({formatDdMmYyyy(planDate)}):{' '}
                  {uniqueHeaderLeaves.length === 0 ? (
                    <span className="font-medium text-emerald-700">Đủ quân số</span>
                  ) : (
                    <span className="font-semibold text-amber-800">
                      {uniqueHeaderLeaves.map((l) => `${l.employeeCode} (${l.fullName})`).join(', ')}
                    </span>
                  )}
                </span>
              </td>
            </tr>

            {/* Each Team Block mirroring KeHoach_cong_viec_ngay_DD-MM-YYYY.xlsx */}
            {blockRowsMap.map(({ block, rows }) => {
              const mergeRowSpan = rows.length + 1;
              return (
                <Fragment key={block.teamDisplayName}>
                  {/* Block Header Row (#9DC3E6) */}
                  <tr className="border-y border-slate-400 bg-[#9DC3E6] text-[11px] font-bold text-slate-900">
                    <td className="border-r border-slate-300 bg-slate-100 py-1.5 text-center text-[10px] font-normal text-slate-500">
                      {excelRow++}
                    </td>
                    <td className="w-32 border-r border-slate-400 px-2 py-1.5 text-center">TỔ</td>
                    <td className="w-36 border-r border-slate-400 px-2 py-1.5 text-center">TIME</td>
                    <td className="w-44 border-r border-slate-400 px-2 py-1.5 text-center">Nhân viên</td>
                    <td className="border-r border-slate-400 px-2 py-1.5 text-center">
                      {block.task1Header}
                    </td>
                    <td className="w-11 border-r border-slate-400 px-1 py-1.5 text-center">%</td>
                    <td className="border-r border-slate-400 px-2 py-1.5 text-center">
                      {block.task2Header}
                    </td>
                    <td className="w-11 border-r border-slate-400 px-1 py-1.5 text-center">%</td>
                    <td className="border-r border-slate-400 px-2 py-1.5 text-center">
                      {block.task3Header}
                    </td>
                    <td className="w-11 border-r border-slate-400 px-1 py-1.5 text-center">%</td>
                    <td className="w-32 border-r border-slate-400 px-2 py-1.5 text-center">
                      {block.noteHeader}
                    </td>
                    <td className="px-1 py-1.5 text-center">Sửa/Xóa</td>
                  </tr>

                  {rows.length === 0 ? (
                    <tr className="border-b border-slate-300 bg-emerald-50/30">
                      <td className="border-r border-slate-300 bg-slate-100 py-1 text-center text-[10px] font-bold text-emerald-700">
                        {excelRow++}
                      </td>
                      <td
                        style={{
                          backgroundColor: block.teamBgHex,
                          color: block.teamTextDark ? '#0F172A' : '#FFFFFF',
                        }}
                        className="border-r border-slate-400 px-2 py-2 text-center align-middle text-[11px] font-bold"
                      >
                        {block.teamDisplayName}
                      </td>
                      <td
                        style={{ backgroundColor: block.timeBgHex }}
                        className="border-r border-slate-400 px-2 py-2 text-center align-middle text-[11px] font-medium text-slate-900"
                      >
                        {block.shiftTime}
                      </td>
                      <td colSpan={9} className="px-2 py-1.5 text-[11px] italic text-slate-500">
                        Chưa có nhân sự — dùng dòng bên dưới hoặc nút &ldquo;+ Thêm bằng form&rdquo;
                      </td>
                    </tr>
                  ) : (
                    rows.map(({ key, rowDef, savedItem }, rowIdx) => {
                      const rawRowLeaves = findLeavesForRow(rowDef, savedItem, approvedLeaves);
                      const { effectiveLeaves: rowLeaves, overriddenWeeklyLeaves } =
                        filterEffectiveLeavesForRow(rawRowLeaves, savedItem);
                      for (const lv of rowLeaves) renderedLeaveEmpIds.add(lv.employeeId);
                      for (const lv of overriddenWeeklyLeaves) renderedLeaveEmpIds.add(lv.employeeId);
                      const hasWeeklyMismatch = overriddenWeeklyLeaves.length > 0;
                      const fullLeaves = rowLeaves.filter((l) => l.session === 'FULL_DAY');
                      const morningLeaves = rowLeaves.filter((l) => l.session === 'MORNING');
                      const afternoonLeaves = rowLeaves.filter((l) => l.session === 'AFTERNOON');
                      const leaveText =
                        rowLeaves.length > 0
                          ? [...new Set(rowLeaves.map((l) => formatLeaveBadgeText(l)))].join(' / ')
                          : null;
                      const morningLeaveText =
                        fullLeaves.length > 0
                          ? [...new Set(fullLeaves.map((l) => formatLeaveBadgeText(l)))].join(' / ')
                          : morningLeaves.length > 0
                            ? [...new Set(morningLeaves.map((l) => formatLeaveBadgeText(l)))].join(' / ')
                            : null;
                      const afternoonLeaveText =
                        fullLeaves.length > 0
                          ? [...new Set(fullLeaves.map((l) => formatLeaveBadgeText(l)))].join(' / ')
                          : afternoonLeaves.length > 0
                            ? [...new Set(afternoonLeaves.map((l) => formatLeaveBadgeText(l)))].join(' / ')
                            : null;
                      const displayName = rowDef?.employeeDisplayName
                        ? rowDef.employeeDisplayName
                        : formatShortPlanName(savedItem?.employeeDisplayName ?? '');

                      return (
                        <tr
                          key={key}
                          className={`border-b border-slate-300 transition-colors ${
                            leaveText
                              ? 'bg-amber-50/80'
                              : hasWeeklyMismatch
                                ? 'bg-amber-50/40'
                                : 'hover:bg-sky-50/40'
                          }`}
                        >
                          <td className="border-r border-slate-300 bg-slate-100 py-1 text-center text-[10px] text-slate-500">
                            {excelRow++}
                          </td>

                          {rowIdx === 0 && (
                            <>
                              <td
                                rowSpan={mergeRowSpan}
                                style={{
                                  backgroundColor: block.teamBgHex,
                                  color: block.teamTextDark ? '#0F172A' : '#FFFFFF',
                                }}
                                className="border-r border-slate-400 px-2 py-2 text-center align-middle text-[11px] font-bold"
                              >
                                {block.teamDisplayName}
                              </td>
                              <td
                                rowSpan={mergeRowSpan}
                                style={{ backgroundColor: block.timeBgHex }}
                                className="border-r border-slate-400 px-2 py-2 text-center align-middle text-[11px] font-medium text-slate-900"
                              >
                                {block.shiftTime}
                              </td>
                            </>
                          )}

                          <td className="border-r border-slate-300 p-0 font-medium">
                            {savedItem && !rowDef ? (
                              <ExcelCell
                                value={displayName}
                                onSave={(val) =>
                                  val
                                    ? onQuickUpdatePlan(savedItem, { employeeDisplayName: val })
                                    : Promise.resolve()
                                }
                              />
                            ) : (
                              <div className="px-1.5 py-1 text-xs font-medium text-slate-900">
                                {displayName}
                              </div>
                            )}
                            {leaveText && (
                              <div className="px-1.5 pb-1 text-[10px] font-semibold text-amber-800">
                                {leaveText}
                              </div>
                            )}
                            {!leaveText && hasWeeklyMismatch && (
                              <div className="px-1.5 pb-1 text-[10px] font-medium text-amber-700">
                                Lịch đang để NT (có phân công làm)
                              </div>
                            )}
                          </td>

                          <td className="border-r border-slate-300 p-0">
                            {morningLeaveText ? (
                              <div className="px-1.5 py-1 font-semibold text-amber-800">{morningLeaveText}</div>
                            ) : (
                              <ExcelCell
                                value={savedItem?.task1 ?? ''}
                                placeholder=""
                                onSave={(val) => saveCellField(block, rowDef, savedItem, 'task1', val)}
                              />
                            )}
                          </td>
                          <td className="border-r border-slate-300 p-0">
                            <ExcelCell
                              value={savedItem?.task1Pct ?? ''}
                              align="center"
                              onSave={(val) => saveCellField(block, rowDef, savedItem, 'task1Pct', val)}
                            />
                          </td>

                          <td className="border-r border-slate-300 p-0">
                            {morningLeaveText ? (
                              <div className="px-1.5 py-1 font-semibold text-amber-800">{morningLeaveText}</div>
                            ) : (
                              <ExcelCell
                                value={savedItem?.task2 ?? ''}
                                placeholder=""
                                onSave={(val) => saveCellField(block, rowDef, savedItem, 'task2', val)}
                              />
                            )}
                          </td>
                          <td className="border-r border-slate-300 p-0">
                            <ExcelCell
                              value={savedItem?.task2Pct ?? ''}
                              align="center"
                              onSave={(val) => saveCellField(block, rowDef, savedItem, 'task2Pct', val)}
                            />
                          </td>

                          <td className="border-r border-slate-300 p-0">
                            {afternoonLeaveText ? (
                              <div className="px-1.5 py-1 font-semibold text-amber-800">{afternoonLeaveText}</div>
                            ) : (
                              <ExcelCell
                                value={savedItem?.task3 ?? ''}
                                placeholder=""
                                onSave={(val) => saveCellField(block, rowDef, savedItem, 'task3', val)}
                              />
                            )}
                          </td>
                          <td className="border-r border-slate-300 p-0">
                            <ExcelCell
                              value={savedItem?.task3Pct ?? ''}
                              align="center"
                              onSave={(val) => saveCellField(block, rowDef, savedItem, 'task3Pct', val)}
                            />
                          </td>

                          <td className="border-r border-slate-300 p-0">
                            <ExcelCell
                              value={savedItem?.note ?? leaveText ?? ''}
                              placeholder=""
                              onSave={(val) => saveCellField(block, rowDef, savedItem, 'note', val)}
                            />
                          </td>

                          <td className="px-1 text-center">
                            {savedItem ? (
                              <div className="inline-flex items-center gap-0.5">
                                <button
                                  type="button"
                                  className="rounded p-0.5 text-slate-500 hover:bg-slate-200 hover:text-slate-900"
                                  title="Sửa đầy đủ"
                                  onClick={() => onEditPlan(savedItem)}
                                >
                                  <Pencil className="h-3 w-3" />
                                </button>
                                <button
                                  type="button"
                                  className="rounded p-0.5 text-destructive/80 hover:bg-red-50 hover:text-destructive"
                                  title="Xóa dữ liệu dòng này"
                                  onClick={() => onDeletePlan(savedItem.id)}
                                >
                                  <Trash2 className="h-3 w-3" />
                                </button>
                              </div>
                            ) : (
                              <span className="text-[10px] text-slate-300">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}

                  {rows.length > 0 && (
                    <PlanInlineAddRow
                      rowNumber={excelRow++}
                      planDate={planDate}
                      teamKey={block.teamKey}
                      shiftTime={block.shiftTime}
                      onQuickCreatePlan={onQuickCreatePlan}
                    />
                  )}
                </Fragment>
              );
            })}

            {Array.from(
              approvedLeaves
                .filter(
                  (lv) =>
                    !renderedLeaveEmpIds.has(lv.employeeId) &&
                    (lv.employeeCode ?? '').trim().toLowerCase() !== 'admin',
                )
                .reduce((acc, lv) => {
                  const list = acc.get(lv.employeeId) ?? [];
                  list.push(lv);
                  acc.set(lv.employeeId, list);
                  return acc;
                }, new Map<string, DailyWorkApprovedLeave[]>())
                .entries(),
            ).map(([empId, empLeaves]) => {
              const primary = empLeaves[0]!;
              const fullLabels = empLeaves
                .filter((l) => l.session === 'FULL_DAY')
                .map((l) => formatLeaveBadgeText(l));
              const morningText =
                fullLabels.length > 0
                  ? [...new Set(fullLabels)].join(' / ')
                  : [...new Set(empLeaves.filter((l) => l.session === 'MORNING').map((l) => formatLeaveBadgeText(l)))].join(' / ') || '—';
              const afternoonText =
                fullLabels.length > 0
                  ? [...new Set(fullLabels)].join(' / ')
                  : [...new Set(empLeaves.filter((l) => l.session === 'AFTERNOON').map((l) => formatLeaveBadgeText(l)))].join(' / ') || '—';
              const combinedLabel = [...new Set(empLeaves.map((l) => formatLeaveBadgeText(l)))].join(' / ');
              return (
                <tr
                  key={`leave-${empId}`}
                  className="border-b border-slate-300 bg-amber-50/80 text-amber-900"
                >
                  <td className="border-r border-slate-300 bg-slate-100 py-1 text-center text-[10px] text-slate-500">
                    {excelRow++}
                  </td>
                  <td className="border-r border-slate-300 px-2 py-1.5 text-[11px] font-semibold">
                    {primary.teamName || 'Phòng Bảo Dưỡng'}
                  </td>
                  <td className="border-r border-slate-300 px-2 py-1.5 text-[11px] text-amber-800/80">
                    Tự động đồng bộ
                  </td>
                  <td className="border-r border-slate-300 px-2 py-1.5 font-medium">
                    {formatShortPlanName(primary.fullName)}
                  </td>
                  <td className="border-r border-slate-300 px-2 py-1.5 font-semibold">
                    {morningText}
                  </td>
                  <td className="border-r border-slate-300 px-1 py-1.5 text-center">—</td>
                  <td className="border-r border-slate-300 px-2 py-1.5 font-semibold">
                    {morningText}
                  </td>
                  <td className="border-r border-slate-300 px-1 py-1.5 text-center">—</td>
                  <td className="border-r border-slate-300 px-2 py-1.5 font-semibold">
                    {afternoonText}
                  </td>
                  <td className="border-r border-slate-300 px-1 py-1.5 text-center">—</td>
                  <td className="border-r border-slate-300 px-2 py-1.5">{combinedLabel}</td>
                  <td className="px-1 py-1.5 text-center">
                    <Lock className="mx-auto h-3 w-3 text-amber-700/60" />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
