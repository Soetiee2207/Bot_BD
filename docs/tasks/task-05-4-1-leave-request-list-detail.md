# TASK 05.4.1 – LEAVE REQUEST LIST & DETAIL

## 1. Mục Tiêu

Triển khai giao diện quản lý danh sách và xem chi tiết yêu cầu nghỉ phép trên Admin Dashboard, kết nối trực tiếp với Backend API hiện tại (chưa triển khai thao tác duyệt/từ chối đơn — thuộc phạm vi TASK 05.4.2).

---

## 2. API Backend Đã Sử Dụng

Đối chiếu từ [`src/routes/leave-request.routes.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/routes/leave-request.routes.ts), [`src/controllers/leave-request.controller.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/controllers/leave-request.controller.ts) và [`src/validators/leave.validators.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/validators/leave.validators.ts):

| Endpoint | Method | Mục đích | Contract & Ghi chú |
| :--- | :--- | :--- | :--- |
| `/api/leave-requests` | `GET` | Danh sách yêu cầu nghỉ có lọc & phân trang | Query: `status`, `leaveType`, `employeeId`, `from`, `to`, `page`, `limit`. Trả về `{ data, meta: { total, page, limit } }` |
| `/api/leave-requests/:id` | `GET` | Chi tiết một yêu cầu nghỉ | Trả về `{ data: { ...LeaveRequest, transactions: LeaveTransaction[] } }`, hoặc `404` nếu không tồn tại |
| `/api/employees` | `GET` | Nạp danh sách nhân viên cho bộ lọc | Dùng để chọn nhân viên và truyền `employeeId` chính xác vào `/api/leave-requests` |

---

## 3. Các Bộ Lọc & Phân Trang Được Hỗ Trợ

Toàn bộ bộ lọc được gửi trực tiếp lên Backend API (không tải toàn bộ danh sách về Client để tự lọc):
- **Trạng thái (`status`)**: `SUBMITTED` (*Đã gửi*), `PENDING` (*Đang chờ xử lý*), `APPROVED` (*Được chấp thuận*), `REJECTED` (*Bị từ chối*).
- **Loại nghỉ (`leaveType`)**: `WEEKLY` (*Nghỉ tuần*), `ANNUAL` (*Nghỉ phép*), `UNPAID` (*Nghỉ không lương*), `COMPENSATORY` (*Nghỉ bù*).
- **Nhân viên (`employeeId`)**: Chọn từ danh sách nhân viên (`Mã NV - Họ tên`).
- **Khoảng thời gian (`from`, `to`)**: Lọc theo ngày bắt đầu – kết thúc (`YYYY-MM-DD`).
- **Xóa bộ lọc**: Nút *Xóa bộ lọc* đặt lại toàn bộ tham số về mặc định và `page = 1`.
- **Phân trang**: `page`, `limit = 20` kèm tổng số bản ghi từ `meta.total`.

---

## 4. Các Thành Phần Đã Tạo / Cập Nhật

| Thành phần | Đường dẫn | Vai trò |
| :--- | :--- | :--- |
| Types | [`frontend/src/types/leave-request.types.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/src/types/leave-request.types.ts) | Định nghĩa `LeaveRequest`, `LeaveRequestDetail`, `LeaveRequestListParams`, `LeaveRequestListResponse` |
| Service | [`frontend/src/services/leave-request.service.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/src/services/leave-request.service.ts) | Gọi `GET /api/leave-requests` và `GET /api/leave-requests/:id` |
| Status Badge & Helpers | [`frontend/src/components/leave-requests/leave-request-status-badge.tsx`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/src/components/leave-requests/leave-request-status-badge.tsx) | Badge nhất quán cho 4 trạng thái (`SUBMITTED`, `PENDING`, `APPROVED`, `REJECTED`) và format `buổi`/`ngày` |
| Detail Dialog | [`frontend/src/components/leave-requests/leave-request-detail-dialog.tsx`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/src/components/leave-requests/leave-request-detail-dialog.tsx) | Dialog xem chi tiết đơn nghỉ qua `GET /api/leave-requests/:id`, hiển thị đầy đủ nguồn gửi, `zaloGroupId`, `rawMessage`, thông tin xử lý và giao dịch quỹ phép liên quan |
| Leave Requests Page | [`frontend/src/pages/LeaveRequestsPage.tsx`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/src/pages/LeaveRequestsPage.tsx) | Bảng 8 cột (*Mã NV*, *Nhân viên*, *Loại nghỉ*, *Thời gian nghỉ*, *Số lượng*, *Ngày gửi*, *Trạng thái*, *Thao tác*), thanh bộ lọc, phân trang và `LoadingState`/`EmptyState`/`ErrorState` |

---

## 5. Cách Hiển Thị Chi Tiết

Khi người dùng bấm nút **Xem** trên một dòng, `LeaveRequestDetailDialog` gọi `GET /api/leave-requests/:id` và hiển thị:
- Mã yêu cầu (`id`), Nhân viên (`fullName` + `employeeCode`).
- Trạng thái hiện tại (`LeaveRequestStatusBadge`), Loại nghỉ (`leaveTypeLabel`).
- Thời gian nghỉ (`startDate` → `endDate`), Buổi nghỉ (`sessionLabel`: Sáng / Chiều / Cả ngày) và Số lượng (`durationSessions` buổi đối với `WEEKLY`, `durationDays` ngày đối với `ANNUAL` / `UNPAID` / `COMPENSATORY`).
- Lý do (`reason`), Thời điểm gửi (`createdAt`), Nguồn gửi (`source`: `ZALO` / `ADMIN`), Nhóm Zalo (`zaloGroupId` nếu có) và Tin nhắn gốc (`rawMessage` nếu có).
- Thông tin xử lý (`decidedAt`, `decidedBy`, `rejectionReason` nếu có) và Biến động quỹ phép liên quan (`transactions[]`).

---

## 6. Những Giới Hạn Backend

1. **Bộ lọc nhân viên chỉ nhận `employeeId` chính xác**: `GET /api/leave-requests` (`leaveListQuerySchema`) không có tham số `search` tự do theo mã NV/họ tên. Frontend khắc phục bằng cách nạp danh sách nhân viên từ `GET /api/employees` vào dropdown lọc để truyền `employeeId` hợp lệ lên Backend.
2. **Thông tin nhóm Zalo và người duyệt trong chi tiết đơn**: Presenter trả về `zaloGroupId` và `decidedBy` (ID nội bộ), chưa join sẵn `groupName` hay `admin.fullName`/`username`; Frontend hiển thị đúng các trường Backend cung cấp và không tự suy diễn dữ liệu.

---

## 7. Kết Quả Kiểm Chứng

### 7.1. Kiểm thử HTTP tích hợp với Backend Fastify thực tế (11/11 kịch bản)
1. Truy cập khi chưa đăng nhập (`401 UNAUTHORIZED`).
2. Danh sách rỗng (`total = 0`).
3. Tải danh sách 4 loại nghỉ (`WEEKLY`, `ANNUAL`, `UNPAID`, `COMPENSATORY`).
4. Lọc theo `status=PENDING` → 3 bản ghi.
5. Lọc theo `leaveType=WEEKLY` → 1 bản ghi.
6. Lọc theo `employeeId` → 2 bản ghi.
7. Lọc theo khoảng ngày `from=2026-06-09&to=2026-06-16` → 2 bản ghi.
8. Phân trang `page=1&limit=2` và `page=2&limit=2` → mỗi trang 2 bản ghi.
9. Chi tiết `GET /api/leave-requests/:id` cho cả 4 loại nghỉ → `200 OK`.
10. Đơn không tồn tại → `404`.
11. Backend mất kết nối → Bắt lỗi mạng và hiển thị `ErrorState`.

### 7.2. Lệnh kiểm tra tự động
- `npm run typecheck:frontend`: **PASS (0 lỗi)**
- `npm run build:frontend`: **PASS (0 lỗi)**
- `npm run typecheck`: **PASS (0 lỗi)**
- `npm run build`: **PASS (0 lỗi)**
- `npm test`: **PASS (6 test files, 40/40 tests passed)**
- `git diff --check`: **PASS (0 lỗi)**
- Không thay đổi Backend, Database, Core Domain; chưa commit và chưa push Git.
