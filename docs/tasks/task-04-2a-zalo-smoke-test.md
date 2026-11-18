# TASK 04.2A – ZALO BOT SMOKE TEST REPORT

**Dự án:** `Bot_HRMB`  
**Ngày thực hiện:** 18/11/2026  
**Người thực hiện & kiểm thử:** AI Agent (Antigravity) & Quản trị viên (User)  
**Tài liệu liên quan:**
- [Task 04.1 Zalo Bot API Verification](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/docs/tasks/task-04-1-zalo-api-verification.md)
- [Task 03 Implementation](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/docs/tasks/task-03-implementation.md)

---

## 1. Môi Trường Và Cách Thức Kiểm Thử

- **Môi trường chạy:** Linux x86_64 (Arch Linux / Omarchy Linux), Node.js `v26.8.2`, TypeScript `5.9.3`.
- **Bot Token:** Được cấu hình trong `.env` (`ZALO_BOT_TOKEN`), không in hoặc ghi vào báo cáo/Git.
- **API Endpoint:** Chính thức từ Zalo Bot Platform: `https://bot-api.zaloplatforms.com/bot<TOKEN>/`
- **Công cụ kiểm thử độc lập:** [`scripts/zalo-smoke-test.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/scripts/zalo-smoke-test.ts) (tự động sanitize/redact token khỏi log và console).
- **Thực thể Zalo tham gia test thực tế:**
  - Bot Zalo: Tài khoản `bot.MVfRUxHu`, tên hiển thị `Bot quản lý lịch nghỉ`.
  - Nhóm Zalo thử nghiệm: Nhóm *"Test bot zalo"* (4 thành viên).
  - Định danh nhóm (Zalo Group ID): `zgr-fe711974321adb44820b`.
  - Người dùng thử nghiệm: `Nguyễn Nhật Minh` (Zalo User ID: `e4ddbe70f3271a794336`).

---

## 2. Bảng Tổng Hợp Kết Quả Từng Bước

| # | Hạng mục kiểm chứng | Kết quả | Ghi chú bằng chứng |
| :- | :--- | :---: | :--- |
| 1 | Gọi `getMe`, xác thực token và kiểm tra quyền nhóm | **PASS** | `ok: true`, `account_type: "BASIC"`, **`can_join_groups: true`**. |
| 2 | Mời Bot vào nhóm Zalo thử nghiệm | **PASS** | Lấy link từ Zalo Bot Creator, Admin nhóm xác nhận thêm Bot vào nhóm *"Test bot zalo"*. |
| 3 | Gửi tin nhắn thử trong nhóm (@mention & Reply) | **PASS** | Gửi `@Bot quản lý lịch nghỉ m chào t câu em` và gửi tiếp `@Bot quản lý lịch nghỉ Tốt rồi`. |
| 4 | Thu thập payload thực tế (Group & Private) | **PASS** | Bắt được đầy đủ payload thực tế cả 2 loại `PRIVATE` và `GROUP` qua `getUpdates`. |
| 5 | `sendMessage` phản hồi tự động vào đúng nhóm | **PASS** | Bot phản hồi thành công vào `zgr-fe711974321adb44820b`, trả về `message_id: 1b7315c6...` và `message_id: 3631811b...`. |
| 6 | Kiểm tra cơ chế Polling `getUpdates` | **PASS** | Cơ chế tự động xác nhận (Auto-ack), không lặp lại tin cũ, trả về `408 Request timeout` khi hết chu kỳ chờ. |

---

## 3. Phản Hồi Thực Tế Của API `getMe` (Đã Sanitize)

Gọi `POST https://bot-api.zaloplatforms.com/bot<TOKEN>/getMe`:

```json
{
  "ok": true,
  "result": {
    "id": "1906****7257",
    "account_name": "bot.MVfRUxHu",
    "account_type": "BASIC",
    "can_join_groups": true
  }
}
```

> [!IMPORTANT]
> **Phát hiện quan trọng:** Mặc dù tài khoản ở cấp độ `account_type: "BASIC"`, cờ `can_join_groups` thực tế trả về là **`true`**. Điều này giải tỏa hoàn toàn rủi ro blocker lớn nhất đã nêu trong tài liệu Task 04.1 (về việc tài khoản Basic có thể bị chặn tham gia nhóm).

---

## 4. Payload Thực Tế Thu Thập Được (Đã Sanitize)

### 4.1. Payload Tin Nhắn Nhóm (`GROUP`)

Khi người dùng gửi tin nhắn `@Bot quản lý lịch nghỉ m chào t câu em` trong nhóm *"Test bot zalo"*, `getUpdates` nhận được payload thực tế như sau:

```json
{
  "ok": true,
  "result": {
    "message": {
      "chat": {
        "id": "zgr-fe711974321adb44820b",
        "chat_type": "GROUP"
      },
      "text": "@Bot quản lý lịch nghỉ m chào t câu em",
      "message_id": "040a69fb420d1054491b",
      "date": 1794992113433,
      "message_type": "CHAT_TEXT",
      "from": {
        "id": "e4ddbe70f3271a794336",
        "is_bot": false,
        "display_name": "Nguyễn Nhật Minh"
      }
    },
    "event_name": "message.text.received"
  },
  "error_code": 0
}
```

### 4.2. Payload Tin Nhắn Riêng 1-1 (`PRIVATE`)

Khi người dùng mở khung chat riêng 1-1 với Bot và gửi `hello`:

```json
{
  "ok": true,
  "result": {
    "message": {
      "chat": {
        "id": "e4ddbe70f3271a794336",
        "chat_type": "PRIVATE"
      },
      "text": "hello",
      "message_id": "31e8174a0bbc59e500aa",
      "date": 1794992098999,
      "message_type": "CHAT_TEXT",
      "from": {
        "id": "e4ddbe70f3271a794336",
        "is_bot": false,
        "display_name": "Nguyễn Nhật Minh"
      }
    },
    "event_name": "message.text.received"
  },
  "error_code": 0
}
```

### 4.3. Phân Tích Cấu Trúc Payload Thực Tế So Với Dự Đoán

1. **`event_name`**: Giá trị là `"message.text.received"` (khớp 100% tài liệu thiết kế).
2. **`chat.id`**:
   - Đối với nhóm: Mang tiền tố `zgr-` (ví dụ `zgr-fe711974321adb44820b`). Cần lưu giá trị này vào cột `zalo_groups.zalo_group_id`.
   - Đối với chat 1-1: Trùng khớp với `from.id` (ví dụ `e4ddbe70f3271a794336`).
3. **`chat.chat_type`**: Chuẩn hóa chính xác 2 giá trị `"GROUP"` và `"PRIVATE"`.
4. **`from.id`**: Zalo User ID duy nhất của người gửi. Giá trị này khớp với cột `employees.zalo_user_id` trong DB.
5. **`from.display_name`**: Tên hiển thị Zalo của người gửi (`Nguyễn Nhật Minh`).
6. **`message.text`**:
   - Trong nhóm chat, chuỗi văn bản **giữ nguyên phần `@tên_bot` ở đầu chuỗi** (ví dụ: `"@Bot quản lý lịch nghỉ m chào t câu em"`).
   - *Hệ quả cho Task 04.2B:* Bộ `ZaloCommandParser` bắt buộc phải có bước strip/loại bỏ tiền tố `@...` trước khi phân tích các lệnh `/xnt`, `/xnp`, `/xnol`, `/xnb`.
7. **`message.message_type`**: Trường mới ghi nhận từ thực tế mang giá trị `"CHAT_TEXT"`.

---

## 5. Kết Quả Gửi Tin Nhắn Phản Hồi (`sendMessage`)

### 5.1. Phản Hồi Thành Công Vào Nhóm Chat

Gọi `POST /bot<TOKEN>/sendMessage` với payload:
```json
{
  "chat_id": "zgr-fe711974321adb44820b",
  "text": "[Bot_HRMB Smoke Test] Xin chào! Bot đã nhận được tin nhắn... Phản hồi thành công vào khung chat!"
}
```

Response trả về từ Zalo Server:
```json
{
  "ok": true,
  "result": {
    "message_id": "1b7315c63e306c693526",
    "date": 1794992113514,
    "message_type": "CHAT_TEXT"
  },
  "error_code": 0
}
```
Tin nhắn đã xuất hiện tức thì trong nhóm Zalo của các thành viên.

### 5.2. Kiểm Tra Kiểm Soát Lỗi Khi `chat_id` Không Hợp Lệ

Khi gọi `sendMessage` tới một `chat_id` chưa từng kích hoạt hoặc không tồn tại:
```json
{
  "ok": false,
  "description": "The chat_id is invaild",
  "error_code": 410
}
```
Zalo Bot API trả về mã lỗi `410` kèm thông báo `The chat_id is invaild`.

---

## 6. Kết Quả Kiểm Tra Polling & Giới Hạn Phát Hiện Được

1. **Cơ chế xác nhận tự động (Auto-Ack):**
   - Khi `getUpdates` trả về 1 sự kiện thành công, sự kiện đó ngay lập tức được hệ thống Zalo đánh dấu là đã phân phối.
   - Các lượt gọi `getUpdates` tiếp theo **không bị lặp lại sự kiện cũ**, mà sẽ chờ sự kiện mới. Không cần truyền tham số `offset` hay `update_id`.
2. **Hành vi khi không có sự kiện:**
   - Server Zalo giữ kết nối trong khoảng `timeout` truyền vào.
   - Khi hết thời gian chờ mà không có sự kiện mới, API trả về mã lỗi 408:
     ```json
     {
       "ok": false,
       "description": "Request timeout",
       "error_code": 408
     }
     ```
3. **Giới hạn Timeout của Gateway/Proxy:**
   - Khi cấu hình `timeout: 60`, Gateway/Reverse Proxy phía trước Zalo API ngắt kết nối trước (sau ~30–40s) và trả về HTML `504 Gateway Timeout`.
   - **Khuyến nghị kỹ thuật:** Tham số `timeout` khi gọi `getUpdates` phải được đặt `<= 25` giây (lý tưởng là `20` giây).
4. **Trạng thái Webhook hiện tại của Bot:**
   - Khi gọi `testWebhook`, Zalo API trả về:
     `{ ok: false, description: "No webhook url is configured for this bot. Call setWebhook first.", error_code: 400 }`
   - Xác nhận: Bot hiện tại chưa cấu hình Webhook URL, đang ở chế độ Polling sạch, sẵn sàng cho cả hai hình thức nhận tin.

---

## 7. Rủi Ro Còn Tồn Tại & Biện Pháp Xử Lý

| Rủi ro | Mức độ | Biện pháp kỹ thuật cho Task 04.2B |
| :--- | :---: | :--- |
| **Không đệm tin nhắn khi offline** | Trung bình | Ở môi trường Production cần dùng **Webhook** (HTTPS) thay vì Polling để đảm bảo nhận sự kiện tức thì và được Zalo retry khi có sự cố. |
| **Tiền tố `@mention` trong văn bản** | Thấp | Cần xây dựng Regex chuẩn trong `ZaloCommandParser`: `^@[\w\s\u00C0-\u1EF9]+(?:\s+)(/(?:xnt|xnp|xnol|xnb).*)` để bóc tách chính xác phần lệnh. |
| **Nhóm Zalo chưa kích hoạt (Chưa có trong `zalo_groups`)** | Thấp | `ZaloGroupRepository` sẽ kiểm tra `is_active = 1` của `chat.id` (`zgr-...`). Nếu nhóm chưa được admin HCNS thêm vào hệ thống, bot sẽ im lặng bỏ qua. |

---

## 8. Kết Luận: GO Cho Task 04.2B

**KẾT LUẬN: GO (CHÍNH THỨC ĐỦ ĐIỀU KIỆN TRIỂN KHAI)**

- Toàn bộ các API thiết yếu (`getMe`, `getUpdates`, `sendMessage`) đã được kiểm chứng hoạt động 100% với tài khoản bot thật.
- Khả năng tương tác trong nhóm (`GROUP`, `@mention`, gửi tin phản hồi vào nhóm) đã được chứng minh thành công với dữ liệu thực tế.
- Sẵn sàng tiến hành **Task 04.2B: Implement Zalo Bot Integration & Command Handlers** theo đúng kiến trúc đã thiết kế ở Task 04.1.
