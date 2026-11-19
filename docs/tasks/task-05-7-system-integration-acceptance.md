# TASK 05.7 – SYSTEM INTEGRATION & ACCEPTANCE TEST REPORT

## 1. Phạm Vi & Môi Trường Kiểm Thử

- **Phạm vi**: Kiểm thử tích hợp toàn hệ thống **Bot_HRMB** (Backend Fastify + SQLite WAL + Zalo Bot Integration + Admin Dashboard React/shadcn/ui + Google Sheets Sync).
- **Môi trường kiểm thử**:
  - SQLite test database riêng biệt (`:memory:` và file SQLite tạm trong `os.tmpdir()`), chạy đầy đủ 3 migrations (`001_initial_schema`, `002_zalo_inbox`, `003_zalo_inbox_reply_flag`).
  - Dữ liệu nhân viên và đơn nghỉ giả lập (`NV701`, `NV801`, ...).
  - Không dùng dữ liệu nhân viên thật, nhóm Zalo thật hoặc Google Spreadsheet production.

---

## 2. Danh Sách Scenario & Kết Quả Nghiệm Thu

| Scenario / Hạng mục | Mô tả kiểm thử | Kết quả |
| :--- | :--- | :--- |
| **Scenario A – Weekly Leave** | Zalo event `/xnt` → Durable Inbox → Worker → tự động `APPROVED` → phản hồi Zalo → hiện trên Dashboard & Daily Staff Overview → đồng bộ Google Sheets; đơn thứ 2 trong cùng tuần tự động `REJECTED` | **PASS** |
| **Scenario B – Annual Leave & Approval** | `/xnp` (0.5 ngày, 2 ngày liên tiếp, 1 đơn từ chối) → `PENDING` (chưa trừ phép) → Admin duyệt/từ chối trên Dashboard → Ledger ghi `DEDUCT_ANNUAL` (`10 - 0.5 - 2 = 7.5`), đơn từ chối không trừ phép → Zalo nhận thông báo `[KẾT QUẢ DUYỆT ĐƠN]` → Google Sheets phản ánh số dư mới | **PASS** |
| **Scenario C – Unpaid & Compensatory** | `/xnol` & `/xnb` → `PENDING` → Admin duyệt → Zalo nhận thông báo → `remainingAnnualDays` giữ nguyên `7.5`, `usedUnpaidDays = 0.5`, `usedCompensatoryDays = 0.5` → Google Sheets đồng bộ chính xác | **PASS** |
| **Scenario D – Employee Management** | HCNS tạo nhân viên → cập nhật `zaloUserId` → nhận diện đúng đơn từ Zalo → HCNS khóa nhân viên (`isActive = false`) → đơn Zalo mới bị từ chối xử lý (`EMPLOYEE_INACTIVE`) | **PASS** |
| **Google Sheets Reliability & `batchClear` + `batchUpdate` failure** | Đồng bộ 4 Sheet (`Tổng quan`, `Nhân viên`, `Yêu cầu nghỉ`, `Giao dịch phép`), idempotency, retry `429`/`503`, fail-fast `403`, khóa đồng thời `409`, `batchClear` thành công nhưng `batchUpdate` thất bại → SQLite nguyên vẹn, Dashboard báo `FAILED`, lần sync tiếp theo phục hồi đủ 100% | **PASS** |
| **Reliability & Security** | Trùng `message_id` Zalo, Worker restart giữa `PROCESSING`, `sendMessage` lỗi rồi retry, group chưa đăng ký/inactive, sai `zaloUserId`, chưa đăng nhập (`401`), CSRF sai (`403`), session hết hạn (`401`), 2 Admin duyệt đồng thời (`200` + `409`), không lộ secret trong API response hay `frontend/dist/` | **PASS** |
| **Dashboard & Reports** | Login, Daily Staff Overview (lấy toàn bộ trang không cắt ở `200`), Employees CRUD + Balance/Ledger, Leave Requests + Approval, Reports (cắt biên đơn nhiều ngày, xuất CSV > 200 dòng, timezone `Asia/Ho_Chi_Minh`) | **PASS** |

---

## 3. Những Lỗi / Khoảng Trống Phát Hiện & Cách Khắc Phục

1. **Daily Staff Overview bị giới hạn 200 bản ghi (`AttendancePage.tsx`)**:
   - *Phát hiện*: Trang Tình hình nghỉ trước đây gọi `leaveRequestService.list({ limit: 200 })`, chỉ lấy tối đa 200 đơn trong ngày và hiện cảnh báo cắt dữ liệu.
   - *Khắc phục*: Chuyển sang `leaveRequestService.listAll(...)` để tự động phân trang lấy toàn bộ các đơn `APPROVED` hiệu lực trong ngày, bảo đảm không bỏ sót nhân viên nào.
2. **Thiếu thông báo kết quả duyệt/từ chối về nhóm Zalo (`LeaveRequestController`)**:
   - *Phát hiện*: Khi Admin duyệt hoặc từ chối một đơn có nguồn `ZALO` trên Dashboard, hệ thống mới cập nhật SQLite và Ledger mà chưa gửi tin nhắn thông báo kết quả về nhóm Zalo gốc.
   - *Khắc phục*: Bổ sung [`formatApprovalDecisionMessage`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/integrations/zalo/zalo.formatter.ts) và `notifyZaloDecisionIfApplicable` trong [`LeaveRequestController`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/controllers/leave-request.controller.ts) theo cơ chế best-effort (bọc `try/catch` ghi log cảnh báo nếu Zalo API lỗi, tuyệt đối không làm hỏng giao dịch SQLite).
3. **Tính chất non-atomic của Google Sheets Sync khi `batchClear` thành công nhưng `batchUpdate` thất bại**:
   - *Xác nhận*: Google Sheets REST API không hỗ trợ transaction giữa `values:batchClear` và `values:batchUpdate`. Nếu `batchClear` thành công nhưng `batchUpdate` lỗi (`503`), các Sheet trên Google Sheets sẽ ở trạng thái trống tạm thời, SQLite vẫn toàn vẹn 100%, Dashboard hiển thị trạng thái `Thất bại` kèm `lastError`, và lần bấm **Đồng bộ ngay** kế tiếp sẽ ghi lại đầy đủ 4 Sheet.

---

## 4. Kết Quả Đối Chiếu SQLite – Dashboard – Google Sheets

Kiểm tra chéo trên nhân viên `NV701` (`openingBalanceDays = 10`, `ANNUAL` `0.5` + `2` đã duyệt, `ANNUAL` bị từ chối, `WEEKLY` `1` buổi, `UNPAID` `0.5` ngày, `COMPENSATORY` `0.5` ngày):

| Chỉ số | SQLite (`v_leave_balance_summary` / `leave_transactions`) | Backend API & Dashboard | Google Sheets (4 Sheets) | Khớp |
| :--- | :--- | :--- | :--- | :--- |
| Số dư phép năm còn lại | `7.5` ngày (`15` units) | `7.5` ngày | `7.5` ngày | **Khớp 100%** |
| Nghỉ tuần đã dùng | `1` buổi | `1` buổi | `1 buổi` | **Khớp 100%** |
| Nghỉ không lương | `0.5` ngày (`1` unit) | `0.5` ngày | `0.5 ngày` | **Khớp 100%** |
| Nghỉ bù | `0.5` ngày (`1` unit) | `0.5` ngày | `0.5 ngày` | **Khớp 100%** |
| Số giao dịch sổ cái | `3` (`OPENING_BALANCE`, `2 × DEDUCT_ANNUAL`) | `3` giao dịch | `3` dòng (`Giao dịch phép`) | **Khớp 100%** |
| Tổng đơn nghỉ | `7` đơn | `7` đơn | `7` dòng (`Yêu cầu nghỉ`) | **Khớp 100%** |

---

## 5. Kết Quả Regression Tests

- `npm run typecheck:frontend`: **PASS (0 lỗi)**
- `npm run build:frontend`: **PASS (0 lỗi)**
- `npm run typecheck`: **PASS (0 lỗi)**
- `npm run build`: **PASS (0 lỗi)**
- `npm test`: **PASS – 8 test files, 45/45 tests passed** (bao gồm [`tests/system-acceptance.test.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/tests/system-acceptance.test.ts) mới)
- `git diff --check`: **PASS (0 lỗi)**
- Kiểm tra `frontend/dist/`: Không chứa `ZALO_BOT_TOKEN`, `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY` hay `BEGIN PRIVATE KEY`.

---

## 6. Giới Hạn Còn Tồn Tại & Phân Biệt Phạm Vi Kiểm Chứng

### Phân biệt phương pháp kiểm chứng:
- **Đã kiểm thử với dịch vụ thật**:
  - Fastify HTTP server, SQLite WAL + Migrations + Triggers + View `v_leave_balance_summary`, Argon2id + Session Cookie + CSRF, và Zalo Bot Smoke Test thực tế (`getMe`, `GROUP` `@mention`, `sendMessage` ở TASK 04.2A).
- **Đã kiểm thử bằng mock**:
  - Luồng Zalo Webhook / Polling E2E và gửi thông báo duyệt đơn (`ZaloClientPort` / `fetchImpl` mock).
  - Toàn bộ Google OAuth2 JWT + Google Sheets API v4 (`GoogleSheetsClientPort` / `fetchImpl` mock).
- **Chưa được kiểm chứng**:
  - Đồng bộ trực tiếp vào Google Spreadsheet thật trên Google Cloud (chỉ thực hiện khi có Service Account và Spreadsheet ID thật ở môi trường staging/production).
  - Kiểm thử giao diện trình duyệt tự động (Playwright/Cypress); các màn hình UI được kiểm chứng qua TypeScript strict check, Vite production build và kiểm thử API tích hợp thực tế.

### Giới hạn kiến trúc:
- Đồng bộ Google Sheets là **non-atomic** giữa `values:batchClear` và `values:batchUpdate`; đảm bảo **idempotency + retry** (không phải exactly-once delivery).

---

## 7. Kết Luận Nghiệm Thu

**PASS WITH CONDITIONS**

Toàn bộ luồng nghiệp vụ cốt lõi (Zalo Bot → Durable Inbox → SQLite Ledger → Admin Dashboard → Google Sheets Sync) hoạt động chính xác, nhất quán dữ liệu 100%, bảo mật chặt chẽ và vượt qua `45/45` automated tests. Điều kiện trước khi vận hành chính thức: chạy kiểm thử smoke test một lần với Google Service Account và Spreadsheet thật trên môi trường staging.
