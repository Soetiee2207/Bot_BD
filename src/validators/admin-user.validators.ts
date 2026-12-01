import { z } from 'zod';
import { ADMIN_ROLES } from '../domain/entities.js';
import { MAX_PASSWORD_LENGTH, MIN_ADMIN_PASSWORD_LENGTH } from '../security/password.js';

export const strongPasswordSchema = z
  .string({ error: 'Mật khẩu là bắt buộc.' })
  .min(
    MIN_ADMIN_PASSWORD_LENGTH,
    `Mật khẩu phải có ít nhất ${MIN_ADMIN_PASSWORD_LENGTH} ký tự.`,
  )
  .max(MAX_PASSWORD_LENGTH, `Mật khẩu không được vượt quá ${MAX_PASSWORD_LENGTH} ký tự.`)
  .refine((v) => v.trim().length > 0, 'Mật khẩu không được chỉ chứa khoảng trắng.')
  .refine(
    (v) => /[A-Z]/.test(v) && /[a-z]/.test(v) && /\d/.test(v),
    'Mật khẩu phải bao gồm chữ hoa, chữ thường và chữ số.',
  );

export const adminUserCreateSchema = z
  .object({
    username: z
      .string({ error: 'Tên đăng nhập là bắt buộc.' })
      .trim()
      .min(3, 'Tên đăng nhập phải có từ 3–64 ký tự.')
      .max(64, 'Tên đăng nhập phải có từ 3–64 ký tự.')
      .regex(/^[A-Za-z0-9._-]+$/, 'Tên đăng nhập chỉ được gồm chữ cái, số và các ký tự . _ -'),
    fullName: z
      .string({ error: 'Họ tên là bắt buộc.' })
      .trim()
      .min(1, 'Họ tên là bắt buộc.')
      .max(150, 'Họ tên tối đa 150 ký tự.'),
    password: strongPasswordSchema,
    role: z.enum(ADMIN_ROLES).default('DEPARTMENT_MANAGER'),
    department: z.string().trim().max(100, 'Phòng ban tối đa 100 ký tự.').nullish(),
    isActive: z.boolean().optional().default(true),
  })
  .superRefine((v, ctx) => {
    if (v.role === 'DEPARTMENT_MANAGER' && (!v.department || v.department.trim().length === 0)) {
      ctx.addIssue({
        code: 'custom',
        path: ['department'],
        message: 'Phòng ban là bắt buộc đối với tài khoản Trưởng phòng.',
      });
    }
  });

export const adminUserUpdateSchema = z
  .object({
    fullName: z
      .string()
      .trim()
      .min(1, 'Họ tên không được rỗng.')
      .max(150, 'Họ tên tối đa 150 ký tự.')
      .optional(),
    role: z.enum(ADMIN_ROLES).optional(),
    department: z.string().trim().max(100, 'Phòng ban tối đa 100 ký tự.').nullable().optional(),
    isActive: z.boolean().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, {
    message: 'Cần ít nhất một trường để cập nhật.',
  });

export const adminUserResetPasswordSchema = z.object({
  newPassword: strongPasswordSchema,
});
