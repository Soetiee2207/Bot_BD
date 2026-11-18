import { z } from 'zod';
import { MAX_PASSWORD_LENGTH } from '../security/password.js';

export const loginSchema = z.object({
  username: z.string({ error: 'Tên đăng nhập là bắt buộc.' }).trim().min(1).max(64),
  password: z.string({ error: 'Mật khẩu là bắt buộc.' }).min(1).max(MAX_PASSWORD_LENGTH),
});
