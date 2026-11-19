# TASK 05.5 – DAILY STAFF OVERVIEW

## 1. Mục Tiêu

Xây dựng trang **Tình hình nghỉ** (`/today-leaves`) theo ngày dành cho HCNS trên Admin Dashboard, hiển thị chính xác các yêu cầu nghỉ phép đã được chấp thuận (`APPROVED`) có hiệu lực trong ngày được chọn.

---

## 2. API Backend Đã Sử Dụng

Tái sử dụng trực tiếp API hiện có mà không chỉnh sửa Backend hay Core Domain:

| Endpoint | Method | Tham số sử dụng | Mục đích |
| :--- | :--- | :--- | :--- |
| `/api/leave-requests` | `GET` | `status=APPROVED`, `from=selectedDate`, `to=selectedDate`, `leaveType`, `employeeId`, `page=1`, `limit=200` | Lấy các đơn `APPROVED` có khoảng `[startDate, endDate]` giao với `selectedDate` |
| `/api/employees` | `GET` | `page=1`, `limit=200` | Nạp danh sách nhân viên cho bộ lọc `employeeId` |
| `/api/leave-requests/:id` | `GET` | `id` | Xem chi tiết đơn (tái sử dụng `LeaveRequestDetailDialog` từ TASK 05.4) |

---

## 3. Cách Xác Định Đơn Có Hiệu Lực Trong Ngày & Xử Lý Đơn Nhiều Ngày

- Tại [`leave-request.repository.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/repositories/leave-request.repository.ts), truy vấn với `from=D` và `to=D` lọc theo điều kiện SQL:
  `status = 'APPROVED' AND end_date >= @D AND start_date <= @D`.
- Nhờ điều kiện giao khoảng ngày này:
  - Đơn 1 ngày (`startDate === endDate === D`) xuất hiện đúng vào ngày `D`.
  - Đơn nhiều ngày (`startDate <= D <= endDate`) xuất hiện đầy đủ ở **tất cả các ngày** nằm trong khoảng nghỉ.
  - Đơn `PENDING`, `SUBMITTED`, `REJECTED` bị loại bỏ hoàn toàn.
- Buổi nghỉ (`MORNING` / `AFTERNOON` / `FULL_DAY`) được hiển thị rõ trên từng dòng (`sessionLabel`); `WEEKLY` hiển thị theo đơn vị `buổi`, không tự quy đổi sang ngày phép năm.

---

## 4. Cách Tính Thống Kê Không Đếm Trùng Nhân Viên

Cài đặt trong [`computeDailyLeaveStats`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/src/lib/date-vn.ts):
1. Chỉ tính trên các đơn `APPROVED` hiệu lực trong ngày.
2. Gom các `session` theo từng `employeeId` duy nhất (`Map<employeeId, Set<LeaveSession>>`):
   - Nếu nhân viên có đơn `FULL_DAY` **hoặc** có đồng thời cả `MORNING` và `AFTERNOON` trong ngày → tính **1** vào *Nhân viên nghỉ cả ngày*.
   - Ngược lại (chỉ có `MORNING` hoặc chỉ có `AFTERNOON`) → tính **1** vào *Nhân viên nghỉ một buổi*.
3. Mỗi nhân viên chỉ được đếm tối đa một lần dù có nhiều bản ghi hợp lệ trong cùng ngày. Không suy luận nhân viên không có đơn là đang đi làm.

---

## 5. Cách Xử Lý Timezone Việt Nam (`Asia/Ho_Chi_Minh`)

- Hàm [`getTodayVietnamDate`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/src/lib/date-vn.ts) sử dụng `Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' })` để lấy ngày lịch mặc định (`YYYY-MM-DD`) theo giờ Việt Nam (`UTC+7`), tránh hoàn toàn lỗi lệch ngày khi dùng `toISOString().slice(0, 10)` vào khung giờ `00:00–06:59` sáng.
- Các trường `startDate`, `endDate` từ Backend là chuỗi ngày lịch thuần (`YYYY-MM-DD`), không parse sang UTC timestamp khi lọc.

---

## 6. Kết Quả Kiểm Chứng

### 6.1. Kiểm thử HTTP tích hợp & logic (12/12 kịch bản)
1. Xử lý timezone Việt Nam (`2026-11-18T18:00:00Z` → `2026-11-19`).
2. Truy cập khi chưa đăng nhập (`401 UNAUTHORIZED`).
3. Hiển thị đúng đơn `APPROVED` trong ngày; loại bỏ `PENDING`, `SUBMITTED`, `REJECTED`.
4. Đơn nhiều ngày (`2026-08-09 → 2026-08-11`) xuất hiện ở cả `2026-08-10` và `2026-08-11`.
5. Phân biệt rõ `MORNING` và `AFTERNOON`.
6. Chống đếm trùng nhân viên (1 nhân viên có `MORNING` + `AFTERNOON` trong cùng ngày → 2 đơn, `fullDayEmployees = 1`, `halfDayEmployees = 0`).
7. Lọc theo `leaveType`, `employeeId`, đổi ngày và ngày không có dữ liệu (`total = 0`).
8. Backend mất kết nối (`fetch failed`).

### 6.2. Lệnh kiểm tra tự động
- `npm run typecheck:frontend`: **PASS (0 lỗi)**
- `npm run build:frontend`: **PASS (0 lỗi)**
- `npm run typecheck`: **PASS (0 lỗi)**
- `npm run build`: **PASS (0 lỗi)**
- `npm test`: **PASS (6 test files, 40/40 tests passed)**
- `git diff --check`: **PASS (0 lỗi)**

---

## 7. Giới Hạn Còn Tồn Tại

- `GET /api/leave-requests` giới hạn tối đa `limit = 200` bản ghi mỗi trang. Nếu trong một ngày đặc biệt có trên 200 đơn `APPROVED`, thống kê theo nhân viên trên Frontend chỉ phản ánh trên 200 bản ghi đầu tiên (giao diện có hiển thị cảnh báo nếu `meta.total > 200`). Để thống kê quy mô lớn hơn cần một endpoint tổng hợp chuyên biệt ở Backend (ví dụ `/api/attendance/daily`) nếu phát sinh nhu cầu thực tế sau này.
- Không sửa Backend, Database hay Core Domain; chưa commit và chưa push Git.
