# TASK 05.6.2 – GOOGLE SHEETS INTEGRATION

## 1. Mục Tiêu & Kiến Trúc Đồng Bộ

Triển khai chức năng đồng bộ **một chiều** báo cáo nghỉ phép từ Backend SQLite sang Google Sheets (**SQLite là Source of Truth**, Google Sheets chỉ phục vụ hiển thị báo cáo, tuyệt đối không ghi ngược về SQLite hay thay đổi Ledger/trạng thái đơn).

### Kiến trúc các lớp:
1. **HTTP Client ([`google-sheets.client.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/integrations/google-sheets/google-sheets.client.ts))**:
   - Xác thực Service Account bằng RS256 JWT (`node:crypto`) trao đổi OAuth 2.0 `access_token` với `https://oauth2.googleapis.com/token` (cache in-memory).
   - Gọi Google Sheets API v4 chính thức (`spreadsheets.get`, `:batchUpdate`, `values:batchClear`, `values:batchUpdate`).
   - Tích hợp `AbortController` timeout và retry exponential backoff cho lỗi tạm thời (`429`, `5xx`, mạng), fail-fast với `401`/`403`.
2. **Sync Service ([`google-sheets.sync.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/integrations/google-sheets/google-sheets.sync.ts))**:
   - Đọc snapshot trực tiếp từ SQLite (`employees`, `v_leave_balance_summary`, `leave_requests`, `leave_transactions`).
   - Định dạng toàn bộ mốc thời gian theo múi giờ nghiệp vụ `Asia/Ho_Chi_Minh`.
   - Đảm bảo idempotency bằng cơ chế clear & ghi đè theo batch (`batchSize = 500` dòng/range, tối đa `10` ranges/lần gọi `values:batchUpdate`), không append gây trùng dòng.
   - Bảo vệ đồng thời bằng khóa `RUNNING` (trả về `409 SYNC_ALREADY_IN_PROGRESS` nếu có 2 yêu cầu chạy song song).
   - Lưu vết `GOOGLE_SHEETS_SYNC_SUCCEEDED` / `GOOGLE_SHEETS_SYNC_FAILED` vào bảng `audit_logs` và tự khôi phục trạng thái đồng bộ gần nhất khi khởi động lại server (không cần tạo Migration mới).
3. **Optional Auto-Sync Runner ([`google-sheets.runner.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/integrations/google-sheets/google-sheets.runner.ts))**:
   - Chạy định kỳ nếu `GOOGLE_SHEETS_SYNC_INTERVAL_MS > 0`, bắt lỗi an toàn để không làm gián đoạn Bot hay Backend nghiệp vụ.
4. **REST API & Dashboard UI**:
   - Backend: `GET /api/reports/google-sheets/status` và `POST /api/reports/google-sheets/sync` trong [`reports.routes.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/routes/reports.routes.ts), bảo vệ bằng `requireAdmin` (Session Cookie + `X-CSRF-Token`).
   - Frontend: [`GoogleSheetsSyncBar`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/src/components/reports/google-sheets-sync-bar.tsx) tích hợp trong [`ReportsPage.tsx`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/src/pages/ReportsPage.tsx).

---

## 2. Cấu Trúc Google Spreadsheet (4 Sheets)

| Tên Sheet | Các cột dữ liệu | Nguồn SQLite |
| :--- | :--- | :--- |
| **`Tổng quan`** | Chỉ số, Giá trị (*Thời điểm đồng bộ gần nhất, Tổng nhân viên, Tổng yêu cầu, số đơn theo 4 trạng thái & 4 loại nghỉ*) | `employees`, `leave_requests` |
| **`Nhân viên`** | `Mã nhân viên`, `Họ tên`, `Trạng thái`, `Hạn mức phép năm`, `Đã sử dụng`, `Còn lại`, `Năm áp dụng` | `employees`, `v_leave_balance_summary` |
| **`Yêu cầu nghỉ`** | `Mã yêu cầu`, `Mã nhân viên`, `Họ tên`, `Loại nghỉ`, `Ngày bắt đầu`, `Ngày kết thúc`, `Buổi nghỉ`, `Số lượng`, `Lý do`, `Trạng thái`, `Ngày gửi`, `Ngày xử lý` | `leave_requests`, `employees` |
| **`Giao dịch phép`** | `Mã giao dịch`, `Mã nhân viên`, `Năm áp dụng`, `Loại giao dịch`, `Số lượng thay đổi`, `Lý do`, `Thời điểm giao dịch` | `leave_transactions`, `employees` |

---

## 3. Cấu Hình Biến Môi Trường & Thiết Lập Service Account

Các biến được khai báo trong [`src/config/env.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/config/env.ts) và mẫu tại [`.env.example`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/.env.example):

```env
GOOGLE_SHEETS_ENABLED=false
# GOOGLE_SHEETS_SPREADSHEET_ID=
# GOOGLE_SERVICE_ACCOUNT_EMAIL=
# GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY=
GOOGLE_SHEETS_TIMEOUT_MS=15000
GOOGLE_SHEETS_SYNC_INTERVAL_MS=0
```

### Cách thiết lập Service Account:
1. Tạo Service Account trên Google Cloud Console, bật **Google Sheets API** và tạo khóa JSON.
2. Lấy `client_email` đưa vào `GOOGLE_SERVICE_ACCOUNT_EMAIL` và `private_key` đưa vào `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY` (trong `.env`, giữ nguyên `\n` trên 1 dòng).
3. Mở Google Spreadsheet cần xuất báo cáo, nhấn **Share** cho email Service Account với quyền **Editor**.
4. Sao chép Spreadsheet ID từ URL (`https://docs.google.com/spreadsheets/d/<ID>/edit`) vào `GOOGLE_SHEETS_SPREADSHEET_ID` và đặt `GOOGLE_SHEETS_ENABLED=true`.
5. **Bảo mật**: Không commit `.env` hay file JSON credentials vào Git; API Backend không bao giờ trả `spreadsheetId`, `serviceAccountEmail`, `privateKey` hay `access_token` về Frontend.

---

## 4. Cách Chạy Đồng Bộ Thủ Công & Tự Động

- **Thủ công từ Admin Dashboard**: Đăng nhập trang Quản trị → vào mục **Báo cáo** → nhấn nút **Đồng bộ ngay** trên thanh Google Sheets.
- **Tự động định kỳ**: Cấu hình `GOOGLE_SHEETS_SYNC_INTERVAL_MS` (ví dụ `900000` = 15 phút) để `GoogleSheetsSyncRunner` tự động đồng bộ nền khi khởi động Backend.

---

## 5. Kết Quả Kiểm Chứng

### 5.1. Bộ kiểm thử tự động mới (`tests/google-sheets.test.ts` – 3 test suites tích hợp toàn diện)
1. Xác thực RS256 JWT OAuth + cache token + retry `429`/`503` + fail-fast `403` không leak credentials.
2. Tạo đủ 4 Sheets (`Tổng quan`, `Nhân viên`, `Yêu cầu nghỉ`, `Giao dịch phép`), chạy lại nhiều lần không trùng dòng, cập nhật dữ liệu mới chính xác, mất mạng ghi nhận `FAILED` mà SQLite vẫn nguyên vẹn, phục hồi thành công & khôi phục trạng thái từ `audit_logs` khi restart.
3. Chặn chưa đăng nhập (`401`), chặn CSRF sai (`403 CSRF_INVALID`), chặn 2 request đồng thời (`409 SYNC_ALREADY_IN_PROGRESS`), kiểm tra response không chứa secret.

### 5.2. Lệnh kiểm tra toàn dự án
- `npm run typecheck:frontend`: **PASS (0 lỗi)**
- `npm run build:frontend`: **PASS (0 lỗi)**
- `npm run typecheck`: **PASS (0 lỗi)**
- `npm run build`: **PASS (0 lỗi)**
- `npm test`: **PASS – 7 test files, 43/43 tests passed**
- `git diff --check`: **PASS (0 lỗi)**

---

## 6. Giới Hạn Còn Tồn Tại

- Chiến lược đồng bộ hiện tại xóa và ghi lại toàn bộ vùng `A:Z` của 4 Sheet để đảm bảo idempotency tuyệt đối; do đó không nên chỉnh sửa thủ công hay thêm công thức trực tiếp vào 4 Sheet dữ liệu gốc này (nếu cần tính toán bổ sung trên Google Sheets, nên tạo Sheet riêng tham chiếu sang 4 Sheet này).
- Chưa commit và chưa push Git.
