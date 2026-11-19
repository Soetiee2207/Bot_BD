# TASK 05.1 – DASHBOARD FOUNDATION REPORT

## 1. Mục Tiêu & Tổng Quan

Xây dựng nền móng Frontend cho hệ thống **HR Leave Management Dashboard (Bot_HRMB)**, kết nối kiến trúc giao diện với Backend hiện tại bằng React, TypeScript và Vite.

Đúng theo yêu cầu phạm vi của Task 05.1:
- Khởi tạo kiến trúc Frontend theo cấu trúc module rõ ràng, chuyên nghiệp, dễ mở rộng.
- Chưa triển khai các nghiệp vụ quản lý nhân viên (CRUD), duyệt đơn nghỉ phép, hay báo cáo thực tế.
- Giữ nguyên vẹn 100% Core Domain, CSDL SQLite, Ledger trigger và các nghiệp vụ Backend đã qua kiểm thử.
- Mọi dữ liệu hiển thị trên trang Tổng quan đều được gắn nhãn rõ ràng là **Dữ liệu mẫu / Placeholder**.

---

## 2. Cấu Trúc Thư Mục Frontend

Mã nguồn Frontend được tổ chức độc lập trong thư mục `frontend/`, tách bạch rõ ràng giữa UI components, layouts, pages, routes, services, hooks, types và styles:

```text
frontend/
├── index.html
├── package.json
├── package-lock.json
├── tsconfig.json
├── tsconfig.node.json
├── vite.config.ts
├── .env.example
└── src/
    ├── vite-env.d.ts
    ├── App.tsx
    ├── main.tsx
    ├── components/
    │   ├── common/
    │   │   ├── Badge.tsx           # Badge trạng thái (primary, success, warning, danger, neutral, sample)
    │   │   ├── Button.tsx          # Button đa biến thể (primary, outline, ghost, danger)
    │   │   ├── Card.tsx            # Card component chuẩn giao diện quản trị
    │   │   ├── EmptyState.tsx      # Trạng thái trống dùng chung
    │   │   ├── ErrorState.tsx      # Trạng thái lỗi dùng chung kèm nút thử lại
    │   │   └── LoadingState.tsx    # Trạng thái đang tải dùng chung
    │   └── placeholder/
    │       ├── ChartPlaceholder.tsx            # Placeholder biểu đồ phân bổ nghỉ phép theo tuần
    │       ├── KpiCard.tsx                     # Card chỉ số KPI có nhãn "Mẫu"
    │       └── RecentRequestsPlaceholder.tsx   # Bảng yêu cầu gửi gần đây (dữ liệu mẫu minh họa)
    ├── layouts/
    │   ├── Header.tsx              # Thanh tiêu đề, breadcrumb, tài khoản HCNS, trạng thái API, nút đăng xuất
    │   ├── MainLayout.tsx          # Layout chính phối hợp Sidebar, Header và Outlet responsive
    │   └── Sidebar.tsx             # Thanh điều hướng trái thu gọn/mở rộng, 5 menu items
    ├── pages/
    │   ├── OverviewPage.tsx        # Trang Tổng quan (Dashboard Overview với KPI, Chart, Recent Requests)
    │   ├── EmployeesPage.tsx       # Placeholder: Quản lý nhân viên
    │   ├── LeaveRequestsPage.tsx   # Placeholder: Xác nhận & duyệt đơn nghỉ phép
    │   ├── AttendancePage.tsx      # Placeholder: Tình hình nghỉ hôm nay
    │   ├── ReportsPage.tsx         # Placeholder: Báo cáo & đồng bộ Google Sheets
    │   └── NotFoundPage.tsx        # Trang 404 điều hướng về Tổng quan
    ├── routes/
    │   └── index.tsx               # Cấu hình React Router (createBrowserRouter)
    ├── services/
    │   ├── api.client.ts           # Axios HTTP client tập trung (baseURL, withCredentials, error handling)
    │   └── health.service.ts       # Service kiểm tra kết nối API backend (/health)
    ├── hooks/
    │   └── useHealth.ts            # Hook theo dõi trạng thái sống của Backend định kỳ
    ├── types/
    │   ├── api.types.ts            # Kiểu dữ liệu API responses, health status, placeholder models
    │   └── navigation.types.ts     # Kiểu dữ liệu danh mục menu Sidebar
    └── styles/
        ├── variables.css           # CSS Variables (bảng màu xanh dương chủ đạo, spacing, shadows)
        ├── layout.css              # Bố cục Sidebar (collapsible), Header, Main, responsive desktop/tablet
        ├── components.css          # Định dạng Button, Card, Badge, KPI, Tables, Loading/Empty/Error states
        └── main.css                # CSS Reset & base styles import toàn bộ modules
```

---

## 3. Danh Mục Thành Phần Đã Xây Dựng

### 3.1. Main Layout & Sidebar Navigation
- **Sidebar bên trái**:
  - Hỗ trợ chế độ thu gọn (collapsed: `76px`) và mở rộng (expanded: `260px`).
  - Hỗ trợ responsive trên tablet/mobile với drawer backdrop.
  - Tích hợp 5 mục điều hướng theo đúng nghiệp vụ:
    1. **Tổng quan** (`/`): Biểu tượng `LayoutDashboard`
    2. **Quản lý nhân viên** (`/employees`): Biểu tượng `Users`
    3. **Xác nhận nghỉ phép** (`/leave-requests`): Biểu tượng `CheckSquare`
    4. **Tình hình nghỉ hôm nay** (`/today-leaves`): Biểu tượng `CalendarCheck`
    5. **Báo cáo** (`/reports`): Biểu tượng `FileText`
  - Tự động hiển thị trạng thái `active` khi người dùng chuyển trang bằng `NavLink`.
- **Header phía trên**:
  - Tên hệ thống: **HR Leave Management**.
  - Hiển thị breadcrumb / tên trang hiện tại tương ứng với route đang truy cập.
  - **Live Backend Status**: Tự động gọi API `/health` của backend thông qua `useHealth()` hook để hiển thị trạng thái `API Sẵn sàng` (xanh lá) hoặc `API Mất kết nối` (đỏ).
  - Khu vực hiển thị tài khoản Quản trị viên (**Trưởng phòng HCNS**).
  - Nút **Đăng xuất** (UI chuẩn bị sẵn, thông báo placeholder).

### 3.2. Dashboard Overview Placeholder (`/`)
- Tiêu đề và mô tả giải thích mục đích trang.
- Banner thông báo rõ ràng về chế độ khởi tạo giao diện và gắn nhãn dữ liệu mẫu.
- **4 KPI Card**:
  - *Tổng nhân sự*: 48 nhân viên (toàn bộ phòng ban).
  - *Đơn chờ duyệt*: 3 yêu cầu (cần Trưởng phòng xử lý).
  - *Đang nghỉ hôm nay*: 2 nhân sự (1 nghỉ tuần, 1 nghỉ phép).
  - *Quỹ phép khả dụng TB*: 9.5 ngày/người (năm 2026).
- **Khu vực biểu đồ placeholder**: Trực quan hóa dạng cột phân bổ lượt nghỉ phép theo ngày trong tuần, kèm nhãn `Placeholder`.
- **Khu vực yêu cầu gửi gần đây**: Bảng mẫu danh sách 4 yêu cầu đại diện cho 4 loại nghỉ (`WEEKLY`, `ANNUAL`, `UNPAID`, `COMPENSATORY`) với các trạng thái `PENDING`, `APPROVED`, `REJECTED`.

### 3.3. Các Thành Phần Giao Diện Dùng Chung
- `LoadingState`: Spinner tải trang đồng bộ.
- `EmptyState`: Minh họa biểu tượng hộp thư rỗng, thông điệp hướng dẫn khi chưa có dữ liệu.
- `ErrorState`: Thông báo lỗi mạng hoặc máy chủ kèm nút thử lại.
- `Card`: Khung giao diện card đồng nhất có tiêu đề, phụ đề và nút hành động.
- `Badge`: Thẻ phân loại trực quan (xanh lá cho `APPROVED`, vàng cho `PENDING`, đỏ cho `REJECTED`, cam viền đứt cho `Mẫu / Placeholder`).
- `Button`: Bộ nút tương tác chuẩn thiết kế (primary, outline, ghost, danger).

---

## 4. Danh Sách Thư Viện (Dependencies)

Các thư viện được cài đặt có chọn lọc, tập trung vào tính gọn nhẹ và chuẩn công nghiệp, không sử dụng framework UI nặng nề (như AntD hay MUI):

| Gói thư viện | Phiên bản | Mục đích sử dụng |
| :--- | :--- | :--- |
| `react` & `react-dom` | `^19.0.0` | Thư viện giao diện chính |
| `react-router-dom` | `^7.2.0` | Quản lý điều hướng Client-Side Routing |
| `axios` | `^1.7.9` | HTTP Client tập trung, tích hợp interceptors và credentials |
| `lucide-react` | `^0.475.0` | Bộ biểu tượng SVG tối giản, sắc nét, đồng bộ cho Dashboard |
| `vite` & `@vitejs/plugin-react` | `^6.1.0` / `^4.3.4` | Build tool và Dev Server hiệu năng cao |
| `typescript` | `^5.7.3` | Kiểm tra tĩnh kiểu dữ liệu cho toàn bộ Frontend |

---

## 5. Hướng Dẫn Vận Hành Frontend

### 5.1. Khởi chạy ở Môi Trường Cục Bộ (Local)

1. **Khởi chạy Backend** (tại thư mục gốc dự án):
   ```bash
   npm run dev
   # Fastify Backend lắng nghe tại http://localhost:3000
   ```

2. **Khởi chạy Frontend**:
   - Từ thư mục gốc dự án:
     ```bash
     npm run dev:frontend
     ```
   - Hoặc di chuyển vào thư mục `frontend`:
     ```bash
     cd frontend
     npm run dev
     ```
   - Truy cập giao diện tại: `http://localhost:5173`

3. **Build Frontend**:
   ```bash
   npm run build:frontend
   ```

4. **Kiểm tra TypeScript Frontend**:
   ```bash
   npm run typecheck:frontend
   ```

### 5.2. Cấu Hình API Base URL

File cấu hình mẫu nằm tại `frontend/.env.example`:

```env
# Frontend Environment Variables
# API base URL: Khi dùng Vite proxy ở môi trường phát triển, để '/api' (hoặc rỗng '').
# Khi triển khai độc lập không proxy, trỏ tới URL của backend (ví dụ: http://localhost:3000/api).
VITE_API_BASE_URL=/api

# Backend server target cho Vite dev proxy
VITE_BACKEND_URL=http://localhost:3000
```

- Trong `frontend/vite.config.ts`, Vite Dev Server đã được cấu hình proxy `/api` và `/health` tự động chuyển tiếp tới `http://localhost:3000`. Cơ chế này loại bỏ hoàn toàn lỗi CORS khi chạy local và bảo toàn `withCredentials: true` với session cookies.

---

## 6. Kết Quả Kiểm Chứng (Verification)

| Kiểm tra | Lệnh thực hiện | Kết quả | Ghi chú |
| :--- | :--- | :--- | :--- |
| **Frontend Typecheck** | `cd frontend && npm run typecheck` | **PASS (0 lỗi)** | TypeScript strict mode kiểm tra toàn diện |
| **Frontend Build** | `cd frontend && npm run build` | **PASS (0 lỗi)** | Bundle tạo ra tại `frontend/dist/` thành công |
| **Backend Typecheck** | `npm run typecheck` | **PASS (0 lỗi)** | TypeScript Backend không bị ảnh hưởng |
| **Backend Build** | `npm run build` | **PASS (0 lỗi)** | Bản build `dist/server.js` thành công |
| **Backend Unit & Integration Tests** | `npm test` | **PASS (40/40 tests)** | Toàn bộ 6 test files chạy thành công 100% |
| **Git Diff Check** | `git diff --check` | **PASS (0 lỗi)** | Không có lỗi whitespace hay conflict markers |

---

## 7. Giới Hạn Còn Lại & Đề Xuất Task Tiếp Theo

### Giới hạn hiện tại:
- Trang **Quản lý nhân viên (`/employees`)**, **Xác nhận nghỉ phép (`/leave-requests`)**, **Tình hình nghỉ hôm nay (`/today-leaves`)**, **Báo cáo (`/reports`)** hiện mới chỉ là giao diện khung (Empty State / Placeholder).
- Chưa có giao diện đăng nhập Admin (`/login`) và cơ chế quản lý phiên làm việc thực tế trên giao diện (Session Cookie / CSRF Token).

### Đề xuất cho các bước tiếp theo:
1. **TASK 05.2 (Authentication & Admin Session UI)**: Xây dựng trang `/login`, form đăng nhập bằng Argon2id, lưu session cookie và lấy CSRF token để bảo vệ các thao tác quản trị.
2. **TASK 05.3 (Employee Management UI)**: Xây dựng bảng tra cứu nhân viên, tìm kiếm, modal tạo nhân sự mới và chỉnh sửa hạn mức phép năm nối với API `/api/employees`.
3. **TASK 05.4 (Leave Approval Workflow UI)**: Xây dựng giao diện duyệt đơn `PENDING`, hiển thị chi tiết lịch sử phép, nút [Phê duyệt] và [Từ chối] kèm lý do, tự động gửi phản hồi Zalo.
