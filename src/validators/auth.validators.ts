import { z } from 'zod';
import { MAX_PASSWORD_LENGTH, MIN_ADMIN_PASSWORD_LENGTH } from '../security/password.js';

export const loginSchema = z.object({
  username: z.string({ error: 'Tên đăng nhập là bắt buộc.' }).trim().min(1).max(64),
  password: z.string({ error: 'Mật khẩu là bắt buộc.' }).min(1).max(MAX_PASSWORD_LENGTH),
});

export const changePasswordSchema = z
  .object({
    currentPassword: z
      .string({ error: 'Mật khẩu hiện tại là bắt buộc.' })
      .min(1, 'Mật khẩu hiện tại là bắt buộc.')
      .max(MAX_PASSWORD_LENGTH, `Mật khẩu không được vượt quá ${MAX_PASSWORD_LENGTH} ký tự.`),
    newPassword: z
      .string({ error: 'Mật khẩu mới là bắt buộc.' })
      .min(
        MIN_ADMIN_PASSWORD_LENGTH,
        `Mật khẩu mới phải có ít nhất ${MIN_ADMIN_PASSWORD_LENGTH} ký tự.`,
      )
      .max(MAX_PASSWORD_LENGTH, `Mật khẩu mới không được vượt quá ${MAX_PASSWORD_LENGTH} ký tự.`)
      .refine((v) => v.trim().length > 0, 'Mật khẩu mới không được chỉ chứa khoảng trắng.')
      .refine(
        (v) => /[A-Z]/.test(v) && /[a-z]/.test(v) && /\d/.test(v),
        'Mật khẩu mới phải bao gồm chữ hoa, chữ thường và chữ số.',
      ),
    confirmNewPassword: z
      .string({ error: 'Xác nhận mật khẩu mới là bắt buộc.' })
      .min(1, 'Vui lòng xác nhận mật khẩu mới.')
      .max(MAX_PASSWORD_LENGTH, `Mật khẩu không được vượt quá ${MAX_PASSWORD_LENGTH} ký tự.`),
  })
  .refine((data) => data.newPassword === data.confirmNewPassword, {
    message: 'Xác nhận mật khẩu mới không khớp.',
    path: ['confirmNewPassword'],
  });
