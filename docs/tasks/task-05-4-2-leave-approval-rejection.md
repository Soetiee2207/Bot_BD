# TASK 05.4.2 – LEAVE APPROVAL & REJECTION

## 1. Mục Tiêu

Triển khai chức năng duyệt và từ chối yêu cầu nghỉ phép ngay trong Dialog chi tiết đơn nghỉ ([`LeaveRequestDetailDialog`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/src/components/leave-requests/leave-request-detail-dialog.tsx)) và tự động đồng bộ lại danh sách ở [`LeaveRequestsPage`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/src/pages/LeaveRequestsPage.tsx).

---

## 2. API Approve / Reject Đã Sử Dụng

Đối chiếu từ [`src/routes/leave-request.routes.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/routes/leave-request.routes.ts), [`src/controllers/leave-request.controller.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/controllers/leave-request.controller.ts) và [`src/services/leave-approval.service.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/services/leave-approval.service.ts):

| Endpoint | Method | Xác thực & CSRF | Hành vi Backend |
| :--- | :--- | :--- | :--- |
| `/api/leave-requests/:id/approve` | `POST` | `requireAdmin` + `X-CSRF-Token` | Chuyển `PENDING`/`SUBMITTED` → `APPROVED` trong transaction `BEGIN IMMEDIATE`; kiểm tra nhân viên active, giới hạn `WEEKLY` 1 buổi/tuần, trùng lịch, ghi `DEDUCT_ANNUAL` nếu là `ANNUAL`, ghi `AuditLog` |
| `/api/leave-requests/:id/reject` | `POST` | `requireAdmin` + `X-CSRF-Token` | Bắt buộc `{ rejectionReason }` (1–1000 ký tự); chuyển sang `REJECTED` trong transaction và ghi `AuditLog`, không trừ phép |

---

## 3. Điều Kiện Hiển Thị & Thực Hiện Thao Tác

- Nút **Duyệt đơn** và **Từ chối** chỉ hiển thị khi `detail.status === 'PENDING' || detail.status === 'SUBMITTED'` (khớp `assertDecidable` ở Backend).
- Với các đơn đã `APPROVED` hoặc `REJECTED`, các nút xử lý bị ẩn hoàn toàn; Backend cũng chặn tuyệt đối bằng `409 LEAVE_REQUEST_ALREADY_DECIDED`.
- **Duyệt đơn**: Có bước xác nhận rõ ràng (*"Xác nhận duyệt đơn nghỉ phép này?"*, lưu ý trừ phép năm tự động với đơn `ANNUAL`).
- **Từ chối đơn**: Mở khung xác nhận nhập `rejectionReason` bắt buộc; nút *Xác nhận từ chối* bị disable nếu lý do rỗng.

---

## 4. Xử Lý Lỗi & Request Đồng Thời

- **Chống bấm trùng / gửi đồng thời**: Kết hợp `inFlightRef` (`useRef<boolean>`) và `processingAction` state để disable các nút thao tác khi đang gửi request.
- **Xử lý `409 Conflict` (`LEAVE_REQUEST_ALREADY_DECIDED`, `LEAVE_OVERLAP`)**: Nếu hai thao tác xảy ra đồng thời hoặc trạng thái đơn trên server đã thay đổi trước đó, Frontend hiển thị Toast lỗi từ Backend và lập tức tải lại cả chi tiết đơn (`GET /api/leave-requests/:id`) lẫn danh sách (`GET /api/leave-requests`) để đồng bộ trạng thái mới nhất.
- **CSRF & Session**: `apiClient` tự động gắn `X-CSRF-Token` cho `POST`; nếu gặp `401 SESSION_EXPIRED`, `AuthContext` tự xóa trạng thái và điều hướng về `/login`.

---

## 5. Kiểm Tra Ledger & Số Dư Phép

- Frontend **không tự trừ phép**; toàn bộ biến động số dư do `LeaveApprovalService.approve()` thực hiện nguyên tử trong SQLite transaction.
- Sau khi duyệt đơn `ANNUAL`, chi tiết đơn hiển thị ngay giao dịch `DEDUCT_ANNUAL` tương ứng trong mục *Biến động quỹ phép liên quan* (`transactions[]`).
- Đơn `UNPAID`, `COMPENSATORY`, `WEEKLY` và đơn `ANNUAL` bị `REJECTED` không tạo giao dịch trừ phép năm.

---

## 6. Kết Quả Kiểm Chứng

### 6.1. Kiểm thử HTTP tích hợp với Backend Fastify thực tế (13/13 kịch bản)
1. Duyệt đơn `ANNUAL` (2 ngày) → `200 OK`, số dư phép giảm `10 → 8` ngày.
2. Từ chối đơn `ANNUAL` → `200 OK`, số dư giữ nguyên `8` ngày.
3. Duyệt đơn `UNPAID` → `200 OK`, không trừ phép năm.
4. Duyệt đơn `COMPENSATORY` → `200 OK`, không trừ phép năm.
5. Duyệt 2 đơn `WEEKLY` quá khứ cùng tuần → đơn 1 `200 OK`, đơn 2 `422 WEEKLY_LIMIT_EXCEEDED`.
6. Duyệt lại đơn đã `APPROVED` → `409`.
7. Duyệt đơn đã `REJECTED` → `409`.
8. Từ chối thiếu lý do → `400 VALIDATION_ERROR`.
9–10. Hai request approve đồng thời (`Promise.all`) → 1 `200`, 1 `409`.
11. Kiểm tra `remainingAnnualDays` và Ledger `DEDUCT_ANNUAL` khớp chính xác.
12. CSRF sai (`403`) và Session hết hạn (`401`).
13. Backend mất kết nối (`fetch failed`).

### 6.2. Lệnh kiểm tra tự động
- `npm run typecheck:frontend`: **PASS (0 lỗi)**
- `npm run build:frontend`: **PASS (0 lỗi)**
- `npm run typecheck`: **PASS (0 lỗi)**
- `npm run build`: **PASS (0 lỗi)**
- `npm test`: **PASS (6 test files, 40/40 tests passed)**
- `git diff --check`: **PASS (0 lỗi)**

---

## 7. Vấn Đề Còn Tồn Tại

- Các trang **Tổng quan**, **Tình hình hôm nay**, **Báo cáo** vẫn đang ở trạng thái placeholder chờ triển khai ở các task tiếp theo (TASK 05.5+).
- Không thay đổi Backend, Database hay Core Domain; chưa commit và chưa push Git.
