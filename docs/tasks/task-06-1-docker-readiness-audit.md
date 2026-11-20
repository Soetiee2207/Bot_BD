# TASK 06.1 – DOCKER READINESS AUDIT (READ-ONLY)

> **Ngày khảo sát:** 2026-11-19  
> **Môi trường máy chủ thử nghiệm:** Omarchy Linux x86_64 (Kernel 7.2.8-9-omarchy)  
> **Docker Daemon:** Version 29.9.2 | **Docker Compose:** Version 5.6.1  
> **Phạm vi:** Kiểm tra tính sẵn sàng để đóng gói Docker chạy local cho toàn bộ hệ thống Bot_HRMB.  
> **Nguyên tắc tuân thủ:** Chỉ đọc và phân tích; không sửa code; không chạy migrations; không đọc/in nội dung `.env` hoặc secrets; không commit/push.

---

## 1. Khảo Sát Chi Tiết Các Hạng Mục

### 1.1. Backend (Fastify + SQLite + Schedulers)

| Hạng mục kiểm tra | Hiện trạng mã nguồn | Đánh giá tính sẵn sàng cho Docker |
| :--- | :--- | :--- |
| **HOST & PORT binding** | [`src/server.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/server.ts#L78): `app.listen({ host: config.host, port: config.port })`.<br>[`src/config/env.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/config/env.ts#L12-L13): `HOST` mặc định `127.0.0.1`, `PORT` mặc định `3000`. | **Sẵn sàng.** Cấu hình được trực tiếp qua biến môi trường `HOST=0.0.0.0` và `PORT=3000` mà không cần sửa code. Bắt buộc phải đặt `HOST=0.0.0.0` trong container để Nginx / Docker network có thể giao tiếp. |
| **Working Directory & `DATABASE_PATH`** | [`src/database/connection.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/database/connection.ts#L19-L22): `path.resolve(filePath)` và `fs.mkdirSync(path.dirname(...), { recursive: true })`.<br>[`src/config/env.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/config/env.ts#L19): mặc định `./data/hrmb.db`. | **Sẵn sàng.** Đường dẫn được tính tương đối từ `process.cwd()` (thư mục `/app` trong container). Thư mục cha được tự động tạo đệ quy nếu chưa tồn tại. |
| **Cơ chế Database Migrations** | [`src/server.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/server.ts#L12-L21): `runMigrations(db)` chạy ngay khi khởi động trước khi mở port HTTP.<br>[`src/database/migrations/index.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/database/migrations/index.ts#L37-L87): Migration chạy trong giao dịch `BEGIN IMMEDIATE`, kiểm tra checksum SHA-256 và lưu lịch sử vào `schema_migrations`. | **Sẵn sàng & Tự động.** Không cần script chạy ngoài khi deploy; container tự động migrate an toàn khi khởi động. Script CLI thủ công cũng đã được biên dịch sẵn tại `dist/scripts/migrate.js`. |
| **Graceful Shutdown** | [`src/server.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/server.ts#L56-L76): Lắng nghe `SIGINT` và `SIGTERM`. Thứ tự đóng: dừng `weeklyReportScheduler` -> dừng `googleSheetsRunner` -> dừng `zaloPolling` -> dừng `zaloWorker` -> gọi `app.close()` -> gọi `db.close()` -> `process.exit(0)`. | **Sẵn sàng.** SQLite connection được giải phóng sạch sẽ khi container nhận tín hiệu `SIGTERM` từ `docker stop` hoặc restart. Tránh tình trạng file WAL bị lock hoặc dở dang. |
| **Trust Proxy & Cookies** | [`src/app.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/app.ts#L18): `trustProxy: container.config.trustProxy`.<br>[`src/config/env.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/config/env.ts#L101-L105): `cookieSecure` phụ thuộc `NODE_ENV === 'production'` trừ khi ghi đè qua `COOKIE_SECURE`. | **Cần lưu ý cấu hình:** Khi chạy sau Nginx reverse proxy, cần đặt `TRUST_PROXY=true`. Khi thử nghiệm local HTTP (không HTTPS), cần đặt tường minh `COOKIE_SECURE=false` để trình duyệt lưu được session cookie `hrmb_session`. |

### 1.2. Frontend (Vite + React 19 + shadcn/ui)

| Hạng mục kiểm tra | Hiện trạng mã nguồn | Đánh giá tính sẵn sàng cho Docker |
| :--- | :--- | :--- |
| **Cấu hình `VITE_API_BASE_URL`** | [`frontend/src/services/api.client.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/src/services/api.client.ts#L4): `const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? '/api';`. | **Sẵn sàng.** Khi build production không truyền biến này, Axios tự động fallback về `/api` tương đối (same-origin). |
| **Production Build Assets** | [`frontend/vite.config.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/vite.config.ts), [`frontend/package.json`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/package.json#L8): `tsc && vite build` tạo bundle tĩnh trong `frontend/dist/`. | **Sẵn sàng.** Không chứa code backend, không phụ thuộc Node runtime trong giai đoạn phục vụ (có thể host qua Nginx static server). |
| **Reverse Proxy Nginx** | Fastify backend phục vụ: `/api/...` (tất cả nghiệp vụ) và cả `/health` lẫn `/api/health` ([`src/routes/health.routes.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/routes/health.routes.ts#L18-L19)). | **Sẵn sàng.** Nginx chỉ cần cấu hình `location /api/ { proxy_pass http://backend:3000/api/; }` và `try_files $uri $uri/ /index.html;` cho SPA routing. |

### 1.3. Persistent Data & Volume Mounts

| Dữ liệu | Vị trí mặc định | Cơ chế lưu trữ | Chiến lược Mount trong Docker |
| :--- | :--- | :--- | :--- |
| **SQLite Database** | `./data/hrmb.db` | Ghi file WAL (`hrmb.db`, `hrmb.db-wal`, `hrmb.db-shm`) | Mount thư mục `/app/data` sang Docker volume hoặc host bind mount `./data:/app/data`. **Không mount riêng lẻ từng file** vì SQLite WAL cần tạo/xóa file `-wal` và `-shm`. |
| **Báo cáo Excel tuần** | `./data/reports` | [`src/integrations/weekly-reports/weekly-report.service.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/integrations/weekly-reports/weekly-report.service.ts#L141-L158): Ghi atomic vào file tạm rồi rename sang `Bao_cao_lich_nghi_YYYY-Www.xlsx`. | Tự động nằm bên trong thư mục `/app/data/reports`. Mount thư mục `/app/data` sẽ bảo toàn trọn vẹn cả database và file Excel đã sinh. |
| **Thư mục build `dist/`** | `./dist` và `frontend/dist` | Chỉ chứa mã nguồn JavaScript/CSS đã biên dịch. | **Hoàn toàn độc lập.** Không có bất kỳ dữ liệu runtime, database hay báo cáo nào ghi vào `dist/`. |

### 1.4. Dependencies & Base Image Evaluation

- **Node.js Engine:** Khai báo `"engines": { "node": ">=22" }` trong [`package.json`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/package.json#L9).
- **Native Dependencies cần lưu ý:**
  - `better-sqlite3: ^13.2.0`: C++ native addon biên dịch qua `node-gyp`.
  - `@node-rs/argon2: ^2.2.2`: Prebuilt Rust N-API binary.
- **Đánh giá Base Image:**
  - *Phương án Alpine (`node:22-alpine`):* Nhẹ (~50MB base), nhưng sử dụng `musl-libc`. Cần cài đặt `python3`, `make`, `g++` để build native addons; đôi khi cơ chế cấp phát bộ nhớ của musl với SQLite WAL yêu cầu tinh chỉnh bộ đệm.
  - *Phương án Debian Slim (`node:22-bookworm-slim` - Đề xuất ưu tiên):* Sử dụng `glibc` chuẩn tương thích 100% với môi trường Linux Omarchy x86_64, tương thích tuyệt đối với prebuilt binaries của `@node-rs/argon2` và `better-sqlite3`. Trong giai đoạn builder có thể cài `python3 make g++` và loại bỏ hoàn toàn trong runtime image. Dung lượng cuối cùng rất gọn (~180MB).

### 1.5. Background Services & Tính An Toàn Khi Khởi Động Local

- **Weekly Report Scheduler:**
  - Chạy chung process trong Backend Fastify ([`src/server.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/server.ts#L44-L54)).
  - Bật mặc định qua `WEEKLY_REPORT_ENABLED=true`. Scheduler sử dụng interval 1 phút kiểm tra lịch 16:00 thứ Sáu múi giờ `Asia/Ho_Chi_Minh`.
  - Không cần tạo thêm container phụ cho scheduler/cron.
- **Zalo Integration Worker:**
  - [`src/config/env.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/config/env.ts#L30): `ZALO_MODE` mặc định là `'disabled'`.
  - Khi `ZALO_MODE=disabled`, hệ thống khởi tạo client giả lập an toàn (`createDisabledZaloClient`), không kích hoạt polling, không gọi ra internet, không đòi hỏi `ZALO_BOT_TOKEN`.
- **Google Sheets Integration:**
  - [`src/config/env.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/config/env.ts#L39): `GOOGLE_SHEETS_ENABLED` mặc định là `false`.
  - Không khởi động auto-sync runner, không đòi hỏi Service Account private key hay Spreadsheet ID.
- **Admin Account Bootstrap:**
  - Script [`src/scripts/admin-init.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/scripts/admin-init.ts) đã được biên dịch sẵn ra `dist/scripts/admin-init.js`.
  - Trong container, quản trị viên có thể chạy `docker compose exec backend node dist/scripts/admin-init.js` để khởi tạo tài khoản HCNS mà không cần cài đặt `tsx` hay devDependencies.

---

## 2. Thiết Kế Kiến Trúc Docker Đề Xuất

### 2.1. Danh Sách Container & Trách Nhiệm

Hệ thống được đề xuất triển khai theo mô hình **2-tier Multi-container Compose**:

```mermaid
flowchart LR
    Browser["Trình duyệt HCNS<br>(Host Port 8080)"] -->|HTTP| Nginx["Frontend Container<br>(nginx:alpine)"]
    Nginx -->|Phục vụ static files| Static["React 19 SPA Bundle<br>(HTML/JS/CSS)"]
    Nginx -->|Reverse Proxy /api/ & /health| Fastify["Backend Container<br>(node:22-bookworm-slim)"]
    Fastify -->|Đọc / Ghi| VolData[("Volume /app/data<br>(hrmb.db, hrmb.db-wal, reports/)")]
```

1. **`backend` (API & Core Engine):**
   - **Image:** Tự build bằng `Dockerfile` (Multi-stage build dựa trên `node:22-bookworm-slim`).
   - **Trách nhiệm:** Chạy Fastify server, tự động chạy SQLite migrations khi boot, phục vụ REST API quản trị, xử lý phiên làm việc & CSRF, chạy Weekly Report Scheduler nền.
   - **User:** Non-root `node` (UID/GID 1000) đảm bảo nguyên tắc bảo mật tối thiểu.
2. **`frontend` (Web Dashboard & Reverse Proxy):**
   - **Image:** Tự build bằng `frontend/Dockerfile` (Stage 1: build Vite, Stage 2: `nginx:alpine`).
   - **Trách nhiệm:** Phục vụ các tệp giao diện React Dashboard, reverse proxy các request `/api/` và `/health` sang `http://backend:3000`.

### 2.2. Ports & Network

- **Docker Network:** Tạo network bridge nội bộ `hrmb-network`.
  - Container `backend` chỉ lắng nghe trên cổng nội bộ `3000` trong `hrmb-network` (không cần phơi ra host nếu truy cập qua Nginx).
  - Container `frontend` lắng nghe cổng `80` trong container và map ra host port `8080` (hoặc `3000` tùy chọn).
  - Fastify healthcheck endpoint `http://backend:3000/health` được dùng cho Docker Healthcheck directive.

### 2.3. Environment Variables Cho Chạy Thử Nghiệm Local

Các biến môi trường tối thiểu cần thiết lập cho Backend (`.env.docker` hoặc `docker-compose.yml`):

```bash
# Runtime
NODE_ENV=production
HOST=0.0.0.0
PORT=3000
LOG_LEVEL=info
TRUST_PROXY=true

# Database & Storage
DATABASE_PATH=./data/hrmb.db
DB_BUSY_TIMEOUT_MS=5000
WEEKLY_REPORT_STORAGE_DIR=./data/reports
WEEKLY_REPORT_ENABLED=true
BUSINESS_TIMEZONE=Asia/Ho_Chi_Minh

# Bảo mật phiên chạy local HTTP
COOKIE_SECURE=false
SESSION_TTL_HOURS=12
LOGIN_RATE_LIMIT_MAX=10
LOGIN_RATE_LIMIT_WINDOW_MINUTES=15

# Vô hiệu hóa tích hợp ngoài trong lần chạy local đầu tiên
ZALO_MODE=disabled
GOOGLE_SHEETS_ENABLED=false
```

### 2.4. Persistent Volumes

- Thư mục cần mount:
  - Host directory: `./data`
  - Container target: `/app/data`
- Quyền truy cập: Người dùng `node` (UID 1000) cần có quyền đọc/ghi trên thư mục `./data` của host để tạo database và ghi báo cáo.

### 2.5. Chiến Lược Migration & Startup

1. **Khởi động Backend:**
   - Container `backend` chạy lệnh: `node dist/server.js`.
   - Hàm `start()` tự động mở kết nối SQLite và thực thi toàn bộ 4 migration (`001_initial_schema`, `002_zalo_inbox`, `003_zalo_inbox_reply_flag`, `004_weekly_reports`).
   - Khởi động scheduler báo cáo tuần và mở HTTP socket tại `0.0.0.0:3000`.
2. **Khởi tạo tài khoản quản trị viên (Admin Bootstrap):**
   - Sau khi container `backend` ở trạng thái Healthy:
     ```bash
     docker compose exec backend node dist/scripts/admin-init.js --username hcns_admin --full-name "Quản lý HCNS"
     ```
   - Lệnh này sinh mật khẩu ngẫu nhiên hoặc nhận từ biến môi trường, ghi vào cơ sở dữ liệu và hiển thị trên terminal một lần duy nhất.

---

## 3. Phân Tích Rủi Ro & Biện Pháp Xử Lý

| Rủi ro tiềm ẩn | Mức độ | Nguyên nhân | Biện pháp xử lý |
| :--- | :---: | :--- | :--- |
| **Lỗi Cookie không được lưu khi đăng nhập (HTTP)** | **Cao** | `NODE_ENV=production` khiến `cookieSecure` mặc định là `true` (chỉ gửi qua HTTPS). Khi test local trên `http://localhost:8080`, trình duyệt sẽ bỏ qua cookie `hrmb_session`. | Đặt tường minh `COOKIE_SECURE=false` trong file biến môi trường Docker của backend. |
| **Lỗi quyền ghi trên thư mục `./data`** | **Trung bình** | Thư mục `./data` trên host nếu thuộc sở hữu của `root` sẽ khiến tiến trình `node` (UID 1000) không tạo được file `.db` hoặc `.xlsx`. | Khởi tạo sẵn thư mục `./data` và `./data/reports` trên host với quyền `chown -R 1000:1000 data` hoặc thiết lập quyền ghi thích hợp. |
| **Lỗi lock SQLite WAL khi mount sai cách** | **Trung bình** | Mount file đơn lẻ `-v ./data/hrmb.db:/app/data/hrmb.db` làm hỏng cơ chế link inode khi SQLite thực hiện checkpointing WAL. | Bắt buộc mount cả thư mục `./data:/app/data`. |
| **Lỗi biên dịch `better-sqlite3` trên container** | **Thấp** | Thiếu công cụ build C++ (`make`, `g++`, `python3`) trong image Debian Slim. | Sử dụng Docker multi-stage build: cài đặt `python3 make g++` trong stage `builder` để compile `better-sqlite3`, sau đó copy artifacts sang stage `runner`. |
| **Mất kết nối khi Vite dev server chạy trong container** | **Thấp** | Dùng dev server thay vì production bundle trong container. | Đóng gói production build tĩnh hoàn chỉnh của frontend vào image Nginx gọn nhẹ. |

---

## 4. Đánh Giá Thay Đổi Mã Nguồn

> **Kết quả rà soát mã nguồn:** **KHÔNG CẦN THAY ĐỔI SOURCE CODE NÀO.**
>
> - Tất cả các tham số ràng buộc (`HOST`, `PORT`, `TRUST_PROXY`, `COOKIE_SECURE`, `DATABASE_PATH`, `WEEKLY_REPORT_STORAGE_DIR`, `ZALO_MODE`, `GOOGLE_SHEETS_ENABLED`) đều đã được thiết kế hoàn chỉnh dạng biến môi trường cấu hình động trong [`src/config/env.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/src/config/env.ts).
> - Frontend tự động sử dụng base URL `/api` tương đối khi không có biến môi trường build.
> - Backend đã tích hợp sẵn cả route `/health` lẫn `/api/health`.
> - Script admin bootstrap `dist/scripts/admin-init.js` đã được tích hợp trong lệnh `npm run build` chuẩn của TypeScript.

---

## 5. Kết Luận

### **ĐÁNH GIÁ: READY**

Hệ thống **Bot_HRMB** hoàn toàn sẵn sàng để đóng gói Docker và triển khai cục bộ (local deployment) trên môi trường Omarchy Linux thông qua Docker Compose mà không yêu cầu chỉnh sửa bất kỳ dòng mã nguồn nghiệp vụ nào.

**Các bước kế tiếp khi thực hiện đóng gói (Task 06.2):**
1. Tạo `Dockerfile` đa tầng cho Backend (`node:22-bookworm-slim`).
2. Tạo `frontend/Dockerfile` và `frontend/nginx.conf` cho Frontend (`nginx:alpine`).
3. Tạo `docker-compose.yml` kết nối 2 container qua bridge network kèm volume persistent `./data:/app/data`.
4. Tạo file mẫu `.env.docker.example` với các giá trị an toàn cho môi trường container local.
