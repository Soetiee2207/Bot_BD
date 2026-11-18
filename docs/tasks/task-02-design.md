# TÀI LIỆU THIẾT KẾ TOÀN DIỆN NGHIỆP VỤ & CƠ SỞ DỮ LIỆU (TASK 02)
**Dự án:** Bot_HRMB (HR Leave Management Bot)  
**Phiên bản tài liệu:** 1.0 (MVP)  
**Ngày lập:** 18/11/2026  
**Trạng thái:** Chờ xác nhận từ Quản lý / Stakeholder  

---

## 1. PHẠM VI HỆ THỐNG (MVP SCOPE)

1. **Đối tượng áp dụng:** Duy nhất **Phòng Hành chính - Nhân sự (HCNS)**.
2. **Kênh tương tác:** **Nhiều nhóm Zalo** dùng chung một hệ thống bot trung tâm. Nhân viên trong các nhóm gửi tin nhắn xin nghỉ theo mẫu định dạng quy chuẩn.
3. **Phân quyền quản trị:** **Một tài khoản quản lý HCNS duy nhất** (Trưởng phòng HCNS) thực hiện phê duyệt đơn và quản lý nhân sự trên Web Dashboard. Không hỗ trợ đăng ký tài khoản tự do.
4. **Mô hình báo cáo:**
   - Nguồn dữ liệu cốt lõi (Single Source of Truth): CSDL **SQLite** cục bộ trên máy chủ.
   - Kênh trực quan hóa chính: **Web Admin Dashboard**.
   - Kênh báo cáo bổ trợ: **Google Sheets** (đồng bộ đơn nghỉ, tự động hoặc theo yêu cầu, hệ thống độc lập không bị ảnh hưởng nếu Google Sheets ngắt kết nối).
5. **Hạ tầng định hướng:** Triển khai trên **VPS / Cloud Linux** (Ubuntu/Debian) chạy Node.js + TypeScript, quản lý tiến trình bằng PM2 hoặc Docker.

---

## 2. THIẾT KẾ NGHIỆP VỤ (BUSINESS RULES)

### 2.1. Quản lý Nhân sự & Hạn mức phép
Mỗi nhân viên trong hệ thống được quản lý với các thông tin:
- **Thông tin định danh:** Họ và tên, Mã nhân viên (`employee_code`, duy nhất), Số điện thoại (`phone`), Zalo User ID (`zalo_user_id`).
- **Hạn mức nghỉ phép:**
  - `max_annual_leave`: Hạn mức nghỉ phép tối đa trong năm (ví dụ: 12 ngày/năm).
  - `max_monthly_leave`: Hạn mức nghỉ phép của tháng hiện tại (ví dụ: 1 ngày/tháng).
  - `accumulated_leave`: Phép tồn lũy kế được cộng dồn toàn bộ từ các tháng trước.
  - `used_annual_leave`: Tổng số ngày nghỉ phép năm đã sử dụng trong năm.
  - `remaining_annual_leave`: Số ngày phép còn lại khả dụng (`max_annual_leave - used_annual_leave`).
- **Theo dõi các chỉ số khác:**
  - `used_weekly_leave_sessions`: Tổng số buổi nghỉ tuần đã sử dụng trong năm (hoặc theo dõi qua lịch sử).
  - `used_unpaid_leave_days`: Tổng số ngày nghỉ không lương đã sử dụng.

> [!IMPORTANT]
> **Nguyên tắc bất di bất dịch:** Hệ thống **tuyệt đối không tự quy đổi buổi nghỉ thành ngày phép**, không tự suy diễn các công thức trừ phép ngoài các quy định đã được cấp.

---

### 2.2. Quy tắc 4 Loại Nghỉ

| Loại nghỉ | Mã hệ thống | Hạn mức & Điều kiện | Cơ chế phê duyệt | Ảnh hưởng quỹ phép |
| :--- | :--- | :--- | :--- | :--- |
| **Nghỉ tuần** | `WEEKLY` | - Tối đa **1 buổi/người/tuần**.<br>- Tuần tính từ **Thứ Hai 00:00:00** đến **Chủ Nhật 23:59:59**.<br>- Lưu rõ ngày nghỉ và buổi nghỉ (`Sáng` / `Chiều`). | **Tự động chấp thuận** (`APPROVED`) ngay lập tức nếu hợp lệ hạn mức tuần. | Không trừ vào quỹ phép năm. Không quy đổi thành ngày phép. |
| **Nghỉ phép** | `ANNUAL` | - **Bắt buộc có lý do**.<br>- Có thể đăng ký theo ngày hoặc buổi (tùy cấu hình). | **Trưởng phòng HCNS duyệt** trên Dashboard. | **Chỉ trừ phép khi đơn được chấp thuận** (`APPROVED`). Không trừ khi đang chờ duyệt. |
| **Nghỉ không lương** | `UNPAID` | - **Bắt buộc có lý do**. | **Trưởng phòng HCNS duyệt** trên Dashboard. | Không trừ quỹ phép năm. Cộng dồn vào `used_unpaid_leave_days`. |
| **Nghỉ bù** | `COMPENSATORY`| - **Bắt buộc có lý do**. | **Trưởng phòng HCNS duyệt** trên Dashboard. | Không trừ quỹ phép năm. Lưu vết lịch sử nghỉ bù. |

---

### 2.3. Quy tắc 4 Trạng thái Đơn
Hệ thống hiển thị chuẩn xác **duy nhất 4 trạng thái**:

1. **Đã gửi (`SUBMITTED`)**: Đơn vừa được bóc tách từ tin nhắn Zalo và lưu tạm thời vào hệ thống.
2. **Đang chờ xử lý (`PENDING`)**: Đơn hợp lệ đầy đủ thông tin (đối với Nghỉ phép, Nghỉ không lương, Nghỉ bù), chuyển đến hàng đợi chờ Trưởng phòng HCNS xem xét.
3. **Được chấp thuận (`APPROVED`)**: Đơn đã được duyệt thành công (tự động với Nghỉ tuần hợp lệ, hoặc do Quản lý nhấn duyệt trên Dashboard).
4. **Bị từ chối (`REJECTED`)**: Đơn bị từ chối do vi phạm quy tắc (quá 1 buổi nghỉ tuần/tuần) hoặc do Quản lý từ chối trên Dashboard (kèm lý do từ chối).

> [!NOTE]
> **Xử lý đơn thiếu thông tin:** Bot sẽ trả lời trực tiếp trong tin nhắn Zalo yêu cầu người dùng bổ sung phần còn thiếu (ví dụ: thiếu lý do, sai mã NV, ngày sai định dạng). Hệ thống **không tạo trạng thái thứ 5** (không lưu trạng thái `NEEDS_INFO` hay trạng thái lỗi vào CSDL hiển thị).

---

## 3. SƠ ĐỒ QUAN HỆ THỰC THỂ (ERD)

```mermaid
erDiagram
    EMPLOYEES ||--o{ LEAVE_REQUESTS : "gửi"
    EMPLOYEES ||--|| LEAVE_BALANCES : "sở hữu"
    EMPLOYEES ||--o{ LEAVE_TRANSACTIONS : "có biến động"
    ZALO_GROUPS ||--o{ LEAVE_REQUESTS : "tiếp nhận từ"
    ADMIN_USERS ||--o{ LEAVE_REQUESTS : "phê duyệt"
    ADMIN_USERS ||--o{ SESSIONS : "đăng nhập"
    ADMIN_USERS ||--o{ AUDIT_LOGS : "thực hiện"

    EMPLOYEES {
        string id PK
        string employee_code UK "Mã NV (ví dụ: NV001)"
        string full_name "Họ và tên"
        string phone "Số điện thoại"
        string zalo_user_id UK "Zalo User ID"
        integer is_active "Trạng thái làm việc (1/0)"
        datetime created_at
        datetime updated_at
    }

    LEAVE_BALANCES {
        string id PK
        string employee_id FK, UK "Khóa ngoại tham chiếu EMPLOYEES"
        real max_annual_leave "Hạn mức phép tối đa năm"
        real max_monthly_leave "Hạn mức phép tháng"
        real accumulated_leave "Phép tồn lũy kế từ tháng trước"
        real used_annual_leave "Số ngày phép năm đã dùng"
        real remaining_annual_leave "Số ngày phép còn lại"
        integer used_weekly_leave_sessions "Số buổi nghỉ tuần đã dùng"
        real used_unpaid_leave_days "Số ngày nghỉ không lương đã dùng"
        integer year "Năm quản lý (ví dụ: 2026)"
        datetime updated_at
    }

    ZALO_GROUPS {
        string id PK "Zalo Group ID"
        string group_name "Tên nhóm Zalo"
        integer is_active "Cho phép bot lắng nghe (1/0)"
        datetime created_at
    }

    LEAVE_REQUESTS {
        string id PK
        string employee_id FK "Khóa ngoại tham chiếu EMPLOYEES"
        string zalo_group_id FK "Khóa ngoại tham chiếu ZALO_GROUPS"
        string raw_message "Nội dung tin nhắn gốc"
        string message_id UK "Message ID chống trùng lặp"
        string leave_type "WEEKLY | ANNUAL | UNPAID | COMPENSATORY"
        string session "MORNING | AFTERNOON | FULL_DAY"
        date start_date "Ngày bắt đầu (YYYY-MM-DD)"
        date end_date "Ngày kết thúc (YYYY-MM-DD)"
        real duration_days "Tổng thời gian nghỉ (ngày/buổi)"
        string week_identifier "Chuỗi tuần (ví dụ: 2026-W47)"
        text reason "Lý do xin nghỉ"
        string status "SUBMITTED | PENDING | APPROVED | REJECTED"
        string approved_by FK "Mã Admin duyệt (nếu có)"
        datetime approved_at "Thời điểm duyệt"
        text rejection_reason "Lý do từ chối (nếu có)"
        integer is_synced_sheets "Trạng thái đồng bộ Sheets (0/1)"
        datetime created_at
        datetime updated_at
    }

    LEAVE_TRANSACTIONS {
        string id PK
        string employee_id FK "Khóa ngoại tham chiếu EMPLOYEES"
        string leave_request_id FK "Khóa ngoại tham chiếu LEAVE_REQUESTS"
        string transaction_type "DEDUCT_ANNUAL | ROLLOVER_MONTH | ADJUSTMENT"
        real amount "Số lượng biến động (+ / -)"
        real balance_after "Số dư phép sau biến động"
        text notes "Ghi chú lý do biến động"
        datetime created_at
    }

    ADMIN_USERS {
        string id PK
        string username UK "Tên đăng nhập quản lý duy nhất"
        string password_hash "Chuỗi mã hóa Argon2id"
        string full_name "Họ tên người quản lý"
        datetime last_login_at
        datetime created_at
        datetime updated_at
    }

    SESSIONS {
        string id PK "Session Token"
        string admin_id FK "Khóa ngoại tham chiếu ADMIN_USERS"
        datetime expires_at "Thời hạn hết hạn"
        string ip_address "Địa chỉ IP client"
        string user_agent "Thông tin trình duyệt"
        datetime created_at
    }

    AUDIT_LOGS {
        string id PK
        string admin_id FK "ID người thực hiện (hoặc SYSTEM)"
        string action "LOGIN | APPROVE_LEAVE | REJECT_LEAVE | UPDATE_EMP | SYNC_SHEETS"
        string target_id "ID của đối tượng bị tác động"
        text details "Chi tiết thay đổi dạng JSON"
        string ip_address "Địa chỉ IP"
        datetime created_at
    }
```

---

## 4. CHI TIẾT CƠ SỞ DỮ LIỆU SQLITE (DATABASE SCHEMA DDL)

```sql
-- Kích hoạt ràng buộc khóa ngoại và chế độ WAL hiệu năng cao
PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;
PRAGMA busy_timeout = 5000;

-- 1. BẢNG NHÂN VIÊN
CREATE TABLE IF NOT EXISTS employees (
    id TEXT PRIMARY KEY,
    employee_code TEXT NOT NULL UNIQUE COLLATE NOCASE,
    full_name TEXT NOT NULL,
    phone TEXT,
    zalo_user_id TEXT UNIQUE,
    is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE INDEX IF NOT EXISTS idx_employees_code ON employees(employee_code);
CREATE INDEX IF NOT EXISTS idx_employees_zalo ON employees(zalo_user_id);
CREATE INDEX IF NOT EXISTS idx_employees_active ON employees(is_active);

-- 2. BẢNG QUẢN LÝ QUỸ PHÉP & HẠN MỨC (1-1 VỚI EMPLOYEES THEO NĂM)
CREATE TABLE IF NOT EXISTS leave_balances (
    id TEXT PRIMARY KEY,
    employee_id TEXT NOT NULL UNIQUE,
    max_annual_leave REAL NOT NULL DEFAULT 12.0 CHECK (max_annual_leave >= 0),
    max_monthly_leave REAL NOT NULL DEFAULT 1.0 CHECK (max_monthly_leave >= 0),
    accumulated_leave REAL NOT NULL DEFAULT 0.0 CHECK (accumulated_leave >= 0),
    used_annual_leave REAL NOT NULL DEFAULT 0.0 CHECK (used_annual_leave >= 0),
    remaining_annual_leave REAL NOT NULL DEFAULT 12.0 CHECK (remaining_annual_leave >= 0),
    used_weekly_leave_sessions INTEGER NOT NULL DEFAULT 0 CHECK (used_weekly_leave_sessions >= 0),
    used_unpaid_leave_days REAL NOT NULL DEFAULT 0.0 CHECK (used_unpaid_leave_days >= 0),
    year INTEGER NOT NULL DEFAULT 2026,
    updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_leave_balances_emp ON leave_balances(employee_id);

-- 3. BẢNG NHÓM ZALO
CREATE TABLE IF NOT EXISTS zalo_groups (
    id TEXT PRIMARY KEY, -- Chat ID từ Zalo Platform
    group_name TEXT NOT NULL,
    is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

-- 4. BẢNG TÀI KHOẢN QUẢN LÝ (SINGLE ADMIN HCNS)
CREATE TABLE IF NOT EXISTS admin_users (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    full_name TEXT NOT NULL,
    last_login_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

-- 5. BẢNG ĐƠN XIN NGHỈ PHÉP
CREATE TABLE IF NOT EXISTS leave_requests (
    id TEXT PRIMARY KEY,
    employee_id TEXT NOT NULL,
    zalo_group_id TEXT,
    raw_message TEXT NOT NULL,
    message_id TEXT UNIQUE, -- Ngăn ngừa xử lý duplicate từ Zalo Webhook
    leave_type TEXT NOT NULL CHECK (leave_type IN ('WEEKLY', 'ANNUAL', 'UNPAID', 'COMPENSATORY')),
    session TEXT NOT NULL CHECK (session IN ('MORNING', 'AFTERNOON', 'FULL_DAY')),
    start_date TEXT NOT NULL, -- Định dạng YYYY-MM-DD
    end_date TEXT NOT NULL,   -- Định dạng YYYY-MM-DD
    duration_days REAL NOT NULL DEFAULT 1.0 CHECK (duration_days > 0),
    week_identifier TEXT NOT NULL, -- Định dạng YYYY-Www (ví dụ: 2026-W47) để kiểm tra hạn mức tuần
    reason TEXT,
    status TEXT NOT NULL DEFAULT 'SUBMITTED' CHECK (status IN ('SUBMITTED', 'PENDING', 'APPROVED', 'REJECTED')),
    approved_by TEXT,
    approved_at TEXT,
    rejection_reason TEXT,
    is_synced_sheets INTEGER NOT NULL DEFAULT 0 CHECK (is_synced_sheets IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE RESTRICT,
    FOREIGN KEY (zalo_group_id) REFERENCES zalo_groups(id) ON DELETE SET NULL,
    FOREIGN KEY (approved_by) REFERENCES admin_users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_leave_requests_emp ON leave_requests(employee_id);
CREATE INDEX IF NOT EXISTS idx_leave_requests_status ON leave_requests(status);
CREATE INDEX IF NOT EXISTS idx_leave_requests_dates ON leave_requests(start_date, end_date);
CREATE INDEX IF NOT EXISTS idx_leave_requests_week ON leave_requests(employee_id, week_identifier, status);
CREATE INDEX IF NOT EXISTS idx_leave_requests_msg_id ON leave_requests(message_id);

-- 6. BẢNG LỊCH SỬ BIẾN ĐỘNG PHÉP (AUDIT TRANSACTIONS)
CREATE TABLE IF NOT EXISTS leave_transactions (
    id TEXT PRIMARY KEY,
    employee_id TEXT NOT NULL,
    leave_request_id TEXT,
    transaction_type TEXT NOT NULL CHECK (transaction_type IN ('DEDUCT_ANNUAL', 'RESTORE_ANNUAL', 'ROLLOVER_MONTH', 'ADJUSTMENT')),
    amount REAL NOT NULL, -- Số ngày trừ âm (-) hoặc cộng hoàn dương (+)
    balance_after REAL NOT NULL,
    notes TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE,
    FOREIGN KEY (leave_request_id) REFERENCES leave_requests(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_transactions_emp ON leave_transactions(employee_id);

-- 7. BẢNG PHIÊN ĐĂNG NHẬP (ADMIN SESSIONS)
CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY, -- Token an toàn
    admin_id TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    ip_address TEXT,
    user_agent TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (admin_id) REFERENCES admin_users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);

-- 8. BẢNG NHẬT KÝ KIỂM TOÁN (AUDIT LOGS)
CREATE TABLE IF NOT EXISTS audit_logs (
    id TEXT PRIMARY KEY,
    admin_id TEXT,
    action TEXT NOT NULL,
    target_id TEXT,
    details TEXT, -- Dữ liệu JSON ghi lại thay đổi
    ip_address TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (admin_id) REFERENCES admin_users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_action ON audit_logs(action);
CREATE INDEX IF NOT EXISTS idx_audit_logs_time ON audit_logs(created_at);
```

---

## 5. QUY TRÌNH PHÊ DUYỆT ĐƠN (APPROVAL WORKFLOW)

```mermaid
flowchart TD
    Start["Nhân viên gửi tin nhắn mẫu vào nhóm Zalo"] --> Webhook["Zalo Bot HTTP Webhook nhận sự kiện"]
    Webhook --> Deduplicate{"Kiểm tra message_id<br>(Đã xử lý chưa?)"}
    Deduplicate -- "Đã xử lý" --> Ack200["Trả về HTTP 200 OK (Bỏ qua)"]
    Deduplicate -- "Chưa xử lý" --> ParseMsg["Parser phân tích nội dung cú pháp"]

    ParseMsg --> CheckSyntax{"Đủ thông tin &<br>Đúng mẫu?"}
    CheckSyntax -- "Thiếu thông tin" --> BotAskMore["Bot nhắn trực tiếp yêu cầu bổ sung<br>(Không lưu trạng thái thứ 5)"]
    BotAskMore --> EndWork["Kết thúc lượt"]

    CheckSyntax -- "Hợp lệ" --> IdentifyEmp["Đối soát Mã NV & Trạng thái hoạt động"]
    IdentifyEmp --> CheckEmpActive{"Nhân viên tồn tại &<br>Đang kích hoạt?"}
    CheckEmpActive -- "Không hợp lệ" --> BotAlertEmp["Bot báo không tìm thấy thông tin nhân viên"]
    
    CheckEmpActive -- "Hợp lệ" --> CheckOverlap{"Kiểm tra lịch nghỉ trùng lặp<br>(Đã có đơn APPROVED/PENDING ngày này?)"}
    CheckOverlap -- "Trùng lịch" --> BotRejectOverlap["Bot báo lịch nghỉ bị trùng lặp"]

    CheckOverlap -- "Không trùng" --> CheckType{"Phân loại loại nghỉ"}

    %% 1. Nghỉ tuần
    CheckType -- "Nghỉ tuần (WEEKLY)" --> CheckWeekLimit{"Kiểm tra tuần này<br>(Đã dùng buổi nào chưa?)"}
    CheckWeekLimit -- "Đã dùng đủ 1 buổi" --> AutoRejectWeek["Cập nhật REJECTED<br>Bot báo đã hết hạn mức nghỉ tuần"]
    CheckWeekLimit -- "<= 0 buổi" --> AutoApproveWeek["Tự động duyệt: Trạng thái APPROVED<br>Lưu ngày, buổi nghỉ vào CSDL"]
    AutoApproveWeek --> NotifyZaloAuto["Bot gửi xác nhận duyệt vào nhóm Zalo"]
    AutoApproveWeek --> QueueSheets["Xếp hàng đồng bộ Google Sheets"]

    %% 2. Nghỉ phép, Nghỉ không lương, Nghỉ bù
    CheckType -- "Nghỉ phép / Không lương / Nghỉ bù" --> CreatePending["Tạo đơn trạng thái PENDING<br>(Đang chờ xử lý)"]
    CreatePending --> NotifyZaloPending["Bot phản hồi: Đơn đã tiếp nhận, đang chờ HCNS duyệt"]
    CreatePending --> ShowOnDashboard["Hiển thị trên Web Admin Dashboard (Trang Duyệt đơn)"]

    %% Luồng quản lý duyệt
    ShowOnDashboard --> AdminAction{"Trưởng phòng HCNS thao tác"}
    AdminAction -- "Từ chối (REJECT)" --> ActionReject["Cập nhật REJECTED kèm lý do<br>Ghi Audit Log"]
    ActionReject --> NotifyZaloResult["Bot thông báo đơn bị từ chối"]

    AdminAction -- "Chấp thuận (APPROVE)" --> ActionApprove["Cập nhật APPROVED<br>Ghi nhận Leave Transactions (nếu nghỉ phép)<br>Ghi Audit Log"]
    ActionApprove --> DeductLeave{"Có phải Nghỉ phép (ANNUAL)?"}
    DeductLeave -- "Đúng" --> DeductBalance["Trừ số ngày nghỉ vào Quỹ phép năm<br>Cập nhật remaining_annual_leave"]
    DeductLeave -- "Sai" --> NoDeduct["Ghi nhận số ngày nghỉ không lương/nghỉ bù"]
    DeductBalance --> NotifyZaloResultApprove["Bot thông báo kết quả phê duyệt vào nhóm Zalo"]
    NoDeduct --> NotifyZaloResultApprove
    NotifyZaloResultApprove --> QueueSheets
```

---

## 6. ĐẶC TẢ API (RESTFUL API SPECIFICATION)

### 6.1. Xác thực Quản lý (Authentication)
* `POST /api/auth/login`
  - Body: `{ "username": "admin_hcns", "password": "..." }`
  - Xử lý: Verify Argon2id hash -> Tạo bản ghi trong `sessions` -> Set Cookie `session_id` (HttpOnly, SameSite=Strict, Secure khi production).
  - Response: `{ "success": true, "user": { "username": "admin_hcns", "full_name": "..." } }`
* `POST /api/auth/logout`
  - Xóa session hiện tại khỏi CSDL và clear cookie.
* `GET /api/auth/me`
  - Lấy thông tin phiên làm việc hiện hành.

### 6.2. Quản lý Nhân sự (Employees API)
* `GET /api/employees`
  - Query: `?search=...&is_active=1&page=1&limit=20`
  - Response: Danh sách nhân viên kèm thông tin quỹ phép (`max_annual_leave`, `max_monthly_leave`, `accumulated_leave`, `used_annual_leave`, `remaining_annual_leave`, `used_weekly_leave_sessions`, `used_unpaid_leave_days`).
* `POST /api/employees`
  - Body: `{ "employee_code": "NV005", "full_name": "...", "phone": "0912...", "zalo_user_id": "...", "max_annual_leave": 12 }`
  - Xử lý: Tạo `employees` và khởi tạo bản ghi `leave_balances`.
* `PUT /api/employees/:id`
  - Chỉnh sửa thông tin nhân viên, điều chỉnh hạn mức phép.

### 6.3. Quản lý Đơn Nghỉ Phép (Leave Requests API)
* `GET /api/leave-requests`
  - Query: `?status=PENDING&leave_type=ANNUAL&employee_id=...&start_date=...&end_date=...`
  - Response: Danh sách đơn nghỉ lọc theo trạng thái (chỉ nhận: `SUBMITTED`, `PENDING`, `APPROVED`, `REJECTED`).
* `GET /api/leave-requests/:id`
  - Chi tiết đơn: thông tin người gửi, lịch sử phép, lý do, người duyệt.
* `PATCH /api/leave-requests/:id/approve`
  - Header: Session cookie của Admin.
  - Xử lý trong Database Transaction:
    1. Kiểm tra trạng thái hiện tại phải là `PENDING`.
    2. Cập nhật `status = 'APPROVED'`, `approved_by = admin_id`, `approved_at = NOW()`.
    3. Nếu là `ANNUAL`: kiểm tra số dư phép, ghi `leave_transactions` loại `DEDUCT_ANNUAL`, trừ `remaining_annual_leave`.
    4. Ghi `audit_logs`.
    5. Gửi tin nhắn thông báo duyệt qua Zalo Bot Platform API.
* `PATCH /api/leave-requests/:id/reject`
  - Body: `{ "rejection_reason": "Lý do từ chối cụ thể..." }`
  - Xử lý: Cập nhật `status = 'REJECTED'`, ghi `audit_logs`, gửi tin nhắn thông báo về nhóm Zalo.

### 6.4. Tình hình Nhân sự & Điểm danh (Attendance API)
* `GET /api/attendance/daily`
  - Query: `?date=YYYY-MM-DD`
  - Response:
    ```json
    {
      "date": "2026-11-20",
      "working_employees": [
        { "employee_code": "NV001", "full_name": "Nguyễn Văn A" }
      ],
      "on_leave_employees": [
        {
          "employee_code": "NV002",
          "full_name": "Trần Thị B",
          "leave_type": "WEEKLY",
          "session": "MORNING",
          "reason": "Nghỉ tuần theo lịch"
        }
      ]
    }
    ```
  - *Lưu ý nguyên tắc:* Không suy đoán người đi làm khi thiếu dữ liệu phân ca; chỉ đối soát danh sách toàn bộ nhân sự đang kích hoạt trừ đi những người có đơn `APPROVED` vào ngày đó.

### 6.5. Báo cáo & Bổ trợ Google Sheets (Reports API)
* `GET /api/reports/summary`
  - Query: `?month=11&year=2026`
  - Response: Tổng hợp số lượng đơn theo 4 loại nghỉ, tổng ngày phép đã dùng/còn lại theo từng nhân viên.
* `POST /api/reports/sync-sheets`
  - Thực hiện đồng bộ các đơn mới chưa đồng bộ (`is_synced_sheets = 0`) lên Google Sheets.
  - Phục hồi an toàn: nếu API Google Sheets mất kết nối hoặc timeout, trả về lỗi cảnh báo, CSDL vẫn nguyên vẹn và cho phép bấm thử lại sau.

### 6.6. Zalo Bot Webhook API
* `POST /api/webhook/zalo`
  - Nhận HTTP POST event từ `bot-api.zaloplatforms.com`.
  - Phản hồi HTTP `200 OK` ngay lập tức (< 2s) và đẩy tác vụ vào xử lý bất đồng bộ.

---

## 7. CẤU TRÚC WEB ADMIN DASHBOARD (SITEMAP)

```
[Web Admin Dashboard]
├── 1. Đăng nhập (/login)
│   └── Form xác thực duy nhất cho Trưởng phòng HCNS (Argon2id + CSRF Token)
│
├── 2. Trang Quản lý Nhân sự (/employees)
│   ├── Bộ lọc & Thanh tìm kiếm (Mã NV, Họ tên, SĐT, Trạng thái)
│   ├── Bảng dữ liệu nhân viên: Mã NV | Họ tên | SĐT | Hạn mức năm | Phép tồn | Phép đã dùng | Phép còn lại | Nghỉ tuần đã dùng | Nghỉ không lương đã dùng
│   ├── Modal Thêm mới nhân viên
│   └── Modal Sửa thông tin & Điều chỉnh hạn mức phép
│
├── 3. Trang Duyệt Đơn (/leave-requests)
│   ├── Tab Đơn Chờ Xử Lý (PENDING - Ưu tiên hàng đầu)
│   ├── Tab Lịch Sử Đơn (APPROVED / REJECTED)
│   ├── Thẻ chi tiết đơn: Thông tin nhân sự, Loại nghỉ, Buổi nghỉ, Ngày xin nghỉ, Lý do chi tiết
│   └── Nút thao tác: [Phê Duyệt] | [Từ Chối] (Modal nhập lý do từ chối)
│
├── 4. Trang Tình hình Nhân sự (/attendance)
│   ├── Bộ chọn Ngày (Date Picker)
│   ├── Thống kê nhanh: Tổng nhân sự | Đi làm | Nghỉ tuần | Nghỉ phép | Nghỉ không lương | Nghỉ bù
│   ├── Danh sách Nhân sự Đi Làm hôm nay
│   └── Danh sách Nhân sự Đang Nghỉ (hiển thị rõ loại nghỉ và buổi nghỉ)
│
└── 5. Trang Báo cáo & Đồng bộ (/reports)
    ├── Bộ lọc Thời gian: Theo ngày, tuần, tháng, năm hoặc theo nhân viên cụ thể
    ├── Bảng Tổng hợp công nợ phép (Hạn mức, Đã dùng, Còn lại)
    ├── Nút bấm [Đồng bộ thủ công Google Sheets]
    └── Trạng thái kết nối Google Sheets (Đã kết nối / Mất kết nối / Hàng đợi chờ đồng bộ)
```

---

## 8. THIẾT KẾ BẢO MẬT (SECURITY DESIGN)

1. **Kiểm soát Truy cập & Tài khoản Đơn nhất:**
   - Hệ thống chỉ hỗ trợ **duy nhất 1 tài khoản Quản trị HCNS**.
   - Tuyệt đối không mở endpoint đăng ký công khai (`/register`).
   - Mật khẩu được mã hóa một chiều bằng thuật toán **Argon2id** (thư viện `argon2` hoặc `@node-rs/argon2`) với các tham số chuẩn an toàn (Memory cost: 64MB, Time cost: 3 iterations, Parallelism: 4).
2. **Quản lý Phiên (Session Management):**
   - Lưu trữ token phiên ngẫu nhiên trong bảng `sessions` (CSDL SQLite) với thời hạn hết hạn (`expires_at`).
   - Cookie phiên gửi về client với đầy đủ các cờ:
     - `HttpOnly`: Chống rò rỉ session qua tấn công XSS.
     - `SameSite=Strict`: Ngăn chặn tấn công CSRF.
     - `Secure`: Bật khi chạy trên môi trường HTTPS.
3. **Phòng chống Tấn công & Rate Limiting:**
   - **Rate Limiting:** Giới hạn tối đa **5 lần đăng nhập sai trong 15 phút** cho route `/api/auth/login` để ngăn ngừa tấn công dò mật khẩu (Brute-force).
   - **CSRF Token:** Áp dụng cơ chế Double Submit Cookie hoặc kiểm tra custom request header `X-CSRF-Token` cho toàn bộ các thao tác thay đổi dữ liệu (POST/PUT/PATCH/DELETE).
4. **Nhật ký Kiểm toán (Audit Logging):**
   - Mọi thao tác nhạy cảm (Đăng nhập, Thêm/Sửa nhân viên, Phê duyệt/Từ chối đơn, Đồng bộ Google Sheets) đều được ghi vào bảng `audit_logs` kèm `admin_id`, `ip_address`, `action`, và dữ liệu thay đổi dạng JSON.
5. **Khởi tạo Tài khoản Quản lý An toàn (Safe Admin Bootstrap):**
   - Thiết kế script CLI riêng biệt: `npm run admin:init`.
   - Script chỉ chạy được trực tiếp trên terminal của server:
     - Nếu tài khoản đã tồn tại: từ chối ghi đè trừ khi có cờ xác nhận `--reset`.
     - Cho phép nhập mật khẩu ẩn trực tiếp từ console hoặc tự động sinh một mật khẩu ngẫu nhiên phức tạp (16+ ký tự) in ra màn hình duy nhất 1 lần.
     - Tuyệt đối không commit mật khẩu mặc định lên Git.

---

## 9. GIẢI PHÁP CHỐNG LỖI ĐỒNG THỜI & NHẤT QUÁN DỮ LIỆU (CONCURRENCY & DATA INTEGRITY)

1. **Chống Trùng Đơn do Webhook Retry (Idempotency):**
   - Mỗi tin nhắn Zalo gửi đến đều có `message_id` duy nhất.
   - Bảng `leave_requests` đặt chỉ mục `UNIQUE` trên trường `message_id`. Khi Zalo gửi lại event trùng lặp, truy vấn INSERT sẽ bị chặn ngay lập tức và trả về HTTP 200 an toàn mà không xử lý 2 lần.
2. **Kiểm tra Hạn mức Nghỉ tuần Trong Transaction:**
   - Khi có đơn xin nghỉ tuần (`WEEKLY`), hệ thống mở SQLite Transaction với chế độ `BEGIN IMMEDIATE TRANSACTION` để khóa ghi tức thời.
   - Truy vấn đếm số đơn `status = 'APPROVED'` của nhân viên trong tuần (`week_identifier = 'YYYY-Www'`).
   - Nếu `count >= 1`: Chặn duyệt ngay lập tức. Đảm bảo dù 2 tin nhắn gửi đến cùng một tích tắc, chỉ duy nhất 1 tin nhắn được duyệt.
3. **Cơ chế Hàng đợi Ngoại tuyến Google Sheets (Offline-Resilient Sync):**
   - Google Sheets chỉ đóng vai trò kênh phụ trợ (Read-only mirror).
   - Đơn nghỉ sau khi duyệt thành công được đánh dấu `is_synced_sheets = 0`.
   - Tiến trình đồng bộ chạy ngầm (Background Worker) quét các đơn `is_synced_sheets = 0` để đẩy sang Google Sheets API:
     - Nếu đẩy thành công: cập nhật `is_synced_sheets = 1`.
     - Nếu Google API lỗi mạng/hết quota: hệ thống ghi log và tự động thử lại sau (Exponential Backoff). Toàn bộ hoạt động tiếp nhận và duyệt đơn trên bot vẫn diễn ra bình thường 100%.

---

## 10. DANH SÁCH NGHIỆP VỤ CẦN XÁC NHẬN (BUSINESS GAPS)

Trước khi bước sang Task 03, kính đề nghị Ban quản lý xác nhận 5 điểm nghiệp vụ sau:

1. **Quy định về "Nghỉ bù":** Quỹ nghỉ bù có cần điều kiện tiền đề (ví dụ: nhân viên phải có bản ghi làm thêm giờ / đi công tác cuối tuần trước đó) hay Trưởng phòng HCNS có toàn quyền duyệt trực tiếp dựa trên lý do nêu trong đơn?
2. **Quy định buổi nghỉ của "Nghỉ phép năm":** Đơn nghỉ phép năm có cho phép nghỉ nửa buổi (0.5 ngày) không, hay chỉ chấp nhận tròn ngày (1.0 ngày trở lên)?
3. **Đơn xin nghỉ cho nhiều ngày liên tiếp:** Một đơn xin nghỉ phép năm có được đăng ký kéo dài qua nhiều ngày (ví dụ: từ 25/11 đến 28/11) trong 1 tin nhắn không, hay phải chia nhỏ theo từng ngày?
4. **Mẫu cú pháp tin nhắn cố định chuẩn:** Đề xuất mẫu chuẩn như sau:
   - Nghỉ tuần: `/xnt [Mã NV] [Ngày/Tháng] [Sáng/Chiều]` (VD: `/xnt NV001 20/11 Sáng`)
   - Nghỉ phép: `/xnp [Mã NV] [Ngày hoặc Khoảng ngày] [Buổi] Lý do: [Nội dung]`
   - Nghỉ không lương: `/xnol [Mã NV] [Ngày] Lý do: [Nội dung]`
   - Nghỉ bù: `/xnb [Mã NV] [Ngày] Lý do: [Nội dung]`
   *Ban quản lý có muốn điều chỉnh cú pháp lệnh trên không?*
5. **Đơn gửi bù trong quá khứ:** Trường hợp nhân viên bị ốm đột xuất hôm qua và hôm nay mới nhắn tin gửi đơn, hệ thống có chấp nhận tiếp nhận đưa vào hàng đợi `PENDING` để HCNS xem xét không?

---

## 11. CÁC GIẢ ĐỊNH KỸ THUẬT CẦN XÁC NHẬN

1. **Cấu hình Zalo Bot Platform Webhook:** Giả định bot sẽ nhận tin nhắn qua HTTP POST Webhook được chuyển tiếp qua Reverse Proxy (Nginx/Cloudflare Tunnel) trỏ về cổng của ứng dụng Node.js trên VPS.
2. **Cơ sở dữ liệu SQLite:** File CSDL được lưu trữ an toàn tại thư mục `./data/hrmb.db` trên ổ cứng local của VPS (không đặt trên NFS/SMB chia sẻ để bảo đảm an toàn chế độ WAL).
3. **Google Sheets Integration:** Giả định dự án sẽ được cấp một tệp khóa xác thực `credentials.json` của Google Cloud Service Account có quyền chỉnh sửa (Editor) trên một bảng tính Google Sheets chỉ định sẵn.

---

## 12. CẬP NHẬT TỪ TASK 03 (QUYẾT ĐỊNH NGHIỆP VỤ ĐÃ CHỐT & ĐIỀU CHỈNH SCHEMA)

Các câu hỏi ở Mục 10 đã được chốt và hiện thực hóa trong Task 03 (xem chi tiết tại [`database-schema.md`](../architecture/database-schema.md) và [`task-03-implementation.md`](task-03-implementation.md)):

1. **Nghỉ bù (`COMPENSATORY`):** Bắt buộc có lý do, HCNS được duyệt trực tiếp, không yêu cầu dữ liệu làm thêm giờ trong MVP.
2. **Nghỉ phép năm (`ANNUAL`):** Hỗ trợ Sáng/Chiều (`0.5` ngày) và Cả ngày (`1.0` ngày), chỉ trừ quỹ phép khi đơn được `APPROVED`.
3. **Đơn nhiều ngày liên tiếp:** Cho phép đăng ký khoảng ngày (`start_date`..`end_date`), buổi nghỉ đã chọn áp dụng cho toàn bộ các ngày trong khoảng.
4. **Đơn ngày quá khứ:** Cho phép gửi đơn cho ngày trong quá khứ; mọi đơn quá khứ đều đi vào trạng thái `PENDING` chờ HCNS duyệt.
5. **Điều chỉnh Schema `leave_balances` & `leave_transactions`:**
   - Thay `UNIQUE(employee_id)` thành `UNIQUE(employee_id, year)` để một nhân viên có thể lưu trữ cấu hình và lịch sử phép qua nhiều năm.
   - Bỏ giá trị `DEFAULT 12.0` và `DEFAULT 1.0` trên hạn mức năm/tháng; yêu cầu cấu hình tường minh cho từng nhân viên.
   - Lưu thời lượng và số dư theo đơn vị số nguyên `units` (`1 unit = 0.5 ngày`) để tránh sai số số thực, và dẫn xuất `remaining_annual_units` trực tiếp từ sổ cái `leave_transactions` qua View `v_leave_balance_summary` + Trigger kiểm tra số dư lũy kế.
