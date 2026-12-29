import * as React from 'react';
import { Calendar } from 'lucide-react';
import { formatDdMmYyyy, parseDdMmYyyyToIso } from '@/lib/date-vn';
import { cn } from '@/lib/utils';

export interface DateInputVnProps {
  value: string; // ISO YYYY-MM-DD or ''
  onChange: (isoDate: string) => void;
  className?: string;
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
  'aria-label'?: string;
  id?: string;
}

function formatMaskedTyping(raw: string): string {
  const digits = raw.replace(/\D/g, '').slice(0, 8);
  if (digits.length <= 2) return digits;
  if (digits.length <= 4) return `${digits.slice(0, 2)}/${digits.slice(2)}`;
  return `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4)}`;
}

/**
 * Date input that ALWAYS displays and accepts `dd/mm/yyyy` regardless of browser/OS locale,
 * while emitting and accepting canonical ISO `YYYY-MM-DD` strings for APIs & calculations.
 */
export const DateInputVn = React.forwardRef<HTMLInputElement, DateInputVnProps>(
  function DateInputVn(
    {
      value,
      onChange,
      className,
      placeholder = 'dd/mm/yyyy',
      disabled = false,
      required = false,
      'aria-label': ariaLabel,
      id,
    },
    ref,
  ) {
    const [text, setText] = React.useState<string>(() => (value ? formatDdMmYyyy(value) : ''));
    const nativeRef = React.useRef<HTMLInputElement | null>(null);

    React.useEffect(() => {
      setText(value ? formatDdMmYyyy(value) : '');
    }, [value]);

    const handleTextChange = (e: React.ChangeEvent<HTMLInputElement>) => {
      const raw = e.target.value;
      if (raw === '') {
        setText('');
        onChange('');
        return;
      }
      // Allow manual typing with `/` or pure digits auto-masked
      const next = raw.includes('/') && raw.length < text.length ? raw : formatMaskedTyping(raw);
      setText(next);
      const iso = parseDdMmYyyyToIso(next);
      if (iso) {
        onChange(iso);
      }
    };

    const handleBlur = () => {
      if (!text.trim()) {
        if (value) onChange('');
        return;
      }
      const iso = parseDdMmYyyyToIso(text);
      if (iso) {
        setText(formatDdMmYyyy(iso));
        if (iso !== value) onChange(iso);
      } else {
        // Revert to last valid value
        setText(value ? formatDdMmYyyy(value) : '');
      }
    };

    const openPicker = () => {
      if (disabled) return;
      const el = nativeRef.current;
      if (!el) return;
      if (typeof (el as HTMLInputElement & { showPicker?: () => void }).showPicker === 'function') {
        try {
          (el as HTMLInputElement & { showPicker: () => void }).showPicker();
          return;
        } catch {
          // Fallback to focus/click
        }
      }
      el.focus();
      el.click();
    };

    return (
      <div className={cn('relative inline-flex items-center', className)}>
        <input
          ref={ref}
          id={id}
          type="text"
          inputMode="numeric"
          value={text}
          onChange={handleTextChange}
          onBlur={handleBlur}
          placeholder={placeholder}
          disabled={disabled}
          required={required}
          aria-label={ariaLabel}
          autoComplete="off"
          className={cn(
            'flex h-9 w-full rounded-md border border-input bg-background px-2.5 pr-8 py-1 text-xs tabular-nums shadow-xs transition-colors',
            'placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
            'disabled:cursor-not-allowed disabled:opacity-50',
            className?.includes('h-8') && 'h-8',
            className?.includes('border-0') && 'border-0 shadow-none focus-visible:ring-0',
          )}
        />
        <button
          type="button"
          tabIndex={-1}
          disabled={disabled}
          onClick={openPicker}
          aria-label="Chọn ngày từ lịch"
          className="absolute right-1.5 inline-flex h-5 w-5 items-center justify-center rounded text-slate-400 hover:text-slate-700 disabled:pointer-events-none cursor-pointer"
        >
          <Calendar className="h-3.5 w-3.5" />
        </button>
        <input
          ref={nativeRef}
          type="date"
          tabIndex={-1}
          aria-hidden="true"
          value={value || ''}
          onChange={(e) => {
            const iso = e.target.value;
            setText(iso ? formatDdMmYyyy(iso) : '');
            onChange(iso);
          }}
          className="sr-only pointer-events-none"
        />
      </div>
    );
  },
);
