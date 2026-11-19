# TASK 05.2 – ADMIN AUTHENTICATION

## 1. Mục Tiêu

Triển khai chức năng xác thực tài khoản quản trị HCNS trên Dashboard Frontend, sử dụng hoàn toàn cơ chế Session Cookie (`hrmb_session`) và CSRF Protection (`hrmb_csrf` / `X-CSRF-Token`) đã có ở Backend Fastify.

---

## 2. Các API Backend Đã Sử Dụng

Đối chiếu trực tiếp từ [`src/routes/auth.routes.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/routes/auth.routes.ts), [`src/controllers/auth.controller.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/controllers/auth.controller.ts) và [`src/security/http-auth.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/security/http-auth.ts):

| Endpoint | Method | Xác thực & CSRF | Request / Response |
| :--- | :--- | :--- | :--- |
| `/api/auth/login` | `POST` | Public (Rate limit theo IP) | Body `{ username, password }` → Trả về `{ data: { user, csrfToken, expiresAt } }` và set 2 cookies `hrmb_session` (`httpOnly`), `hrmb_csrf` (`httpOnly: false`) |
| `/api/auth/me` | `GET` | `requireAdmin` (`hrmb_session` cookie) | Trả về `{ data: { user, csrfToken, expiresAt } }`, hoặc `401` (`UNAUTHORIZED` / `SESSION_EXPIRED`) |
| `/api/auth/logout` | `POST` | `requireAdmin` + `X-CSRF-Token` | Xóa session trong DB, clear cookies `hrmb_session` & `hrmb_csrf`, trả về `{ data: { loggedOut: true } }`, hoặc `403` (`CSRF_INVALID`) nếu thiếu/sai CSRF token |

---

## 3. Quản Lý Authentication State, Session & CSRF

### 3.1. Session & CSRF Client ([`frontend/src/services/api.client.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/src/services/api.client.ts))
- Axios instance dùng chung `withCredentials: true` để trình duyệt tự động gửi và nhận `httpOnly` cookie `hrmb_session`.
- **Không lưu password, session token hay CSRF token trong `localStorage` hoặc `sessionStorage`.**
- Request interceptor tự động gắn header `X-CSRF-Token` cho mọi phương thức thay đổi dữ liệu (`POST`, `PUT`, `PATCH`, `DELETE`), ưu tiên đọc từ cookie `hrmb_csrf` và fallback về biến in-memory nhận từ `/auth/login` hoặc `/auth/me`.
- Response interceptor chuẩn hóa lỗi qua `normalizeApiError(error)` và kích hoạt `unauthorizedHandler` nếu một request bảo vệ (ngoài `/auth/login`, `/auth/me`) trả về `401`, giúp tự động dọn state và điều hướng về `/login` khi session hết hạn giữa phiên.

### 3.2. Auth Context & Hook ([`AuthContext.tsx`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/src/contexts/AuthContext.tsx), [`use-auth.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/src/hooks/use-auth.ts))
- Khi ứng dụng khởi tạo hoặc tải lại trang (`F5`), `AuthProvider` gọi `GET /api/auth/me` để xác thực lại session trực tiếp với Backend:
  - `200 OK`: Cập nhật `user`, `csrfToken` in-memory, `status = 'authenticated'`.
  - `401 Unauthorized`: Đặt `user = null`, `status = 'unauthenticated'`.
  - Lỗi mạng / Backend không phản hồi: Ghi nhận `sessionError` để hiển thị trạng thái lỗi kèm nút *Thử lại*.
- Hàm `logout()` gọi `POST /api/auth/logout` (có gắn `X-CSRF-Token`). Nếu gặp `403 CSRF_INVALID` hoặc lỗi mạng, hệ thống báo lỗi rõ ràng qua Toast và không xóa giả trạng thái; nếu `401` (session đã hết hạn sẵn trên server), xóa state cục bộ và chuyển về `/login`.

### 3.3. Bảo Vệ Routes ([`protected-route.tsx`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/src/components/auth/protected-route.tsx), [`routes/index.tsx`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/src/routes/index.tsx))
- **`ProtectedRoute`**: Bao bọc toàn bộ các trang Dashboard (`/`, `/employees`, `/leave-requests`, `/today-leaves`, `/reports`). Hiển thị `LoadingState` khi đang kiểm tra `/api/auth/me`, hiển thị `ErrorState` nếu Backend mất kết nối khi kiểm tra session, và chuyển hướng về `/login` (kèm `state.from`) nếu chưa đăng nhập.
- **`PublicOnlyRoute`**: Bao bọc route `/login`. Nếu đã đăng nhập hợp lệ (`status === 'authenticated'`), tự động chuyển hướng về trang trước đó hoặc `/`.

---

## 4. Các Thành Phần Đã Tạo / Chỉnh Sửa

| Thành phần | Đường dẫn | Mô tả |
| :--- | :--- | :--- |
| UI Input | [`frontend/src/components/ui/input.tsx`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/src/components/ui/input.tsx) | Component `Input` chuẩn shadcn/ui |
| Auth Types | [`frontend/src/types/auth.types.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/src/types/auth.types.ts) | Kiểu `AdminUser`, `LoginRequest`, `AuthSessionData`, `AuthStatus` |
| API Client | [`frontend/src/services/api.client.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/src/services/api.client.ts) | Gắn `X-CSRF-Token`, chuẩn hóa lỗi, xử lý `401` tập trung |
| Auth Service | [`frontend/src/services/auth.service.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/src/services/auth.service.ts) | Gọi `login`, `logout`, `me` |
| Auth Context | [`frontend/src/contexts/AuthContext.tsx`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/src/contexts/AuthContext.tsx) | Quản lý trạng thái xác thực, đồng bộ với `/api/auth/me` |
| Auth Hook | [`frontend/src/hooks/use-auth.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/src/hooks/use-auth.ts) | Hook truy cập `AuthContext` |
| Route Guard | [`frontend/src/components/auth/protected-route.tsx`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/src/components/auth/protected-route.tsx) | `ProtectedRoute` và `PublicOnlyRoute` |
| Login Page | [`frontend/src/pages/login.tsx`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/src/pages/login.tsx) | Form đăng nhập tối giản bằng shadcn/ui |
| Header & Layout | [`Header.tsx`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/src/layouts/Header.tsx), [`MainLayout.tsx`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/src/layouts/MainLayout.tsx), [`App.tsx`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/src/App.tsx) | Hiển thị tên quản trị viên thật từ `/api/auth/me`, kết nối nút Đăng xuất, đưa `Toaster` ra root |
| Router | [`frontend/src/routes/index.tsx`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/src/routes/index.tsx) | Tách route công khai `/login` và route bảo vệ Dashboard |

---

## 5. Kết Quả Kiểm Chứng

### 5.1. Kiểm chứng luồng xác thực với Backend Fastify thực tế
Đã chạy kịch bản kiểm thử HTTP trực tiếp với `buildApp()` và `createTestContext()`:
1. **Truy cập Dashboard khi chưa đăng nhập** (`GET /api/auth/me` không cookie) → `401 UNAUTHORIZED`, Frontend chuyển về `/login`.
2. **Đăng nhập sai thông tin** (`POST /api/auth/login`) → `401 INVALID_CREDENTIALS`, hiển thị lỗi trên form.
3. **Đăng nhập thành công** (`POST /api/auth/login`) → `200 OK`, set 2 cookies `hrmb_session` và `hrmb_csrf`.
4. **Tải lại trang khi đã đăng nhập** (`GET /api/auth/me` kèm cookie) → `200 OK`, khôi phục `user` + `csrfToken`.
5. **CSRF token không hợp lệ** (`POST /api/auth/logout` với `X-CSRF-Token` sai) → `403 CSRF_INVALID`.
6. **Đăng xuất thành công** (`POST /api/auth/logout` với `X-CSRF-Token` hợp lệ) → `200 OK`, xóa session và cookie.
7. **Truy cập lại Dashboard sau khi đăng xuất** (`GET /api/auth/me`) → `401 UNAUTHORIZED`, chuyển về `/login`.
8. **Session hết hạn** (`expires_at` quá hạn trong DB) → `401 SESSION_EXPIRED`.
9. **Backend không kết nối được** → Bắt lỗi mạng và hiển thị thông báo `"Không thể kết nối tới máy chủ Backend."`.

### 5.2. Lệnh kiểm tra tự động
- `npm run typecheck:frontend`: **PASS (0 lỗi)**
- `npm run build:frontend`: **PASS (0 lỗi)**
- `npm run typecheck`: **PASS (0 lỗi)**
- `npm run build`: **PASS (0 lỗi)**
- `npm test`: **PASS (6 test files, 40/40 tests passed)**
- `git diff --check`: **PASS (0 lỗi)**

---

## 6. Vấn Đề Còn Tồn Tại

- Backend không cần sửa đổi; toàn bộ hợp đồng API hiện có đáp ứng đầy đủ nhu cầu xác thực Single Admin HCNS.
- Các trang nghiệp vụ (Tổng quan, Nhân viên, Nghỉ phép, Tình hình hôm nay, Báo cáo) vẫn đang ở trạng thái Empty State chờ triển khai kết nối dữ liệu ở các task tiếp theo (TASK 05.3+).
