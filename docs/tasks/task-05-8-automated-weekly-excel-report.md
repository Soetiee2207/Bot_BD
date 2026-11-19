# TASK 05.8 – AUTOMATED WEEKLY EXCEL REPORT

## 1. Mục Tiêu & Kiến Trúc Tổng Thể

Triển khai hệ thống tự động tạo báo cáo lịch nghỉ nhân viên định kỳ vào **16:00 thứ Sáu hàng tuần** theo múi giờ `Asia/Ho_Chi_Minh`, lưu file `.xlsx` an toàn trên máy chủ và cho phép HCNS xem lịch sử, tải xuống trực tiếp từ Admin Dashboard (không phụ thuộc Google Sheets hay dịch vụ ngoài).

### Kiến trúc các thành phần:
1. **Database Migration ([`004_weekly_reports.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/database/migrations/004_weekly_reports.ts)) & Repository ([`weekly-report.repository.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/repositories/weekly-report.repository.ts))**:
   - Bảng `weekly_reports` lưu metadata: `id`, `week_key` (`UNIQUE` chống tạo trùng cùng tuần ISO), `week_start`, `week_end`, `file_name`, `storage_path`, `status` (`GENERATING` | `COMPLETED` | `FAILED`), `file_size_bytes`, `error_message`, `generated_at`.
2. **Calendar & Timezone Helpers ([`weekly-report.calendar.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/integrations/weekly-reports/weekly-report.calendar.ts))**:
   - Sử dụng `Intl.DateTimeFormat` theo `Asia/Ho_Chi_Minh` để xác định đúng Thứ Sáu ≥ 16:00 (và Thứ Bảy/Chủ Nhật) độc lập hoàn toàn với timezone hệ điều hành.
   - Tính khoảng tuần ISO Thứ Hai → Chủ Nhật (`weekStart` → `weekEnd`, bao gồm cả Thứ Bảy & Chủ Nhật sắp tới) và cắt biên đơn nhiều ngày (`getClippedDaysInRange`).
3. **Excel Generator ([`weekly-report.excel.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/integrations/weekly-reports/weekly-report.excel.ts))**:
   - Sử dụng thư viện `exceljs` tạo workbook `Bao_cao_lich_nghi_YYYY-Www.xlsx` gồm 4 Sheet tiếng Việt, định dạng tiêu đề, viền bảng và tự động căn độ rộng cột:
     - **Sheet 1 – `Tổng quan`**: Tuần báo cáo, thời gian tạo, tổng đơn, số đơn theo trạng thái, số nhân viên có lịch nghỉ đã duyệt và tổng hợp theo 4 loại nghỉ.
     - **Sheet 2 – `Lịch nghỉ`**: Các đơn `APPROVED` có hiệu lực trong tuần (bao gồm Thứ Bảy & Chủ Nhật), hiển thị rõ buổi nghỉ, số lượng và người duyệt.
     - **Sheet 3 – `Thống kê nhân viên`**: Thống kê theo từng nhân viên từ các đơn `APPROVED` (*Số session nghỉ tuần*, *Số ngày phép năm*, *Nghỉ không lương*, *Nghỉ bù*); không cộng `WEEKLY` vào phép năm.
     - **Sheet 4 – `Chi tiết đơn`**: Toàn bộ các đơn thuộc tuần báo cáo (bao gồm cả `PENDING`, `SUBMITTED`, `REJECTED` để HCNS theo dõi).
4. **Report Service & Scheduler ([`weekly-report.service.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/integrations/weekly-reports/weekly-report.service.ts), [`weekly-report.scheduler.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/integrations/weekly-reports/weekly-report.scheduler.ts))**:
   - Đọc đầy đủ 100% nhân viên và đơn nghỉ trong tuần (phân trang toàn bộ, không giới hạn 200 bản ghi).
   - **Atomic write**: Ghi ra file tạm `.tmp-...xlsx` rồi `renameSync` sang tên file chính thức.
   - **Idempotency & Chống trùng**: Khóa `inFlightWeeks` + kiểm tra `status === 'COMPLETED'` + `UNIQUE(week_key)`.
   - **Startup Catch-up**: Khi server khởi động lại sau thời gian tắt máy (bỏ lỡ 16:00 thứ Sáu), `runScheduledCheck()` tự phát hiện tuần trước/tuần hiện tại còn thiếu báo cáo và tạo bù tự động.
   - **Retention Cleanup**: Tự động xóa báo cáo quá hạn (mặc định `12` tháng) chỉ sau khi kiểm tra đường dẫn nằm trong `WEEKLY_REPORT_STORAGE_DIR`.
5. **REST API & Dashboard UI**:
   - Backend ([`reports.routes.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/routes/reports.routes.ts)): `GET /api/reports/weekly`, `GET /api/reports/weekly/:id`, `GET /api/reports/weekly/:id/download` (yêu cầu Session Admin, không expose `storagePath`, trả đúng MIME `.xlsx` và `Content-Disposition`).
   - Frontend ([`WeeklyReportsSection`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/src/components/reports/weekly-reports-section.tsx) trong [`ReportsPage.tsx`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/src/pages/ReportsPage.tsx)): Hiển thị bảng báo cáo tuần kèm trạng thái (*Đã tạo*, *Đang tạo*, *Thất bại*), dung lượng và nút **Tải Excel**.

---

## 2. Cấu Hình Môi Trường

Đã bổ sung vào [`src/config/env.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/config/env.ts) và [`.env.example`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/.env.example):

```env
WEEKLY_REPORT_ENABLED=true
WEEKLY_REPORT_STORAGE_DIR=./data/reports
WEEKLY_REPORT_RETENTION_MONTHS=12
WEEKLY_REPORT_SCHEDULER_POLL_MS=60000
```

---

## 3. Cách Vận Hành & Kiểm Tra Lần Chạy Đầu Tiên

1. Chạy migration (`npm run db:migrate` hoặc khởi động `npm run dev` để tự chạy migration `004_weekly_reports`).
2. Khi chạy Backend (`npm run dev` hoặc `npm start`), `WeeklyReportScheduler` tự động khởi chạy, kiểm tra tạo bù nếu bỏ lỡ tuần vừa rồi và kiểm tra định kỳ mỗi 60 giây cho mốc **16:00 thứ Sáu (`Asia/Ho_Chi_Minh`)**.
3. Đăng nhập Dashboard → vào mục **Báo cáo** → khu vực **Báo cáo lịch nghỉ hàng tuần** để xem danh sách và nhấn **Tải Excel**.

---

## 4. Kết Quả Kiểm Chứng

- **Test Suite Mới ([`tests/weekly-reports.test.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/tests/weekly-reports.test.ts))**:
  - Kiểm chứng đúng mốc Thứ Sáu 15:59 vs 16:00 `Asia/Ho_Chi_Minh` và khoảng Thứ Hai–Chủ Nhật.
  - Kiểm chứng đơn cuối tuần (Thứ Bảy/Chủ Nhật), cắt biên đơn nhiều ngày, loại `PENDING`/`REJECTED` khỏi lịch nghỉ thực tế nhưng vẫn giữ ở Sheet 4 (`Chi tiết đơn`), không cộng `WEEKLY` vào phép năm.
  - Kiểm chứng vượt ngưỡng `200` đơn (`208` đơn tổng cộng), tiếng Việt UTF-8 trên cả 4 Sheet, idempotency, catch-up tuần bị lỡ, retry khi lỗi không tạo trùng dòng/file `.tmp`, bảo mật download (`401`, không lộ `storagePath`) và retention an toàn không xóa nhầm file ngoài `storageDir`.
- `npm run typecheck:frontend`: **PASS (0 lỗi)**
- `npm run build:frontend`: **PASS (0 lỗi)**
- `npm run typecheck`: **PASS (0 lỗi)**
- `npm run build`: **PASS (0 lỗi)**
- `npm test`: **PASS – 9 test files, 48/48 tests passed**
- `git diff --check`: **PASS (0 lỗi)**
- Chưa commit và chưa push Git.
