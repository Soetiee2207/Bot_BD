# TASK 05.6.1 – REPORTS DASHBOARD

## 1. Mục Tiêu

Xây dựng module báo cáo nghỉ phép trên Admin Dashboard ([`ReportsPage.tsx`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/src/pages/ReportsPage.tsx)), giúp HCNS theo dõi tổng quan yêu cầu nghỉ, thống kê chi tiết theo nhân viên, theo tháng và xuất dữ liệu CSV chính xác từ nguồn dữ liệu Backend SQLite.

---

## 2. API & Nguồn Dữ Liệu Sử Dụng

| Endpoint | Method | Vai trò | Cơ chế phân trang |
| :--- | :--- | :--- | :--- |
| `/api/leave-requests` | `GET` | Lấy toàn bộ đơn nghỉ trong khoảng `[from, to]` khớp bộ lọc `leaveType`, `status`, `employeeId` | `leaveRequestService.listAll()` tự động lặp `page = 1..totalPages` (`limit = 200`) để không bỏ sót dữ liệu khi `total > 200` |
| `/api/employees` | `GET` | Lấy danh sách nhân viên kèm `balances[]` (từ View `v_leave_balance_summary` của SQLite Ledger) | `employeeService.listAll()` tự động lặp `page = 1..totalPages` (`limit = 200`) |

---

## 3. Công Thức Thống Kê & Quy Tắc Nghiệp Vụ

Cài đặt tại [`frontend/src/lib/reports.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/src/lib/reports.ts):

- **Báo cáo tổng quan**:
  - Đếm trực tiếp tổng số đơn trong kỳ (`total`), số đơn theo từng trạng thái (`APPROVED`, `PENDING`, `REJECTED`, `SUBMITTED`) và phân bố 4 loại nghỉ (`WEEKLY`, `ANNUAL`, `UNPAID`, `COMPENSATORY`).
- **Báo cáo theo nhân viên (trong kỳ lọc)**:
  - **Chỉ tính các đơn `APPROVED`**; đơn `PENDING`, `SUBMITTED`, `REJECTED` không bao giờ được tính vào ngày phép đã sử dụng.
  - **Phép năm (`ANNUAL`)**: Tính theo ngày lịch nằm trong khoảng `[fromDate, toDate]` (`getClippedLeaveDays`: ngày giao với `[from, to]` × `1` với `FULL_DAY` hoặc `0.5` với `MORNING`/`AFTERNOON`).
  - **Nghỉ tuần (`WEEKLY`)**: Tính theo **buổi**, tuyệt đối không quy đổi thành ngày phép năm.
  - **Nghỉ không lương (`UNPAID`) & Nghỉ bù (`COMPENSATORY`)**: Thống kê tách biệt bằng ngày, không cộng vào quỹ phép năm.
  - **Số dư phép năm còn lại**: Lấy trực tiếp từ `LeaveBalanceSummary.remainingAnnualDays` do Backend tính từ Ledger `leave_transactions` (hiển thị *"Chưa thiết lập"* nếu nhân viên chưa cấu hình năm đó — không tự tính lại trên Frontend).
- **Timezone**: Mặc định kỳ báo cáo là tháng hiện tại theo múi giờ `Asia/Ho_Chi_Minh` (`getCurrentVietnamYearMonth()`).

---

## 4. Bộ Lọc, Biểu Đồ & Xuất Báo Cáo CSV

- **Chế độ thời gian**:
  - *Theo tháng* (chọn Tháng 1–12 + Năm).
  - *Theo năm* (chọn Năm).
  - *Khoảng ngày* (`Từ ngày` – `Đến ngày`).
  - Luôn hiển thị huy hiệu kỳ đang thống kê (`Kỳ: YYYY-MM-DD → YYYY-MM-DD`).
- **Bộ lọc chung**: Loại nghỉ, Trạng thái, Nhân viên, và nút *Xóa bộ lọc*.
- **Phân bố trực quan**: Thanh tiến độ CSS gọn nhẹ hiển thị tỷ lệ % và số lượng 4 loại nghỉ (không cài thêm thư viện biểu đồ nặng nề).
- **Xuất báo cáo CSV**:
  - Hỗ trợ 2 file: **Xuất CSV nhân viên** (`bao-cao-phep-nhan-vien_...csv`) và **Xuất CSV đơn nghỉ** (`chi-tiet-don-nghi_...csv`).
  - Chỉ kích hoạt nút xuất khi đã tải đầy đủ 100% số trang (`requests.length === totalRequestsMeta`, không đang loading, không có lỗi).
  - Đính kèm UTF-8 BOM (`\uFEFF`) giúp Microsoft Excel mở đúng tiếng Việt có dấu.

---

## 5. Giới Hạn Backend

- Backend chưa có endpoint tổng hợp báo cáo riêng (`/api/reports/summary`), nên Frontend dùng `listAll` tự động phân trang hết qua `/api/leave-requests` và `/api/employees` (`limit=200`). Phương pháp này chính xác tuyệt đối với quy mô dữ liệu hiện tại; nếu sau này số lượng đơn mỗi kỳ lên tới hàng chục nghìn bản ghi, nên bổ sung endpoint tổng hợp SQL phía Backend để giảm tải HTTP.

---

## 6. Kết Quả Kiểm Chứng

### 6.1. Kiểm thử HTTP tích hợp & logic báo cáo (13/13 kịch bản)
1. Thống kê khoảng ngày & cắt biên đơn nhiều ngày (`2026-11-29 → 2026-12-01` tính đúng `2` ngày trong tháng 11).
2. Thống kê theo tháng/năm (`computeMonthlyBreakdown`).
3. Phân loại đủ 4 loại nghỉ (`WEEKLY`, `ANNUAL`, `UNPAID`, `COMPENSATORY`).
4. Phân loại đủ trạng thái (`APPROVED`, `PENDING`, `REJECTED`).
5. Tính đúng phép năm đã dùng (`ANNUAL` `APPROVED`).
6. Loại trừ `PENDING`/`REJECTED` khỏi số ngày phép đã dùng.
7. Không cộng `WEEKLY` (`1` buổi) vào phép năm.
8. Đối chiếu số dư phép còn lại khớp `100%` với Backend Ledger (`10 - 3 = 7`).
9. Phân trang vượt giới hạn `200` bản ghi (`205` bản ghi qua 2 trang, thu đủ `205`).
10. Xuất CSV có UTF-8 BOM và đầy đủ cột/dòng dữ liệu.
11. Khoảng thời gian không có dữ liệu (`total = 0`).
12. Timezone Việt Nam (`Asia/Ho_Chi_Minh`).
13. Backend mất kết nối (`fetch failed`).

### 6.2. Lệnh kiểm tra tự động
- `npm run typecheck:frontend`: **PASS (0 lỗi)**
- `npm run build:frontend`: **PASS (0 lỗi)**
- `npm run typecheck`: **PASS (0 lỗi)**
- `npm run build`: **PASS (0 lỗi)**
- `npm test`: **PASS (6 test files, 40/40 tests passed)**
- `git diff --check`: **PASS (0 lỗi)**
- Không sửa Backend, Database hay Core Domain; chưa commit và chưa push Git.
