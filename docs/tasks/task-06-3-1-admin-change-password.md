# TASK 06.3.1 – ADMIN CHANGE PASSWORD

## 1. Mục Tiêu & Kết Quả Khảo Sát

Triển khai chức năng cho phép Admin tự đổi mật khẩu ngay trên Admin Dashboard Bot_HRMB mà không làm gián đoạn hoặc thay đổi dữ liệu nghiệp vụ.

### Kết quả khảo sát trước khi triển khai
- **Bảng `admin_users` ([`001_initial_schema.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/database/migrations/001_initial_schema.ts#L62-L76)):** Lưu duy nhất 1 tài khoản quản trị HCNS với `password_hash` bắt buộc theo chuẩn `$argon2id$%` (`CHECK (password_hash LIKE '$argon2id$%')`).
- **Bảo mật mật khẩu ([`src/security/password.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/security/password.ts)):** Sử dụng `@node-rs/argon2` (Argon2id, `m=19 MiB, t=2, p=1`), `MIN_ADMIN_PASSWORD_LENGTH = 12`, `MAX_PASSWORD_LENGTH = 256`.
- **Quản lý Session & CSRF ([`src/repositories/auth.repository.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/repositories/auth.repository.ts#L92-L124), [`src/security/http-auth.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/security/http-auth.ts)):** Session token lưu dạng `sha256Hex` trong bảng `sessions`, kèm `csrf_token`. Hook `createRequireAdminHook` tự động xác thực `hrmb_session` cookie và kiểm tra header `X-CSRF-Token` trên mọi request mutating (`POST`/`PUT`/`PATCH`/`DELETE`). `SessionRepository.deleteForAdmin(adminId)` đã có sẵn để vô hiệu hóa toàn bộ session của Admin.
- **Bootstrap CLI ([`src/scripts/admin-init.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/scripts/admin-init.ts)):** Dùng để khởi tạo tài khoản lần đầu hoặc reset qua terminal (`--reset-password`), không phục vụ qua HTTP.

---

## 2. Triển Khai Backend

1. **Validation ([`src/validators/auth.validators.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/validators/auth.validators.ts)):**
   - Bổ sung `changePasswordSchema`: bắt buộc `currentPassword`, `newPassword`, `confirmNewPassword`.
   - `newPassword` tối thiểu `12` ký tự, tối đa `256` ký tự, không chỉ chứa khoảng trắng, phải bao gồm chữ hoa (`A-Z`), chữ thường (`a-z`) và chữ số (`0-9`).
   - Kiểm tra `newPassword === confirmNewPassword`.
2. **Audit Action ([`src/services/audit.service.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/services/audit.service.ts#L21)):**
   - Thêm `ADMIN_PASSWORD_CHANGED`. Không ghi bất kỳ thông tin mật khẩu hay hash vào bảng `audit_logs` hoặc log hệ thống.
3. **Service ([`src/services/auth.service.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/services/auth.service.ts)):**
   - Phương thức `AuthService.changePassword(adminId, rawInput, ctx)`:
     - Xác minh `currentPassword` bằng Argon2id (`verifyPassword`). Nếu sai, trả lỗi `400` (`INVALID_CURRENT_PASSWORD`) để phân biệt với lỗi hết hạn phiên `401`.
     - Chặn mật khẩu mới trùng mật khẩu hiện tại bằng `safeEqualStrings` (`400 SAME_PASSWORD`).
     - Hash mật khẩu mới bằng Argon2id (`hashPassword`).
     - Trong giao dịch `inImmediateTransaction`: cập nhật `password_hash`, gọi `this.sessions.deleteForAdmin(admin.id)` để hủy toàn bộ session hiện hành (kể cả các tab/trình duyệt khác), và ghi audit log `ADMIN_PASSWORD_CHANGED`.
4. **Controller & Route ([`src/controllers/auth.controller.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/controllers/auth.controller.ts), [`src/routes/auth.routes.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/routes/auth.routes.ts)):**
   - Đăng ký `POST /api/auth/change-password` với `preHandler: [requireAdmin]` (bắt buộc Session + CSRF token) và `rateLimit`.
   - Gọi `clearAuthCookies(reply, config)` và trả về `{ data: { changed: true, requiresRelogin: true } }`.

---

## 3. Triển Khai Frontend

1. **Types & Service ([`frontend/src/types/auth.types.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/src/types/auth.types.ts), [`frontend/src/services/auth.service.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/src/services/auth.service.ts)):**
   - Thêm `ChangePasswordRequest`, `ChangePasswordResult` và `authService.changePassword(payload)`.
2. **AuthContext ([`frontend/src/contexts/AuthContext.tsx`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/src/contexts/AuthContext.tsx)):**
   - Bổ sung `changePassword`: sau khi đổi thành công và Backend trả `requiresRelogin: true`, tự động xóa trạng thái đăng nhập cục bộ (`clearAuthState()`).
3. **UI Dialog & Header Menu ([`frontend/src/components/auth/change-password-dialog.tsx`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/src/components/auth/change-password-dialog.tsx), [`frontend/src/layouts/Header.tsx`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/src/layouts/Header.tsx)):**
   - Bổ sung mục **"Đổi mật khẩu"** trong menu tài khoản Admin ở góc trên bên phải.
   - Form gồm 3 trường (`Mật khẩu hiện tại`, `Mật khẩu mới`, `Xác nhận mật khẩu mới`) đều có nút hiện/ẩn (`Eye`/`EyeOff`), kiểm tra khớp mật khẩu mới, trạng thái loading khi gửi, hiển thị thông báo lỗi trực tiếp từ Backend và điều hướng về `/login` sau khi đổi thành công.

---

## 4. Kiểm Thử

File kiểm thử mới: [`tests/admin-change-password.test.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/tests/admin-change-password.test.ts), bao phủ đầy đủ các kịch bản:
- Từ chối request chưa đăng nhập (`401 UNAUTHORIZED`).
- Từ chối request thiếu hoặc sai `X-CSRF-Token` (`403 CSRF_INVALID`).
- Validate độ dài (`< 12` ký tự), độ mạnh mật khẩu mới, xác nhận mật khẩu không khớp, sai mật khẩu hiện tại (`400 INVALID_CURRENT_PASSWORD`) và trùng mật khẩu cũ (`400 SAME_PASSWORD`).
- Đổi mật khẩu thành công, lưu hash chuẩn `$argon2id$`, hủy toàn bộ các session đang hoạt động (kể cả session ở phiên khác), mật khẩu cũ không còn đăng nhập được, mật khẩu mới đăng nhập thành công, dữ liệu nhân viên không bị thay đổi và audit log không rò rỉ mật khẩu.

---

## 5. Giới Hạn Hiện Tại

- Nếu đang chạy hệ thống qua Docker Compose (`task-06-2`), cần rebuild lại Docker image (`docker compose up -d --build`) để container cập nhật mã nguồn Backend và Frontend mới nhất.
