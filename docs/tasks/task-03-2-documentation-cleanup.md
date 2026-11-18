# TASK 03.2 – DOCUMENTATION CLEANUP REPORT

**Dự án:** `Bot_HRMB`  
**Ngày thực hiện:** 18/11/2026  
**Trạng thái:** Hoàn thành

---

## 1. Mục Tiêu & Yêu Cầu

Sắp xếp và chuẩn hóa lại toàn bộ tài liệu trong repository `Bot_HRMB`:
1. Loại bỏ tình trạng tài liệu Markdown nằm rải rác ở thư mục gốc.
2. Xóa bỏ các file tài liệu trùng lặp / stub trỏ vòng giữa thư mục gốc và thư mục `docs/`.
3. Chuẩn hóa tên file theo định dạng chữ thường, kebab-case (`*.md`).
4. Phân chia rõ ràng giữa tài liệu kiến trúc (`docs/architecture/`) và tài liệu tiến độ từng giai đoạn (`docs/tasks/`).
5. Tạo `docs/README.md` đóng vai trò là mục lục tổng quan.
6. Cập nhật chính xác các liên kết nội bộ trong toàn bộ tài liệu và mã cấu hình.
7. Đảm bảo bảo toàn nguyên vẹn 100% nội dung nghiệp vụ, thiết kế kỹ thuật và kết quả kiểm thử. Không can thiệp mã nguồn trong `src/` và `tests/`.

---

## 2. Kiểm Kê Tài Liệu Ban Đầu (Inventory)

Trước khi thực hiện dọn dẹp, repository tồn tại sự phân tán tài liệu như sau:

| Vị trí ban đầu | Tình trạng | Dung lượng / Ghi chú |
| :--- | :--- | :--- |
| `DATABASE_SCHEMA.md` (root) | Bản đầy đủ (128 dòng) | Chứa thiết kế bảng SQLite, ledger, views, triggers |
| `docs/DATABASE_SCHEMA.md` | Stub ngắn (24 dòng) | Trỏ ngược lại file tại thư mục gốc |
| `docs/TASK_02_DESIGN.md` | Bản gốc (33.4 KB) | Tài liệu thiết kế nghiệp vụ Task 02 |
| `TASK_03_IMPLEMENTATION.md` (root) | Bản đầy đủ (12.3 KB) | Báo cáo chi tiết triển khai Backend Task 03 |
| `docs/TASK_03_IMPLEMENTATION.md` | Stub ngắn (7 dòng) | Trỏ ngược lại file tại thư mục gốc |
| `TASK_03_1_AUDIT.md` (root) | Bản đầy đủ (14.8 KB) | Báo cáo chi tiết code audit Task 03.1 |
| `docs/TASK_03_1_AUDIT.md` | Stub ngắn (7 dòng) | Trỏ ngược lại file tại thư mục gốc |
| `README.md` (root) | Tài liệu hướng dẫn chính | Chứa các liên kết cũ trỏ tới các file Markdown tại root |

---

## 3. Các Bước Thực Hiện & Hành Động Chi Tiết

### 3.1. Thiết lập cấu trúc thư mục mục tiêu
Tạo các thư mục chuyên biệt bên dưới `docs/`:
- `docs/architecture/`: Chứa tài liệu thiết kế kiến trúc kỹ thuật.
- `docs/tasks/`: Chứa các tài liệu thiết kế, triển khai, kiểm toán theo từng task.

### 3.2. Di chuyển và hợp nhất tài liệu (Bảo toàn nội dung)
1. **Kiến trúc CSDL:**
   - Di chuyển toàn bộ nội dung đầy đủ từ `DATABASE_SCHEMA.md` (root) sang [`docs/architecture/database-schema.md`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/docs/architecture/database-schema.md).
   - Cập nhật các liên kết trỏ sang các tài liệu task liên quan.
2. **Task 02 Design:**
   - Đổi tên và di chuyển bằng Git từ `docs/TASK_02_DESIGN.md` sang [`docs/tasks/task-02-design.md`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/docs/tasks/task-02-design.md) để bảo toàn lịch sử commit.
3. **Task 03 Implementation:**
   - Di chuyển toàn bộ nội dung từ `TASK_03_IMPLEMENTATION.md` (root) sang [`docs/tasks/task-03-implementation.md`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/docs/tasks/task-03-implementation.md).
   - Cập nhật sơ đồ cây thư mục trong tài liệu cho khớp cấu trúc mới.
4. **Task 03.1 Audit:**
   - Di chuyển toàn bộ nội dung từ `TASK_03_1_AUDIT.md` (root) sang [`docs/tasks/task-03-1-audit.md`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/docs/tasks/task-03-1-audit.md).
5. **Mục lục tài liệu tổng hợp:**
   - Tạo mới [`docs/README.md`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/docs/README.md) làm trang mục lục cho toàn bộ tài liệu kỹ thuật của dự án.
6. **Báo cáo hoàn thành Task 03.2:**
   - Tạo mới [`docs/tasks/task-03-2-documentation-cleanup.md`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/docs/tasks/task-03-2-documentation-cleanup.md) (tài liệu này).

### 3.3. Xóa bỏ các file trùng lặp và dọn dẹp thư mục gốc
Đã xóa bỏ hoàn toàn các file sau sau khi đối soát nội dung:
- `DATABASE_SCHEMA.md` (root) & `docs/DATABASE_SCHEMA.md`
- `TASK_03_IMPLEMENTATION.md` (root) & `docs/TASK_03_IMPLEMENTATION.md`
- `TASK_03_1_AUDIT.md` (root) & `docs/TASK_03_1_AUDIT.md`

Thư mục gốc hiện nay chỉ còn giữ lại duy nhất file [`README.md`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/README.md) chính.

### 3.4. Cập nhật các liên kết tham chiếu
- **`README.md` (root):** Cập nhật phần "Tài liệu kỹ thuật liên quan" trỏ đến [`docs/README.md`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/docs/README.md), [`docs/architecture/database-schema.md`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/docs/architecture/database-schema.md), và các tài liệu trong `docs/tasks/`.
- **`.env.example` (root):** Cập nhật chú thích dòng lệnh tạo hash Argon2id tham chiếu tới [`docs/tasks/task-03-implementation.md`](file:///home/soetie/Projects/Soe_Vibe/Bot_HRMB/docs/tasks/task-03-implementation.md).

---

## 4. Cấu Trúc Thư Mục Sau Khi Chuẩn Hóa

```text
docs/
├── README.md
├── architecture/
│   └── database-schema.md
└── tasks/
    ├── task-02-design.md
    ├── task-03-implementation.md
    ├── task-03-1-audit.md
    └── task-03-2-documentation-cleanup.md
```

Thư mục gốc (`/home/soetie/Projects/Soe_Vibe/Bot_HRMB`):
```text
.
├── .env
├── .env.example
├── .git/
├── .gitignore
├── data/
├── dist/
├── docs/
├── node_modules/
├── package.json
├── package-lock.json
├── README.md
├── src/
├── tests/
├── tsconfig.build.json
├── tsconfig.json
└── vitest.config.ts
```

---

## 5. Kiểm Tra Tính Toàn Vẹn & Không Ảnh Hưởng Hệ Thống

1. **Kiểm tra liên kết & định dạng:**
   - Toàn bộ tên file tuân thủ chữ thường kebab-case.
   - Không có file Markdown dư thừa ở thư mục gốc ngoài `README.md`.
2. **Kiểm tra Git Diff:**
   - `git diff --check`: Không có lỗi whitespace hay conflict marker.
3. **Kiểm tra mã nguồn & kiểm thử:**
   - Không có bất kỳ thay đổi nào trong thư mục `src/` và `tests/`.
   - Chạy kiểm tra TypeScript: `npm run typecheck` (PASS, 0 errors).
   - Chạy bộ kiểm thử tự động: `npm test` (PASS, 3 test files, 24/24 tests passed).
