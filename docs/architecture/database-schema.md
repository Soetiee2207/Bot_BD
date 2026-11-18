# DATABASE SCHEMA – Bot_HRMB (Task 03)

Tài liệu đặc tả chi tiết thiết kế cơ sở dữ liệu SQLite đã triển khai trong [`src/database/migrations/001_initial_schema.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/database/migrations/001_initial_schema.ts).

---

## 1. Cấu hình Kết nối SQLite

Khi mở kết nối tại [`src/database/connection.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/database/connection.ts), các pragma sau luôn được bật và kiểm tra:

- `PRAGMA busy_timeout = 5000;` (chờ khóa ghi thay vì báo lỗi tức thì khi có truy cập đồng thời)
- `PRAGMA journal_mode = WAL;` (Write-Ahead Logging cho phép đọc/ghi đồng thời hiệu năng cao)
- `PRAGMA synchronous = NORMAL;`
- `PRAGMA foreign_keys = ON;` (bắt buộc kiểm tra khóa ngoại, xác nhận `foreign_keys === 1`)

---

## 2. Những Thay Đổi & Cải Tiến So Với Thiết Kế Task 02

Theo yêu cầu mục **3.B – Bắt buộc rà soát và xử lý** của Task 03, schema đã được chuẩn hóa so với [Tài liệu thiết kế Task 02](../tasks/task-02-design.md) như sau:

1. **Hỗ trợ đa năm cho mỗi nhân viên (`UNIQUE (employee_id, year)`):**
   - Trong `task-02-design.md` ban đầu, `leave_balances.employee_id` được đặt `UNIQUE` đơn lẻ (chỉ lưu được 1 năm).
   - Trong Task 03, bảng `leave_balances` sử dụng ràng buộc `UNIQUE (employee_id, year)` và khóa ngoại kép `FOREIGN KEY (employee_id, year)` từ `leave_transactions` tham chiếu sang `leave_balances(employee_id, year)`.
2. **Loại bỏ giá trị mặc định 12 ngày/năm và 1 ngày/tháng:**
   - Các cột `annual_limit_units` và `monthly_limit_units` trong `leave_balances` là `NOT NULL` **không có `DEFAULT`**. Khi khởi tạo quỹ phép cho nhân viên, quản lý bắt buộc truyền rõ hạn mức của nhân viên đó.
3. **Đơn vị lưu trữ số nguyên `units` (1 unit = 0.5 ngày = 1 buổi):**
   - Thay vì dùng kiểu số thực `REAL` dễ gặp sai số dấu phẩy động khi cộng/trừ `0.5` ngày nhiều lần, toàn bộ thời lượng và số dư trong CSDL được lưu dưới dạng `INTEGER` theo đơn vị nửa ngày (`1 unit = 0.5 ngày`). Tầng API presenter quy đổi sang số ngày (`days = units / 2`) khi trả kết quả.
4. **Chống lệch số dư tuyệt đối (`v_leave_balance_summary` + Trigger):**
   - Bảng `leave_balances` chỉ lưu cấu hình hạn mức (`annual_limit_units`, `monthly_limit_units`).
   - Các chỉ số `credited_units`, `carried_over_units`, `used_annual_units`, `remaining_annual_units`, `used_weekly_sessions`, `used_unpaid_units`, `used_compensatory_units` được tính trực tiếp qua View `v_leave_balance_summary` từ sổ cái `leave_transactions` và bảng `leave_requests`. Do đó **`remaining_annual_leave` không bao giờ có thể lệch với lịch sử giao dịch**.
   - Ngoài ra, trigger `trg_leave_transactions_running_balance` kiểm tra `balance_after_units` của mỗi dòng giao dịch mới phải khớp tuyệt đối với tổng lũy kế trước đó cộng với `amount_units`.

---

## 3. Sơ Đồ Quan Hệ Bảng (ERD)

```mermaid
erDiagram
    EMPLOYEES ||--o{ LEAVE_BALANCES : "cấu hình theo năm (employee_id, year)"
    EMPLOYEES ||--o{ LEAVE_REQUESTS : "gửi đơn"
    LEAVE_BALANCES ||--o{ LEAVE_TRANSACTIONS : "sổ cái biến động (employee_id, year)"
    LEAVE_REQUESTS ||--o{ LEAVE_TRANSACTIONS : "trừ phép khi APPROVED"
    ZALO_GROUPS ||--o{ LEAVE_REQUESTS : "nguồn nhóm Zalo"
    ADMIN_USERS ||--o{ LEAVE_REQUESTS : "duyệt / từ chối"
    ADMIN_USERS ||--o{ LEAVE_TRANSACTIONS : "tạo giao dịch"
    ADMIN_USERS ||--o{ SESSIONS : "phiên đăng nhập"
    ADMIN_USERS ||--o{ AUDIT_LOGS : "nhật ký thao tác"
```

---

## 4. Danh Sách Bảng & Ràng Buộc (8 Bảng Nghiệp Vụ + 1 Bảng Migration + 1 View)

### 4.1. `schema_migrations`
Quản lý phiên bản migration và checksum SHA-256 để chạy lặp an toàn (idempotent) và phát hiện sửa đổi ngoài ý muốn.

### 4.2. `employees`
| Cột | Kiểu | Ràng buộc | Mô tả |
| :--- | :--- | :--- | :--- |
| `id` | `TEXT` | `PRIMARY KEY` | UUID nhân viên |
| `employee_code` | `TEXT` | `NOT NULL UNIQUE COLLATE NOCASE` | Mã nhân viên |
| `full_name` | `TEXT` | `NOT NULL` | Họ và tên |
| `phone` | `TEXT` | `NULL` | Số điện thoại |
| `zalo_user_id` | `TEXT` | `UNIQUE` | Zalo User ID |
| `is_active` | `INTEGER` | `NOT NULL DEFAULT 1 CHECK (0,1)` | Trạng thái hoạt động |
| `created_at` / `updated_at` | `TEXT` | `NOT NULL` | ISO-8601 timestamp |

### 4.3. `leave_balances`
| Cột | Kiểu | Ràng buộc | Mô tả |
| :--- | :--- | :--- | :--- |
| `id` | `TEXT` | `PRIMARY KEY` | UUID |
| `employee_id` | `TEXT` | `NOT NULL REFERENCES employees(id) ON DELETE RESTRICT` | Nhân viên |
| `year` | `INTEGER` | `NOT NULL CHECK (2000..2100)` | Năm áp dụng |
| `annual_limit_units` | `INTEGER` | `NOT NULL CHECK (>= 0)` | Hạn mức phép năm (đơn vị 0.5 ngày) |
| `monthly_limit_units` | `INTEGER` | `NOT NULL CHECK (>= 0)` | Hạn mức phép tháng (đơn vị 0.5 ngày) |
| `created_at` / `updated_at` | `TEXT` | `NOT NULL` | ISO-8601 timestamp |
| *(Constraint)* | | `UNIQUE (employee_id, year)` | Mỗi nhân viên 1 cấu hình/năm |

### 4.4. `zalo_groups`
Lưu danh sách nhóm Zalo dùng chung hệ thống (`id`, `zalo_group_id UNIQUE`, `name`, `is_active`, `created_at`, `updated_at`).

### 4.5. `admin_users`
Lưu tài khoản quản lý HCNS duy nhất (`id`, `username UNIQUE COLLATE NOCASE`, `password_hash CHECK LIKE '$argon2id$%'`, `full_name`, `last_login_at`, `created_at`, `updated_at`).
- **Trigger `trg_admin_users_single`:** Chặn mọi lệnh `INSERT` nếu bảng đã có 1 tài khoản.

### 4.6. `leave_requests`
| Cột | Kiểu | Ràng buộc | Mô tả |
| :--- | :--- | :--- | :--- |
| `id` | `TEXT` | `PRIMARY KEY` | UUID đơn nghỉ |
| `employee_id` | `TEXT` | `NOT NULL REFERENCES employees(id) ON DELETE RESTRICT` | Nhân viên |
| `zalo_group_id` | `TEXT` | `REFERENCES zalo_groups(id) ON DELETE RESTRICT` | Nhóm Zalo (nếu có) |
| `source` | `TEXT` | `CHECK ('ZALO','ADMIN','SYSTEM')` | Nguồn tạo đơn |
| `source_message_id` | `TEXT` | `UNIQUE (source, source_message_id) WHERE NOT NULL` | Chống trùng tin nhắn |
| `leave_type` | `TEXT` | `CHECK ('WEEKLY','ANNUAL','UNPAID','COMPENSATORY')` | 4 loại nghỉ |
| `session` | `TEXT` | `CHECK ('MORNING','AFTERNOON','FULL_DAY')` | Buổi nghỉ |
| `start_date` / `end_date` | `TEXT` | `YYYY-MM-DD`, `end_date >= start_date` | Khoảng ngày nghỉ |
| `day_count` | `INTEGER` | `julianday(end_date) - julianday(start_date) + 1` | Số ngày lịch |
| `duration_units` | `INTEGER` | `day_count * (FULL_DAY ? 2 : 1)` | Thời lượng (đơn vị 0.5 ngày) |
| `week_key` | `TEXT` | `YYYY-Www` cho `WEEKLY`, `NULL` cho loại khác | Tuần ISO (Thứ Hai–Chủ Nhật) |
| `reason` | `TEXT` | Bắt buộc khác rỗng khi `leave_type <> 'WEEKLY'` | Lý do xin nghỉ |
| `status` | `TEXT` | `CHECK ('SUBMITTED','PENDING','APPROVED','REJECTED')` | Đúng 4 trạng thái |
| `decided_by` | `TEXT` | `REFERENCES admin_users(id) ON DELETE RESTRICT` | Quản lý duyệt |
| `decided_at` | `TEXT` | Bắt buộc khi `APPROVED` / `REJECTED` | Thời điểm duyệt |
| `rejection_reason` | `TEXT` | Bắt buộc khi `REJECTED` | Lý do từ chối |

- **Partial Unique Index `uq_leave_requests_weekly_approved`:** `UNIQUE(employee_id, week_key) WHERE leave_type = 'WEEKLY' AND status = 'APPROVED'` — bảo đảm ở tầng CSDL không bao giờ có quá 1 buổi nghỉ tuần được duyệt cho cùng 1 người trong cùng 1 tuần.
- **Trigger `trg_leave_requests_final_status`:** Chặn mọi cập nhật đổi `status` một khi đơn đã ở trạng thái `APPROVED` hoặc `REJECTED`.

### 4.7. `leave_transactions` (Sổ cái bất biến – Append-only)
| Cột | Kiểu | Ràng buộc | Mô tả |
| :--- | :--- | :--- | :--- |
| `id` | `TEXT` | `PRIMARY KEY` | UUID giao dịch |
| `employee_id`, `year` | `TEXT, INT` | `FOREIGN KEY REFERENCES leave_balances(employee_id, year)` | Quỹ phép năm tương ứng |
| `leave_request_id` | `TEXT` | `REFERENCES leave_requests(id) ON DELETE RESTRICT` | Đơn nghỉ phép liên kết |
| `transaction_type` | `TEXT` | `'OPENING_BALANCE' \| 'CARRY_OVER' \| 'ADJUSTMENT' \| 'DEDUCT_ANNUAL'` | Loại biến động |
| `amount_units` | `INTEGER` | `<> 0` (`< 0` khi `DEDUCT_ANNUAL`, `> 0` khi `OPENING_BALANCE`/`CARRY_OVER`) | Lượng biến động |
| `balance_after_units` | `INTEGER` | `>= 0`, kiểm tra bởi trigger `trg_leave_transactions_running_balance` | Số dư sau giao dịch |

- **Unique Index `uq_leave_transactions_deduct`:** `UNIQUE(leave_request_id, year) WHERE transaction_type = 'DEDUCT_ANNUAL'` — một đơn không bao giờ bị trừ phép 2 lần cho cùng 1 năm.
- **Trigger `trg_leave_transactions_deduct_requires_approved`:** Chỉ cho phép ghi `DEDUCT_ANNUAL` khi đơn liên kết là `ANNUAL` và đã `APPROVED`.
- **Triggers `trg_leave_transactions_no_update` / `no_delete`:** Chặn sửa/xóa lịch sử giao dịch.

### 4.8. `sessions`
Lưu phiên đăng nhập quản trị (`id = sha256(sessionToken)`, `admin_id`, `csrf_token`, `expires_at`, `ip_address`, `user_agent`, `created_at`, `last_seen_at`).

### 4.9. `audit_logs` (Append-only)
Lưu nhật ký kiểm toán (`id`, `actor_type`, `admin_id`, `action`, `target_type`, `target_id`, `details JSON`, `ip_address`, `created_at`), có trigger chặn `UPDATE` và `DELETE`.

### 4.10. `zalo_inbox_events` (Durable Inbound Inbox – Migration `002_zalo_inbox.ts`)
Lưu mọi sự kiện Zalo Bot nhận từ Webhook hoặc Long Polling trước khi xử lý nghiệp vụ:
| Cột | Kiểu | Ràng buộc | Mô tả |
| :--- | :--- | :--- | :--- |
| `id` | `TEXT` | `PRIMARY KEY` | UUID sự kiện inbox |
| `source` | `TEXT` | `CHECK ('WEBHOOK','POLLING')` | Kênh tiếp nhận |
| `event_name` | `TEXT` | `NOT NULL` | Tên sự kiện (VD: `message.text.received`) |
| `source_message_id` | `TEXT` | `UNIQUE WHERE NOT NULL` (`uq_zalo_inbox_message_id`) | Chống trùng lặp sự kiện theo `message_id` |
| `zalo_chat_id` | `TEXT` | Nullable | ID nhóm/chat Zalo (`chat.id`) |
| `zalo_user_id` | `TEXT` | Nullable | ID người gửi (`from.id`) |
| `payload_json` | `TEXT` | `NOT NULL` | Payload gốc đã loại bỏ/redact secret |
| `status` | `TEXT` | `CHECK ('RECEIVED','PROCESSING','PROCESSED','FAILED','DEAD_LETTER')` | Trạng thái xử lý |
| `attempts` / `max_attempts` | `INTEGER` | `attempts >= 0`, `max_attempts >= 1` | Số lần đã thử và giới hạn tối đa |
| `next_retry_at` | `TEXT` | Nullable | Mốc thời gian retry tiếp theo (ISO 8601) |
| `last_error` | `TEXT` | Nullable | Thông báo lỗi gần nhất |
| `processed_at` | `TEXT` | Nullable | Thời điểm hoàn tất xử lý |
