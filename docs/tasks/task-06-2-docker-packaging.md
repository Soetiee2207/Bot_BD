# TASK 06.2 – DOCKER PACKAGING & LOCAL DEPLOYMENT

## 1. Kiến Trúc Docker

Hệ thống **Bot_HRMB** được đóng gói theo mô hình **2-container Docker Compose** giao tiếp qua bridge network nội bộ `hrmb-network`:

```mermaid
flowchart LR
    Browser["Trình duyệt HCNS<br>(http://localhost:8080)"] -->|HTTP :8080| Frontend["frontend (bot-hrmb-frontend)<br>nginx:alpine (:80)"]
    Frontend -->|Static SPA| Bundle["React 19 Bundle<br>(try_files -> /index.html)"]
    Frontend -->|Reverse Proxy /api/ & /health| Backend["backend (bot-hrmb-backend)<br>node:22-bookworm-slim (:3000)"]
    Backend -->|Read/Write UID 1000| Volume[("Host ./data <-> /app/data<br>hrmb.db, WAL, reports/*.xlsx")]
```

### Danh sách các file đã tạo
1. [`Dockerfile`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/Dockerfile): Multi-stage build cho Backend (`node:22-bookworm-slim`), cài đặt build tools (`python3`, `make`, `g++`) ở stage `builder` để biên dịch TypeScript & `better-sqlite3`, sau đó `npm prune --omit=dev` và chạy runtime bằng user non-root `node` (UID `1000`).
2. [`.dockerignore`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/.dockerignore): Loại trừ `.git`, `node_modules`, `dist`, `data/`, `.env`, `.env.*` (giữ `.env.example`), `tests/`, `scripts/`, `docs/`, secrets/keys khỏi build context.
3. [`frontend/Dockerfile`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/Dockerfile): Multi-stage build cho Frontend (`node:22-bookworm-slim` build Vite với `VITE_API_BASE_URL=/api`, phục vụ tĩnh qua `nginx:alpine`).
4. [`frontend/.dockerignore`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/.dockerignore): Loại trừ `frontend/node_modules`, `frontend/dist` và `.env` khỏi build context của Frontend.
5. [`frontend/nginx.conf`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/nginx.conf): Cấu hình Nginx phục vụ React SPA (`try_files $uri $uri/ /index.html;`) và reverse proxy `/api/` cùng `/health` tới `http://backend:3000` kèm các header `Host`, `X-Real-IP`, `X-Forwarded-For`, `X-Forwarded-Proto`.
6. [`docker-compose.yml`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/docker-compose.yml): Điều phối 2 services (`backend`, `frontend`), cấu hình override an toàn cho chạy local (`HOST=0.0.0.0`, `COOKIE_SECURE=false`, `TRUST_PROXY=true`, `ZALO_MODE=disabled`, `GOOGLE_SHEETS_ENABLED=false`), healthcheck nội bộ `/health`, không publish port `3000` ra host.

---

## 2. Hướng Dẫn Vận Hành

### Build và khởi động hệ thống
```bash
# Kiểm tra cấu hình compose
docker compose config --quiet

# Build hai images và khởi động ở chế độ nền (đợi đến khi healthy)
docker compose up -d --build --wait
```

Truy cập Admin Dashboard tại: **`http://localhost:8080`**

### Xem logs
```bash
# Xem logs toàn bộ hệ thống
docker compose logs -f

# Xem logs riêng Backend hoặc Frontend
docker compose logs -f backend
docker compose logs -f frontend
```

### Dừng và khởi động lại
```bash
# Dừng và gỡ containers (dữ liệu trong ./data được giữ nguyên)
docker compose down

# Khởi động lại
docker compose up -d --wait

# Hoặc restart nhanh
docker compose restart
```

---

## 3. Khởi Tạo Tài Khoản Admin (Chạy 1 Lần)

Hệ thống **không tự động tạo hoặc reset** tài khoản Admin khi container khởi động. Nếu cơ sở dữ liệu chưa có tài khoản Admin (hoặc cần reset mật khẩu), chạy lệnh sau khi `backend` đang ở trạng thái `healthy`:

```bash
docker compose exec backend node dist/scripts/admin-init.js \
  --username hcns_admin \
  --full-name "Trưởng phòng HCNS"
```

- Nếu không truyền `--password`, hệ thống sẽ tự sinh một mật khẩu ngẫu nhiên mạnh và **hiển thị 1 lần duy nhất** trên terminal.
- Nếu đã có tài khoản và muốn đặt lại mật khẩu, thêm cờ `--reset-password`.

---

## 4. Vị Trí Dữ Liệu & Sao Lưu (Backup)

### Vị trí lưu trữ trên máy chủ (Host)
Toàn bộ dữ liệu bền vững được mount từ `./data` vào `/app/data` trong container `backend` (với quyền UID/GID `1000` khớp giữa user `soetie` trên Omarchy Linux và user `node` trong container):

- **SQLite Database:** `./data/hrmb.db` (cùng các file journal `hrmb.db-wal`, `hrmb.db-shm`).
- **Báo cáo Excel tuần (Weekly Excel Reports):** `./data/reports/Bao_cao_lich_nghi_YYYY-Www.xlsx`.

### Cách backup thư mục `data`
Để đảm bảo tính nhất quán cho SQLite ở chế độ WAL, nên dừng container ngắn hạn hoặc sử dụng lệnh backup SQLite an toàn:

```bash
# Cách 1: Dừng container rồi nén toàn bộ thư mục ./data
docker compose down
tar -czf hrmb-backup-$(date +%Y%m%d-%H%M%S).tar.gz ./data
docker compose up -d --wait

# Cách 2: Tạo bản sao nóng SQLite chuẩn từ trong container đang chạy
docker compose exec backend node -e "import('better-sqlite3').then(async ({default: DB}) => { const db = new DB('/app/data/hrmb.db'); await db.backup('/app/data/hrmb-backup.db'); db.close(); })"
```

---

## 5. Kết Quả Kiểm Thử Thực Tế (Verification)

| STT | Hạng mục kiểm thử | Kết quả | Ghi chú thực tế |
| :-: | :--- | :---: | :--- |
| 1 | `docker compose config --quiet` | **PASS** | Cấu hình hợp lệ, không báo lỗi cú pháp. |
| 2 | `docker compose build` | **PASS** | `bot_hrmb-backend` và `bot_hrmb-frontend` build thành công trong 47.7s. |
| 3 | `docker compose up -d --wait` | **PASS** | `bot-hrmb-backend` healthy sau 5.8s, `bot-hrmb-frontend` lên sau 6.3s. |
| 4 | `docker compose ps` | **PASS** | Chỉ `frontend` publish `0.0.0.0:8080->80/tcp`; `backend` chỉ mở `3000/tcp` nội bộ. |
| 5 | Backend healthcheck (`/health`) | **PASS** | `http://localhost:8080/health` trả `HTTP 200` (`database: "connected"`, `schemaVersion: 4`). |
| 6 | Dashboard SPA (`http://localhost:8080`) | **PASS** | `/` và SPA fallback `/login` đều trả `HTTP 200 OK` (`text/html`). |
| 7 | API Proxy qua Nginx (`/api/...`) | **PASS** | `/api/health` trả `HTTP 200`; `/api/auth/me` trả `HTTP 401` đúng JSON contract. |
| 8 | Migration startup | **PASS** | Tự động nâng cấp `hrmb.db` lên `schemaVersion: 4` (`applied: [2,3,4]`). |
| 9 | Persistent `./data` & `reports/` | **PASS** | `./data/hrmb.db` (WAL) và `./data/reports/Bao_cao_lich_nghi_2026-W46.xlsx` ghi trực tiếp bằng UID 1000. |
| 10 | Restart & Persistence (`down` -> `up`) | **PASS** | Migration idempotent (`applied: []`), database và file Excel còn nguyên vẹn. |

---

## 6. Các Lỗi / Vấn Đề Tiềm Ẩn & Cách Xử Lý

1. **Xung đột port 3000 trên host:** Máy chủ hiện tại đang có một tiến trình Node lắng nghe trên cổng `3000`. Nhờ không publish port `3000` của `backend` ra host (chỉ mở `8080` từ `frontend`), hệ thống Docker chạy song song hoàn toàn không xung đột.
2. **Tài khoản Admin chưa được khởi tạo (`admin_count: 0`):** Database hiện tại chưa có bản ghi trong `admin_users`. Người vận hành cần chạy lệnh `admin-init.js` ở Mục 3 trước khi đăng nhập Dashboard.
3. **Quyền thư mục `./data` khi triển khai sang máy khác:** Nếu user trên máy host khác không có UID `1000`, cần cấp quyền sở hữu thư mục `./data` cho UID `1000` (`chown -R 1000:1000 ./data`) trước khi khởi chạy container non-root `node`.
