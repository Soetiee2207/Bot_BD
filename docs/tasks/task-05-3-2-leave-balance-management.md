# TASK 05.3.2 – LEAVE BALANCE MANAGEMENT

## 1. Mục Tiêu

Triển khai chức năng quản lý quỹ phép năm và sổ cái giao dịch phép (Leave Transactions Ledger) của nhân viên ngay trong giao diện chi tiết nhân viên trên Admin Dashboard, sử dụng hoàn toàn số liệu và quy tắc tính toán từ Backend.

---

## 2. Kết Quả Khảo Sát & Đối Chiếu Backend

Đối chiếu trực tiếp từ [`leave-balance.service.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/services/leave-balance.service.ts), [`leave-balance.repository.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/repositories/leave-balance.repository.ts), [`employee.controller.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/controllers/employee.controller.ts) và View `v_leave_balance_summary` trong [`001_initial_schema.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/database/migrations/001_initial_schema.ts):

### 2.1. API Backend Đã Sử Dụng

| Endpoint | Method | Mục đích | Ghi chú Contract |
| :--- | :--- | :--- | :--- |
| `/api/employees/:id` | `GET` | Lấy thông tin nhân viên kèm `balances[]` (từ `v_leave_balance_summary`) và `transactions[]` | Nguồn dữ liệu duy nhất cho tổng quan quỹ phép nhiều năm và lịch sử giao dịch |
| `/api/employees/:id/balances` | `POST` | Thiết lập cấu hình quỹ phép cho một năm | Bắt buộc nhập `year`, `annualLimitDays`, `monthlyLimitDays` (không có mặc định); `openingBalanceDays` tùy chọn |
| `/api/employees/:id/balances/:year` | `PATCH` | Cập nhật `annualLimitDays` và/hoặc `monthlyLimitDays` | Chỉ thay đổi cấu hình hạn mức của năm đó, không sửa trực tiếp số dư phép |
| `/api/employees/:id/balances/:year/transactions` | `POST` | Ghi nhận giao dịch thủ công (`CARRY_OVER` / `ADJUSTMENT`) | Yêu cầu `amountDays` (bội số `0.5`, khác `0`; dương với `CARRY_OVER`) và `notes` bắt buộc; kèm `X-CSRF-Token` |

### 2.2. Công Thức & Nguồn Dữ Liệu Số Dư

Frontend **không tự tính toán lại số dư** mà hiển thị trực tiếp kết quả do Backend tính từ View `v_leave_balance_summary` và bảng append-only `leave_transactions` (lưu theo đơn vị `units` = 0.5 ngày / 1 buổi và quy đổi ra `days` tại Presenter):

- **Hạn mức năm / tháng**: Lấy từ `leave_balances` (`annualLimitDays`, `monthlyLimitDays`).
- **Phép tồn chuyển tiếp (`carriedOverDays`)**: `SUM(amount_units)` của các giao dịch `CARRY_OVER` (cộng đầy đủ theo quy định, không tự đặt trần).
- **Tổng phép đã cấp (`creditedDays`)**: `SUM(amount_units)` của `OPENING_BALANCE + CARRY_OVER + ADJUSTMENT`.
- **Đã sử dụng (`usedAnnualDays`)**: `-SUM(amount_units)` của `DEDUCT_ANNUAL` (chỉ phát sinh khi đơn `ANNUAL` chuyển sang `APPROVED`).
- **Còn lại (`remainingAnnualDays`)**: `SUM(amount_units)` của toàn bộ giao dịch trong `leave_transactions` của `(employee_id, year)`.
- **Nghỉ tuần, không lương, nghỉ bù**: Hiển thị tách biệt từ `v_leave_balance_summary` (`usedWeeklySessions` tính theo buổi, `usedUnpaidDays`, `usedCompensatoryDays`) — không trừ vào quỹ phép năm.

---

## 3. Các Thành Phần & Trường Hiển Thị Đã Triển Khai

### 3.1. Thành phần mới / cập nhật
- [`frontend/src/components/ui/tabs.tsx`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/src/components/ui/tabs.tsx): Component `Tabs` chuẩn shadcn/ui (`@radix-ui/react-tabs`).
- [`frontend/src/types/leave-balance.types.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/src/types/leave-balance.types.ts) & [`employee.types.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/src/types/employee.types.ts): Kiểu `LeaveBalanceSummary`, `LeaveTransaction`, `LeaveTransactionType` và payload tạo/sửa/điều chỉnh.
- [`frontend/src/services/leave-balance.service.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/src/services/leave-balance.service.ts): Service gọi `createYear`, `updateLimits`, `postManualTransaction`.
- [`frontend/src/components/employees/employee-detail-dialog.tsx`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/src/components/employees/employee-detail-dialog.tsx): Tích hợp 3 tab gọn nhẹ:
  - **Thông tin chung**: Thông tin cơ bản nhân viên.
  - **Quỹ phép năm**: Bộ chọn năm (hỗ trợ nhiều năm), hiển thị *Năm áp dụng*, *Hạn mức phép năm*, *Định mức phép tháng*, *Phép tồn chuyển tiếp*, *Đã sử dụng*, *Còn lại* cùng tổng hợp *Nghỉ tuần (buổi)*, *Nghỉ không lương*, *Nghỉ bù*.
  - **Lịch sử giao dịch**: Bảng sổ cái giao dịch lọc theo năm đang chọn, hiển thị *Ngày giao dịch*, *Loại* (`Đầu kỳ`, `Cộng phép tồn`, `Điều chỉnh`, `Sử dụng phép`), *Thay đổi* (`+`/`-` ngày), *Số dư sau*, *Nội dung / Lý do*, và *Tham chiếu đơn nghỉ* (`leaveRequestId`).
- [`frontend/src/components/employees/leave-balance-year-dialog.tsx`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/src/components/employees/leave-balance-year-dialog.tsx): Dialog thiết lập năm quỹ phép mới hoặc cập nhật hạn mức năm/tháng (không điền sẵn giá trị mặc định 12 hay 1).
- [`frontend/src/components/employees/leave-balance-adjust-dialog.tsx`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/src/components/employees/leave-balance-adjust-dialog.tsx): Dialog điều chỉnh thủ công (`ADJUSTMENT` / `CARRY_OVER`) bắt buộc nhập lý do, hiển thị số dư hiện tại và dự kiến sau điều chỉnh, **có bước xác nhận trước khi gửi** và tự động làm mới dữ liệu từ Backend sau khi thành công.

---

## 4. Những Chức Năng Backend Chưa Hỗ Trợ / Giữ Nguyên

- **Tạo giao dịch `OPENING_BALANCE` độc lập sau khi đã tạo năm**: `OPENING_BALANCE` chỉ được ghi lúc khởi tạo năm (`POST /api/employees/:id/balances`) và bị giới hạn tối đa 1 lần/năm bởi unique index `uq_leave_transactions_opening`. Các bổ sung/điều chỉnh sau đó sử dụng `ADJUSTMENT` hoặc `CARRY_OVER`.
- **Sửa hoặc xóa giao dịch đã ghi**: Không tồn tại vì `leave_transactions` là sổ cái append-only bất biến.

---

## 5. Kết Quả Kiểm Chứng

### 5.1. Kiểm thử tích hợp HTTP với Backend Fastify thực tế
1. **Nhân viên chưa có quỹ phép**: `GET /api/employees/:id` trả về `balances: []`, `transactions: []`; giao diện hiển thị `EmptyState` rõ ràng.
2. **Đa năm & chuyển đổi năm**: Tạo thành công quỹ phép năm `2025` và `2026`, lọc theo năm hoạt động chính xác.
3. **Điều chỉnh phép & cập nhật hạn mức**: Gọi `CARRY_OVER (+3)`, `ADJUSTMENT (-0.5)`, `PATCH` hạn mức năm `15` → cập nhật đúng `remainingAnnualDays = 7.5`.
4. **Đơn `PENDING` / `REJECTED` không trừ phép**: Tạo đơn `ANNUAL` `PENDING` và `REJECTED` → `remainingAnnualDays` giữ nguyên `7.5`, `usedAnnualDays = 0`.
5. **Chỉ trừ phép khi `APPROVED`**: Duyệt đơn `ANNUAL` `1` ngày → tạo giao dịch `DEDUCT_ANNUAL (-1)`, `remainingAnnualDays` giảm còn `6.5`, `usedAnnualDays = 1`.
6. **Chặn số dư âm**: Giao dịch giảm vượt số dư bị Backend từ chối với `422 INSUFFICIENT_ANNUAL_BALANCE`.

### 5.2. Lệnh kiểm tra tự động
- `npm run typecheck:frontend`: **PASS (0 lỗi)**
- `npm run build:frontend`: **PASS (0 lỗi)**
- `npm run typecheck`: **PASS (0 lỗi)**
- `npm run build`: **PASS (0 lỗi)**
- `npm test`: **PASS (6 test files, 40/40 tests passed)**
- `git diff --check`: **PASS (0 lỗi)**

---

## 6. Vấn Đề Còn Tồn Tại

- Chưa triển khai giao diện danh sách và phê duyệt đơn nghỉ phép (thuộc phạm vi **TASK 05.3.3**).
- Không sửa Backend, Database hay Core Domain; chưa commit và chưa push Git.
