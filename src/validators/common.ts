import { z } from 'zod';
import { isValidIsoDate } from '../domain/calendar.js';
import { LEAVE_SESSIONS, LEAVE_STATUSES, LEAVE_TYPES } from '../domain/leave.js';
import { ValidationError } from '../shared/errors.js';

/** Throws a ValidationError (HTTP 400) with field-level details. */
export function parseOrThrow<T extends z.ZodType>(schema: T, input: unknown): z.infer<T> {
  const result = schema.safeParse(input);
  if (!result.success) {
    const details = result.error.issues.map((i) => ({
      field: i.path.join('.') || '(root)',
      message: i.message,
    }));
    throw new ValidationError('Dữ liệu không hợp lệ.', details);
  }
  return result.data;
}

// ---------- primitives ----------

/** Employee code: no fixed format confirmed by HR, only a safe charset/length. */
export const employeeCodeSchema = z
  .string({ error: 'Mã nhân viên là bắt buộc.' })
  .trim()
  .min(1, 'Mã nhân viên là bắt buộc.')
  .max(32, 'Mã nhân viên tối đa 32 ký tự.')
  .regex(/^[A-Za-z0-9._-]+$/, 'Mã nhân viên chỉ gồm chữ, số, dấu chấm, gạch ngang hoặc gạch dưới.');

export const isoDateSchema = z
  .string({ error: 'Ngày là bắt buộc.' })
  .trim()
  .refine(isValidIsoDate, 'Ngày không hợp lệ (định dạng YYYY-MM-DD).');

export const phoneSchema = z
  .string()
  .trim()
  .regex(/^\+?[0-9][0-9 .-]{6,18}[0-9]$/, 'Số điện thoại không hợp lệ.')
  .transform((v) => v.replace(/[ .-]/g, ''));

export const zaloUserIdSchema = z.string().trim().min(1).max(128);

export const yearSchema = z.coerce.number().int().min(2000).max(2100);

/** Leave amount in days; must be a multiple of 0.5 (one buổi). */
export const dayAmountSchema = z
  .number({ error: 'Số ngày phải là số.' })
  .finite()
  .refine((v) => Number.isInteger(v * 2), 'Số ngày phải là bội số của 0.5.');

export const nonNegativeDaysSchema = dayAmountSchema.refine((v) => v >= 0, 'Số ngày không được âm.');

export const leaveTypeSchema = z.enum(LEAVE_TYPES, { error: 'Loại nghỉ không hợp lệ.' });
export const leaveSessionSchema = z.enum(LEAVE_SESSIONS, { error: 'Buổi nghỉ không hợp lệ.' });
export const leaveStatusSchema = z.enum(LEAVE_STATUSES, { error: 'Trạng thái không hợp lệ.' });

export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export const idParamSchema = z.object({ id: z.string().trim().min(1).max(64) });
