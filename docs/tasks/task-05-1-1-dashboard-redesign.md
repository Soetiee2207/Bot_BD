# TASK 05.1.1 – REDESIGN DASHBOARD UI WITH SHADCN/UI

## 1. Mục Tiêu

Thiết kế lại toàn bộ giao diện **HR Leave Management Dashboard** theo phong cách tối giản, hiện đại và dễ sử dụng, áp dụng hệ thống component chuẩn **shadcn/ui** kết hợp **Tailwind CSS v4**.

---

## 2. Đánh Giá Giao Diện Cũ & Các Thành Phần Đã Loại Bỏ

Qua rà soát phiên bản giao diện ở Task 05.1, các điểm dư thừa sau đã được loại bỏ triệt để:
- **Banner thông báo dài và lặp thông tin**: Xóa bỏ banner *"Chế độ khởi tạo giao diện..."* ở đầu trang Tổng quan.
- **Dữ liệu giả lập hiển thị như số liệu thật**: Xóa bỏ các con số KPI mẫu (`48`, `3`, `2`, `9.5`), bảng `RecentRequestsPlaceholder` chứa đơn giả và biểu đồ cột trang trí `ChartPlaceholder`.
- **Subtitles và card lồng nhau**: Xóa bỏ các đoạn mô tả dài dòng dưới tiêu đề trang, dưới tiêu đề card và không bọc mọi trang bằng một Card lớn chứa các nút bị disable.
- **Trùng lặp thông tin trên Header**: Loại bỏ tên hệ thống lặp lại ở Header (chỉ giữ ở Sidebar) và loại bỏ pill trạng thái API gây nhiễu thị giác khỏi Header.
- **CSS thủ công rời rạc**: Thay thế hoàn toàn 3 file CSS tùy chỉnh (`variables.css`, `layout.css`, `components.css`) bằng Tailwind CSS v4 và design tokens chuẩn của shadcn/ui trong [`frontend/src/styles/main.css`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/src/styles/main.css).

---

## 3. Cấu Hình shadcn/ui & Design System

### 3.1. Cấu hình kỹ thuật
- **Tailwind CSS v4** với plugin `@tailwindcss/vite` trong [`frontend/vite.config.ts`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/vite.config.ts).
- **Path alias `@/*`** cấu hình đồng bộ trong [`frontend/tsconfig.json`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/tsconfig.json) và [`frontend/components.json`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/components.json).
- **Design Tokens (Light Theme)**:
  - Nền sáng (`#ffffff`), vùng nội dung phân tách nhẹ (`bg-muted/40`).
  - Màu chủ đạo xanh dương (`--primary: #2563eb`), độ tương phản chữ cao (`#0f172a` / `#64748b`).
  - Không gradient, không glassmorphism, border mảnh thống nhất (`#e2e8f0`), radius đồng bộ (`0.5rem`).

### 3.2. Các Component shadcn/ui Đã Cài Đặt & Sử Dụng Thực Tế

Chỉ cài đặt và tạo các component thực sự được sử dụng trong giao diện:

| Component | File nguồn | Vị trí sử dụng |
| :--- | :--- | :--- |
| `Button` | `src/components/ui/button.tsx` | Header (toggle sidebar, account trigger), `ErrorState`, `NotFoundPage` |
| `Card` | `src/components/ui/card.tsx` | 4 ô thống kê tổng quan trên `OverviewPage` |
| `Table` | `src/components/ui/table.tsx` | Danh sách yêu cầu gần đây (`OverviewPage`), `EmployeesPage`, `LeaveRequestsPage` |
| `Sheet` | `src/components/ui/sheet.tsx` | Menu Sidebar dạng drawer trên màn hình nhỏ (`< md`) |
| `DropdownMenu` | `src/components/ui/dropdown-menu.tsx` | Menu tài khoản quản trị & nút Đăng xuất ở Header |
| `Tooltip` | `src/components/ui/tooltip.tsx` | Hiển thị tên mục điều hướng khi Sidebar desktop ở trạng thái thu gọn |
| `Skeleton` | `src/components/ui/skeleton.tsx` | Thành phần `LoadingState` dùng chung |
| `Separator` | `src/components/ui/separator.tsx` | Đường phân cách trong Sidebar và Header |
| `Badge` | `src/components/ui/badge.tsx` | Nhãn ngày hiện tại trên `AttendancePage` |
| `Toaster (Sonner)` | `src/components/ui/sonner.tsx` | Thông báo Toast khi thao tác UI (ví dụ: bấm Đăng xuất) |

---

## 4. Thay Đổi Layout & Các Trang

### 4.1. Layout ([`MainLayout.tsx`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/src/layouts/MainLayout.tsx))
- **Sidebar** ([`Sidebar.tsx`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/src/layouts/Sidebar.tsx)):
  - Gọn gàng (`w-60` mở rộng, `w-16` thu gọn), chỉ gồm logo + tên *HR Leave* và 5 mục điều hướng ngắn gọn:
    1. *Tổng quan* (`/`)
    2. *Nhân viên* (`/employees`)
    3. *Nghỉ phép* (`/leave-requests`)
    4. *Tình hình hôm nay* (`/today-leaves`)
    5. *Báo cáo* (`/reports`)
  - Chỉ highlight mục đang hoạt động (`bg-primary/10 text-primary`).
  - Tự động chuyển thành `Sheet` trên tablet/mobile.
- **Header** ([`Header.tsx`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/src/layouts/Header.tsx)):
  - Chiều cao gọn `h-14` (`56px`).
  - Bên trái: nút thu gọn Sidebar + tiêu đề trang hiện tại (`<h1>`).
  - Bên phải: Dropdown tài khoản *Trưởng phòng HCNS* kèm mục *Đăng xuất*.

### 4.2. Trang Tổng Quan ([`OverviewPage.tsx`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/src/pages/OverviewPage.tsx))
- **Hàng thống kê tổng quan**: 4 card gọn nhẹ (*Tổng nhân sự*, *Đơn chờ duyệt*, *Nghỉ hôm nay*, *Đã duyệt tháng này*) hiển thị `—` khi chưa có dữ liệu thực từ Backend.
- **Yêu cầu nghỉ phép gần đây**: Bảng cấu trúc sẵn các cột (*Nhân viên*, *Loại nghỉ*, *Thời gian*, *Trạng thái*) cùng `EmptyState` rõ ràng.
- **Tình hình nghỉ hôm nay**: Khu vực riêng hiển thị `EmptyState` rõ ràng, không dùng dữ liệu giả.

### 4.3. Các Trang Chức Năng Khác
- [`EmployeesPage.tsx`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/src/pages/EmployeesPage.tsx) & [`LeaveRequestsPage.tsx`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/src/pages/LeaveRequestsPage.tsx): Bảng dữ liệu chuẩn cùng `EmptyState` sạch sẽ, không lồng card thừa.
- [`AttendancePage.tsx`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/src/pages/AttendancePage.tsx) & [`ReportsPage.tsx`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/src/pages/ReportsPage.tsx): Đồng bộ cùng ngôn ngữ thiết kế tối giản.
- Thành phần trạng thái dùng chung: [`LoadingState.tsx`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/src/components/common/LoadingState.tsx), [`EmptyState.tsx`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/src/components/common/EmptyState.tsx), [`ErrorState.tsx`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/frontend/src/components/common/ErrorState.tsx).

---

## 5. Kết Quả Kiểm Chứng

| Kiểm tra | Lệnh thực hiện | Kết quả |
| :--- | :--- | :--- |
| **Frontend Typecheck** | `npm run typecheck:frontend` | **PASS (0 lỗi)** |
| **Frontend Build** | `npm run build:frontend` | **PASS (0 lỗi)** |
| **Backend Typecheck** | `npm run typecheck` | **PASS (0 lỗi)** |
| **Backend Build** | `npm run build` | **PASS (0 lỗi)** |
| **Backend Tests** | `npm test` | **PASS (6 test files, 40/40 tests passed)** |
| **Git Diff Check** | `git diff --check` | **PASS (0 lỗi)** |

- Không thay đổi Backend API, Database, Migration hay Core Domain.
- Chưa commit và chưa push Git.
