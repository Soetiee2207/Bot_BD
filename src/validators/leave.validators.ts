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
    compHours: z.coerce
      .number()
      .min(0.5, 'Số giờ nghỉ bù phải từ 0.5 đến dưới 24 giờ.')
      .lt(24, 'Số giờ nghỉ bù phải từ 0.5 đến dưới 24 giờ.')
      .nullish(),
    reason: z.string().trim().max(1000).nullish(),
    source: z.enum(LEAVE_SOURCES).default('ADMIN'),
    sourceMessageId: z.string().trim().min(1).max(200).nullish(),
    rawMessage: z.string().max(4000).nullish(),
    zaloGroupId: z.string().trim().min(1).max(64).nullish(),
    zaloBotId: z.string().trim().min(1).max(64).nullish(),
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
    }
  });
export type LeaveRequestCreateInput = z.input<typeof leaveRequestCreateSchema>;

export const leaveRequestAdminUpdateSchema = z
  .object({
    leaveType: leaveTypeSchema.optional(),
    session: leaveSessionSchema.optional(),
    startDate: isoDateSchema.optional(),
    endDate: isoDateSchema.optional(),
    compHours: z.coerce
      .number()
      .min(0.5, 'Số giờ nghỉ bù phải từ 0.5 đến dưới 24 giờ.')
      .lt(24, 'Số giờ nghỉ bù phải từ 0.5 đến dưới 24 giờ.')
      .nullish(),
    reason: z.string().trim().max(1000).nullish(),
  });

export const leaveRejectSchema = z.object({
  rejectionReason: z.string({ error: 'Lý do từ chối là bắt buộc.' }).trim().min(1, 'Lý do từ chối là bắt buộc.').max(1000),
});

export const leaveBatchApproveSchema = z.object({
  ids: z
    .array(z.string().trim().min(1, 'ID đơn nghỉ không hợp lệ.'))
    .min(1, 'Vui lòng chọn ít nhất một đơn nghỉ.')
    .max(100, 'Chỉ có thể duyệt tối đa 100 đơn mỗi lần.'),
});

export const leaveResetExportSchema = z.object({
  ids: z
    .array(z.string().trim().min(1, 'ID đơn nghỉ không hợp lệ.'))
    .min(1, 'Vui lòng chọn ít nhất một đơn nghỉ.')
    .max(200, 'Chỉ có thể đặt lại tối đa 200 đơn mỗi lần.'),
});

export const leaveExportStatusSchema = z.enum(['all', 'unexported', 'exported']);

export const leaveListQuerySchema = paginationSchema.extend({
  status: leaveStatusSchema.optional(),
  leaveType: leaveTypeSchema.optional(),
  employeeId: z.string().trim().min(1).max(64).optional(),
  department: z.string().trim().max(100).optional(),
  position: z.string().trim().max(150).optional(),
  from: isoDateSchema.optional(),
  to: isoDateSchema.optional(),
  exportStatus: leaveExportStatusSchema.optional(),
});

export const leaveExportQuerySchema = z.object({
  leaveType: leaveTypeSchema.optional(),
  employeeId: z.string().trim().min(1).max(64).optional(),
  department: z.string().trim().max(100).optional(),
  position: z.string().trim().max(150).optional(),
  from: isoDateSchema.optional(),
  to: isoDateSchema.optional(),
  onlyUnexported: z.enum(['true', 'false']).optional(),
  markExported: z.enum(['true', 'false']).optional(),
});
