# Bot_HRMB – Tài Liệu Dự Án (Documentation Index)

Thư mục này chứa toàn bộ tài liệu kiến trúc kỹ thuật và báo cáo các giai đoạn thực hiện (tasks) của hệ thống **Bot_HRMB** (Hệ thống Quản lý Nghỉ phép HCNS & Zalo Bot).

---

## 1. Cấu Trúc Tài Liệu

```text
docs/
├── README.md                                # Mục lục tài liệu (file này)
├── architecture/
│   └── database-schema.md                   # Thiết kế CSDL SQLite, Ledger, Views, Triggers
└── tasks/
    ├── task-02-design.md                    # Thiết kế nghiệp vụ, trạng thái, REST API contract
    ├── task-03-implementation.md            # Báo cáo triển khai nền tảng Backend & Database
    ├── task-03-1-audit.md                   # Báo cáo rà soát mã nguồn, kiểm thử sâu & bảo mật
    ├── task-03-2-documentation-cleanup.md   # Báo cáo chuẩn hóa, dọn dẹp cấu trúc tài liệu
    ├── task-04-1-zalo-api-verification.md   # Nghiên cứu Zalo Bot API & thiết kế tích hợp
    ├── task-04-2a-zalo-smoke-test.md        # Báo cáo smoke test thực tế Zalo Bot trong nhóm
    ├── task-04-2b-zalo-integration.md       # Báo cáo triển khai tích hợp Zalo Bot & Durable Inbox
    ├── task-04-2b-1-targeted-audit.md       # Audit tập trung Idempotency, Worker & Group Auth
    ├── task-04-2c-e2e-integration-test.md   # Báo cáo kiểm thử E2E luồng Zalo Bot → SQLite → Reply
    ├── task-05-1-dashboard-foundation.md    # Báo cáo khởi tạo nền tảng Web Admin Dashboard
    ├── task-05-1-1-dashboard-redesign.md    # Báo cáo thiết kế lại UI Dashboard với shadcn/ui
    ├── task-05-2-admin-authentication.md    # Báo cáo tích hợp xác thực Admin Session & CSRF
    ├── task-05-3-1-employee-crud.md         # Báo cáo quản lý nhân viên (List & CRUD)
    ├── task-05-3-2-leave-balance-management.md # Báo cáo quản lý quỹ phép & sổ cái giao dịch
    ├── task-05-4-1-leave-request-list-detail.md # Báo cáo danh sách & chi tiết đơn nghỉ phép
    ├── task-05-4-2-leave-approval-rejection.md # Báo cáo duyệt & từ chối đơn nghỉ phép
    ├── task-05-5-daily-staff-overview.md    # Báo cáo trang Tình hình nghỉ theo ngày
    ├── task-05-6-1-reports-dashboard.md     # Báo cáo tổng hợp & xuất CSV
    ├── task-05-6-2-google-sheets-integration.md # Báo cáo tích hợp đồng bộ Google Sheets
    ├── task-05-7-system-integration-acceptance.md # Báo cáo kiểm thử tích hợp & nghiệm thu toàn hệ thống
    ├── task-05-7-1-google-sheets-real-smoke-test.md # Báo cáo smoke test Google Sheets thực tế (staging)
    └── task-05-8-automated-weekly-excel-report.md # Báo cáo tạo & tải báo cáo Excel tự động hàng tuần
```

---

## 2. Mục Lục Chi Tiết

### 2.1. Kiến Trúc Kỹ Thuật (Architecture)
- [**Database Schema Architecture**](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/docs/architecture/database-schema.md):
  - Chi tiết 6 bảng cơ sở dữ liệu SQLite (`admin_accounts`, `sessions`, `employees`, `leave_requests`, `leave_transactions`, `audit_logs`).
  - View tổng hợp số dư phép `v_leave_balance_summary`.
  - Hệ thống trigger bất biến (append-only ledger, single-admin limit, kiểm tra running balance, chặn sửa đơn đã chốt).
  - Khóa ngoại, indexes và chiến lược quản lý phiên làm việc.

### 2.2. Hồ Sơ Nhiệm Vụ (Task Documents)
- [**TASK 02 – Business Logic & Database Design**](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/docs/tasks/task-02-design.md):
  - Định nghĩa phạm vi MVP (Phòng HCNS, multi-group Zalo, 1 admin, Web Dashboard, Google Sheets).
  - Quy tắc 4 loại nghỉ (`WEEKLY`, `ANNUAL`, `UNPAID`, `COMPENSATORY`).
  - Quy chuẩn 4 trạng thái hiển thị (`SUBMITTED`, `PENDING`, `REJECTED`, `APPROVED`).
  - Nguyên tắc kế toán kép / append-only ledger cho quỹ phép năm.
  - Đặc tả REST API, bảo mật Session & CSRF.

- [**TASK 03 – Implement Backend Foundation & Database**](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/docs/tasks/task-03-implementation.md):
  - Khởi tạo kiến trúc Clean / Layered Architecture trên Node.js + TypeScript + Fastify + SQLite (`better-sqlite3`).
  - Triển khai migration engine tự viết hỗ trợ kiểm tra tính toàn vẹn (SHA-256 checksum) và idempotent.
  - Hiện thực hóa toàn bộ Domain Services, Repositories, REST Controllers và Middleware (Argon2id, Session Token SHA-256, CSRF hằng thời gian).
  - Bộ kiểm thử tự động ban đầu (19/19 tests passed).

- [**TASK 03.1 – Code Audit & Verification**](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/docs/tasks/task-03-1-audit.md):
  - Rà soát trực tiếp 100% mã nguồn, migrations, domain rules và API endpoints.
  - Phát hiện và sửa 3 lỗi tiềm ẩn (thứ tự kiểm tra hạn mức tuần khi duyệt đơn quá khứ, cấu trúc lỗi rate limit 429, parser body JSON rỗng).
  - Bổ sung 7 kịch bản kiểm thử nâng cao (concurrency SQLite 2 kết nối, transaction rollback đa năm, vắt qua năm mới).
  - Đạt 24/24 tests passed tuyệt đối.

- [**TASK 03.2 – Documentation Cleanup**](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/docs/tasks/task-03-2-documentation-cleanup.md):
  - Kiểm kê, hợp nhất và xóa bỏ các tài liệu rải rác hoặc trùng lặp tại thư mục gốc.
  - Chuẩn hóa tên file theo quy chuẩn kebab-case.
  - Cập nhật liên kết chéo và bảo toàn nguyên vẹn 100% nội dung nghiệp vụ, kỹ thuật.

- [**TASK 04.1 – Zalo Bot API Verification & Integration Design**](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/docs/tasks/task-04-1-zalo-api-verification.md):
  - Nghiên cứu tài liệu chính thức của Zalo Bot Platform (`getMe`, `getUpdates`, `setWebhook`, `sendMessage`).
  - Phân tích cơ chế hoạt động trong nhóm chat (Group Policy, mention, reply).
  - Thiết kế kiến trúc Zalo Adapter tách biệt theo Clean Architecture.

- [**TASK 04.2A – Zalo Bot Smoke Test**](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/docs/tasks/task-04-2a-zalo-smoke-test.md):
  - Kiểm thử trực tiếp với token bot thật trong nhóm Zalo thử nghiệm *"Test bot zalo"*.
  - Thu thập payload thực tế cho cả sự kiện `PRIVATE` và `GROUP`.
  - Kiểm chứng thành công phản hồi tự động vào nhóm bằng `sendMessage` và xác nhận kết luận GO.

- [**TASK 04.2B – Implement Zalo Bot Integration & Command Handlers**](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/docs/tasks/task-04-2b-zalo-integration.md):
  - Triển khai Official Zalo Bot Client, Durable Inbox (`zalo_inbox_events`), Worker retry & restart recovery.
  - Quản lý nhóm Zalo (`zalo_groups` CRUD API + allowlist), Parser 4 lệnh (`/xnt`, `/xnp`, `/xnol`, `/xnb`), Event Router, Webhook & Polling.
  - Bộ kiểm thử tự động 35/35 tests passed.

- [**TASK 04.2B.1 – Targeted Code Audit**](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/docs/tasks/task-04-2b-1-targeted-audit.md):
  - Kiểm tra tập trung Idempotency, Worker Outbound Message retry và Group Authorization.
  - Bổ sung migration 003 (`reply_sent`), ngăn trùng đơn khi retry gửi phản hồi Zalo.

- [**TASK 04.2C – End-to-End Integration Test**](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/docs/tasks/task-04-2c-e2e-integration-test.md):
  - Kiểm thử toàn trình 4 loại nghỉ từ Zalo Bot qua SQLite Ledger đến phản hồi Zalo.
  - Đạt 40/40 tests passed tuyệt đối.

- [**TASK 05.1 – Dashboard Foundation**](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/docs/tasks/task-05-1-dashboard-foundation.md):
  - Khởi tạo kiến trúc nền tảng Web Admin Dashboard bằng React 19, TypeScript, Vite, React Router 7 và Axios.
  - Triển khai Main Layout, Sidebar thu gọn/mở rộng, Header kết nối kiểm tra Backend Health trực tiếp, và Dashboard Overview với các KPI & Chart placeholders.

- [**TASK 05.1.1 – Redesign Dashboard UI with shadcn/ui**](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/docs/tasks/task-05-1-1-dashboard-redesign.md):
  - Thiết kế lại toàn bộ giao diện theo phong cách tối giản với Tailwind CSS v4 và các component chuẩn shadcn/ui (`Button`, `Card`, `Table`, `Sheet`, `DropdownMenu`, `Tooltip`, `Skeleton`, `Separator`, `Badge`, `Sonner`).
  - Loại bỏ subtitles, card lồng nhau, biểu đồ trang trí và số liệu giả lập; giữ Empty State rõ ràng.

- [**TASK 05.2 – Admin Authentication**](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/docs/tasks/task-05-2-admin-authentication.md):
  - Tích hợp đăng nhập (`/api/auth/login`), đăng xuất (`/api/auth/logout`), kiểm tra phiên (`/api/auth/me`) với Session Cookie (`hrmb_session`) và CSRF protection (`X-CSRF-Token`).
  - Triển khai `AuthContext`, `ProtectedRoute`, `PublicOnlyRoute` và trang `/login` tối giản bằng shadcn/ui.

- [**TASK 05.3.1 – Employee Management: List & CRUD**](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/docs/tasks/task-05-3-1-employee-crud.md):
  - Triển khai danh sách, tìm kiếm, lọc trạng thái, phân trang, xem chi tiết, thêm mới và cập nhật nhân viên qua `/api/employees`.
  - Tuân thủ nghiêm ngặt validation Backend, CSRF protection và không chỉnh sửa quỹ phép.

- [**TASK 05.3.2 – Leave Balance Management**](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/docs/tasks/task-05-3-2-leave-balance-management.md):
  - Tích hợp xem quỹ phép nhiều năm, cập nhật hạn mức, sổ cái lịch sử giao dịch và điều chỉnh thủ công (`CARRY_OVER`, `ADJUSTMENT`) có bước xác nhận trong chi tiết nhân viên.
  - Sử dụng trực tiếp số liệu từ View `v_leave_balance_summary` và `leave_transactions` của Backend.

- [**TASK 05.4.1 – Leave Request List & Detail**](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/docs/tasks/task-05-4-1-leave-request-list-detail.md):
  - Triển khai danh sách đơn nghỉ phép với bộ lọc `status`, `leaveType`, `employeeId`, `from`/`to`, phân trang và Dialog xem chi tiết qua `/api/leave-requests`.
  - Giữ nguyên 4 trạng thái và 4 loại nghỉ; chưa triển khai thao tác duyệt/từ chối.

- [**TASK 05.4.2 – Leave Approval & Rejection**](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/docs/tasks/task-05-4-2-leave-approval-rejection.md):
  - Triển khai duyệt đơn (`POST /api/leave-requests/:id/approve`) và từ chối đơn (`POST /api/leave-requests/:id/reject`) kèm xác nhận, lý do từ chối bắt buộc, chống gửi trùng và xử lý `409 Conflict`.
  - Tự động đồng bộ lại chi tiết đơn, danh sách đơn và biến động sổ cái `DEDUCT_ANNUAL`.

- [**TASK 05.5 – Daily Staff Overview**](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/docs/tasks/task-05-5-daily-staff-overview.md):
  - Xây dựng trang Tình hình nghỉ (`/today-leaves`) lọc đơn `APPROVED` theo ngày lịch Việt Nam (`Asia/Ho_Chi_Minh`), hỗ trợ đơn nhiều ngày, phân biệt buổi nghỉ và thống kê không đếm trùng nhân viên.

- [**TASK 05.6.1 – Reports Dashboard**](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/docs/tasks/task-05-6-1-reports-dashboard.md):
  - Xây dựng báo cáo tổng quan, phân bố 4 loại nghỉ, thống kê theo nhân viên (kèm số dư từ Ledger) và theo tháng; hỗ trợ xuất CSV UTF-8 BOM sau khi phân trang đủ dữ liệu.

- [**TASK 05.6.2 – Google Sheets Integration**](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/docs/tasks/task-05-6-2-google-sheets-integration.md):
  - Triển khai đồng bộ một chiều từ SQLite sang 4 Sheet (`Tổng quan`, `Nhân viên`, `Yêu cầu nghỉ`, `Giao dịch phép`) qua Service Account JWT RS256, hỗ trợ batching, idempotency, retry 429/5xx, khóa đồng thời `409` và giao diện đồng bộ trên trang Báo cáo.

- [**TASK 05.7 – System Integration & Acceptance Test**](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/docs/tasks/task-05-7-system-integration-acceptance.md):
  - Kiểm thử nghiệm thu toàn trình (Scenarios A–D, Google Sheets non-atomic recovery, Security & Reliability), sửa phân trang Daily Staff Overview và bổ sung thông báo Zalo khi HCNS duyệt/từ chối đơn (`45/45 tests passed`, kết luận `PASS WITH CONDITIONS`).

- [**TASK 05.7.1 – Google Sheets Real Staging Smoke Test**](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/docs/tasks/task-05-7-1-google-sheets-real-smoke-test.md):
  - Bổ sung script `scripts/google-sheets-smoke-test.ts` và kiểm tra cấu hình `.env`; ghi nhận trạng thái `BLOCKED` do chưa có Service Account credentials & Spreadsheet ID staging.

- [**TASK 05.8 – Automated Weekly Excel Report**](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/docs/tasks/task-05-8-automated-weekly-excel-report.md):
  - Triển khai scheduler tạo báo cáo `.xlsx` 4 Sheet vào 16:00 thứ Sáu `Asia/Ho_Chi_Minh` (`exceljs`), atomic write, catch-up khi restart, retention cleanup, API tải file bảo mật và giao diện trên trang Báo cáo.

---

## 3. Hướng Dẫn Sử Dụng & Vận Hành

- [**Hướng dẫn chuyển toàn bộ Bot Bảo Dưỡng sang máy mới (từ máy trắng)**](guides/chuyen-sang-may-phong-bao-duong.md): Quy trình từng bước cài đặt trên máy Windows chưa có công cụ lập trình, tắt bot cũ, copy dữ liệu SQLite/báo cáo và bật tự khởi động.
- [**Hướng dẫn chạy Local Node.js + Cloudflare Worker 24/24**](guides/local-node-and-cloudflare-worker.md): Kiến trúc Webhook Relay qua Cloudflare Worker + D1.
- Tham khảo file [README.md chính tại thư mục gốc](../README.md) để biết các lệnh cài đặt, cấu hình `.env`, chạy migration và kiểm thử hệ thống.
