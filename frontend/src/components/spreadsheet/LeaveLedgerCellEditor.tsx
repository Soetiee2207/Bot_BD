import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import type { LeaveLedgerDayEntry } from '@/services/leave-ledger.service';
import type { DepartmentShiftRule } from '@/types/shift-rule.types';
import { getScheduleCellClass } from '@/lib/grid-colors';
import { cn } from '@/lib/utils';

const ANNUAL_CODES = [
  { code: 'NP', desc: 'Nghỉ phép năm (1 ngày)' },
  { code: '1/2NP', desc: 'Nghỉ nửa ngày phép (0.5 ngày)' },
];

const HOLIDAY_COMP_CODES = [
  { code: 'L', desc: 'Nghỉ lễ' },
  { code: '1/2L', desc: 'Nửa ngày lễ' },
  { code: 'BL', desc: 'Nghỉ bù lễ' },
  { code: 'NT', desc: 'Nghỉ tuần' },
  { code: 'BT', desc: 'Nghỉ bù tuần' },
];

const OTHER_CODES = [
  { code: 'NB-8', desc: 'Nghỉ bù 8h' },
  { code: 'NB-4', desc: 'Nghỉ bù 4h' },
  { code: 'OL', desc: 'Nghỉ không lương' },
  { code: 'BH', desc: 'Nghỉ bảo hiểm' },
  { code: 'TS', desc: 'Nghỉ thai sản' },
  { code: 'NCD', desc: 'Nghỉ chế độ' },
];

export interface LeaveLedgerCellEditorProps {
  entry?: LeaveLedgerDayEntry;
  shiftRules?: DepartmentShiftRule[];
  canEdit: boolean;
  rowIndex: number;
  colIndex: number;
  onNavigate?: (dRow: number, dCol: number) => void;
  onSave: (payload: { shiftCode: string; cellNote?: string | null }) => void;
}

export const LeaveLedgerCellEditor = memo(function LeaveLedgerCellEditor({
  entry,
  shiftRules,
  canEdit,
  rowIndex,
  colIndex,
  onNavigate,
  onSave,
}: LeaveLedgerCellEditorProps) {
  const customOffCodes = shiftRules
    ? shiftRules
        .filter((r) => r.isActive && r.category !== 'WORK' && r.category !== 'BUSINESS_TRIP')
        .filter(
          (r) =>
            !ANNUAL_CODES.some((a) => a.code.toUpperCase() === r.shiftCode.toUpperCase()) &&
            !HOLIDAY_COMP_CODES.some((a) => a.code.toUpperCase() === r.shiftCode.toUpperCase()) &&
            !OTHER_CODES.some((a) => a.code.toUpperCase() === r.shiftCode.toUpperCase()),
        )
        .map((r) => ({ code: r.shiftCode, desc: r.description ?? r.shiftCode }))
    : [];
  const [editing, setEditing] = useState(false);
  const [note, setNote] = useState(entry?.note ?? '');
  const [coords, setCoords] = useState({ top: 0, left: 0, ready: false });

  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setNote(entry?.note ?? '');
  }, [entry?.note]);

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

  const commit = (shiftCode: string) => {
    setEditing(false);
    onSave({ shiftCode: shiftCode.trim(), cellNote: shiftCode.trim() ? note.trim() || null : null });
    setTimeout(() => triggerRef.current?.focus(), 0);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'ArrowRight') { e.preventDefault(); onNavigate?.(0, 1); return; }
    if (e.key === 'ArrowLeft') { e.preventDefault(); onNavigate?.(0, -1); return; }
    if (e.key === 'ArrowDown') { e.preventDefault(); onNavigate?.(1, 0); return; }
    if (e.key === 'ArrowUp') { e.preventDefault(); onNavigate?.(-1, 0); return; }
    if (e.key === 'Tab') { e.preventDefault(); onNavigate?.(0, e.shiftKey ? -1 : 1); return; }
    if (!canEdit) return;
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setEditing(true); return; }
    if ((e.key === 'Delete' || e.key === 'Backspace') && entry?.shiftCode) { e.preventDefault(); commit(''); }
  };

  return (
    <div className="relative h-full w-full">
      <button
        ref={triggerRef}
        type="button"
        data-ll-coord={`${rowIndex}-${colIndex}`}
        onClick={() => canEdit && setEditing(true)}
        onKeyDown={handleKeyDown}
        title={entry ? `${entry.shiftCode}${entry.note ? ` · ${entry.note}` : ''}` : 'Bấm để chọn mã nghỉ'}
        className={cn(
          'relative flex h-[30px] w-full items-center justify-center px-0.5 text-[10px] leading-none tabular-nums transition-colors focus:outline-none focus:ring-2 focus:ring-inset focus:ring-emerald-600',
          entry ? getScheduleCellClass(entry.shiftCode) : 'bg-white text-slate-300',
          canEdit ? 'cursor-pointer hover:ring-1 hover:ring-inset hover:ring-emerald-500' : 'cursor-default'
        )}
      >
        <span className="truncate">{entry?.shiftCode ?? ''}</span>
        {entry?.note && (
          <span className="pointer-events-none absolute top-0.5 right-0.5 h-1.5 w-1.5 rounded-full bg-amber-500" />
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
            className="z-50 w-68 rounded-lg border border-slate-200 bg-white p-2.5 shadow-xl space-y-2"
          >
            <div className="text-[11px] font-medium text-slate-600">Chọn mã nghỉ phép năm</div>
            <div className="grid grid-cols-2 gap-1.5">
              {ANNUAL_CODES.map((it) => (
                <button
                  key={it.code}
                  type="button"
                  title={it.desc}
                  onClick={() => commit(it.code)}
                  className={cn(
                    'rounded border border-green-700 bg-green-600 py-1.5 text-xs font-bold text-white hover:bg-green-700 cursor-pointer',
                    entry?.shiftCode === it.code && 'ring-2 ring-slate-900'
                  )}
                >
                  {it.code}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-5 gap-1">
              {HOLIDAY_COMP_CODES.map((it) => (
                <button
                  key={it.code}
                  type="button"
                  title={it.desc}
                  onClick={() => commit(it.code)}
                  className={cn(
                    'rounded border border-slate-200 py-1 text-[10px] font-semibold cursor-pointer',
                    getScheduleCellClass(it.code)
                  )}
                >
                  {it.code}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap gap-1">
              {[...OTHER_CODES, ...customOffCodes].map((it) => (
                <button
                  key={it.code}
                  type="button"
                  title={it.desc}
                  onClick={() => commit(it.code)}
                  className={cn(
                    'rounded border border-slate-200 px-1.5 py-1 text-[10px] font-semibold cursor-pointer',
                    getScheduleCellClass(it.code)
                  )}
                >
                  {it.code}
                </button>
              ))}
            </div>
            <div className="relative flex items-center">
              <input
                type="text"
                maxLength={255}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Ghi chú (tùy chọn)..."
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
                onClick={() => commit('')}
                className="font-medium text-rose-600 hover:underline cursor-pointer"
              >
                Xóa ô
              </button>
              <span className="text-[10px] text-slate-400">Esc đóng</span>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
});
