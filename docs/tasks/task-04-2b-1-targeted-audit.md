# TASK 04.2B.1 – TARGETED CODE AUDIT REPORT

**Dự án:** `Bot_HRMB`  
**Ngày thực hiện:** 18/11/2026  
**Phạm vi:** Audit tập trung mã nguồn Task 04.2B trên 3 nhóm vấn đề trọng tâm: Inbox Idempotency, Worker & Outbound Message, và Zalo Group Authorization.

---

## 1. File Đã Kiểm Tra Trực Tiếp

- [`src/database/migrations/002_zalo_inbox.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/database/migrations/002_zalo_inbox.ts) & [`003_zalo_inbox_reply_flag.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/database/migrations/003_zalo_inbox_reply_flag.ts)
- [`src/repositories/zalo-inbox.repository.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/repositories/zalo-inbox.repository.ts)
- [`src/integrations/zalo/zalo.event-router.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/integrations/zalo/zalo.event-router.ts)
- [`src/integrations/zalo/zalo.inbox-worker.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/integrations/zalo/zalo.inbox-worker.ts)
- [`src/controllers/zalo-webhook.controller.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/controllers/zalo-webhook.controller.ts) & [`src/integrations/zalo/zalo.polling.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/integrations/zalo/zalo.polling.ts)
- [`src/routes/zalo-group.routes.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/routes/zalo-group.routes.ts), [`src/controllers/zalo-group.controller.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/controllers/zalo-group.controller.ts), [`src/services/zalo-group.service.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/services/zalo-group.service.ts), [`src/security/http-auth.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/security/http-auth.ts)

---

## 2. Kết Quả Audit Theo 3 Nhóm Vấn Đề

### Nhóm 1: Inbox Idempotency
- **Unique constraint:** `uq_zalo_inbox_message_id` được đặt trên `zalo_inbox_events(source_message_id) WHERE source_message_id IS NOT NULL`, chống trùng lặp xuyên suốt cả 2 kênh `WEBHOOK` và `POLLING` (cùng `message_id` dù đi qua cả Webhook lẫn Polling chỉ nạp 1 bản ghi duy nhất).
- **Bảo toàn event hợp lệ:** `enqueue()` trả về `{ inserted: false, event: existing }` và **không** ghi đè hay đặt lại trạng thái của bản ghi đã tồn tại.
- **Vấn đề phát hiện & đã sửa (Minor):**
  1. `enqueue()` trước đây kiểm tra `if (input.sourceMessageId)` nhưng không chuẩn hóa chuỗi rỗng/khoảng trắng (`""` hoặc `"   "`), có thể chèn chuỗi rỗng khác `NULL` và gây lỗi `SQLITE_CONSTRAINT_UNIQUE` ở sự kiện không có `message_id` thứ hai. → **Đã sửa:** chuẩn hóa `input.sourceMessageId?.trim() || null`.
  2. `ZaloEventRouter.handleInboxEvent()` trước đây không kiểm tra `message.message_id?.trim()`. Nếu nhận payload lỗi thiếu `message_id` trong nhóm, lệnh có thể đi vào `LeaveRequestService.create()` mà thiếu `sourceMessageId`. → **Đã sửa:** bỏ qua sự kiện thiếu `message_id` (`IGNORED_BOT_OR_EMPTY`).

### Nhóm 2: Worker và Outbound Message
- **Lỗi nghiêm trọng phát hiện & đã sửa (High):**
  - **Mô tả lỗi:** Khi `LeaveRequestService.create()` thành công ở lần thử 1 nhưng `zaloClient.sendMessage()` thất bại (lỗi mạng/Zalo tạm thời), Worker đánh dấu event là `FAILED` để retry. Ở lần thử 2 (retry), `LeaveRequestService.create()` phát hiện `source_message_id` đã tồn tại và trả về `outcome: 'DUPLICATE_MESSAGE'` (đúng, không tạo đơn thứ 2), **nhưng** `ZaloEventRouter` trước đây lại `return` sớm ngay tại nhánh `DUPLICATE_MESSAGE` mà **không gọi `sendMessage()`**, khiến nhân viên không bao giờ nhận được phản hồi xác nhận!
  - **Cách khắc phục (không thay đổi Core Domain):**
    1. Bổ sung Migration [`003_zalo_inbox_reply_flag.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/database/migrations/003_zalo_inbox_reply_flag.ts) thêm cột `reply_sent INTEGER NOT NULL DEFAULT 0` trên `zalo_inbox_events` và phương thức `ZaloInboxRepository.markReplySent()`.
    2. Trong [`ZaloEventRouter`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/integrations/zalo/zalo.event-router.ts), mọi phản hồi outbound đi qua `sendReplyAndTrack()`: chỉ gửi nếu `!inboxEvent.replySent`, và đánh dấu `reply_sent = 1` ngay sau khi `sendMessage()` thành công.
    3. Khi `LeaveRequestService.create()` trả về `DUPLICATE_MESSAGE`:
       - Nếu `!inboxEvent.replySent`: dựng lại thông điệp phản hồi từ `result.request` hiện có và gửi qua `sendReplyAndTrack()` mà **không** tạo đơn nghỉ thứ hai.
       - Nếu `inboxEvent.replySent === true` (tình huống crash sau khi gửi tin nhắn nhưng trước khi kịp `markProcessed()`): bỏ qua `sendMessage()` để không gửi trùng tin nhắn, rồi để Worker đánh dấu `PROCESSED`.
- **Kiểm tra Crash/Restart:**
  - Crash trước `create()` → restart reset `PROCESSING` → retry tạo đơn + gửi tin.
  - Crash sau `create()`, trước `sendMessage()` → restart reset `PROCESSING` → retry trả `DUPLICATE_MESSAGE` + gửi tin phản hồi.
  - Crash sau `sendMessage()` & `markReplySent()`, trước `markProcessed()` → restart reset `PROCESSING` → retry không tạo đơn mới, không gửi trùng tin, đánh dấu `PROCESSED`.

### Nhóm 3: Zalo Group Authorization
- **Auth & CSRF:** Toàn bộ 5 route trong [`zalo-group.routes.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/routes/zalo-group.routes.ts) (`GET`, `GET /:id`, `POST`, `PATCH`, `PUT`) đều gắn hook `requireAdmin` ([`http-auth.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/security/http-auth.ts)), bắt buộc session cookie `hrmb_session` hợp lệ và kiểm tra `X-CSRF-Token` trên mọi method ghi (`POST`, `PATCH`, `PUT`). Hệ thống chỉ có duy nhất 1 tài khoản HCNS Admin (`admin_users`).
- **Allowlist nhóm:** `ZaloEventRouter` kiểm tra `ZaloGroupService.findActiveByZaloGroupId(message.chat.id)`. Nhóm chưa đăng ký hoặc `is_active = 0` bị chặn tuyệt đối (`IGNORED_UNAUTHORIZED_GROUP`), không bao giờ gọi tới `LeaveRequestService.create()`.

---

## 3. Regression Tests & Kết Quả Kiểm Chứng

Đã bổ sung regression tests vào [`tests/zalo-integration.test.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/tests/zalo-integration.test.ts) (cập nhật `schemaVersion: 3` trong [`tests/api.integration.test.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/tests/api.integration.test.ts)):
- Retry khi `sendMessage` lỗi ở lần 1: xác nhận lần 2 gửi lại phản hồi (`sendCalls === 2`, `replySent === true`) và chỉ có 1 đơn nghỉ trong DB.
- Crash sau `sendMessage` & `markReplySent`, trước `markProcessed`: xác nhận sau khi restart & drain, không gửi lặp tin nhắn (`sentMessages.length === 1`) và chuyển sang `PROCESSED`.
- Chuẩn hóa `sourceMessageId` rỗng/khoảng trắng thành `NULL` không gây va chạm unique index; bỏ qua event nhóm thiếu `message_id`.
- Kiểm tra trực tiếp `POST` và `PATCH /api/zalo-groups` thiếu CSRF bị chặn `403 CSRF_INVALID` và thiếu session bị chặn `401 UNAUTHORIZED`.

Kết quả chạy sau lần sửa cuối cùng:
- `npm run typecheck`: **PASS (0 lỗi)**
- `npm run build`: **PASS (0 lỗi)**
- `npm test`: **PASS – 5 test files, 36/36 tests passed**
- `git diff --check`: **PASS (0 lỗi)**

---

## 4. Kết Luận

**Kết luận: PASS** (Sau khi đã phát hiện và khắc phục triệt để lỗi retry outbound message cùng các edge case về `sourceMessageId` và bổ sung đầy đủ regression tests).
