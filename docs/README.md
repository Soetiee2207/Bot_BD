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
    └── task-04-2c-e2e-integration-test.md   # Báo cáo kiểm thử E2E luồng Zalo Bot → SQLite → Reply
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

---

## 3. Hướng Dẫn Sử Dụng Nhanh

Tham khảo file [README.md chính tại thư mục gốc](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/README.md) để biết các lệnh cài đặt, cấu hình `.env`, chạy migration và kiểm thử hệ thống.
