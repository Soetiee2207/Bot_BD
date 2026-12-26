import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import {
  BD_LEAVE_SHIFT_CODES,
  BD_WORK_SHIFT_CODES,
  getScheduleCellClass,
} from '@/lib/grid-colors';
import { evaluateShift } from '@/lib/shift-formula';
import type { DepartmentShiftRule } from '@/types/shift-rule.types';
import { cn } from '@/lib/utils';

export interface ShiftCellEditorProps {
  value: string;
  defaultValue: string;
  department?: string;
  shiftRules?: DepartmentShiftRule[];
  includeInLunch?: boolean;
  includeInDinner?: boolean;
  hasLunch?: boolean;
  hasDinner?: boolean;
  isManualMealOverride?: boolean;
  cellNote?: string | null;
  isManualOverride?: boolean;
  isLeaveOverride?: boolean;
  overtimeHours?: number;
  canEdit: boolean;
  isSelected?: boolean;
  batchMode?: boolean;
  rowIndex: number;
  colIndex: number;
  onNavigate?: (dRow: number, dCol: number) => void;
  onBatchToggle?: (shiftKey: boolean) => void;
  onSave: (payload: {
    shiftCode: string;
    cellNote?: string | null;
    hasLunch?: boolean | null;
    hasDinner?: boolean | null;
    isManualMealOverride?: boolean;
    resetToTemplate?: boolean;
  }) => void;
}

export const ShiftCellEditor = memo(function ShiftCellEditor({
  value,
  defaultValue,
  department = 'BD',
  shiftRules,
  includeInLunch = true,
  includeInDinner = true,
  hasLunch,
  hasDinner,
  isManualMealOverride,
  cellNote,
  isManualOverride,
  isLeaveOverride,
  overtimeHours,
  canEdit,
  isSelected,
  batchMode,
  rowIndex,
  colIndex,
  onNavigate,
  onBatchToggle,
  onSave,
}: ShiftCellEditorProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const [noteDraft, setNoteDraft] = useState(cellNote ?? '');
  const [mealOverrideOn, setMealOverrideOn] = useState(Boolean(isManualMealOverride));
  const [lunchDraft, setLunchDraft] = useState(Boolean(hasLunch));
  const [dinnerDraft, setDinnerDraft] = useState(Boolean(hasDinner));
  const [seedChar, setSeedChar] = useState<string | null>(null);
  const [coords, setCoords] = useState({ top: 0, left: 0, ready: false });

  const workChips = shiftRules && shiftRules.length > 0
    ? shiftRules
        .filter((r) => r.isActive && (r.category === 'WORK' || r.category === 'BUSINESS_TRIP'))
        .map((r) => ({ code: r.shiftCode, desc: r.description ?? r.shiftCode }))
    : BD_WORK_SHIFT_CODES;

  const leaveChips = shiftRules && shiftRules.length > 0
    ? shiftRules
        .filter((r) => r.isActive && r.category !== 'WORK' && r.category !== 'BUSINESS_TRIP')
        .map((r) => ({ code: r.shiftCode, desc: r.description ?? r.shiftCode }))
    : BD_LEAVE_SHIFT_CODES;

  const previewEval = evaluateShift({
    department,
    rawShiftCode: draft,
    rules: shiftRules,
    includeInLunch,
    includeInDinner,
    manualMealOverride: mealOverrideOn ? { hasLunch: lunchDraft, hasDinner: dinnerDraft } : null,
  });

  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (editing) {
      setDraft(seedChar !== null ? seedChar : value);
      setNoteDraft(cellNote ?? '');
      setMealOverrideOn(Boolean(isManualMealOverride));
      setLunchDraft(Boolean(hasLunch));
      setDinnerDraft(Boolean(hasDinner));
      setTimeout(() => {
        if (!inputRef.current) return;
        inputRef.current.focus();
        if (seedChar !== null) {
          const len = inputRef.current.value.length;
          inputRef.current.setSelectionRange(len, len);
        } else {
          inputRef.current.select();
        }
      }, 0);
    } else {
      setSeedChar(null);
      setCoords((p) => ({ ...p, ready: false }));
    }
  }, [editing, value, cellNote, seedChar]);

  useLayoutEffect(() => {
    if (!editing || !triggerRef.current) return;
    const update = () => {
      if (!triggerRef.current) return;
      const rect = triggerRef.current.getBoundingClientRect();
      const popW = 300;
      const popH = popoverRef.current?.offsetHeight || 340;
      const margin = 8;
      const openUp = window.innerHeight - rect.bottom < popH + margin && rect.top > popH + margin;
      const top = openUp
        ? Math.max(margin, rect.top - popH - 4)
        : Math.min(rect.bottom + 4, window.innerHeight - popH - margin);
      const left = Math.min(Math.max(margin, rect.left), window.innerWidth - popW - margin);
      setCoords({ top, left, ready: true });
    };
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, [editing]);

  useEffect(() => {
    if (!editing) return;
    const onDoc = (e: MouseEvent) => {
      const target = e.target as Node;
      if (!triggerRef.current?.contains(target) && !popoverRef.current?.contains(target)) {
        setEditing(false);
      }
    };
    const onScroll = (e: Event) => {
      if (popoverRef.current?.contains(e.target as Node)) return;
      setEditing(false);
    };
    document.addEventListener('mousedown', onDoc);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [editing]);

  const commit = (
    shiftCode: string,
    opts?: { resetToTemplate?: boolean; moveDir?: { dr: number; dc: number }; note?: string | null }
  ) => {
    setEditing(false);
    const cleaned = shiftCode.trim();
    const resolvedNote = opts?.note !== undefined ? opts.note : noteDraft.trim() || null;
    if (opts?.resetToTemplate) {
      onSave({ shiftCode: '', cellNote: null, hasLunch: null, hasDinner: null, isManualMealOverride: false, resetToTemplate: true });
    } else if (
      cleaned !== value ||
      resolvedNote !== (cellNote ?? null) ||
      mealOverrideOn !== Boolean(isManualMealOverride) ||
      (mealOverrideOn && (lunchDraft !== Boolean(hasLunch) || dinnerDraft !== Boolean(hasDinner)))
    ) {
      onSave({
        shiftCode: cleaned,
        cellNote: resolvedNote,
        hasLunch: mealOverrideOn ? lunchDraft : null,
        hasDinner: mealOverrideOn ? dinnerDraft : null,
        isManualMealOverride: mealOverrideOn,
      });
    }
    if (opts?.moveDir && onNavigate) {
      setTimeout(() => onNavigate(opts.moveDir!.dr, opts.moveDir!.dc), 0);
    } else {
      setTimeout(() => triggerRef.current?.focus(), 0);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (editing) return;
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      onNavigate?.(0, 1);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      onNavigate?.(0, -1);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      onNavigate?.(1, 0);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      onNavigate?.(-1, 0);
    } else if (e.key === 'Tab') {
      e.preventDefault();
      onNavigate?.(0, e.shiftKey ? -1 : 1);
    } else if (canEdit && !batchMode && (e.key === 'Delete' || e.key === 'Backspace')) {
      e.preventDefault();
      commit('', { resetToTemplate: true });
    } else if (canEdit && !batchMode && (e.key === 'Enter' || e.key === 'F2')) {
      e.preventDefault();
      setSeedChar(null);
      setEditing(true);
    } else if (
      canEdit &&
      !batchMode &&
      e.key.length === 1 &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.altKey &&
      e.key !== ' '
    ) {
      e.preventDefault();
      setSeedChar(e.key);
      setEditing(true);
    }
  };

  const tooltip = [
    value ? `Ca: ${value}` : 'Trống',
    defaultValue && defaultValue !== value ? `Mẫu gốc: ${defaultValue}` : null,
    isManualOverride ? 'Đã sửa trực tiếp' : isLeaveOverride ? 'Theo đơn nghỉ đã duyệt' : null,
    overtimeHours && overtimeHours > 0 ? `Tăng ca: +${overtimeHours}h` : null,
    cellNote ? `Ghi chú: ${cellNote}` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <div className="relative h-full w-full">
      <button
        ref={triggerRef}
        type="button"
        data-ws-coord={`${rowIndex}-${colIndex}`}
        onClick={(e) => {
          if (batchMode) {
            onBatchToggle?.(e.shiftKey);
            return;
          }
          if (canEdit) {
            setSeedChar(null);
            setEditing(true);
          }
        }}
        onKeyDown={handleKeyDown}
        title={tooltip}
        className={cn(
          'relative flex h-[32px] w-full items-center justify-center px-1 text-[11px] leading-none transition-colors focus:outline-none focus:ring-2 focus:ring-inset focus:ring-emerald-600 tabular-nums',
          getScheduleCellClass(value),
          isSelected && 'ring-2 ring-inset ring-indigo-600 bg-indigo-50/90 text-indigo-950 font-bold',
          canEdit ? 'cursor-pointer hover:ring-1 hover:ring-inset hover:ring-emerald-500' : 'cursor-default opacity-85'
        )}
      >
        <span className="truncate">{value}</span>
        {isManualOverride && (
          <span
            className="pointer-events-none absolute top-0.5 right-0.5 h-1.5 w-1.5 rounded-full bg-violet-600"
            title="Sửa tay trực tiếp"
          />
        )}
        {cellNote && !isManualOverride && (
          <span className="pointer-events-none absolute top-0.5 right-0.5 h-1.5 w-1.5 rounded-full bg-amber-500" />
        )}
        {overtimeHours && overtimeHours > 0 ? (
          <span className="pointer-events-none absolute bottom-0.5 left-0.5 rounded bg-violet-600 px-1 text-[8px] font-bold leading-tight text-white">
            +{overtimeHours}h
          </span>
        ) : null}
      </button>

      {editing &&
        createPortal(
          <div
            ref={popoverRef}
            style={{
              position: 'fixed',
              top: coords.top,
              left: coords.left,
              visibility: coords.ready ? 'visible' : 'hidden',
            }}
            className="z-50 w-[300px] rounded-lg border border-slate-200 bg-white p-2.5 shadow-xl space-y-2"
          >
            <div className="flex gap-1.5">
              <input
                ref={inputRef}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    commit(draft, { moveDir: { dr: 0, dc: 1 } });
                  } else if (e.key === 'Tab') {
                    e.preventDefault();
                    commit(draft, { moveDir: { dr: 0, dc: e.shiftKey ? -1 : 1 } });
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    setEditing(false);
                    setTimeout(() => triggerRef.current?.focus(), 0);
                  }
                }}
                placeholder="Nhập mã ca (HC, G4.5, G4, L, NP...)"
                className="h-7 flex-1 rounded border border-slate-300 px-2 text-xs text-slate-950 focus:border-emerald-600 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => commit(draft)}
                className="h-7 rounded bg-emerald-600 px-2.5 text-[11px] font-semibold text-white hover:bg-emerald-700 cursor-pointer"
              >
                Lưu
              </button>
            </div>

            <div className="max-h-52 space-y-2 overflow-y-auto pr-0.5">
              <div>
                <div className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                  Ca đi làm ({workChips.length})
                </div>
                <div className="flex flex-wrap gap-1">
                  {workChips.map((s) => (
                    <button
                      key={s.code}
                      type="button"
                      title={s.desc}
                      onClick={() => commit(s.code, { moveDir: { dr: 0, dc: 1 } })}
                      className={cn(
                        'rounded border border-slate-200 px-1.5 py-0.5 text-[11px] hover:border-slate-900 cursor-pointer',
                        getScheduleCellClass(s.code),
                        value === s.code && 'ring-1 ring-slate-950 border-slate-950'
                      )}
                    >
                      {s.code}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                  Nghỉ / Lễ / Phép / Nghỉ bù ({leaveChips.length})
                </div>
                <div className="flex flex-wrap gap-1">
                  {leaveChips.map((s) => (
                    <button
                      key={s.code}
                      type="button"
                      title={s.desc}
                      onClick={() => commit(s.code, { moveDir: { dr: 0, dc: 1 } })}
                      className={cn(
                        'rounded border border-slate-200 px-1.5 py-0.5 text-[11px] hover:border-slate-900 cursor-pointer',
                        getScheduleCellClass(s.code),
                        value === s.code && 'ring-1 ring-slate-950 border-slate-950'
                      )}
                    >
                      {s.code}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Live formula preview & manual meal override */}
            <div className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1.5 text-[10px] space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-1 text-slate-700 tabular-nums">
                <span>Công: <strong>{previewEval.workUnits}</strong></span>
                <span>CC: <strong>{previewEval.timesheetSymbol}</strong></span>
                <span className={previewEval.hasLunch ? 'text-amber-700 font-semibold' : 'text-slate-400'}>
                  Trưa: {previewEval.hasLunch ? 'Có' : 'Không'}
                </span>
                <span className={previewEval.hasDinner ? 'text-violet-700 font-semibold' : 'text-slate-400'}>
                  Tối: {previewEval.hasDinner ? 'Có' : 'Không'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 border-t border-slate-200 pt-1">
                <label className="inline-flex items-center gap-1 cursor-pointer text-slate-600">
                  <input
                    type="checkbox"
                    checked={mealOverrideOn}
                    onChange={(e) => {
                      const next = e.target.checked;
                      setMealOverrideOn(next);
                      if (next) {
                        setLunchDraft(previewEval.hasLunch);
                        setDinnerDraft(previewEval.hasDinner);
                      }
                    }}
                  />
                  Ghi đè suất ăn ô này
                </label>
                {mealOverrideOn && (
                  <div className="flex items-center gap-2">
                    <label className="inline-flex items-center gap-0.5 cursor-pointer text-amber-800 font-medium">
                      <input type="checkbox" checked={lunchDraft} onChange={(e) => setLunchDraft(e.target.checked)} /> Trưa
                    </label>
                    <label className="inline-flex items-center gap-0.5 cursor-pointer text-violet-800 font-medium">
                      <input type="checkbox" checked={dinnerDraft} onChange={(e) => setDinnerDraft(e.target.checked)} /> Tối
                    </label>
                  </div>
                )}
              </div>
            </div>

            <div className="relative flex items-center border-t border-slate-100 pt-2">
              <input
                type="text"
                maxLength={255}
                value={noteDraft}
                onChange={(e) => setNoteDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    commit(draft, { note: noteDraft.trim() || null });
                  }
                }}
                placeholder="Ghi chú ô ca (tùy chọn)..."
                className={cn(
                  'h-7 w-full rounded border border-slate-200 px-2 text-[11px] focus:border-emerald-600 focus:outline-none',
                  noteDraft.trim().length > 0 && 'pr-6'
                )}
              />
              {noteDraft.trim().length > 0 && (
                <button
                  type="button"
                  onClick={() => setNoteDraft('')}
                  className="absolute right-1.5 inline-flex h-4 w-4 items-center justify-center rounded-full text-slate-400 hover:bg-rose-100 hover:text-rose-700"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>

            <div className="flex items-center justify-between border-t border-slate-100 pt-1.5">
              <button
                type="button"
                onClick={() => commit('', { resetToTemplate: true })}
                className="text-[11px] font-medium text-emerald-700 hover:underline cursor-pointer"
              >
                Khôi phục mẫu gốc
              </button>
              <span className="text-[10px] text-slate-400">Enter/Tab chuyển ô · Esc</span>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
});
