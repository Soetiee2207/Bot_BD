# TASK 05.7.1 – GOOGLE SHEETS REAL STAGING SMOKE TEST

## 1. Kết Luận Tổng Quan

**Trạng thái: BLOCKED**

Không thể thực hiện kiểm thử trực tiếp với Google Service Account và Google Spreadsheet thật do môi trường `.env` hiện tại **chưa cấu hình** thông tin xác thực Google Cloud và Spreadsheet ID staging. Theo nguyên tắc trung thực, báo cáo **không đánh dấu PASS dựa trên kết quả mock**.

---

## 2. Môi Trường & Kiểm Tra Cấu Hình

Kiểm tra biến môi trường hiện có trong `.env` (chỉ kiểm tra trạng thái có/không, tuyệt đối không in giá trị nhạy cảm):

| Biến môi trường | Trạng thái hiện tại | Yêu cầu để chạy |
| :--- | :--- | :--- |
| `GOOGLE_SHEETS_ENABLED` | Chưa đặt (`null`) | Cần đặt `true` |
| `GOOGLE_SHEETS_SPREADSHEET_ID` | Chưa cấu hình (`false`) | Cần ID của Spreadsheet staging |
| `GOOGLE_SERVICE_ACCOUNT_EMAIL` | Chưa cấu hình (`false`) | Cần `client_email` của Service Account |
| `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY` | Chưa cấu hình (`false`) | Cần `private_key` (PEM, xuống dòng dạng `\n`) |

- Cơ chế đọc Private Key trong [`src/config/env.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/config/env.ts) đã xử lý chuẩn hóa `\\n` → `\n` và chặn khởi động nếu bật `GOOGLE_SHEETS_ENABLED=true` mà thiếu bất kỳ trường nào.
- Đã chuẩn bị sẵn script kiểm thử thực tế độc lập tại [`scripts/google-sheets-smoke-test.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/scripts/google-sheets-smoke-test.ts) (dùng SQLite tạm trong `os.tmpdir()`, dữ liệu giả lập `STG001`/`STG002`, không đụng dữ liệu thật).

---

## 3. Kết Quả Chi Tiết Từng Hạng Mục

| Hạng mục kiểm chứng | Kết quả | Ghi chú |
| :--- | :--- | :--- |
| Xác thực Google Service Account (OAuth 2.0 JWT thật) | **BLOCKED** | Thiếu `GOOGLE_SERVICE_ACCOUNT_EMAIL` & `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY` |
| Quyền truy cập Spreadsheet staging | **BLOCKED** | Thiếu `GOOGLE_SHEETS_SPREADSHEET_ID` và chia sẻ quyền Editor cho Service Account |
| Sheet 1 – `Tổng quan` | **BLOCKED** | Chưa thể kiểm chứng trên Google Spreadsheet thật |
| Sheet 2 – `Nhân viên` | **BLOCKED** | Chưa thể kiểm chứng trên Google Spreadsheet thật |
| Sheet 3 – `Yêu cầu nghỉ` | **BLOCKED** | Chưa thể kiểm chứng trên Google Spreadsheet thật |
| Sheet 4 – `Giao dịch phép` | **BLOCKED** | Chưa thể kiểm chứng trên Google Spreadsheet thật |
| Idempotency (đồng bộ lặp lại nhiều lần) | **BLOCKED** | Chưa thể kiểm chứng với Google API thật (đã kiểm chứng bằng mock ở TASK 05.6.2/05.7) |
| Cập nhật dữ liệu mới & Dashboard sync status | **BLOCKED** | Chưa thể kiểm chứng với Google API thật |
| Kiểm thử lỗi thực tế & khả năng phục hồi | **BLOCKED** | Chưa thể kiểm chứng với Google API thật |

---

## 4. Hướng Dẫn Mở Khóa & Chạy Lại Smoke Test Thực Tế

Khi quản trị viên sẵn sàng môi trường Google Cloud staging:

1. Tạo một Google Spreadsheet mới dành riêng cho staging (tuyệt đối không dùng Spreadsheet production) và cấp quyền **Editor** cho email Service Account.
2. Cấu hình trực tiếp vào file `.env` cục bộ (không gửi secret qua chat, không commit `.env`):
   ```env
   GOOGLE_SHEETS_ENABLED=true
   GOOGLE_SHEETS_SPREADSHEET_ID=<STAGING_SPREADSHEET_ID>
   GOOGLE_SERVICE_ACCOUNT_EMAIL=<SERVICE_ACCOUNT_EMAIL>
   GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----\n"
   ```
3. Chạy lại script smoke test:
   ```bash
   npx tsx scripts/google-sheets-smoke-test.ts
   ```
4. Mở Spreadsheet staging kiểm tra trực tiếp 4 tab (`Tổng quan`, `Nhân viên`, `Yêu cầu nghỉ`, `Giao dịch phép`) và kiểm tra Dashboard mục **Báo cáo** → **Đồng bộ ngay**.

---

## 5. Vấn Đề Còn Tồn Tại

- Chưa có credentials Google Service Account và Spreadsheet ID staging trong `.env` để thực thi kiểm thử thực tế với Google Cloud API.
- Chưa commit và chưa push Git.
