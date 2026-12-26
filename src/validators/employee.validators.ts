import { z } from 'zod';
import {
  dayAmountSchema,
  employeeCodeSchema,
  nonNegativeDaysSchema,
  paginationSchema,
  phoneSchema,
  yearSchema,
  zaloUserIdSchema,
} from './common.js';

/**
 * Limits are REQUIRED and have no default: HR has not confirmed a company-wide
 * value (no implicit 12 days/year or 1 day/month).
 */
export const leaveBalanceInitSchema = z.object({
  year: yearSchema,
  annualLimitDays: nonNegativeDaysSchema,
  monthlyLimitDays: nonNegativeDaysSchema,
  /** Initial credited annual leave for that year (explicit; omitted = nothing credited). */
  openingBalanceDays: nonNegativeDaysSchema.optional(),
  notes: z.string().trim().max(500).optional(),
});
export type LeaveBalanceInitInput = z.infer<typeof leaveBalanceInitSchema>;

export const leaveBalanceUpdateSchema = z
  .object({
    annualLimitDays: nonNegativeDaysSchema.optional(),
    monthlyLimitDays: nonNegativeDaysSchema.optional(),
  })
  .refine((v) => v.annualLimitDays !== undefined || v.monthlyLimitDays !== undefined, {
    message: 'Cần ít nhất một trường để cập nhật.',
  });
export type LeaveBalanceUpdateInput = z.infer<typeof leaveBalanceUpdateSchema>;

export const leaveBalanceTransactionSchema = z.object({
  type: z.enum(['CARRY_OVER', 'ADJUSTMENT'], { error: 'Loại giao dịch không hợp lệ.' }),
  amountDays: dayAmountSchema.refine((v) => v !== 0, 'Số ngày phải khác 0.'),
  notes: z.string().trim().min(1, 'Ghi chú là bắt buộc.').max(500),
});
export type LeaveBalanceTransactionInput = z.infer<typeof leaveBalanceTransactionSchema>;

export const employeeCreateSchema = z.object({
  employeeCode: employeeCodeSchema,
  fullName: z.string().trim().min(1, 'Họ tên là bắt buộc.').max(150),
  department: z.string().trim().max(100, 'Phòng ban tối đa 100 ký tự.').nullish(),
  position: z.string().trim().max(150, 'Chức vụ tối đa 150 ký tự.').nullish(),
  teamName: z.string().trim().max(100, 'Tên tổ tối đa 100 ký tự.').nullish(),
  canRegisterZalo: z.boolean().optional(),
  phone: phoneSchema.nullish(),
  zaloUserId: zaloUserIdSchema.nullish(),
  isActive: z.boolean().optional(),
  includeInLunch: z.boolean().optional(),
  includeInDinner: z.boolean().optional(),
  leaveBalance: leaveBalanceInitSchema.optional(),
});
export type EmployeeCreateInput = z.input<typeof employeeCreateSchema>;

export const employeeUpdateSchema = z
  .object({
    employeeCode: employeeCodeSchema.optional(),
    fullName: z.string().trim().min(1).max(150).optional(),
    department: z.string().trim().max(100, 'Phòng ban tối đa 100 ký tự.').nullable().optional(),
    position: z.string().trim().max(150, 'Chức vụ tối đa 150 ký tự.').nullable().optional(),
    teamName: z.string().trim().max(100, 'Tên tổ tối đa 100 ký tự.').nullable().optional(),
    canRegisterZalo: z.boolean().optional(),
    phone: phoneSchema.nullable().optional(),
    zaloUserId: zaloUserIdSchema.nullable().optional(),
    isActive: z.boolean().optional(),
    includeInLunch: z.boolean().optional(),
    includeInDinner: z.boolean().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: 'Cần ít nhất một trường để cập nhật.' });
export type EmployeeUpdateInput = z.input<typeof employeeUpdateSchema>;

export const employeeListQuerySchema = paginationSchema.extend({
  search: z.string().trim().max(100).optional(),
  department: z.string().trim().max(100).optional(),
  position: z.string().trim().max(150).optional(),
  teamName: z.string().trim().max(100).optional(),
  canRegisterZalo: z
    .enum(['true', 'false', '1', '0'])
    .transform((v) => v === 'true' || v === '1')
    .optional(),
  isActive: z
    .enum(['true', 'false', '1', '0'])
    .transform((v) => v === 'true' || v === '1')
    .optional(),
  lite: z
    .enum(['true', 'false', '1', '0'])
    .transform((v) => v === 'true' || v === '1')
    .optional(),
});
