# TASK 04.1 – ZALO BOT API VERIFICATION & INTEGRATION DESIGN

**Dự án:** `Bot_HRMB`  
**Ngày thực hiện:** 18/11/2026  
**Phạm vi:** Nghiên cứu, xác minh khả năng của Zalo Bot Platform API chính thức, đối chiếu với Backend hiện tại và thiết kế kiến trúc Zalo Adapter (chỉ thiết kế, chưa viết code triển khai).

---

## 1. Tài Liệu Tham Chiếu Chính Thức

Các kết luận kỹ thuật trong báo cáo này được đối chiếu từ tài liệu chính thức của **Zalo Bot Platform**:

1. Tổng quan Zalo Bot Platform: [https://docs.zaloplatforms.com/zalo-bot](https://docs.zaloplatforms.com/zalo-bot)
2. Tạo và quản lý Bot (`create_bot`): [https://docs.zaloplatforms.com/docs/BOT/create_bot](https://docs.zaloplatforms.com/docs/BOT/create_bot)
3. API `getMe`: [https://docs.zaloplatforms.com/docs/BOT/apis/getMe](https://docs.zaloplatforms.com/docs/BOT/apis/getMe)
4. API `getUpdates`: [https://docs.zaloplatforms.com/docs/BOT/apis/getUpdates](https://docs.zaloplatforms.com/docs/BOT/apis/getUpdates)
5. API `setWebhook`: [https://docs.zaloplatforms.com/docs/BOT/apis/setWebhook](https://docs.zaloplatforms.com/docs/BOT/apis/setWebhook)
6. API `sendMessage`: [https://docs.zaloplatforms.com/docs/BOT/apis/sendMessage](https://docs.zaloplatforms.com/docs/BOT/apis/sendMessage)

> **Lưu ý phân biệt hệ sinh thái:** Zalo hiện có hai nền tảng API khác nhau là **Zalo Official Account (OA) Open API** (`openapi.zalo.me`) và **Zalo Bot Platform** (`bot-api.zaloplatforms.com`). Tài liệu này chỉ sử dụng **Zalo Bot Platform** chính thức, tuyệt đối không trộn lẫn endpoint của Zalo OA hay các thư viện không chính thức (`zca-js`).

---

## 2. Kết Quả Xác Minh Chi Tiết Từng Khả Năng

### 2.1. Khả năng Bot tham gia và nhận tin nhắn trong nhóm Zalo

| Hạng mục | Kết quả xác minh | Nguồn chính thức |
| :--- | :--- | :--- |
| **Cách tạo Bot & Token** | Tạo qua Mini App **Zalo Bot Creator** (từ OA **Zalo Bot Manager** trên Zalo). Tên bot bắt buộc có tiền tố `Bot` (VD: `Bot HRMB`). Bot Token có định dạng `<bot_id>:<secret>`. | [`create_bot`](https://docs.zaloplatforms.com/docs/BOT/create_bot) |
| **Điều kiện thêm Bot vào nhóm** | Không thể tìm kiếm và thêm bot như tài khoản cá nhân. Cần mở trang thông tin bot trong **Zalo Bot Creator**, chọn mục **"Mời Bot vào nhóm"**, chia sẻ/copy liên kết mời vào nhóm đích. Quản trị viên (Admin/Trưởng nhóm) của nhóm phải bấm vào link và xác nhận *"Thêm Bot vào Nhóm"*. | [`zalo-bot`](https://docs.zaloplatforms.com/zalo-bot), [`create_bot`](https://docs.zaloplatforms.com/docs/BOT/create_bot) |
| **Ý nghĩa `can_join_groups`** | Là trường `boolean` nằm trong object `result` của API `getMe`, cho biết tài khoản bot có được phép tham gia vào các nhóm chat hay không (`true` / `false`). Ví dụ mẫu trong tài liệu trả về `"account_type": "BASIC"` và `"can_join_groups": false`. | [`getMe`](https://docs.zaloplatforms.com/docs/BOT/apis/getMe) |
| **Bot có nhận được tin nhắn của thành viên trong nhóm?** | **Có, nhưng có bộ lọc phía server của Zalo.** Bot **không** nhận toàn bộ mọi tin nhắn chat trong nhóm. Bot chỉ nhận được sự kiện khi thành viên: **(1) `@mention` trực tiếp tên Bot** trong tin nhắn, hoặc **(2) `Reply` (Trả lời/Quote)** một tin nhắn trước đó của Bot. | [`zalo-bot`](https://docs.zaloplatforms.com/zalo-bot) |
| **Giới hạn quyền / loại nhóm** | **Chưa xác minh đầy đủ** từ tài liệu công khai (xem Mục 4). Cần kiểm chứng thực tế bằng Bot Token thật của dự án. | — |

> [!WARNING]
> **Tác động lớn đến trải nghiệm người dùng (UX) trong nhóm:**  
> Vì Zalo Bot chỉ nhận tin nhắn nhóm khi được `@mention` hoặc `Reply`, nếu nhân viên chỉ gõ `/xnt NV001 20/11 Sáng` mà không tag `@Bot...` hoặc không Reply tin nhắn hướng dẫn của bot, máy chủ Zalo sẽ **không** chuyển tiếp tin nhắn đó tới backend `Bot_HRMB`. Điều này cần được xác minh thực tế khi test với bot thật trước khi ban hành hướng dẫn cho nhân viên.

---

### 2.2. API Nhận Tin Nhắn (Webhook & Long Polling)

**Base URL chung của Zalo Bot API:** `https://bot-api.zaloplatforms.com/bot{BOT_TOKEN}/{METHOD}`

Zalo Bot API hỗ trợ 2 cơ chế nhận sự kiện **loại trừ lẫn nhau (mutually exclusive)**:
- Khi đã cấu hình Webhook (`setWebhook`), `getUpdates` sẽ ngừng nhận sự kiện.
- Để chuyển về dùng `getUpdates`, bắt buộc phải gọi `deleteWebhook` trước.

#### A. Webhook (`setWebhook`, `getWebhookInfo`, `deleteWebhook`) – Khuyến nghị cho Production

1. **Đăng ký Webhook (`setWebhook`)** – [`setWebhook`](https://docs.zaloplatforms.com/docs/BOT/apis/setWebhook)
   - **Method & URL:** `POST https://bot-api.zaloplatforms.com/bot{BOT_TOKEN}/setWebhook`
   - **Headers:** `Content-Type: application/json`
   - **Request Body:**
     ```json
     {
       "url": "https://your-domain.com/api/v1/integrations/zalo/webhook",
       "secret_token": "chuoi-bi-mat-tu-8-den-256-ky-tu"
     }
     ```
     - `url` (`string`, bắt buộc): Phải là `HTTPS` công khai có chứng chỉ SSL/TLS hợp lệ.
     - `secret_token` (`string`, 8–256 ký tự): Chuỗi bí mật để xác thực request từ Zalo.
   - **Response thành công:**
     ```json
     {
       "ok": true,
       "result": true
     }
     ```

2. **Kiểm tra & Gỡ Webhook (`getWebhookInfo`, `deleteWebhook`)**
   - `POST /bot{BOT_TOKEN}/getWebhookInfo` (body `{}`) → `{ "ok": true, "result": { "url": "...", "updated_at": 1749633372026 } }`
   - `POST /bot{BOT_TOKEN}/deleteWebhook` (body `{}`) → `{ "ok": true, "result": { "url": "", "updated_at": 1749538250568 } }`

3. **Cơ chế xác thực Webhook từ Zalo gửi về Backend**
   - Mỗi HTTP `POST` đẩy sự kiện về Webhook URL của `Bot_HRMB` đều đính kèm header:
     `X-Bot-Api-Secret-Token: <secret_token>`
   - Backend xác thực bằng cách so sánh hằng thời gian (`crypto.timingSafeEqual`) giá trị header này với `ZALO_WEBHOOK_SECRET` cấu hình trong biến môi trường. Nếu không khớp → trả `403 Forbidden` (không xử lý payload).

#### B. Long Polling (`getUpdates`) – Khuyến nghị cho Local / Development

- **Tài liệu:** [`getUpdates`](https://docs.zaloplatforms.com/docs/BOT/apis/getUpdates)
- **Method & URL:** `POST https://bot-api.zaloplatforms.com/bot{BOT_TOKEN}/getUpdates`
- **Headers:** `Content-Type: application/json`
- **Request Body:**
  ```json
  {
    "timeout": 30
  }
  ```
  - `timeout` (`integer | string`, tùy chọn): Thời gian chờ long-polling tính theo giây (mặc định `30`).
- **Response mẫu:**
  ```json
  {
    "ok": true,
    "result": {
      "event_name": "message.text.received",
      "message": {
        "from": {
          "id": "6ede9afa66b88fe6d6a9",
          "display_name": "Ted",
          "is_bot": false
        },
        "chat": {
          "id": "6ede9afa66b88fe6d6a9",
          "chat_type": "PRIVATE"
        },
        "text": "Xin chào",
        "message_id": "2d758cb5e222177a4e35",
        "date": 1750316131602
      }
    }
  }
  ```
  *(Lưu ý: Khác với Telegram trả về mảng `result: [...]` kèm `update_id`, tài liệu `getUpdates` của Zalo Bot API trả về trực tiếp một object `result` chứa `event_name` và `message`).*

#### C. Cấu trúc Payload Sự kiện & Các loại Event

- **Các `event_name` đã được xác nhận:**
  - `message.text.received`: Tin nhắn văn bản (sự kiện chính dùng cho lệnh `/xnt`, `/xnp`, `/xnol`, `/xnb`).
  - `message.image.received`: Tin nhắn hình ảnh.
  - `message.sticker.received`: Tin nhắn sticker.
  - `message.voice.received`: Tin nhắn thoại.
  - `message.unsupported.received`: Loại tin nhắn chưa hỗ trợ.
- **Các trường định danh quan trọng trong `message`:**
  - `message.message_id` (`string`): Mã định danh duy nhất của tin nhắn (dùng làm `sourceMessageId` chống trùng lặp).
  - `message.date` (`number`): Epoch timestamp (milliseconds).
  - `message.from.id` (`string`): Zalo User ID của người gửi.
  - `message.from.display_name` (`string`): Tên hiển thị của người gửi.
  - `message.from.is_bot` (`boolean`): Cờ phân biệt bot hay người dùng thật.
  - `message.chat.chat_type` (`"PRIVATE" | "GROUP"`): Ngữ cảnh cuộc hội thoại.
  - `message.chat.id` (`string`): ID cuộc hội thoại (với `GROUP`, đây là Group ID của nhóm Zalo).
  - `message.text` (`string`): Nội dung văn bản tin nhắn.

---

### 2.3. API Kiểm Tra Thông Tin Bot (`getMe`)

- **Tài liệu:** [`getMe`](https://docs.zaloplatforms.com/docs/BOT/apis/getMe)
- **Method & URL:** `POST https://bot-api.zaloplatforms.com/bot{BOT_TOKEN}/getMe` (body `{}`)
- **Response mẫu:**
  ```json
  {
    "ok": true,
    "result": {
      "id": "1459232241454765289",
      "account_name": "bot.VDKyGxQvc",
      "account_type": "BASIC",
      "can_join_groups": false
    }
  }
  ```

---

### 2.4. API Gửi Tin Nhắn (`sendMessage`)

- **Tài liệu:** [`sendMessage`](https://docs.zaloplatforms.com/docs/BOT/apis/sendMessage)
- **Method & URL:** `POST https://bot-api.zaloplatforms.com/bot{BOT_TOKEN}/sendMessage`
- **Headers:** `Content-Type: application/json`
- **Request Body:**
  | Tham số | Kiểu | Bắt buộc | Giới hạn / Mô tả |
  | :--- | :--- | :--- | :--- |
  | `chat_id` | `string` | Có | ID người nhận (`PRIVATE`) hoặc ID nhóm (`GROUP`), lấy trực tiếp từ `message.chat.id`. |
  | `text` | `string` | Có | Nội dung phản hồi, độ dài **1 – 2000 ký tự**. |
  | `parse_mode` | `string` | Không | Hỗ trợ `"markdown"` hoặc `"html"`. |
  | `text_styles` | `array` | Không | Danh sách cấu hình định dạng rich text trên văn bản thô. |
- **Response thành công:**
  ```json
  {
    "ok": true,
    "result": {
      "message_id": "82599fa32f56d00e8941",
      "date": 1749632637199
    }
  }
  ```
- **Gửi vào nhóm hay chỉ chat riêng & Cách phản hồi đúng nhóm:**
  - `sendMessage` hỗ trợ cả chat riêng lẫn nhóm chat thông qua tham số `chat_id`.
  - Khi nhận sự kiện từ một nhóm có `message.chat.chat_type === "GROUP"`, hệ thống chỉ cần lấy `message.chat.id` truyền vào `chat_id` của `sendMessage` để phản hồi về đúng nhóm đã gửi yêu cầu.
  - Khi HCNS duyệt/từ chối đơn trên Dashboard sau này, Backend có thể đọc `leave_requests.zalo_group_id` → ánh xạ sang `zalo_groups.zalo_group_id` → gọi `sendMessage` để báo kết quả về đúng nhóm (hoặc báo riêng nếu sau này mở rộng).

---

## 3. Vận Hành & Bảo Mật

### 3.1. Xử lý Duplicate Event (Idempotency)
- SQLite hiện tại của `Bot_HRMB` **đã có sẵn** ràng buộc duy nhất:
  `UNIQUE INDEX uq_leave_requests_source_message ON leave_requests(source, source_message_id) WHERE source_message_id IS NOT NULL`
- Và [`LeaveRequestService.create`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/services/leave-request.service.ts) **đã kiểm tra** `findBySourceMessage('ZALO', message_id)` trong transaction `BEGIN IMMEDIATE`, trả về `outcome: 'DUPLICATE_MESSAGE'`.
- **Quy tắc tại Adapter:** Khi nhận `DUPLICATE_MESSAGE`, Webhook handler trả `200 OK` cho Zalo và **không** gọi `sendMessage` phản hồi lần 2 vào nhóm để tránh spam.

### 3.2. Retry, Timeout & Xử lý Lỗi API
- **Phản hồi Webhook:** Endpoint Webhook cần trả về `200 OK` nhanh nhất có thể (dưới 2 giây) sau khi xác thực `X-Bot-Api-Secret-Token` và xác nhận nhận payload hợp lệ, tránh để Zalo Server đánh dấu timeout và retry hàng loạt. Vì SQLite (`better-sqlite3`) xử lý đồng bộ rất nhanh (< 5 ms), phần tiếp nhận & lưu DB chạy trong request hoặc đẩy việc gọi `sendMessage` ra bất đồng bộ có kiểm soát lỗi.
- **Cấu hình Timeout gọi ra (Outbound HTTP):**
  - `getMe` / `setWebhook` / `sendMessage`: timeout `10.000 ms`.
  - `getUpdates`: timeout `35.000 ms` (lớn hơn tham số `timeout: 30` giây).
- **Xử lý lỗi Zalo Bot API (`ok: false`):**
  - Tài liệu ghi nhận cấu trúc lỗi `{ ok: false, error_code, description }` cùng mã lỗi `error_code = -32` / HTTP `429` khi vượt rate limit (kèm header `X-RateLimit-Limit`, `X-RateLimit-Remain`).
  - **Chiến lược Retry:** Chỉ retry với backoff tăng dần (ví dụ tối đa 3 lần: 1s → 2s → 4s) cho lỗi mạng, `5xx`, hoặc `429` / `error_code = -32`. Tuyệt đối **không** retry lỗi `400` (sai tham số/chat_id không hợp lệ) hoặc `401` (sai token).
  - **Cắt đoạn tin nhắn:** Nếu thông báo phản hồi vượt 2000 ký tự, Adapter phải tự động cắt nhỏ hoặc rút gọn trước khi gọi `sendMessage`.

### 3.3. Bảo mật Bot Token & Webhook Secret
- `ZALO_BOT_TOKEN` và `ZALO_WEBHOOK_SECRET` chỉ lưu trong `.env` (đã được `.gitignore` loại trừ khỏi Git), tuyệt đối không hardcode, không commit.
- Vì `BOT_TOKEN` nằm trực tiếp trên URL path (`https://bot-api.zaloplatforms.com/bot{BOT_TOKEN}/...`), mọi logger (Pino/Fastify) và error handler phải **che/redact URL** trước khi ghi log khi gọi API thất bại.
- Kiểm tra `X-Bot-Api-Secret-Token` bằng `crypto.timingSafeEqual` để chống timing attack.

### 3.4. Chiến lược chạy Local và Production
| Môi trường | Cơ chế nhận tin | Cấu hình đề xuất |
| :--- | :--- | :--- |
| **Local / Dev** | `getUpdates` (Long Polling) hoặc Tunnel HTTPS (Cloudflare Tunnel / ngrok) + `setWebhook` | Biến môi trường `ZALO_MODE=polling` (hoặc `disabled` khi chạy test API/DB). Nếu chuyển sang `polling`, gọi `deleteWebhook` trước khi khởi động vòng lặp polling. |
| **Production (VPS/Cloud)** | `Webhook` qua HTTPS | Đặt ứng dụng Fastify sau Reverse Proxy (Nginx / Caddy / Cloudflare Tunnel) có TLS hợp lệ. Cấu hình `ZALO_MODE=webhook` và dùng lệnh CLI chuyên biệt (VD: `npm run zalo:webhook:set`) để đăng ký URL + `secret_token`. |

---

## 4. Những Điểm Chưa Xác Minh Được (Cần Test Thực Tế)

Các điểm sau **không có mô tả chi tiết** trong tài liệu công khai của `docs.zaloplatforms.com` và **không được tự suy đoán**:

1. **Điều kiện bật `can_join_groups: true`:** Tài liệu `getMe` chỉ đưa mẫu `"account_type": "BASIC"` và `"can_join_groups": false`, chưa nêu rõ cần thao tác cài đặt gì trong Zalo Bot Creator hay phải nâng cấp `account_type` để có `can_join_groups: true`.
2. **Giới hạn chi tiết của nhóm Zalo:** Tài liệu chưa công bố số lượng nhóm tối đa bot có thể tham gia, có hỗ trợ Nhóm Cộng Đồng (Community) hay không, và có chế độ cho phép bot đọc toàn bộ tin nhắn nhóm mà không cần `@mention` hay không.
3. **Cấu trúc chính xác của `message.text` khi `@mention` trong nhóm:** Chưa xác minh được `message.text` nhận về có còn giữ tiền tố `@TenBot ` hay đã được server cắt bỏ, và có trường `mentions` / `reply_to_message` đi kèm hay không.
4. **Cơ chế xác nhận (ack) của `getUpdates`:** Do `getUpdates` của Zalo Bot API không thấy tài liệu đề cập tham số `offset`, cần test thực tế để chắc chắn mỗi sự kiện chỉ được trả về 1 lần và không bị lặp hoặc mất khi polling lại.
5. **Chính sách Retry Webhook & Rate Limit cụ thể:** Tài liệu Zalo Bot chưa công bố chính xác khoảng thời gian retry của Zalo Server khi webhook lỗi, cũng như con số quota request/phút cụ thể cho gói `BASIC`.
6. **Khả năng Quote-Reply / Tag User khi bot gửi vào nhóm:** Tài liệu `sendMessage` chỉ liệt kê `chat_id`, `text`, `parse_mode`, `text_styles`; chưa thấy hỗ trợ `reply_to_message_id` hay cú pháp tag `[@user_id]` như bên Zalo OA.

---

## 5. Rủi Ro Và Giới Hạn

| # | Rủi ro / Giới hạn | Mức độ | Biện pháp giảm thiểu |
| :- | :--- | :--- | :--- |
| 1 | **`can_join_groups` mặc định `false` ở tài khoản `BASIC`** | **Cao (Blocker tiềm ẩn)** | Phải gọi `POST /getMe` kiểm tra Bot Token thật ngay trước Task 04.2. Nếu `false`, liên hệ/kiểm tra cấu hình trên Zalo Bot Creator. |
| 2 | **Nhân viên quên `@mention` hoặc `Reply` bot trong nhóm** | **Cao (UX)** | Ghim tin nhắn hướng dẫn mẫu cú pháp kèm nhắc nhở `@Bot...` tại đầu các nhóm HCNS; nếu Zalo hỗ trợ chế độ đọc toàn bộ nhóm, ưu tiên bật lên. |
| 3 | **Webhook URL không có HTTPS hoặc trả lỗi > 2s** | **Trung bình** | Bắt buộc triển khai HTTPS qua Nginx/Caddy/Cloudflare Tunnel; Webhook handler phản hồi `200 OK` sớm. |
| 4 | **Rò rỉ `BOT_TOKEN` trong stack trace / access log** | **Cao (Bảo mật)** | Bọc `ZaloBotClient` để sanitize/redact token khỏi mọi thông báo lỗi và log trước khi ném exception. |
| 5 | **Nhân viên chưa liên kết `zalo_user_id` hoặc gửi hộ người khác** | **Trung bình** | Đối chiếu cả `zalo_user_id` từ `message.from.id` và `[Mã NV]` trong cú pháp tin nhắn (chi tiết tại Mục 6). |

---

## 6. Đối Chiếu Với Backend Hiện Tại Của `Bot_HRMB`

Kiểm tra trực tiếp mã nguồn hiện tại cho thấy nền tảng DB và Domain Service đã chuẩn bị rất tốt cho Zalo Adapter, nhưng có **3 điểm cần bổ sung kết nối** ở bước triển khai (không thay đổi business rules đã chốt ở Task 02 & Task 03):

### 6.1. Ánh xạ Zalo User ID (`message.from.id`) với `Employee`
- **Hiện trạng:**
  - Bảng `employees` trong [`001_initial_schema.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/database/migrations/001_initial_schema.ts) đã có cột `zalo_user_id TEXT UNIQUE`.
  - [`EmployeeRepository.findByZaloUserId`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/repositories/employee.repository.ts#L69-L74) và [`EmployeeService.findByZaloUserId`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/services/employee.service.ts#L92-L94) **đã tồn tại**.
  - Tuy nhiên, [`LeaveRequestService.create`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/services/leave-request.service.ts#L80) nhận `employeeCode` để tra cứu nhân viên.
- **Thiết kế đối chiếu khi nhận tin nhắn Zalo:**
  1. Adapter tra cứu nhân viên theo `zaloUserId = message.from.id`.
  2. **Trường hợp chưa có nhân viên gắn `zalo_user_id` này:** Bot phản hồi vào nhóm: *"Tài khoản Zalo của bạn chưa được liên kết với hồ sơ nhân viên. Vui lòng liên hệ HCNS để cập nhật Zalo User ID (`<from.id>`)."* — **không** tự ý tạo đơn hay tự gán ID.
  3. **Trường hợp đã gắn `zalo_user_id`:** Đối chiếu `employee.employeeCode` với `[Mã NV]` người dùng gõ trong lệnh (`/xnt [Mã NV] ...`). Nếu không khớp → từ chối với lý do mã nhân viên không khớp tài khoản Zalo đang gửi (chống gửi đơn hộ/mạo danh).

### 6.2. Ánh xạ Group ID (`message.chat.id`) với `zalo_groups`
- **Hiện trạng & Khoảng trống phát hiện:**
  - Bảng `zalo_groups` trong [`001_initial_schema.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/database/migrations/001_initial_schema.ts#L50-L57) có `id` (UUID nội bộ) và `zalo_group_id TEXT NOT NULL UNIQUE` (ID nhóm từ Zalo), kèm `is_active`.
  - Bảng `leave_requests.zalo_group_id` tham chiếu khóa ngoại tới `zalo_groups(id)` (UUID nội bộ).
  - **Điểm thiếu hiện tại:** Chưa có `ZaloGroupRepository` / `ZaloGroupService` và API quản lý nhóm. Hàm [`LeaveRequestRepository.zaloGroupExists(id)`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/repositories/leave-request.repository.ts#L96-L98) hiện kiểm tra theo cột `id` (UUID), chưa kiểm tra `zalo_group_id` từ Zalo hay cờ `is_active = 1`.
- **Thiết kế bổ sung:**
  - Khi triển khai Task 04.2, cần tạo `ZaloGroupRepository` (tìm theo `zalo_group_id`, kiểm tra `is_active = 1`) và `ZaloGroupService` (+ endpoints quản trị cho HCNS thêm/bật/tắt nhóm Zalo).
  - Nếu `message.chat.chat_type === 'GROUP'` đến từ một `chat.id` **chưa đăng ký** hoặc `is_active = 0`: Adapter bỏ qua (hoặc ghi log cảnh báo), **không** tạo đơn nghỉ phép (Allowlist Policy).
  - Nếu hợp lệ: truyền `zaloGroup.id` (UUID nội bộ) vào `LeaveRequestService.create({ ..., zaloGroupId: zaloGroup.id })`.
  - Nếu `message.chat.chat_type === 'PRIVATE'`: Không nhận đơn qua chat riêng (hoặc từ chối lịch sự hướng dẫn gửi vào nhóm HCNS), giữ đúng phạm vi MVP "nhiều nhóm Zalo dùng chung một hệ thống".

### 6.3. Luồng tiếp nhận lệnh `/xnt`, `/xnp`, `/xnol`, `/xnb`
Theo mẫu đã xác nhận ở Task 02 & Task 03:
- **Nghỉ tuần (`WEEKLY`):** `/xnt [Mã NV] [Ngày/Tháng] [Sáng/Chiều]`
- **Nghỉ phép (`ANNUAL`):** `/xnp [Mã NV] [Ngày hoặc Khoảng ngày] [Buổi] Lý do: [Nội dung]`
- **Nghỉ không lương (`UNPAID`):** `/xnol [Mã NV] [Ngày] Lý do: [Nội dung]`
- **Nghỉ bù (`COMPENSATORY`):** `/xnb [Mã NV] [Ngày] Lý do: [Nội dung]`

Nếu tin nhắn thiếu trường bắt buộc (ví dụ quên `Lý do:` với `/xnp`, `/xnol`, `/xnb`, hoặc sai ngày/buổi): `ZaloCommandParser` trả về thông báo lỗi cú pháp cụ thể và gọi `sendMessage` hướng dẫn nhân viên gửi lại đúng mẫu — **không** tạo bản ghi nháp trong DB.

---

## 7. Sơ Đồ Luồng Tích Hợp Đề Xuất

```mermaid
flowchart TD
    A["Nhân viên nhắn lệnh trong nhóm Zalo (@mention hoặc Reply bot)"] --> B{"Cơ chế nhận"}
    B -- "Production (Webhook)" --> C["POST /api/v1/integrations/zalo/webhook"]
    B -- "Local (Polling)" --> D["ZaloPollingWorker (POST /getUpdates)"]
    C --> E{"Kiểm tra header\nX-Bot-Api-Secret-Token"}
    E -- "Sai / Thiếu" --> E1["Trả 403 Forbidden & dừng"]
    E -- "Hợp lệ" --> F["Trả 200 OK sớm cho Zalo"]
    F --> G["ZaloEventRouter"]
    D --> G

    G --> H{"event_name ==\nmessage.text.received\n& chat_type == GROUP?"}
    H -- "Không / Tin từ Bot" --> H1["Bỏ qua (No-op)"]
    H -- "Đúng" --> I["Tra cứu zalo_groups\ntheo zalo_group_id & is_active=1"]
    I -- "Nhóm không hợp lệ" --> H1
    I -- "Nhóm hợp lệ" --> J["ZaloCommandParser\n(/xnt, /xnp, /xnol, /xnb)"]

    J -- "Không phải lệnh" --> H1
    J -- "Thiếu thông tin / Sai mẫu" --> K["sendMessage(chat_id): Hướng dẫn sửa mẫu"]
    J -- "Hợp lệ" --> L["Tra cứu Employee theo zalo_user_id\n& khớp mã NV"]

    L -- "Chưa liên kết / Không khớp / Ngừng HĐ" --> K2["sendMessage(chat_id): Báo lỗi liên kết/quyền"]
    L -- "Hợp lệ" --> M["LeaveRequestService.create(source='ZALO',\nsourceMessageId=message_id, ...)"]

    M -- "DUPLICATE_MESSAGE" --> H1
    M -- "Conflict / Validation / BusinessRuleError" --> K3["sendMessage(chat_id): Trả thông báo lỗi tiếng Việt"]
    M -- "WEEKLY_AUTO_APPROVED" --> R1["sendMessage(chat_id): Đã gửi & Được chấp thuận"]
    M -- "WEEKLY_AUTO_REJECTED" --> R2["sendMessage(chat_id): Đã gửi & Bị từ chối (vượt 1 buổi/tuần)"]
    M -- "PENDING_APPROVAL" --> R3["sendMessage(chat_id): Đã gửi & Đang chờ xử lý (chờ HCNS)"]
```

---

## 8. Kiến Trúc Zalo Adapter Phù Hợp Với Backend Hiện Tại

Dựa trên cấu trúc Clean / Layered Architecture hiện có (`config` → `routes` → `controllers` → `services` → `repositories` → `domain`), đề xuất đặt toàn bộ phần tích hợp Zalo thành một **Inbound/Outbound Adapter** tách biệt, không làm phình to hay thay đổi logic trong `src/domain/` và `src/services/leave-*.ts`:

```text
src/
├── integrations/
│   └── zalo/
│       ├── zalo.types.ts            # Kiểu dữ liệu payload Zalo Bot API (getMe, webhook, sendMessage)
│       ├── zalo.client.ts           # HTTP client gọi bot-api.zaloplatforms.com (fetch/undici, timeout, retry, redact token)
│       ├── zalo.parser.ts           # Parser thuần cho @mention + /xnt, /xnp, /xnol, /xnb (dễ unit test 100%)
│       ├── zalo.formatter.ts        # Format thông báo tiếng Việt (4 trạng thái chuẩn, cắt <2000 ký tự)
│       ├── zalo.webhook-handler.ts  # Xử lý sự kiện từ Webhook hoặc Polling thống nhất qua 1 pipeline
│       └── zalo.polling.ts          # Worker Long Polling cho môi trường Local (chỉ chạy khi ZALO_MODE=polling)
├── repositories/
│   └── zalo-group.repository.ts     # CRUD & lookup bảng zalo_groups theo zalo_group_id + is_active
├── services/
│   └── zalo-group.service.ts        # Quản lý danh sách nhóm Zalo được phép (cho HCNS Dashboard)
├── controllers/
│   ├── zalo-webhook.controller.ts   # Verify X-Bot-Api-Secret-Token, trả 200 OK, gọi ZaloWebhookHandler
│   └── zalo-group.controller.ts     # REST API quản lý zalo_groups (Session + CSRF)
└── routes/
    ├── zalo-webhook.routes.ts       # Public route: POST /api/v1/integrations/zalo/webhook (miễn CSRF)
    └── zalo-group.routes.ts         # Protected routes: /api/v1/zalo-groups
```

### Nguyên tắc kiến trúc quan trọng:
1. **Không thay đổi Core Domain:** `ZaloWebhookHandler` chỉ là một *caller* gọi tới `LeaveRequestService.create()` với `source: 'ZALO'` giống hệt cách HTTP Controller gọi với `source: 'ADMIN'`. Mọi rule về `WEEKLY` (1 buổi/tuần), `ANNUAL` (chỉ trừ khi duyệt), đơn quá khứ vào `PENDING`, idempotency `source_message_id` đều được tái sử dụng nguyên vẹn.
2. **Webhook miễn CSRF cookie nhưng bắt buộc Secret Token:** Route `/api/v1/integrations/zalo/webhook` không đi qua middleware session/CSRF của trình duyệt, thay vào đó dùng middleware riêng xác thực `X-Bot-Api-Secret-Token`.
3. **Khởi động an toàn theo `ZALO_MODE`:**
   - `disabled` (mặc định khi test/chưa cấu hình token): Không gọi Zalo API.
   - `polling`: Chạy `ZaloPollingWorker` trong background (chỉ dev/local).
   - `webhook`: Chỉ mở route nhận Webhook (khuyến nghị production).

---

## 9. Kết Luận GO / NO-GO Cho Bước Triển Khai Tiếp Theo

**Kết luận:** **CONDITIONAL GO (ĐỦ ĐIỀU KIỆN TRIỂN KHAI CÓ ĐIỀU KIỆN)**

1. **Về mặt kiến trúc & API:** **GO.** Zalo Bot Platform cung cấp đầy đủ API chính thức (`getMe`, `setWebhook`, `getUpdates`, `sendMessage`), hỗ trợ group chat qua `chat_id` và xác thực webhook qua `X-Bot-Api-Secret-Token`, tương thích hoàn toàn với Node.js + TypeScript + Fastify + SQLite hiện tại của `Bot_HRMB`.
2. **Điều kiện bắt buộc trước khi viết code triển khai (Task 04.2):**
   - Thực hiện **Smoke Test thủ công** với `BOT_TOKEN` thật của dự án:
     1. Gọi `POST /getMe` xác nhận trường `can_join_groups` có bằng `true` hay không.
     2. Mời bot vào 1 nhóm Zalo thử nghiệm, gửi tin nhắn `@mention` và tin nhắn thường để xác nhận chính xác payload `GROUP` thực tế (`chat.id`, `from.id`, `message.text`) và hành vi lọc `@mention` của Zalo Server.
     3. Xác nhận hành vi `getUpdates` khi nhận nhiều tin nhắn liên tiếp ở môi trường local.
