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
