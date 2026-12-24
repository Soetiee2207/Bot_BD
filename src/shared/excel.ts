import type ExcelJS from 'exceljs';
import { ValidationError } from './errors.js';

export const DEFAULT_MAX_XLSX_UPLOAD_BYTES = 10 * 1024 * 1024;
const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04] as const;

/**
 * Validates that an uploaded buffer is a non-empty, reasonably sized `.xlsx` (OOXML ZIP) file
 * before passing it to ExcelJS. Prevents empty uploads, oversized payloads, and non-ZIP files.
 */
export function assertValidXlsxBuffer(
  buffer: Buffer,
  options?: { maxBytes?: number; label?: string },
): void {
  const maxBytes = options?.maxBytes ?? DEFAULT_MAX_XLSX_UPLOAD_BYTES;
  const label = options?.label ?? 'Excel';
  if (buffer.length === 0) {
    throw new ValidationError(`Nội dung file ${label} rỗng.`);
  }
  if (buffer.length > maxBytes) {
    const mb = Math.round(maxBytes / (1024 * 1024));
    throw new ValidationError(`Kích thước file ${label} vượt quá giới hạn ${mb}MB.`);
  }
  if (
    buffer.length < ZIP_MAGIC.length ||
    buffer[0] !== ZIP_MAGIC[0] ||
    buffer[1] !== ZIP_MAGIC[1] ||
    buffer[2] !== ZIP_MAGIC[2] ||
    buffer[3] !== ZIP_MAGIC[3]
  ) {
    throw new ValidationError(
      `File tải lên không đúng định dạng .xlsx hợp lệ (thiếu chữ ký ZIP).`,
      undefined,
      'INVALID_XLSX_FILE',
    );
  }
}

/** Extracts plain trimmed string text from an ExcelJS cell (handling richText, formulas, dates). */
export function extractCellText(cell: ExcelJS.Cell): string {
  const val = cell.value;
  if (val === null || val === undefined) return '';
  if (typeof val === 'string') return val.trim();
  if (typeof val === 'number' || typeof val === 'boolean') return String(val).trim();
  if (val instanceof Date) return val.toISOString().slice(0, 10);
  if (typeof val === 'object') {
    if ('richText' in val && Array.isArray(val.richText)) {
      return val.richText.map((part) => part.text).join('').trim();
    }
    if ('result' in val && val.result !== undefined && val.result !== null) {
      if (val.result instanceof Date) return val.result.toISOString().slice(0, 10);
      return String(val.result).trim();
    }
    if ('text' in val && typeof val.text === 'string') {
      return val.text.trim();
    }
  }
  return '';
}
