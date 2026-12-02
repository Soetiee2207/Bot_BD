import { z } from 'zod';
import {
  BOT_TEMPLATE_KEYS,
  isValidBotTemplateKey,
  type BotTemplateKey,
} from '../integrations/zalo/zalo.templates.js';

const botModeSchema = z.enum(['disabled', 'polling', 'webhook']);
const botScopeSchema = z.enum(['LEAVE', 'WORK_REPORT', 'BOTH']);

export const zaloBotCreateSchema = z
  .object({
    code: z
      .string({ error: 'Mã bot là bắt buộc.' })
      .trim()
      .min(2, 'Mã bot phải từ 2–50 ký tự.')
      .max(50, 'Mã bot phải từ 2–50 ký tự.')
      .regex(/^[a-z0-9-]+$/i, 'Mã bot chỉ gồm chữ không dấu, số và dấu gạch ngang (-).')
      .transform((v) => v.toLowerCase()),
    name: z
      .string({ error: 'Tên bot là bắt buộc.' })
      .trim()
      .min(1, 'Tên bot là bắt buộc.')
      .max(150, 'Tên bot tối đa 150 ký tự.'),
    department: z
      .string({ error: 'Phòng ban là bắt buộc.' })
      .trim()
      .min(1, 'Phòng ban là bắt buộc.')
      .max(100, 'Phòng ban tối đa 100 ký tự.'),
    botName: z.string().trim().max(100, 'Tên @BotName tối đa 100 ký tự.').nullish(),
    mode: botModeSchema.optional().default('polling'),
    botScope: botScopeSchema.optional().default('BOTH'),
    isActive: z.boolean().optional().default(true),
    botToken: z
      .string({ error: 'Bot Token là bắt buộc.' })
      .trim()
      .min(10, 'Bot Token không hợp lệ (tối thiểu 10 ký tự).')
      .max(500, 'Bot Token quá dài.'),
    webhookSecret: z.string().trim().max(256).nullish(),
    autoRegisterGroups: z.boolean().optional().default(true),
    restrictToDepartment: z.boolean().optional().default(false),
    senderTitle: z.string().trim().max(150).optional(),
    footerText: z.string().trim().max(300).optional(),
  })
  .superRefine((v, ctx) => {
    const secret = v.webhookSecret?.trim() ?? '';
    if (secret.length > 0 && secret.length < 8) {
      ctx.addIssue({
        code: 'custom',
        path: ['webhookSecret'],
        message: 'Webhook secret phải có từ 8–256 ký tự.',
      });
    }
    if (v.mode === 'webhook' && secret.length < 8) {
      ctx.addIssue({
        code: 'custom',
        path: ['webhookSecret'],
        message: 'Webhook secret (8–256 ký tự) là bắt buộc khi chọn mode webhook.',
      });
    }
  });

export const zaloBotUpdateSchema = z
  .object({
    code: z
      .string()
      .trim()
      .min(2, 'Mã bot phải từ 2–50 ký tự.')
      .max(50, 'Mã bot phải từ 2–50 ký tự.')
      .regex(/^[a-z0-9-]+$/i, 'Mã bot chỉ gồm chữ không dấu, số và dấu gạch ngang (-).')
      .transform((v) => v.toLowerCase())
      .optional(),
    name: z.string().trim().min(1, 'Tên bot không được rỗng.').max(150).optional(),
    department: z.string().trim().min(1, 'Phòng ban không được rỗng.').max(100).optional(),
    botName: z.string().trim().max(100).nullable().optional(),
    mode: botModeSchema.optional(),
    botScope: botScopeSchema.optional(),
    isActive: z.boolean().optional(),
    botToken: z
      .string()
      .trim()
      .refine((v) => v.length === 0 || v.length >= 10, 'Bot Token mới phải có ít nhất 10 ký tự.')
      .refine((v) => v.length <= 500, 'Bot Token quá dài.')
      .optional(),
    webhookSecret: z
      .string()
      .trim()
      .refine(
        (v) => v.length === 0 || (v.length >= 8 && v.length <= 256),
        'Webhook secret phải có từ 8–256 ký tự.',
      )
      .nullable()
      .optional(),
    autoRegisterGroups: z.boolean().optional(),
    restrictToDepartment: z.boolean().optional(),
    senderTitle: z.string().trim().min(1, 'Danh xưng không được rỗng.').max(150).optional(),
    footerText: z.string().trim().min(1, 'Chữ ký không được rỗng.').max(300).optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, {
    message: 'Cần ít nhất một trường để cập nhật.',
  });

export const botTemplateKeySchema = z
  .string({ error: 'Template key là bắt buộc.' })
  .trim()
  .refine((v): v is BotTemplateKey => isValidBotTemplateKey(v), {
    message: `Template key không hợp lệ. Giá trị hợp lệ: ${BOT_TEMPLATE_KEYS.join(', ')}`,
  });

export const botTemplateUpdateSchema = z.object({
  content: z
    .string({ error: 'Nội dung mẫu tin nhắn là bắt buộc.' })
    .trim()
    .min(1, 'Nội dung mẫu tin nhắn không được rỗng.')
    .max(2000, 'Nội dung mẫu tin nhắn tối đa 2000 ký tự.'),
});

export const botTemplateResetSchema = z.object({
  templateKey: botTemplateKeySchema.optional(),
});

export const botTemplatePreviewSchema = z.object({
  templateKey: botTemplateKeySchema,
  content: z.string().max(2000, 'Nội dung xem trước tối đa 2000 ký tự.').optional(),
});

export const botTemplateImportSchema = z.object({
  templates: z
    .record(
      z.string(),
      z
        .string()
        .trim()
        .min(1, 'Nội dung mẫu tin nhắn không được rỗng.')
        .max(2000, 'Nội dung mẫu tin nhắn tối đa 2000 ký tự.'),
    )
    .superRefine((obj, ctx) => {
      const keys = Object.keys(obj);
      if (keys.length === 0) {
        ctx.addIssue({
          code: 'custom',
          message: 'Tệp import phải chứa ít nhất 1 mẫu tin nhắn.',
        });
        return;
      }
      for (const k of keys) {
        if (!isValidBotTemplateKey(k)) {
          ctx.addIssue({
            code: 'custom',
            path: [k],
            message: `Template key "${k}" không hợp lệ.`,
          });
        }
      }
    }),
});
