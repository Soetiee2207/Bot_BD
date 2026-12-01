import { z } from 'zod';

export const zaloGroupCreateSchema = z.object({
  zaloGroupId: z
    .string({ error: 'Zalo Group ID là bắt buộc.' })
    .trim()
    .min(1, 'Zalo Group ID là bắt buộc.')
    .max(128, 'Zalo Group ID tối đa 128 ký tự.'),
  name: z
    .string({ error: 'Tên nhóm là bắt buộc.' })
    .trim()
    .min(1, 'Tên nhóm là bắt buộc.')
    .max(200, 'Tên nhóm tối đa 200 ký tự.'),
  botId: z.string().trim().min(1).max(64).nullish(),
  groupType: z.enum(['LEAVE', 'WORK_REPORT', 'BOTH']).optional().default('LEAVE'),
  isActive: z.boolean().optional().default(true),
});

export const zaloGroupUpdateSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, 'Tên nhóm không được rỗng.')
      .max(200, 'Tên nhóm tối đa 200 ký tự.')
      .optional(),
    botId: z.string().trim().min(1).max(64).nullable().optional(),
    groupType: z.enum(['LEAVE', 'WORK_REPORT', 'BOTH']).optional(),
    isActive: z.boolean().optional(),
  })
  .refine(
    (v) =>
      v.name !== undefined ||
      v.isActive !== undefined ||
      v.botId !== undefined ||
      v.groupType !== undefined,
    {
      message: 'Cần ít nhất một trường (name, botId, groupType hoặc isActive) để cập nhật.',
    },
  );

export const zaloGroupListQuerySchema = z.object({
  search: z.string().trim().max(100).optional(),
  botId: z.string().trim().min(1).max(64).optional(),
  isActive: z
    .enum(['true', 'false', '1', '0'])
    .transform((v) => v === 'true' || v === '1')
    .optional(),
});
