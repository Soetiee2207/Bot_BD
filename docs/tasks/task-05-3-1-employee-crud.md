# TASK 05.3.1 – EMPLOYEE MANAGEMENT: LIST & CRUD

## 1. Mục Tiêu

Triển khai module quản lý nhân viên trên Admin Dashboard, kết nối trực tiếp với Backend API hiện có, bao gồm: danh sách nhân viên, tìm kiếm, lọc trạng thái, phân trang, thêm nhân viên, chỉnh sửa thông tin và xem chi tiết cơ bản.

---

## 2. API Backend Đã Sử Dụng

Đối chiếu từ [`src/routes/employee.routes.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/routes/employee.routes.ts), [`src/controllers/employee.controller.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/controllers/employee.controller.ts) và [`src/validators/employee.validators.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/validators/employee.validators.ts):

| Endpoint | Method | Mục đích | Ghi chú Contract |
| :--- | :--- | :--- | :--- |
| `/api/employees` | `GET` | Danh sách & tìm kiếm nhân viên | Query: `search`, `isActive` (`true`/`false`), `page`, `limit`. Trả về `{ data, meta: { total, page, limit } }` |
| `/api/employees/:id` | `GET` | Chi tiết nhân viên | Trả về `{ data: Employee }`, hoặc `404 EMPLOYEE_NOT_FOUND` |
| `/api/employees` | `POST` | Thêm nhân viên mới | Yêu cầu Session Cookie + `X-CSRF-Token`. Trả về `201 Created`, hoặc `409` nếu trùng `employeeCode` / `zaloUserId` |
| `/api/employees/:id` | `PATCH` | Cập nhật thông tin nhân viên | Yêu cầu Session Cookie + `X-CSRF-Token`. Cho phép sửa `employeeCode`, `fullName`, `phone`, `zaloUserId`, `isActive` |

---

## 3. Các Thành Phần & Trang Đã Tạo / Cập Nhật

| Thành phần | Đường dẫn | Vai trò |
| :--- | :--- | :--- |
| UI Dialog | [`frontend/src/components/ui/dialog.tsx`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/src/components/ui/dialog.tsx) | Component Dialog chuẩn shadcn/ui |
| UI Select | [`frontend/src/components/ui/select.tsx`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/src/components/ui/select.tsx) | Component Select chuẩn shadcn/ui (`@radix-ui/react-select`) |
| Employee Types | [`frontend/src/types/employee.types.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/src/types/employee.types.ts) | Định nghĩa `Employee`, `EmployeeListParams`, `CreateEmployeePayload`, `UpdateEmployeePayload` |
| Employee Service | [`frontend/src/services/employee.service.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/src/services/employee.service.ts) | Giao tiếp API `list`, `getById`, `create`, `update` |
| API Error Details | [`frontend/src/services/api.client.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/src/services/api.client.ts) | Bóc tách `details[0].message` khi Backend trả về `400 VALIDATION_ERROR` |
| Form Dialog | [`frontend/src/components/employees/employee-form-dialog.tsx`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/src/components/employees/employee-form-dialog.tsx) | Dialog Thêm / Sửa nhân viên, validate khớp schema Backend, hiển thị lỗi trùng mã & loading state |
| Detail Dialog | [`frontend/src/components/employees/employee-detail-dialog.tsx`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/src/components/employees/employee-detail-dialog.tsx) | Dialog xem chi tiết cơ bản nhân viên qua `GET /api/employees/:id` |
| Employees Page | [`frontend/src/pages/EmployeesPage.tsx`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/src/pages/EmployeesPage.tsx) | Bảng danh sách, tìm kiếm debounce 300ms, lọc trạng thái, phân trang, trạng thái Loading/Empty/Error |

---

## 4. Các Trường Dữ Liệu Được Hỗ Trợ

- `id`: ID nội bộ (chỉ đọc, không cho phép chỉnh sửa).
- `employeeCode`: Mã nhân viên (bắt buộc, 1–32 ký tự, regex `/^[A-Za-z0-9._-]+$/`).
- `fullName`: Họ và tên (bắt buộc, 1–150 ký tự).
- `phone`: Số điện thoại (tùy chọn/nullable, regex `/^\+?[0-9][0-9 .-]{6,18}[0-9]$/`).
- `zaloUserId`: Zalo User ID (tùy chọn/nullable, 1–128 ký tự; không tự sinh hoặc tự liên kết).
- `isActive`: Trạng thái hoạt động (`true` / `false`).
- `createdAt`, `updatedAt`: Thời điểm tạo và cập nhật (chỉ đọc trong chi tiết nhân viên).

Không gửi trường `leaveBalance`, không tự đặt hạn mức phép mặc định và không hiển thị/chỉnh sửa quỹ phép hay lịch sử giao dịch trong phạm vi Task 05.3.1.

---

## 5. Những Chức Năng Chưa Được Backend Hỗ Trợ

- **Xóa cứng nhân viên (`DELETE /api/employees/:id`)**: Backend cố ý không cung cấp endpoint xóa nhân viên để bảo toàn tính toàn vẹn của sổ cái phép (`leave_transactions` / `leave_requests`). Thay vào đó, việc ngừng sử dụng tài khoản nhân viên được thực hiện thông qua cập nhật `isActive = false` (`PATCH /api/employees/:id`).

---

## 6. Kết Quả Kiểm Chứng

### 6.1. Kiểm thử API tích hợp thực tế (8/8 kịch bản)
1. **Truy cập khi chưa đăng nhập** (`GET /api/employees`): `401 UNAUTHORIZED`.
2. **Thêm nhân viên hợp lệ** (`POST /api/employees` kèm CSRF token): `201 Created`.
3. **Thêm nhân viên trùng mã** (`POST /api/employees` với mã đã tồn tại): `409 EMPLOYEE_CODE_EXISTS`.
4. **Tải danh sách nhân viên** (`GET /api/employees?page=1&limit=20`): `200 OK`, trả về `data` và `meta`.
5. **Tìm kiếm và lọc trạng thái** (`GET /api/employees?search=NV001&isActive=true`): `200 OK`, lọc đúng 1 kết quả.
6. **Chỉnh sửa thông tin** (`PATCH /api/employees/:id` kèm CSRF token): `200 OK`, cập nhật `fullName` và `isActive = false`.
7. **Nhân viên không tồn tại** (`GET /api/employees/non-existent-id`): `404 EMPLOYEE_NOT_FOUND`.
8. **Backend mất kết nối**: Bắt lỗi mạng và hiển thị `ErrorState` kèm nút *Thử lại*.

### 6.2. Lệnh kiểm tra tự động
- `npm run typecheck:frontend`: **PASS (0 lỗi)**
- `npm run build:frontend`: **PASS (0 lỗi)**
- `npm run typecheck`: **PASS (0 lỗi)**
- `npm run build`: **PASS (0 lỗi)**
- `npm test`: **PASS (6 test files, 40/40 tests passed)**
- `git diff --check`: **PASS (0 lỗi)**

---

## 7. Vấn Đề Còn Tồn Tại

- Chưa triển khai giao diện quản lý quỹ phép năm, giao dịch điều chỉnh phép (`CARRY_OVER` / `ADJUSTMENT`) và lịch sử nghỉ phép của nhân viên (thuộc phạm vi các task tiếp theo).
- Không phát sinh thay đổi ở Backend, Database hoặc Core Domain. Chưa commit và chưa push Git.
