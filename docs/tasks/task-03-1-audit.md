# TASK 03.1 – CODE AUDIT & VERIFICATION REPORT

**Dự án:** `Bot_HRMB`  
**Ngày thực hiện:** 18/11/2026  
**Tài liệu liên quan:**
- [Task 02 Design](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/docs/tasks/task-02-design.md)
- [Task 03 Implementation](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/docs/tasks/task-03-implementation.md)
- [Database Schema Architecture](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/docs/architecture/database-schema.md)

**Phạm vi:** Rà soát toàn diện mã nguồn, migrations, triggers, repositories, domain services, REST API, bảo mật và bộ kiểm thử tự động của Task 03 trước khi commit.

---

## 1. Danh Sách Các File Đã Kiểm Tra Trực Tiếp

### 1.1. Database & Migrations
- [`src/database/connection.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/database/connection.ts)
- [`src/database/migrations/001_initial_schema.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/database/migrations/001_initial_schema.ts)
- [`src/database/migrations/index.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/database/migrations/index.ts)

### 1.2. Domain, Validators & Security
- [`src/domain/calendar.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/domain/calendar.ts)
- [`src/domain/leave.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/domain/leave.ts)
- [`src/domain/entities.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/domain/entities.ts)
- [`src/validators/common.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/validators/common.ts)
- [`src/validators/employee.validators.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/validators/employee.validators.ts)
- [`src/validators/leave.validators.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/validators/leave.validators.ts)
- [`src/validators/auth.validators.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/validators/auth.validators.ts)
- [`src/security/password.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/security/password.ts)
- [`src/security/http-auth.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/security/http-auth.ts)

### 1.3. Repositories & Services
- [`src/repositories/employee.repository.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/repositories/employee.repository.ts)
- [`src/repositories/leave-balance.repository.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/repositories/leave-balance.repository.ts)
- [`src/repositories/leave-request.repository.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/repositories/leave-request.repository.ts)
- [`src/repositories/auth.repository.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/repositories/auth.repository.ts)
- [`src/services/audit.service.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/services/audit.service.ts)
- [`src/services/auth.service.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/services/auth.service.ts)
- [`src/services/employee.service.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/services/employee.service.ts)
- [`src/services/leave-balance.service.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/services/leave-balance.service.ts)
- [`src/services/leave-request.service.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/services/leave-request.service.ts)
- [`src/services/leave-approval.service.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/services/leave-approval.service.ts)

### 1.4. Controllers, Routes, App & Tests
- [`src/controllers/presenters.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/controllers/presenters.ts)
- [`src/controllers/auth.controller.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/controllers/auth.controller.ts)
- [`src/controllers/employee.controller.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/controllers/employee.controller.ts)
- [`src/controllers/leave-request.controller.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/controllers/leave-request.controller.ts)
- [`src/routes/health.routes.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/routes/health.routes.ts)
- [`src/routes/auth.routes.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/routes/auth.routes.ts)
- [`src/routes/employee.routes.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/routes/employee.routes.ts)
- [`src/routes/leave-request.routes.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/routes/leave-request.routes.ts)
- [`src/container.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/container.ts), [`src/app.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/app.ts), [`src/server.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/server.ts)
- [`tests/helpers.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/tests/helpers.ts), [`tests/database-and-migrations.test.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/tests/database-and-migrations.test.ts), [`tests/business-rules.test.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/tests/business-rules.test.ts), [`tests/api.integration.test.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/tests/api.integration.test.ts)

---

## 2. Kết Quả Kiểm Tra 10 Hạng Mục Trọng Tâm

| # | Hạng mục kiểm tra | Đánh giá |
| :- | :--- | :--- |
| 1 | **SQLite ledger, append-only triggers, running balance triggers và view `v_leave_balance_summary`** | **Đạt.** `leave_transactions` và `audit_logs` có trigger `BEFORE UPDATE` / `BEFORE DELETE` chặn sửa/xóa; `trg_leave_transactions_running_balance` kiểm tra `balance_after_units` khớp tổng lũy kế; `trg_leave_transactions_deduct_requires_approved` bắt buộc đơn phải là `ANNUAL` và `APPROVED`; `v_leave_balance_summary` dẫn xuất trực tiếp từ ledger và `leave_requests`. |
| 2 | **Chống tạo giao dịch `DEDUCT_ANNUAL` trùng khi approve nhiều lần hoặc đồng thời** | **Đạt.** Cấp ứng dụng khóa ghi `BEGIN IMMEDIATE` + kiểm tra `status` (`transitionStatus WHERE id = @id AND status = @expectedStatus`) + trigger `trg_leave_requests_final_status`; cấp CSDL có Partial Unique Index `uq_leave_transactions_deduct ON leave_transactions(leave_request_id, year) WHERE transaction_type = 'DEDUCT_ANNUAL'`. |
| 3 | **Transaction khi duyệt đơn nghỉ phép nhiều ngày, đặc biệt khi vắt qua năm mới** | **Đạt.** `durationUnitsByYear` tách chính xác số ngày thuộc từng năm dương lịch; vòng lặp trừ phép các năm nằm trọn trong một `inImmediateTransaction`. Nếu năm thứ 2 thiếu số dư hoặc chưa cấu hình quỹ phép, toàn bộ transaction (bao gồm khoản trừ năm thứ 1 và trạng thái đơn) được rollback hoàn toàn. |
| 4 | **`WEEKLY` quá khứ vào `PENDING`; khi HCNS duyệt kiểm tra lại giới hạn 1 buổi/tuần** | **Đã phát hiện lỗi thứ tự kiểm tra và đã sửa triệt để** (xem Mục 3 bên dưới – Issue #1). |
| 5 | **Hai request `WEEKLY` đồng thời không thể cùng được `APPROVED`** | **Đạt.** `LeaveRequestService.create` chạy trong `BEGIN IMMEDIATE` transaction kết hợp Partial Unique Index `uq_leave_requests_weekly_approved ON leave_requests(employee_id, week_key) WHERE leave_type = 'WEEKLY' AND status = 'APPROVED'`. |
| 6 | **API approve/reject kiểm tra trạng thái hiện tại và không xử lý trùng** | **Đạt.** `assertDecidable` + `transitionStatus` (`WHERE status = @expectedStatus`) + trigger `trg_leave_requests_final_status` trả về `409 Conflict` (`LEAVE_REQUEST_ALREADY_DECIDED`). |
| 7 | **Session authentication, CSRF, login rate limit và Argon2id** | **Đã phát hiện lỗi format message 429 và đã sửa** (xem Mục 3 – Issue #2). Argon2id (`m=19456, t=2, p=1`), dummy hash chống lộ timing, session token băm SHA-256 trong DB, cookie `HttpOnly` + `SameSite=Strict`, CSRF kiểm tra hằng thời gian (`timingSafeEqual`). |
| 8 | **Migration checksum, khả năng chạy lặp và bảo toàn dữ liệu** | **Đạt.** `schema_migrations` lưu SHA-256 checksum, chạy lại nhiều lần không thay đổi dữ liệu hiện có, từ chối thực thi nếu nội dung migration đã áp dụng bị sửa đổi. |
| 9 | **Kiểm tra API `POST`/`PATCH` approve/reject có logic trùng lặp không** | **Đạt (kèm cải tiến parser JSON rỗng – Issue #3).** Cả `POST` và `PATCH` trong [`src/routes/leave-request.routes.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/routes/leave-request.routes.ts) đều trỏ chung tới cùng một handler `controller.approve` / `controller.reject`, không nhân bản logic. |
| 10 | **Kiểm tra toàn bộ business rules đã xác nhận trong `TASK_02_DESIGN.md` & Task 03** | **Đạt.** Đúng 4 loại nghỉ, đúng 4 trạng thái hiển thị, không tự quy đổi nghỉ tuần sang ngày phép, không tự đặt mặc định 12 ngày/năm hay 1 ngày/tháng, không tự loại trừ cuối tuần/ngày lễ. |

---

## 3. Những Lỗi Phát Hiện & Đã Sửa Trong Task 03.1

### Issue #1 – Thứ tự kiểm tra hạn mức tuần khi HCNS duyệt đơn `WEEKLY` quá khứ
- **Mức độ nghiêm trọng:** **Cao (High)**
- **Vị trí:** [`src/services/leave-approval.service.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/services/leave-approval.service.ts)
- **Mô tả nguyên nhân:** Trong phiên bản trước, `this.requests.transitionStatus({ ..., newStatus: 'APPROVED' })` được gọi **trước** đoạn kiểm tra `if (current.leaveType === 'WEEKLY' && current.weekKey)`. Khi nhân viên đã có 1 buổi nghỉ tuần `APPROVED` trong tuần đó (ví dụ gửi 2 đơn `WEEKLY` quá khứ trong cùng tuần và HCNS duyệt đơn thứ 2), câu lệnh `UPDATE leave_requests SET status = 'APPROVED'` ngay lập tức chạm vào Partial Unique Index `uq_leave_requests_weekly_approved` của SQLite và ném lỗi `SqliteError: UNIQUE constraint failed` (dẫn tới HTTP 500) trước khi kịp chạy tới dòng kiểm tra nghiệp vụ để trả về `BusinessRuleError` (`422 WEEKLY_LIMIT_EXCEEDED`). Ngoài ra, `approve()` chưa kiểm tra lại trạng thái `isActive` của nhân viên và xung đột lịch với đơn `APPROVED` khác tại thời điểm duyệt.
- **Cách khắc phục:**
  1. Đưa kiểm tra `countApprovedWeekly(current.employeeId, current.weekKey) >= WEEKLY_MAX_SESSIONS_PER_WEEK` lên **trước** `transitionStatus` để ném đúng `BusinessRuleError` (`422 WEEKLY_LIMIT_EXCEEDED`) và giữ nguyên trạng thái `PENDING`.
  2. Bổ sung kiểm tra nhân viên còn đang hoạt động (`isActive`) và không trùng lịch với đơn `APPROVED` khác trước khi chuyển trạng thái.

### Issue #2 – Mất nội dung `error.message` khi vượt ngưỡng Rate Limit (`429`)
- **Mức độ nghiêm trọng:** **Trung bình (Medium)**
- **Vị trí:** [`src/app.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/app.ts)
- **Mô tả nguyên nhân:** `errorResponseBuilder` của `@fastify/rate-limit` trả về `{ statusCode: 429, error: { code, message } }` (không có thuộc tính `message` ở cấp cao nhất). Khi đối tượng này đi qua `app.setErrorHandler`, nhánh `if (err.statusCode === 429)` đọc `err.message` (lúc này là `undefined`), khiến JSON trả về thiếu thông báo tiếng Việt.
- **Cách khắc phục:** Chuẩn hóa đối tượng trả về từ `errorResponseBuilder` thành `{ statusCode: 429, code: 'RATE_LIMITED', message: ... }` để `setErrorHandler` luôn trả về đầy đủ `{ error: { code: 'RATE_LIMITED', message: 'Thao tác quá nhiều lần...' } }`.

### Issue #3 – Lỗi `400` khi client gửi `POST`/`PATCH` tới `/approve` hoặc `/logout` kèm header `Content-Type: application/json` nhưng body rỗng
- **Mức độ nghiêm trọng:** **Thấp–Trung bình (Low–Medium)**
- **Vị trí:** [`src/app.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/app.ts)
- **Mô tả nguyên nhân:** Nhiều HTTP client mặc định gắn `Content-Type: application/json` cho mọi lệnh `POST`/`PATCH` kể cả khi không truyền body. Parser mặc định của Fastify từ chối body rỗng `""` với mã lỗi `FST_ERR_CTP_EMPTY_JSON_BODY`.
- **Cách khắc phục:** Cấu hình content-type parser cho `application/json` chấp nhận chuỗi rỗng `""` thành `{}` và giữ nguyên việc bắt lỗi `400 BAD_REQUEST` đối với chuỗi JSON sai cú pháp.

---

## 4. Kết Quả Kiểm Thử Trước Và Sau Khi Sửa

- **Trước khi audit & bổ sung test:** 3 test files, **19/19 tests passed**.
- **Sau khi sửa lỗi & bổ sung đủ 7 kịch bản kiểm thử nâng cao:**
  - `npm run typecheck`: **PASS (0 lỗi)**
  - `npm run build`: **PASS (0 lỗi)**
  - `npm test`: **3 test files, 24/24 tests passed**
    - [`tests/database-and-migrations.test.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/tests/database-and-migrations.test.ts) (4 tests): Idempotent migrations, checksum mismatch detection, bảo toàn dữ liệu khi chạy lại migration trên DB đã có dữ liệu, khóa ngoại, trigger single-admin, trigger append-only, trigger `trg_leave_transactions_deduct_requires_approved`.
    - [`tests/business-rules.test.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/tests/business-rules.test.ts) (16 tests): Đầy đủ 12 test gốc + kiểm thử nhân viên ngừng hoạt động / trùng lịch / trùng `message_id` / đơn vắt qua năm mới + **hai request duyệt cùng một đơn đồng thời trên 2 kết nối SQLite** + **rollback toàn phần khi giao dịch trừ phép năm thứ 2 thất bại** + **`WEEKLY` quá khứ vào `PENDING` và chặn duyệt khi vượt hạn mức 1 buổi/tuần**.
    - [`tests/api.integration.test.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/tests/api.integration.test.ts) (4 tests): Health check, Auth + CSRF + Logout, toàn trình Employees & Leave Requests, **kiểm thử `PATCH /approve` với body rỗng, duyệt lặp lần 2 trả về `409`, và giới hạn tốc độ đăng nhập trả về `429 RATE_LIMITED`**.

---

## 5. Những Rủi Ro / Lưu Ý Còn Tồn Tại (Cần Quản Lý Khi Vận Hành)

1. **Sao lưu dữ liệu SQLite (WAL Mode):** SQLite lưu dữ liệu trên đĩa cục bộ (`./data/hrmb.db` kèm `-wal`, `-shm`). Khi vận hành trên VPS cần cấu hình sao lưu định kỳ bằng `sqlite3 hrmb.db ".backup ..."` thay vì copy thô file khi đang có giao dịch ghi.
2. **Rate Limiting lưu trong bộ nhớ tiến trình:** `@fastify/rate-limit` hiện dùng in-memory store, phù hợp với kiến trúc 1 tiến trình (single-instance) cùng SQLite cục bộ.
3. **Quy tắc nạp phép hàng tháng:** Chưa tự động hóa cộng phép định kỳ hàng tháng do chưa có công thức nhân sự chính thức; hiện thực hiện minh bạch qua API giao dịch `OPENING_BALANCE`, `CARRY_OVER`, `ADJUSTMENT`.

---

## 6. Kết Luận

**Kết luận:** **READY FOR COMMIT**
