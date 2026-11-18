import { z } from 'zod';
import { LEAVE_SOURCES, TYPES_REQUIRING_REASON } from '../domain/leave.js';
import {
  employeeCodeSchema,
  isoDateSchema,
  leaveSessionSchema,
  leaveStatusSchema,
  leaveTypeSchema,
  paginationSchema,
} from './common.js';

export const leaveRequestCreateSchema = z
  .object({
    employeeCode: employeeCodeSchema,
    leaveType: leaveTypeSchema,
    session: leaveSessionSchema,
    startDate: isoDateSchema,
    /** Defaults to startDate (single-day request). */
    endDate: isoDateSchema.optional(),
    reason: z.string().trim().max(1000).nullish(),
    source: z.enum(LEAVE_SOURCES).default('ADMIN'),
    sourceMessageId: z.string().trim().min(1).max(200).nullish(),
    rawMessage: z.string().max(4000).nullish(),
    zaloGroupId: z.string().trim().min(1).max(64).nullish(),
  })
  .superRefine((v, ctx) => {
    const end = v.endDate ?? v.startDate;
    if (end < v.startDate) {
      ctx.addIssue({ code: 'custom', path: ['endDate'], message: 'Ngày kết thúc phải sau hoặc bằng ngày bắt đầu.' });
    }
    if (TYPES_REQUIRING_REASON.includes(v.leaveType) && !(v.reason && v.reason.trim().length > 0)) {
      ctx.addIssue({ code: 'custom', path: ['reason'], message: 'Lý do nghỉ là bắt buộc với loại nghỉ này.' });
    }
    if (v.leaveType === 'WEEKLY') {
      if (end !== v.startDate) {
        ctx.addIssue({ code: 'custom', path: ['endDate'], message: 'Nghỉ tuần chỉ được đăng ký cho một ngày.' });
      }
      if (v.session === 'FULL_DAY') {
        ctx.addIssue({
          code: 'custom',
          path: ['session'],
          message: 'Nghỉ tuần tối đa 1 buổi/tuần, chỉ chọn Sáng hoặc Chiều.',
        });
      }
    }
  });
export type LeaveRequestCreateInput = z.input<typeof leaveRequestCreateSchema>;

export const leaveRejectSchema = z.object({
  rejectionReason: z.string({ error: 'Lý do từ chối là bắt buộc.' }).trim().min(1, 'Lý do từ chối là bắt buộc.').max(1000),
});

export const leaveListQuerySchema = paginationSchema.extend({
  status: leaveStatusSchema.optional(),
  leaveType: leaveTypeSchema.optional(),
  employeeId: z.string().trim().min(1).max(64).optional(),
  from: isoDateSchema.optional(),
  to: isoDateSchema.optional(),
});
