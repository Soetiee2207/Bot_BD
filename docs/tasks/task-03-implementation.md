# TASK 03 – IMPLEMENTATION REPORT (BACKEND FOUNDATION & DATABASE)

**Dự án:** `Bot_HRMB`  
**Phạm vi Task 03:** Triển khai nền tảng Backend (Node.js + TypeScript), SQLite Database & Migrations, Domain Services, Validators, REST API quản trị nội bộ, cơ chế bảo mật phiên Argon2id + CSRF + Audit Log, và bộ Automated Tests.  
*(Chưa bao gồm Web Dashboard UI, Zalo API Connector và Google Sheets theo đúng phạm vi Task 03).*

---

## 1. Cấu Trúc Thư Mục Đã Triển Khai

```text
Bot_HRMB/
├── .env.example
├── .gitignore
├── README.md
├── package.json
├── tsconfig.json
├── tsconfig.build.json
├── vitest.config.ts
├── docs/
│   ├── README.md
│   ├── architecture/
│   │   └── database-schema.md
│   └── tasks/
│       ├── task-02-design.md
│       ├── task-03-implementation.md
│       ├── task-03-1-audit.md
│       └── task-03-2-documentation-cleanup.md
├── src/
│   ├── app.ts                          # Khởi tạo Fastify, cookie, rate-limit, error handler, routes
│   ├── server.ts                       # Entrypoint HTTP server & graceful shutdown
│   ├── container.ts                    # Dependency Injection container
│   ├── config/
│   │   └── env.ts                      # Đọc & validate biến môi trường bằng Zod
│   ├── shared/
│   │   ├── clock.ts                    # Clock abstraction hỗ trợ test tất định
│   │   ├── errors.ts                   # Phân cấp AppError -> HTTP status & mã lỗi chuẩn
│   │   ├── ids.ts                      # UUIDv4, CSPRNG token, SHA-256 helper
│   │   └── logger.ts                   # Pino logger kèm redaction cho cookie/password/token
│   ├── domain/
│   │   ├── calendar.ts                 # Tính ngày lịch, tuần ISO (Thứ Hai–Chủ Nhật), tách ngày theo năm
│   │   ├── leave.ts                    # Hằng số loại nghỉ, buổi nghỉ, 4 trạng thái hiển thị, quy đổi units (0.5 ngày)
│   │   └── entities.ts                 # Kiểu dữ liệu thực thể miền nghiệp vụ
│   ├── database/
│   │   ├── connection.ts               # Mở kết nối SQLite (WAL, foreign_keys=ON, busy_timeout) & IMMEDIATE transaction
│   │   └── migrations/
│   │       ├── 001_initial_schema.ts   # DDL 8 bảng + triggers + partial unique indexes + view tổng hợp
│   │       └── index.ts                # Trình chạy migration có version và kiểm tra SHA-256 checksum
│   ├── repositories/
│   │   ├── auth.repository.ts          # AdminUserRepository, SessionRepository, AuditLogRepository
│   │   ├── employee.repository.ts      # EmployeeRepository (CRUD, tìm kiếm, tra cứu mã NV / Zalo ID)
│   │   ├── leave-balance.repository.ts # LeaveBalanceRepository (cấu hình hạn mức & sổ cái giao dịch)
│   │   └── leave-request.repository.ts # LeaveRequestRepository (tạo đơn, kiểm tra trùng, đếm nghỉ tuần, chuyển trạng thái)
│   ├── validators/
│   │   ├── common.ts                   # Schema dùng chung (mã NV, ngày ISO, bội số 0.5 ngày, phân trang)
│   │   ├── auth.validators.ts          # Schema đăng nhập
│   │   ├── employee.validators.ts      # Schema tạo/sửa nhân viên, cấu hình quỹ phép, giao dịch thủ công
│   │   └── leave.validators.ts         # Schema tạo đơn nghỉ, duyệt/từ chối, lọc danh sách
│   ├── security/
│   │   ├── password.ts                 # Mã hóa & kiểm chứng Argon2id + chống lộ timing
│   │   └── http-auth.ts                # Session cookie (HttpOnly, SameSite=Strict, Secure) + CSRF preHandler
│   ├── services/
│   │   ├── audit.service.ts            # Ghi nhật ký kiểm toán (audit_logs)
│   │   ├── auth.service.ts             # Khởi tạo Admin, đăng nhập, xác thực phiên, kiểm tra CSRF, đăng xuất
│   │   ├── employee.service.ts         # Nghiệp vụ quản lý nhân sự
│   │   ├── leave-balance.service.ts    # Quản lý hạn mức theo năm & sổ cái biến động phép
│   │   ├── leave-request.service.ts    # Tiếp nhận đơn, chống trùng, tự động duyệt/từ chối nghỉ tuần
│   │   └── leave-approval.service.ts   # Duyệt / từ chối đơn nguyên tử kèm trừ phép năm
│   ├── controllers/
│   │   ├── presenters.ts               # Chuyển đổi đơn vị nội bộ sang DTO hiển thị (nhãn tiếng Việt, ngày)
│   │   ├── auth.controller.ts
│   │   ├── employee.controller.ts
│   │   └── leave-request.controller.ts
│   ├── routes/
│   │   ├── health.routes.ts
│   │   ├── auth.routes.ts
│   │   ├── employee.routes.ts
│   │   └── leave-request.routes.ts
│   └── scripts/
│       ├── migrate.ts                  # CLI: npm run db:migrate
│       └── admin-init.ts               # CLI: npm run admin:init
└── tests/
    ├── helpers.ts
    ├── database-and-migrations.test.ts
    ├── business-rules.test.ts
    └── api.integration.test.ts
```

---

## 2. Hiện Thực Hóa 10 Business Rules Đã Chốt

| # | Quy tắc nghiệp vụ | Nơi thực thi |
| :- | :--- | :--- |
| 1 | **Nghỉ tuần:** tối đa 1 buổi/người/tuần (Thứ Hai–Chủ Nhật), hợp lệ tự động `APPROVED`, vượt giới hạn tự động `REJECTED` | `isoWeekKey()` (`src/domain/calendar.ts`), `LeaveRequestService.autoDecideWeekly` trong `BEGIN IMMEDIATE`, và Partial Unique Index `uq_leave_requests_weekly_approved` |
| 2 | **Nghỉ phép năm (`ANNUAL`):** bắt buộc có lý do, hỗ trợ Sáng/Chiều (`0.5` ngày) và Cả ngày (`1.0` ngày), chờ HCNS duyệt | `leaveRequestCreateSchema`, `CHECK` constraint bảng `leave_requests`, `durationUnits()` |
| 3 | **Nghỉ không lương (`UNPAID`):** bắt buộc có lý do, chờ HCNS duyệt, thống kê số ngày đã dùng | `leaveRequestCreateSchema`, `v_leave_balance_summary.used_unpaid_units` |
| 4 | **Nghỉ bù (`COMPENSATORY`):** bắt buộc có lý do, HCNS duyệt trực tiếp không cần dữ liệu OT trong MVP | `leaveRequestCreateSchema`, `LeaveApprovalService.approve`, `v_leave_balance_summary.used_compensatory_units` |
| 5 | **Đơn nhiều ngày liên tiếp:** buổi nghỉ chọn áp dụng cho toàn bộ khoảng ngày (`day_count * (FULL_DAY ? 1.0 : 0.5)`) | `durationUnits()`, `durationUnitsByYear()`, `CHECK` constraint trong `leave_requests` |
| 6 | **Đơn gửi cho ngày trong quá khứ:** được phép tạo và luôn đi vào trạng thái `PENDING` chờ HCNS duyệt | `LeaveRequestService.create` (`isPastDated` check theo `BUSINESS_TIMEZONE`) |
| 7 | **Chỉ trừ quỹ phép năm khi đơn `ANNUAL` được `APPROVED`** | `LeaveApprovalService.approve` + DB Trigger `trg_leave_transactions_deduct_requires_approved` |
| 8 | **Không tự quy đổi nghỉ tuần thành ngày phép** | `presentBalanceSummary` & `presentLeaveRequest` giữ nguyên `usedWeeklySessions` / `durationSessions` theo số buổi |
| 9 | **Không tự đặt quy tắc ngày lễ / ngày cuối tuần / công thức phân bổ phép** | `calendar.ts` tính thuần ngày lịch; hạn mức năm/tháng truyền tường minh không có default 12 hay 1 |
| 10 | **Đúng 4 trạng thái hiển thị:** Đã gửi (`SUBMITTED`), Đang chờ xử lý (`PENDING`), Được chấp thuận (`APPROVED`), Bị từ chối (`REJECTED`) | `LEAVE_STATUSES`, `LEAVE_STATUS_LABELS` và `CHECK (status IN (...))` |

---

## 3. Đặc Tả REST API Nền Tảng Đã Triển Khai

### 3.1. Xác thực & Bảo vệ CSRF
- Tất cả các API quản trị yêu cầu cookie phiên `hrmb_session` (được cấp sau khi gọi `POST /api/auth/login`).
- Các request thay đổi dữ liệu (`POST`, `PUT`, `PATCH`, `DELETE`, ngoại trừ `/api/auth/login`) bắt buộc đính kèm header:
  ```http
  X-CSRF-Token: <csrfToken nhận từ login hoặc GET /api/auth/me>
  ```

### 3.2. Danh sách Endpoints

| Method | Đường dẫn | Auth | Mô tả |
| :--- | :--- | :--- | :--- |
| `GET` | `/health`, `/api/health` | Public | Kiểm tra trạng thái server, kết nối SQLite và phiên bản schema |
| `POST` | `/api/auth/login` | Public (Rate-limited) | Đăng nhập quản lý HCNS (`{ username, password }`) |
| `POST` | `/api/auth/logout` | Admin + CSRF | Đăng xuất & xóa phiên trong DB |
| `GET` | `/api/auth/me` | Admin | Thông tin quản lý & `csrfToken` hiện hành |
| `GET` | `/api/employees` | Admin | Danh sách & tìm kiếm nhân viên (`?search=&isActive=&page=&limit=`) kèm tổng hợp phép |
| `GET` | `/api/employees/:id` | Admin | Chi tiết nhân viên, quỹ phép các năm & lịch sử giao dịch phép |
| `POST` | `/api/employees` | Admin + CSRF | Tạo nhân viên mới (kèm tùy chọn khởi tạo `leaveBalance` cho năm) |
| `PATCH` / `PUT` | `/api/employees/:id` | Admin + CSRF | Cập nhật thông tin nhân viên / trạng thái hoạt động |
| `POST` | `/api/employees/:id/balances` | Admin + CSRF | Khởi tạo cấu hình quỹ phép cho một năm mới (`{ year, annualLimitDays, monthlyLimitDays, openingBalanceDays }`) |
| `PATCH` / `PUT` | `/api/employees/:id/balances/:year` | Admin + CSRF | Cập nhật hạn mức năm / tháng |
| `POST` | `/api/employees/:id/balances/:year/transactions` | Admin + CSRF | Ghi nhận phép tồn cộng dồn (`CARRY_OVER`) hoặc điều chỉnh (`ADJUSTMENT`) |
| `GET` | `/api/leave-requests` | Admin | Danh sách đơn nghỉ (`?status=&leaveType=&employeeId=&from=&to=&page=&limit=`) |
| `GET` | `/api/leave-requests/:id` | Admin | Chi tiết đơn nghỉ & các giao dịch trừ phép liên quan |
| `POST` | `/api/leave-requests` | Admin + CSRF | Tạo đơn nghỉ mới (tự động duyệt nếu là `WEEKLY` hợp lệ không phải ngày quá khứ; ngược lại `PENDING`) |
| `POST` / `PATCH` | `/api/leave-requests/:id/approve` | Admin + CSRF | Duyệt đơn `PENDING` (nguyên tử: chuyển `APPROVED` + trừ quỹ phép nếu `ANNUAL` + ghi Audit Log) |
| `POST` / `PATCH` | `/api/leave-requests/:id/reject` | Admin + CSRF | Từ chối đơn `PENDING` (`{ rejectionReason }`) |

---

## 4. Những Điểm Còn Thiếu Hoặc Giả Định Kỹ Thuật Cần Xác Nhận

1. **Cách cộng hạn mức phép tháng / phép tồn tự động:** Hiện tại hệ thống cung cấp giao dịch `OPENING_BALANCE`, `CARRY_OVER` và `ADJUSTMENT` để HCNS nhập/cộng phép tồn chính xác mà không tự suy diễn công thức tự động mỗi đầu tháng. Khi HCNS chốt quy tắc cộng phép hàng tháng (ví dụ cộng vào ngày 1 hàng tháng hay theo thâm niên), có thể bổ sung job định kỳ gọi `LeaveBalanceService`.
2. **Đơn nghỉ phép năm khi chưa nạp số dư đầu kỳ (`openingBalanceDays`):** `annualLimitDays` là trần hạn mức cấu hình, còn số dư khả dụng thực tế để trừ khi duyệt đơn `ANNUAL` được tính từ tổng các giao dịch nạp phép (`OPENING_BALANCE` + `CARRY_OVER` + `ADJUSTMENT`). Khi tạo nhân viên có `leaveBalance`, cần truyền `openingBalanceDays` (hoặc nạp qua `/transactions`) trước khi duyệt đơn nghỉ phép năm.
3. **Đơn nghỉ tuần gửi bù cho ngày trong quá khứ:** Theo quy tắc #6 ("Cho phép gửi đơn cho ngày trong quá khứ. Đơn vẫn phải chờ HCNS duyệt"), đơn `WEEKLY` có `startDate < today` cũng được đưa vào `PENDING` để HCNS duyệt, và khi HCNS bấm duyệt hệ thống vẫn kiểm tra giới hạn tối đa 1 buổi/tuần của tuần đó.
4. **Giới hạn kỹ thuật khoảng ngày (`MAX_LEAVE_RANGE_DAYS=366`):** Đây chỉ là ngưỡng bảo vệ kỹ thuật cấu hình qua biến môi trường `.env` để tránh dữ liệu bất thường, không phải quy định nhân sự.
