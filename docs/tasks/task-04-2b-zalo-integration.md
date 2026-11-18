# TASK 04.2B – ZALO BOT INTEGRATION & COMMAND HANDLERS

**Dự án:** `Bot_HRMB`  
**Ngày thực hiện:** 18/11/2026  
**Tài liệu liên quan:**
- [Task 04.1 – Zalo Bot API Verification & Integration Design](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/docs/tasks/task-04-1-zalo-api-verification.md)
- [Task 04.2A – Zalo Bot Smoke Test Report](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/docs/tasks/task-04-2a-zalo-smoke-test.md)
- [Database Schema Architecture](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/docs/architecture/database-schema.md)

---

## 1. Kiến Trúc Tích Hợp Thực Tế

Tích hợp Official Zalo Bot Platform được triển khai theo mô hình **Inbound/Outbound Adapter + Durable Inbox**, tách biệt hoàn toàn khỏi Core Domain (`src/domain/`, `src/services/leave-*.ts`) và tái sử dụng nguyên vẹn các quy tắc nghiệp vụ đã chốt ở Task 02 & Task 03:

```text
Zalo Bot Server (bot-api.zaloplatforms.com)
   │
   ├──► [Webhook] POST /api/v1/integrations/zalo/webhook (X-Bot-Api-Secret-Token)
   │       └─► Lưu zalo_inbox_events (BEGIN IMMEDIATE) trước khi trả 200 OK
   │
   └──► [Polling - Local/Dev] ZaloPollingRunner (getUpdates, timeout <= 25s)
           └─► Lưu zalo_inbox_events ngay khi nhận response
                   │
                   ▼
           ZaloInboxWorker (claimNextReady, retry backoff, DEAD_LETTER, restart recovery)
                   │
                   ▼
           ZaloEventRouter
             ├─ Bỏ qua: is_bot=true, non-text, PRIVATE chat, nhóm chưa đăng ký/tắt
             ├─ Parse: strip @BotName + /xnt | /xnp | /xnol | /xnb
             ├─ Map: from.id → employees.zalo_user_id (khớp mã NV)
             └─ Gọi: LeaveRequestService.create(source='ZALO', sourceMessageId, zaloGroupId)
                       └─► ZaloBotClient.sendMessage(chat.id, reply)
```

---

## 2. Danh Sách File Tạo Mới & Cập Nhật

### Tạo mới:
- [`src/database/migrations/002_zalo_inbox.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/database/migrations/002_zalo_inbox.ts) – Bảng `zalo_inbox_events` và các index.
- [`src/repositories/zalo-group.repository.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/repositories/zalo-group.repository.ts) – Truy vấn bảng `zalo_groups`.
- [`src/repositories/zalo-inbox.repository.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/repositories/zalo-inbox.repository.ts) – Durable Inbox (`enqueue`, `claimNextReady`, `markProcessed`, `markFailed`, `recoverStaleOnStartup`, `sanitizeInboxPayload`).
- [`src/validators/zalo-group.validators.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/validators/zalo-group.validators.ts) – Zod schema cho API quản lý nhóm Zalo.
- [`src/services/zalo-group.service.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/services/zalo-group.service.ts) – Nghiệp vụ quản lý nhóm & kiểm tra allowlist `is_active`.
- [`src/controllers/zalo-group.controller.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/controllers/zalo-group.controller.ts) & [`src/routes/zalo-group.routes.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/routes/zalo-group.routes.ts) – REST API `/api/zalo-groups`.
- [`src/controllers/zalo-webhook.controller.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/controllers/zalo-webhook.controller.ts) & [`src/routes/zalo-webhook.routes.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/routes/zalo-webhook.routes.ts) – Webhook receiver `/api/v1/integrations/zalo/webhook`.
- [`src/integrations/zalo/zalo.types.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/integrations/zalo/zalo.types.ts)
- [`src/integrations/zalo/zalo.client.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/integrations/zalo/zalo.client.ts) – Official Zalo Bot HTTP client (`getMe`, `getUpdates`, `sendMessage`, `setWebhook`, `deleteWebhook`, redact token, retry/timeout).
- [`src/integrations/zalo/zalo.parser.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/integrations/zalo/zalo.parser.ts) – Parser 4 lệnh `/xnt`, `/xnp`, `/xnol`, `/xnb` và xử lý tiền tố `@Bot...`.
- [`src/integrations/zalo/zalo.formatter.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/integrations/zalo/zalo.formatter.ts) – Format tin nhắn phản hồi tiếng Việt (4 trạng thái chuẩn).
- [`src/integrations/zalo/zalo.event-router.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/integrations/zalo/zalo.event-router.ts) – Điều phối sự kiện vào `LeaveRequestService.create()`.
- [`src/integrations/zalo/zalo.inbox-worker.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/integrations/zalo/zalo.inbox-worker.ts) – Worker xử lý bất đồng bộ có retry & restart recovery.
- [`src/integrations/zalo/zalo.polling.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/integrations/zalo/zalo.polling.ts) – Long-polling runner cho `ZALO_MODE=polling`.
- [`tests/zalo-client-and-parser.test.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/tests/zalo-client-and-parser.test.ts) & [`tests/zalo-integration.test.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/tests/zalo-integration.test.ts).

### Cập nhật:
- [`src/config/env.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/config/env.ts) & [`.env.example`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/.env.example)
- [`src/domain/entities.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/domain/entities.ts)
- [`src/services/audit.service.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/services/audit.service.ts)
- [`src/database/migrations/index.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/database/migrations/index.ts)
- [`src/container.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/container.ts), [`src/app.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/app.ts), [`src/server.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/server.ts)
- [`tests/api.integration.test.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/tests/api.integration.test.ts), [`tests/database-and-migrations.test.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/tests/database-and-migrations.test.ts) (cập nhật kỳ vọng `schemaVersion: 2`)
- [`docs/architecture/database-schema.md`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/docs/architecture/database-schema.md), [`docs/README.md`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/docs/README.md)

---

## 3. Database Migration Mới (`002_zalo_inbox.ts`)

- Tạo bảng `zalo_inbox_events` với trạng thái `RECEIVED | PROCESSING | PROCESSED | FAILED | DEAD_LETTER`, bộ đếm `attempts`, `max_attempts`, `next_retry_at`, `last_error`, `processed_at`.
- Unique index `uq_zalo_inbox_message_id` trên `source_message_id WHERE source_message_id IS NOT NULL` chống nạp trùng sự kiện.
- Index `idx_zalo_inbox_pending` tối ưu truy vấn cho Worker.

---

## 4. API Quản Lý Nhóm Zalo (HCNS Admin – Session + CSRF)

| Method | Endpoint | Mô tả |
| :--- | :--- | :--- |
| `GET` | `/api/zalo-groups` | Liệt kê nhóm (hỗ trợ `?isActive=true\|false&search=...`) |
| `GET` | `/api/zalo-groups/:id` | Chi tiết nhóm theo UUID nội bộ |
| `POST` | `/api/zalo-groups` | Đăng ký nhóm mới (`zaloGroupId`, `name`, `isActive`) |
| `PATCH` / `PUT` | `/api/zalo-groups/:id` | Đổi tên hoặc bật/tắt (`isActive`) nhóm |

---

## 5. Luồng Nhận & Xử Lý Sự Kiện

1. **Webhook (`ZALO_MODE=webhook`):** `POST /api/v1/integrations/zalo/webhook` kiểm tra `X-Bot-Api-Secret-Token` bằng `crypto.timingSafeEqual`. Sau khi xác thực thành công, sự kiện được ghi vào `zalo_inbox_events` trong transaction `BEGIN IMMEDIATE` **trước khi** trả về HTTP `200`. Nếu ghi DB thất bại, API trả lỗi `500` để Zalo biết chưa tiếp nhận.
2. **Polling (`ZALO_MODE=polling`):** `ZaloPollingRunner` gọi `getUpdates({ timeout: 20 })` (tối đa `25s`), lưu ngay vào `zalo_inbox_events` trước khi đánh thức Worker.
3. **Worker & Recovery:** Khi ứng dụng khởi động (`ZALO_MODE !== 'disabled'`), `recoverStaleOnStartup` chuyển mọi bản ghi kẹt ở `PROCESSING` về `FAILED` (hoặc `DEAD_LETTER` nếu hết lượt thử). Worker chỉ đánh dấu `PROCESSED` sau khi toàn bộ xử lý & gửi phản hồi kết thúc không lỗi; lỗi hệ thống được retry theo exponential backoff.
4. **Parser & Business Rules:** Loại bỏ `@BotName` ở đầu câu mà không làm hỏng nội dung trong `Lý do:`, kiểm tra ngày/buổi/lý do, đối chiếu `from.id` với `employees.zalo_user_id` và khớp `[Mã NV]`, sau đó gọi `LeaveRequestService.create()` để áp dụng toàn bộ business rules hiện có.

---

## 6. Kết Quả Kiểm Thử

Chạy sau lần chỉnh sửa cuối cùng:
- `npm run typecheck`: **PASS (0 lỗi)**
- `npm run build`: **PASS (0 lỗi)**
- `npm test`: **PASS – 5 test files, 35/35 tests passed**
  - `tests/zalo-client-and-parser.test.ts` (5 tests)
  - `tests/zalo-integration.test.ts` (6 tests)
  - `tests/database-and-migrations.test.ts` (4 tests)
  - `tests/business-rules.test.ts` (16 tests)
  - `tests/api.integration.test.ts` (4 tests)

---

## 7. Các Giới Hạn Còn Tồn Tại

1. **Auto-Ack trên Long Polling (`getUpdates`):** Zalo Bot API đánh dấu sự kiện đã tiêu thụ ngay khi trả về HTTP response `getUpdates` (không có `offset`/replay). Do đó nếu tiến trình bị crash đột ngột trong khoảng thời gian cực ngắn giữa lúc nhận HTTP response và lúc ghi xong vào SQLite, sự kiện đó có thể bị mất — chế độ Polling **không** đảm bảo exactly-once tuyệt đối khi crash giữa chừng; Production cần dùng Webhook.
2. **Lọc `@mention` / `Reply` phía server Zalo:** Trong nhóm chat, Zalo chỉ đẩy tin nhắn về cho bot khi người dùng `@mention` hoặc `Reply` tin nhắn của bot.
3. **Không tự động đăng ký Webhook:** Hệ thống không tự gọi `setWebhook` khi khởi động; việc cấu hình Webhook trên Production sẽ thực hiện có kiểm soát ở bước triển khai hạ tầng.

---

## 8. Hướng Dẫn Cấu Hình & Chạy Local Trên Linux Omarchy

1. Chạy migration mới để tạo bảng `zalo_inbox_events`:
   ```bash
   npm run db:migrate
   ```
2. Trong `.env` (mặc định an toàn là `ZALO_MODE=disabled`), để thử nghiệm local với Polling:
   ```dotenv
   ZALO_MODE=polling
   ZALO_BOT_TOKEN=<token_cua_bot>
   ZALO_BOT_NAME=Bot quản lý lịch nghỉ
   ZALO_POLLING_TIMEOUT_SECONDS=20
   ```
3. Khởi động backend dev server:
   ```bash
   npm run dev
   ```
4. Đăng nhập tài khoản quản trị HCNS và đăng ký `zgr-...` Group ID vào `POST /api/zalo-groups` để cho phép bot tiếp nhận đơn trong nhóm đó.
