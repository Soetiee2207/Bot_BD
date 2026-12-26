import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import type { TimesheetDayCell } from '@/types/timesheet.types';
import { getTimesheetCellClass } from '@/lib/grid-colors';
import { cn } from '@/lib/utils';

const O_OPTIONS = [
  { sourceCode: 'NT', label: 'O (NT)', desc: 'Nghỉ tuần' },
  { sourceCode: 'NBH', label: 'O (BH)', desc: 'Nghỉ bảo hiểm' },
  { sourceCode: 'NỐ', label: 'O (Ố)', desc: 'Nghỉ ốm' },
  { sourceCode: 'NCỐ', label: 'O (CỐ)', desc: 'Nghỉ con ốm' },
  { sourceCode: 'NTS', label: 'O (TS)', desc: 'Nghỉ thai sản' },
  { sourceCode: 'NKL', label: 'O (KL)', desc: 'Nghỉ không lương' },
] as const;

export interface TimesheetCellEditorProps {
  cell: TimesheetDayCell;
  isSunday: boolean;
  isMismatchRow: boolean;
  canEdit: boolean;
  isSelected?: boolean;
  batchMode?: boolean;
  rowIndex: number;
  colIndex: number;
  onNavigate?: (dRow: number, dCol: number) => void;
  onBatchToggle?: (shiftKey: boolean) => void;
  onSave: (payload: {
    symbol: string;
    sourceCode?: string | null;
    note?: string | null;
    resetToSchedule?: boolean;
  }) => void;
}

export const TimesheetCellEditor = memo(function TimesheetCellEditor({
  cell,
  isSunday,
  isMismatchRow,
  canEdit,
  isSelected,
  batchMode,
  rowIndex,
  colIndex,
  onNavigate,
  onBatchToggle,
  onSave,
}: TimesheetCellEditorProps) {
  const [editing, setEditing] = useState(false);
  const [customVal, setCustomVal] = useState(cell.value || '+');
  const [note, setNote] = useState(cell.overrideNote ?? '');
  const [coords, setCoords] = useState({ top: 0, left: 0, ready: false });

  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (editing) {
      setCustomVal(cell.value || '+');
      setNote(cell.overrideNote ?? '');
    }
  }, [editing, cell.value, cell.overrideNote]);

  useLayoutEffect(() => {
    if (!editing || !triggerRef.current || !popoverRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const popRect = popoverRef.current.getBoundingClientRect();
    const margin = 8;
    let top = rect.bottom + 4;
    if (top + popRect.height > window.innerHeight - margin) {
      const above = rect.top - popRect.height - 4;
      top = above >= margin ? above : Math.max(margin, window.innerHeight - popRect.height - margin);
    }
    let left = rect.left;
    if (left + popRect.width > window.innerWidth - margin) {
      left = Math.max(margin, rect.right - popRect.width);
    }
    setCoords({ top, left, ready: true });
  }, [editing]);

  useEffect(() => {
    if (!editing) return;
    const handlePointer = (e: MouseEvent) => {
      if (popoverRef.current?.contains(e.target as Node) || triggerRef.current?.contains(e.target as Node)) return;
      setEditing(false);
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setEditing(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', handlePointer);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handlePointer);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [editing]);

  const commit = (
    symbol: string,
    sourceCode?: string | null,
    resetToSchedule = false,
    moveRight = false
  ) => {
    setEditing(false);
    onSave({ symbol, sourceCode: sourceCode ?? null, note: note.trim() || null, resetToSchedule });
    if (moveRight && onNavigate) {
      setTimeout(() => onNavigate(0, 1), 0);
    } else {
      setTimeout(() => triggerRef.current?.focus(), 0);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'ArrowRight') { e.preventDefault(); onNavigate?.(0, 1); return; }
    if (e.key === 'ArrowLeft') { e.preventDefault(); onNavigate?.(0, -1); return; }
    if (e.key === 'ArrowDown') { e.preventDefault(); onNavigate?.(1, 0); return; }
    if (e.key === 'ArrowUp') { e.preventDefault(); onNavigate?.(-1, 0); return; }
    if (e.key === 'Tab') { e.preventDefault(); onNavigate?.(0, e.shiftKey ? -1 : 1); return; }
    if (!canEdit || batchMode) return;
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setEditing(true); return; }
    if (e.key === '+') { e.preventDefault(); commit('+', '+', false, true); return; }
    if (e.key === '0' || e.key.toLowerCase() === 'o') { e.preventDefault(); commit('O', 'NT', false, true); return; }
    if (e.key.toLowerCase() === 'p') { e.preventDefault(); commit('P', 'NP', false, true); return; }
    if (e.key.toLowerCase() === 'l') { e.preventDefault(); commit('L', 'NL', false, true); return; }
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); commit('', null, true); }
  };

  const tooltip = [
    cell.value ? `Ký hiệu: ${cell.value}` : 'Trống',
    cell.sourceCode ? `Mã gốc: ${cell.sourceCode}` : null,
    cell.scheduleCode ? `Lịch ca: ${cell.scheduleCode}` : null,
    cell.isManualOverride ? 'Chỉnh tay' : 'Tự động',
    cell.overrideNote ? `Ghi chú: ${cell.overrideNote}` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <div className="relative h-full w-full">
      <button
        ref={triggerRef}
        type="button"
        data-ts-coord={`${rowIndex}-${colIndex}`}
        onClick={(e) => {
          if (batchMode) {
            onBatchToggle?.(e.shiftKey);
            return;
          }
          if (canEdit) setEditing(true);
        }}
        onKeyDown={handleKeyDown}
        title={tooltip}
        className={cn(
          'relative flex h-[30px] w-full items-center justify-center px-0.5 text-[10px] leading-none transition-colors focus:outline-none focus:ring-2 focus:ring-inset focus:ring-emerald-600 tabular-nums',
          getTimesheetCellClass(cell.value, cell.sourceCode, isSunday, isMismatchRow),
          isSelected && 'ring-2 ring-inset ring-indigo-600 bg-indigo-50 text-indigo-950 font-bold',
          canEdit ? 'cursor-pointer hover:ring-1 hover:ring-inset hover:ring-emerald-500' : 'cursor-default'
        )}
      >
        <span className="truncate">{cell.value}</span>
        {cell.isManualOverride && (
          <span className="pointer-events-none absolute top-0.5 right-0.5 h-1.5 w-1.5 rounded-full bg-violet-600" />
        )}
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
            className="z-50 w-72 rounded-lg border border-slate-200 bg-white p-2.5 shadow-xl space-y-2"
          >
            <div className="flex gap-1">
              <input
                value={customVal}
                onChange={(e) => setCustomVal(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    commit(customVal, null, false, true);
                  }
                }}
                placeholder="+, +2, -4, P, L, O..."
                className="h-7 flex-1 rounded border border-slate-300 px-2 text-xs focus:border-emerald-600 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => commit(customVal, null)}
                className="h-7 rounded bg-emerald-600 px-2.5 text-[11px] font-semibold text-white hover:bg-emerald-700 cursor-pointer"
              >
                Lưu
              </button>
            </div>

            <div className="grid grid-cols-4 gap-1">
              {[
                { s: '+', src: '+', cls: 'border-slate-300 bg-white text-slate-900' },
                { s: '1/2', src: '1/2', cls: 'border-slate-300 bg-slate-100 text-slate-900' },
                { s: 'P', src: 'NP', cls: 'border-green-700 bg-green-600 text-white' },
                { s: '1/2P', src: '1/2P', cls: 'border-green-600 bg-green-500 text-white' },
              ].map((b) => (
                <button
                  key={b.s}
                  type="button"
                  onClick={() => commit(b.s, b.src, false, true)}
                  className={cn('rounded border py-1 text-[11px] font-bold hover:opacity-90 cursor-pointer', b.cls)}
                >
                  {b.s}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-3 gap-1">
              {O_OPTIONS.map((o) => (
                <button
                  key={o.sourceCode}
                  type="button"
                  title={o.desc}
                  onClick={() => commit('O', o.sourceCode, false, true)}
                  className={cn(
                    'rounded border py-1 text-[10px] font-semibold cursor-pointer',
                    o.sourceCode === 'NT'
                      ? 'border-emerald-700 bg-emerald-600 text-white'
                      : 'border-rose-300 bg-rose-100 text-rose-900'
                  )}
                >
                  {o.label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-5 gap-1">
              {[
                { s: 'L', src: 'NL', cls: 'border-sky-300 bg-sky-200 text-sky-950' },
                { s: '1/2L', src: '1/2L', cls: 'border-sky-300 bg-sky-100 text-sky-950' },
                { s: 'BL', src: 'NBL', cls: 'border-sky-300 bg-sky-200 text-sky-950' },
                { s: 'BT', src: 'NBT', cls: 'border-amber-300 bg-amber-200 text-amber-950' },
                { s: 'B', src: 'NBG', cls: 'border-amber-300 bg-amber-200 text-amber-950' },
              ].map((b) => (
                <button
                  key={b.s}
                  type="button"
                  onClick={() => commit(b.s, b.src, false, true)}
                  className={cn('rounded border py-1 text-[10px] font-bold cursor-pointer', b.cls)}
                >
                  {b.s}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-5 gap-1">
              {['+2', '+4', '-2', '-4', '-8'].map((code) => (
                <button
                  key={code}
                  type="button"
                  onClick={() => commit(code, code.startsWith('-') ? `NB${code}` : code, false, true)}
                  className={cn(
                    'rounded border py-1 text-[10px] font-bold cursor-pointer',
                    code.startsWith('+')
                      ? 'border-teal-300 bg-teal-100 text-teal-900'
                      : 'border-amber-300 bg-amber-100 text-amber-900'
                  )}
                >
                  {code}
                </button>
              ))}
            </div>

            <div className="relative flex items-center">
              <input
                type="text"
                maxLength={255}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Ghi chú ô công (tùy chọn)..."
                className="h-7 w-full rounded border border-slate-200 px-2 pr-6 text-[11px] focus:border-emerald-600 focus:outline-none"
              />
              {note.trim() && (
                <button
                  type="button"
                  onClick={() => setNote('')}
                  className="absolute right-1.5 inline-flex h-4 w-4 items-center justify-center rounded-full text-slate-400 hover:bg-rose-100 hover:text-rose-700"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>

            <div className="flex items-center justify-between border-t border-slate-100 pt-1.5 text-[11px]">
              <button
                type="button"
                onClick={() => commit('', null, true)}
                className="font-medium text-emerald-700 hover:underline cursor-pointer"
              >
                Khôi phục theo Lịch ca
              </button>
              <span className="text-[10px] text-slate-400">+/O/P/L · Del</span>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
});
