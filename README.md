# 🏢 Bot_HRMB – Hệ Thống Quản Lý Nghỉ Phép Phòng HCNS

[![GitHub Repository](https://img.shields.io/badge/GitHub-Bot__HRMB-blue?logo=github)](https://github.com/Soetiee2207/Bot_HRMB.git)
[![Node.js](https://img.shields.io/badge/Node.js-22%2B-green?logo=node.js)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-blue?logo=typescript)](https://www.typescriptlang.org/)

Backend quản lý đơn xin nghỉ phép và quỹ phép nhân sự cho **Phòng Hành chính – Nhân sự (HCNS)**, xây dựng trên **Node.js + TypeScript (Strict Mode)** và **SQLite (WAL Mode)**.

---

## 📚 Tài Liệu Dự Án

Toàn bộ tài liệu kỹ thuật được lưu trữ trong thư mục [`docs/`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/docs/README.md):

- [**docs/README.md**](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/docs/README.md): Mục lục tổng hợp toàn bộ tài liệu dự án.
- [**Database Schema Architecture**](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/docs/architecture/database-schema.md): Thiết kế chi tiết CSDL SQLite, Sổ cái giao dịch (Ledger), Views và Triggers toàn vẹn.
- [**Task 02 – Business Logic & Database Design**](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/docs/tasks/task-02-design.md): Tài liệu thiết kế tổng thể hệ thống, nghiệp vụ và REST API contract.
- [**Task 03 – Implement Backend Foundation & Database**](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/docs/tasks/task-03-implementation.md): Báo cáo chi tiết triển khai nền tảng Backend, Domain Services và Database.
- [**Task 03.1 – Code Audit & Verification**](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/docs/tasks/task-03-1-audit.md): Báo cáo rà soát mã nguồn, kiểm thử chuyên sâu (concurrency, rollback đa năm, sửa lỗi tiềm ẩn).
- [**Task 03.2 – Documentation Cleanup**](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/docs/tasks/task-03-2-documentation-cleanup.md): Báo cáo chuẩn hóa, dọn dẹp cấu trúc tài liệu dự án.

---

## ⚙️ Tính Năng Nền Tảng Đã Hoàn Thành (Task 03)

1. **Cơ sở dữ liệu SQLite chuẩn hóa (8 bảng + 1 bảng migration + 1 view):**
   - Bật `PRAGMA foreign_keys = ON`, `journal_mode = WAL`, `busy_timeout = 5000`.
   - Hỗ trợ cấu hình quỹ phép đa năm cho từng nhân viên `UNIQUE (employee_id, year)` mà không áp đặt mặc định 12 ngày/năm hay 1 ngày/tháng.
   - Lưu trữ thời lượng và số dư theo đơn vị nguyên `units` (`1 unit = 0.5 ngày = 1 buổi`) giúp tính toán nửa ngày chính xác tuyệt đối.
   - Sổ cái giao dịch `leave_transactions` bất biến (append-only) kèm Trigger kiểm tra số dư lũy kế và View `v_leave_balance_summary` chống lệch số dư.
2. **Nghiệp vụ 4 loại nghỉ & 4 trạng thái hiển thị:**
   - **Nghỉ tuần (`WEEKLY`):** Tối đa 1 buổi/người/tuần (Thứ Hai–Chủ Nhật), tự động `APPROVED` nếu hợp lệ, tự động `REJECTED` nếu vượt giới hạn, chống race condition bằng `BEGIN IMMEDIATE` transaction + Partial Unique Index. Không tự quy đổi buổi nghỉ thành ngày phép.
   - **Nghỉ phép năm (`ANNUAL`):** Bắt buộc có lý do, hỗ trợ Sáng/Chiều (`0.5` ngày) và Cả ngày (`1.0` ngày), hỗ trợ khoảng nhiều ngày liên tiếp, chỉ trừ quỹ phép khi `APPROVED`.
   - **Nghỉ không lương (`UNPAID`)** & **Nghỉ bù (`COMPENSATORY`):** Bắt buộc có lý do, chờ Trưởng phòng HCNS duyệt.
   - **Đơn ngày quá khứ:** Được phép gửi và luôn chuyển vào `PENDING` chờ HCNS duyệt.
   - **4 trạng thái hiển thị duy nhất:** `Đã gửi` (`SUBMITTED`), `Đang chờ xử lý` (`PENDING`), `Được chấp thuận` (`APPROVED`), `Bị từ chối` (`REJECTED`).
3. **Bảo mật Quản trị (Single HCNS Admin):**
   - Duy nhất 1 tài khoản quản lý HCNS (khởi tạo qua CLI `npm run admin:init`, chặn tạo tài khoản thứ 2 bằng DB Trigger, không có API đăng ký công khai).
   - Mật khẩu băm bằng **Argon2id** (`@node-rs/argon2`).
   - Session lưu trong DB (băm SHA-256 token), cookie `HttpOnly`, `SameSite=Strict`, `Secure` (production) + bảo vệ **CSRF** qua header `X-CSRF-Token` và giới hạn tốc độ đăng nhập (Rate Limiting).
   - Nhật ký kiểm toán `audit_logs` bất biến cho mọi thao tác quan trọng.

---

## 🚀 Hướng Dẫn Cài Đặt & Chạy Trên Omarchy Linux (Arch Linux)

### 1. Yêu cầu hệ thống
Trên Omarchy Linux (Arch-based), đảm bảo đã có Node.js (>= 22) và công cụ biên dịch native cho `better-sqlite3`:

```bash
# Kiểm tra phiên bản Node.js & npm
node -v
npm -v

# Nếu thiếu toolchain build native (chỉ cần khi biên dịch lại better-sqlite3):
sudo pacman -S --needed base-devel python sqlite
```

### 2. Cài đặt dependencies
```bash
cd /home/soetie/Projects/Soe_Vibe/Bot_HRMB
npm install
```

### 3. Cấu hình môi trường (`.env`)
```bash
cp .env.example .env
```
Kiểm tra và chỉnh sửa `.env` nếu cần (tuyệt đối không commit `.env`):
```env
NODE_ENV=development
HOST=127.0.0.1
PORT=3000
LOG_LEVEL=info
DATABASE_PATH=./data/hrmb.db
DB_BUSY_TIMEOUT_MS=5000
SESSION_TTL_HOURS=12
BUSINESS_TIMEZONE=Asia/Ho_Chi_Minh
```

### 4. Chạy Migration CSDL
```bash
npm run db:migrate
```

### 5. Khởi tạo Tài khoản Quản lý HCNS Duy nhất
```bash
# Cách 1: Để hệ thống tự sinh mật khẩu ngẫu nhiên an toàn (in ra màn hình 1 lần duy nhất)
npm run admin:init -- --username hcns_admin --full-name "Trưởng phòng HCNS"

# Cách 2: Đặt lại mật khẩu khi cần
npm run admin:init -- --reset-password
```

### 6. Khởi chạy Server
```bash
# Chế độ phát triển (tự động reload khi sửa file)
npm run dev

# Hoặc biên dịch & chạy bản production
npm run build
npm start
```

Kiểm tra nhanh trạng thái server:
```bash
curl http://127.0.0.1:3000/api/health
```

---

## 🧪 Hướng Dẫn Chạy Kiểm Thử (Automated Tests)

```bash
# Kiểm tra kiểu tĩnh TypeScript (Strict Mode)
npm run typecheck

# Chạy toàn bộ bộ automated tests (Vitest)
npm test
```

Bộ kiểm thử bao gồm 3 tệp test tại `tests/`:
- [`tests/database-and-migrations.test.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/tests/database-and-migrations.test.ts): Kiểm tra tính idempotent của migration, checksum, khóa ngoại (`FOREIGN KEY`), trigger chặn tài khoản admin thứ 2, và tính bất biến (append-only) của `leave_transactions` & `audit_logs`.
- [`tests/business-rules.test.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/tests/business-rules.test.ts): Kiểm tra đầy đủ 12 kịch bản nghiệp vụ cốt lõi (khởi tạo nhân viên & quỹ phép đa năm, nghỉ tuần tự động duyệt/từ chối, chống duyệt trùng khi gửi đồng thời trên 2 kết nối SQLite, bắt buộc lý do, nghỉ phép nửa ngày `0.5`, khoảng nhiều ngày, `PENDING`/`REJECTED` không trừ phép, đơn quá khứ `PENDING`, chống trừ phép trùng lặp, cấm duyệt lại đơn đã xử lý).
- [`tests/api.integration.test.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/tests/api.integration.test.ts): Kiểm tra toàn trình REST API (Health, Auth login/logout/me, CSRF protection, Employees CRUD, Leave Requests & Approve/Reject).

---

## 🔌 Tóm Tắt REST API

| Method | Endpoint | Mô tả |
| :--- | :--- | :--- |
| `GET` | `/api/health` | Health check & schema version |
| `POST` | `/api/auth/login` | Đăng nhập quản lý HCNS |
| `POST` | `/api/auth/logout` | Đăng xuất (yêu cầu session + `X-CSRF-Token`) |
| `GET` | `/api/auth/me` | Thông tin phiên quản lý hiện tại |
| `GET` | `/api/employees` | Danh sách & tìm kiếm nhân viên |
| `GET` | `/api/employees/:id` | Chi tiết nhân viên, tổng hợp phép & lịch sử giao dịch |
| `POST` | `/api/employees` | Tạo nhân viên mới |
| `PATCH` | `/api/employees/:id` | Cập nhật thông tin nhân viên |
| `POST` | `/api/employees/:id/balances` | Khởi tạo cấu hình quỹ phép theo năm |
| `PATCH` | `/api/employees/:id/balances/:year` | Cập nhật hạn mức năm/tháng |
| `POST` | `/api/employees/:id/balances/:year/transactions` | Nạp phép tồn cộng dồn (`CARRY_OVER`) / điều chỉnh (`ADJUSTMENT`) |
| `GET` | `/api/leave-requests` | Danh sách đơn nghỉ (lọc theo trạng thái, loại nghỉ, nhân viên, khoảng ngày) |
| `GET` | `/api/leave-requests/:id` | Chi tiết đơn nghỉ & giao dịch trừ phép |
| `POST` | `/api/leave-requests` | Tạo đơn nghỉ mới |
| `POST` / `PATCH` | `/api/leave-requests/:id/approve` | Duyệt đơn nghỉ |
| `POST` / `PATCH` | `/api/leave-requests/:id/reject` | Từ chối đơn nghỉ |

---

## Chạy bằng Docker Compose (Local Deployment)

Hệ thống hỗ trợ đóng gói 2 container (`backend` + `frontend` Nginx reverse proxy) trên Docker Compose:

```bash
# 1. Build và khởi động hệ thống ở chế độ nền
docker compose up -d --build --wait

# 2. Khởi tạo tài khoản quản lý HCNS (chỉ cần chạy 1 lần khi DB chưa có admin)
docker compose exec backend node dist/scripts/admin-init.js --username hcns_admin --full-name "Trưởng phòng HCNS"

# 3. Kiểm tra trạng thái & logs
docker compose ps
docker compose logs -f
```

- **Truy cập Admin Dashboard:** `http://localhost:8080`
- **Dữ liệu bền vững (SQLite & Weekly Excel Reports):** Mount trực tiếp tại `./data` (`/app/data` trong container).
- **Dừng hệ thống:** `docker compose down`

Xem tài liệu chi tiết tại [docs/tasks/task-06-2-docker-packaging.md](docs/tasks/task-06-2-docker-packaging.md).
