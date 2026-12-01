import { useState, type KeyboardEvent } from 'react';
import { Input } from '@/components/ui/input';

export interface ExcelCellProps {
  value: string | null | undefined;
  placeholder?: string;
  align?: 'left' | 'center';
  className?: string;
  onSave: (nextValue: string) => Promise<void>;
}

/** Inline click/F2-editable cell mirroring Excel spreadsheet editing. */
export function ExcelCell({
  value,
  placeholder = '',
  align = 'left',
  className = '',
  onSave,
}: ExcelCellProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value ?? '');
  const [saving, setSaving] = useState(false);

  const startEdit = () => {
    setDraft(value ?? '');
    setEditing(true);
  };

  const commit = async () => {
    if (saving) return;
    const trimmed = draft.trim();
    if (trimmed === (value ?? '').trim()) {
      setEditing(false);
      return;
    }
    setSaving(true);
    try {
      await onSave(trimmed);
      setEditing(false);
    } finally {
      setSaving(false);
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      void commit();
    } else if (e.key === 'Escape') {
      setEditing(false);
    }
  };

  if (editing) {
    return (
      <Input
        autoFocus
        disabled={saving}
        value={draft}
        placeholder={placeholder}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => void commit()}
        onKeyDown={handleKeyDown}
        className={`h-7 rounded-none border-emerald-600 px-1.5 py-0.5 text-xs bg-white focus-visible:ring-1 focus-visible:ring-emerald-600 ${
          align === 'center' ? 'text-center' : ''
        }`}
      />
    );
  }

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={startEdit}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === 'F2') {
          e.preventDefault();
          startEdit();
        }
      }}
      title="Nhấp để nhập hoặc sửa trực tiếp (Enter để lưu)"
      className={`min-h-[26px] w-full cursor-cell px-1.5 py-1 transition-colors hover:bg-emerald-50/70 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-emerald-600 ${
        align === 'center' ? 'text-center' : ''
      } ${className}`}
    >
      {value ? (
        value
      ) : placeholder ? (
        <span className="text-[11px] italic text-slate-300">{placeholder}</span>
      ) : null}
    </div>
  );
}
