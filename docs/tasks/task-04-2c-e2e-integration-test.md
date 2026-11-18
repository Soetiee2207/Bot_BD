# TASK 04.2C – END-TO-END INTEGRATION TEST REPORT

**Dự án:** `Bot_HRMB`  
**Ngày thực hiện:** 18/11/2026  
**File kiểm thử:** [`tests/zalo-e2e.test.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/tests/zalo-e2e.test.ts)

---

## 1. Phạm Vi Kiểm Thử

Kiểm thử toàn trình (End-to-End) luồng xử lý từ tầng tiếp nhận sự kiện Zalo (`Webhook` / `Polling`) đi xuyên suốt qua toàn bộ các tầng thực tế của ứng dụng:

`Zalo Event (HTTP Webhook / Polling) → ZaloBotClient (mocked HTTP fetch) → Durable Inbox (SQLite file riêng) → ZaloInboxWorker → ZaloEventRouter → ZaloCommandParser → Validation → LeaveRequestService → SQLite (leave_requests, v_leave_balance_summary, audit_logs) → ZaloBotClient.sendMessage`

- **Cô lập môi trường:** Sử dụng SQLite file tạm riêng biệt cho từng test trong `os.tmpdir()` (`hrmb-e2e-*`) và tự động dọn dẹp sau khi chạy; không dùng DB thật, không gọi Zalo API thật, không sửa Core Domain.
- **Mock tại tầng HTTP Client:** Dùng `ZaloBotClient` thật với `fetchImpl` mock ở tầng transport HTTP, không thay thế logic nội bộ của client hay router.

---

## 2. Các Luồng Đã Kiểm Thử & Kết Quả

| # | Kịch bản E2E | Kết quả | Chi tiết xác minh |
| :- | :--- | :---: | :--- |
| 1 | **`WEEKLY` – Hợp lệ, vượt giới hạn tuần, trùng lịch** | **PASS** | Đơn 1 (`@Bot ... /xnt NV001 20/11 Sáng`) tự động `APPROVED`, `usedWeeklySessions = 1`, không trừ phép năm; đơn 2 trong cùng tuần (`21/11 Chiều`) tự động `REJECTED`; đơn 3 trùng slot `20/11 Sáng` bị từ chối với thông báo trùng lịch. |
| 2 | **`ANNUAL`, `UNPAID`, `COMPENSATORY` – Đủ buổi & nhiều ngày** | **PASS** | `ANNUAL` Sáng (`1 unit`), Chiều cùng ngày (`1 unit`, không xung đột), Cả ngày (`2 units`), và Khoảng nhiều ngày (`25/11-28/11` = `8 units`) đều vào `PENDING`, chưa trừ quỹ phép năm cho đến khi HCNS `approve()` (trừ đúng 8 units); `UNPAID` & `COMPENSATORY` vào `PENDING` đúng quy tắc. |
| 3 | **Sai cú pháp, thiếu thông tin, nhân viên chưa liên kết, không khớp mã NV** | **PASS** | Thiếu lý do / sai ngày `31/02` trả về hướng dẫn mẫu đúng; Zalo User ID lạ báo chưa liên kết; User `NV001` gửi lệnh cho `NV002` bị từ chối không khớp mã; không tạo bản ghi rác trong `leave_requests`. |
| 4 | **Nhóm chưa đăng ký & Nhóm bị vô hiệu hóa (`is_active=0`)** | **PASS** | Bị chặn im lặng ở `ZaloEventRouter`, không tạo đơn và không gửi phản hồi. |
| 5 | **Event trùng lặp (`message_id`)** | **PASS** | Gửi cùng payload Webhook 2 lần: chỉ tồn tại 1 bản ghi `zalo_inbox_events`, 1 đơn `leave_requests`, 1 phản hồi `sendMessage`. |
| 6 | **`sendMessage` thất bại và Worker Retry** | **PASS** | Mock HTTP `sendMessage` trả `503` ở lần 1 → đơn đã lưu ở lần 1 nhưng Inbox ở trạng thái `FAILED` (`replySent = false`). Khi Worker retry ở lần 2 → không tạo đơn nghỉ thứ 2 (`DUPLICATE_MESSAGE`) và gửi lại được phản hồi thành công (`replySent = true`, `PROCESSED`). |
| 7 | **Polling + Real Worker Restart & Inbox Recovery trên đĩa SQLite** | **PASS** | `ZaloPollingRunner` nạp sự kiện vào file SQLite trên đĩa, mô phỏng crash khi sự kiện đang ở `PROCESSING`, đóng kết nối DB và khởi tạo lại `createContainer` + `ZaloInboxWorker.start()` trên cùng file SQLite → phục hồi `recoverStaleOnStartup = 1`, xử lý hoàn tất `PROCESSED`, tạo đúng 1 đơn và gửi đúng 1 phản hồi. |

---

## 3. Kết Quả Chạy Lệnh Kiểm Chứng

- `npm run typecheck`: **PASS (0 lỗi)**
- `npm run build`: **PASS (0 lỗi)**
- `npm test`: **PASS – 6 test files, 40/40 tests passed**
  - `tests/zalo-e2e.test.ts` (4 tests)
  - `tests/zalo-integration.test.ts` (7 tests)
  - `tests/zalo-client-and-parser.test.ts` (5 tests)
  - `tests/database-and-migrations.test.ts` (4 tests)
  - `tests/business-rules.test.ts` (16 tests)
  - `tests/api.integration.test.ts` (4 tests)
- `git diff --check`: **PASS (0 lỗi)**

---

## 4. Vấn Đề Phát Hiện & Cách Xử Lý Trong Quá Trình Viết Test

- Không phát hiện lỗi logic mới trong Core Domain hay Zalo Adapter.
- Trong kịch bản mô phỏng crash giữa chừng ở test #4 (Part B), do `ZaloPollingRunner.pollOnce()` kích hoạt `worker.trigger()` ngay lập tức nên worker xử lý xong trước khi kịp giữ trạng thái `PROCESSING` để test restart; đã tách bằng cách dùng một stub worker không drain ở bước `pollOnce()` rồi mở lại DB với `ZaloInboxWorker` thật để kiểm chứng trọn vẹn `recoverStaleOnStartup()`.

---

## 5. Giới Hạn Còn Tồn Tại

1. **Mock ở tầng HTTP (`fetchImpl`):** Các bài test E2E không gọi tới máy chủ `bot-api.zaloplatforms.com` thật (đã kiểm chứng riêng bằng smoke test ở Task 04.2A).
2. **Mạng & Reverse Proxy Production:** Chưa kiểm thử tải thực tế hoặc HTTPS reverse proxy (Nginx/Cloudflare Tunnel) — thuộc phạm vi triển khai hạ tầng Production.
