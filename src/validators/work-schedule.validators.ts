import { z } from 'zod';
import { isValidIsoDate } from '../domain/calendar.js';
import { isValidIsoWeekKey } from '../integrations/work-schedules/work-schedule.calendar.js';

export const uploadTemplateBodySchema = z.object({
  department: z.string().trim().min(1, 'Phòng ban không được trống.').max(100).optional(),
  name: z.string().trim().min(1).max(200).optional(),
  fileName: z
    .string({ error: 'Tên file là bắt buộc.' })
    .trim()
    .min(1, 'Tên file là bắt buộc.')
    .max(255)
    .refine((v) => v.toLowerCase().endsWith('.xlsx'), 'Chỉ hỗ trợ file Excel định dạng .xlsx.'),
  contentBase64: z
    .string({ error: 'Nội dung file là bắt buộc.' })
    .trim()
    .min(1, 'Nội dung file là bắt buộc.'),
});

export const workScheduleTemplatesQuerySchema = z.object({
  department: z.string().trim().max(100).optional(),
});

export const workScheduleWeekQuerySchema = z.object({
  department: z.string().trim().max(100).optional(),
  weekKey: z
    .string()
    .trim()
    .refine(isValidIsoWeekKey, 'Mã tuần không hợp lệ (định dạng YYYY-Www).')
    .optional(),
  date: z
    .string()
    .trim()
    .refine(isValidIsoDate, 'Ngày không hợp lệ (định dạng YYYY-MM-DD).')
    .optional(),
});

export const workScheduleSyncBodySchema = z.object({
  department: z.string().trim().max(100).optional(),
  weekKey: z
    .string({ error: 'Mã tuần là bắt buộc.' })
    .trim()
    .refine(isValidIsoWeekKey, 'Mã tuần không hợp lệ (định dạng YYYY-Www).'),
});

export const workScheduleExportQuerySchema = z.object({
  department: z.string().trim().max(100).optional(),
  weekKey: z
    .string()
    .trim()
    .refine(isValidIsoWeekKey, 'Mã tuần không hợp lệ (định dạng YYYY-Www).')
    .optional(),
  date: z
    .string()
    .trim()
    .refine(isValidIsoDate, 'Ngày không hợp lệ (định dạng YYYY-MM-DD).')
    .optional(),
});

export const workScheduleCellBodySchema = z.object({
  department: z.string().trim().max(100).optional(),
  employeeId: z.string().trim().min(1, 'employeeId là bắt buộc.').max(64),
  workDate: z
    .string({ error: 'Ngày là bắt buộc.' })
    .trim()
    .refine(isValidIsoDate, 'Ngày không hợp lệ (định dạng YYYY-MM-DD).'),
  shiftCode: z.string().trim().max(40).default(''),
  cellNote: z.string().trim().max(255).nullish(),
  hasLunch: z.boolean().nullable().optional(),
  hasDinner: z.boolean().nullable().optional(),
  isManualMealOverride: z.boolean().optional(),
  resetToTemplate: z.boolean().optional(),
});

export const workScheduleBatchCellsBodySchema = z.object({
  department: z.string().trim().max(100).optional(),
  items: z
    .array(
      z.object({
        employeeId: z.string().trim().min(1).max(64),
        workDate: z.string().trim().refine(isValidIsoDate, 'Ngày không hợp lệ.'),
      }),
    )
    .min(1, 'Vui lòng chọn ít nhất 1 ô.')
    .max(500, 'Chỉ hỗ trợ tối đa 500 ô mỗi lần.'),
  shiftCode: z.string().trim().max(40).default(''),
  cellNote: z.string().trim().max(255).nullish(),
  hasLunch: z.boolean().nullable().optional(),
  hasDinner: z.boolean().nullable().optional(),
  isManualMealOverride: z.boolean().optional(),
  resetToTemplate: z.boolean().optional(),
});

export const workScheduleRowFillBodySchema = z.object({
  department: z.string().trim().max(100).optional(),
  employeeId: z.string().trim().min(1).max(64),
  weekKey: z.string().trim().refine(isValidIsoWeekKey, 'Mã tuần không hợp lệ.'),
  mode: z.enum(['COPY_PREVIOUS_WEEK', 'FILL_SHIFT_PATTERN', 'CLEAR_ROW']),
  workShiftCode: z.string().trim().max(40).optional().default('HC'),
});

export const workScheduleBulkFillBodySchema = z.object({
  department: z.string().trim().max(100).optional(),
  weekKey: z.string().trim().refine(isValidIsoWeekKey, 'Mã tuần không hợp lệ.'),
  mode: z.enum(['COPY_PREVIOUS_WEEK', 'CLEAR_WEEK']),
});

export const workScheduleWeekLockBodySchema = z.object({
  department: z.string().trim().max(100).optional(),
  weekKey: z.string().trim().refine(isValidIsoWeekKey, 'Mã tuần không hợp lệ.'),
  isLocked: z.boolean(),
  reason: z.string().trim().max(255).nullish(),
});

export const workScheduleImportWeekBodySchema = z.object({
  department: z.string().trim().max(100).optional(),
  weekKey: z
    .string()
    .trim()
    .refine(isValidIsoWeekKey, 'Mã tuần không hợp lệ.')
    .optional(),
  fileName: z
    .string({ error: 'Tên file là bắt buộc.' })
    .trim()
    .min(1)
    .max(255)
    .refine((v) => v.toLowerCase().endsWith('.xlsx'), 'Chỉ hỗ trợ file Excel định dạng .xlsx.'),
  contentBase64: z.string().min(1, 'Nội dung file là bắt buộc.'),
});
