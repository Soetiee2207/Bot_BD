# QUY TRÌNH VẬN HÀNH HỆ THỐNG BOT QUẢN LÝ BỘ PHẬN BẢO DƯỠNG (`Bot_HRMB`)

---

## PHẦN ĐẦU TRANG (HEADER HÀNH CHÍNH)

| Thông tin tài liệu | Nội dung |
| :--- | :--- |
| **Tên công ty** | `[TỰ ĐIỀN: Tên công ty / Đơn vị chủ quản]` |
| **Bộ phận áp dụng** | Bộ phận Bảo dưỡng (`BD`) |
| **Tên tài liệu** | Quy trình Vận hành Hệ thống BOT Quản lý Nhân sự, Lịch nghỉ, Tăng ca & Báo cáo Công việc Bộ phận Bảo dưỡng |
| **Số hiệu SOP** | `[TỰ ĐIỀN: Mã số SOP, ví dụ: SOP-BD-BOT-01]` |
| **Phiên bản** | `1.1` (tương ứng mã nguồn `bot-hrmb` v0.3.0 — bổ sung Bảng chấm công, Backup tự động & Google Drive) |
| **Ngày ban hành** | `[TỰ ĐIỀN: Ngày/Tháng/Năm ban hành]` |
| **Ngày hiệu lực** | `[TỰ ĐIỀN: Ngày/Tháng/Năm bắt đầu áp dụng]` |

### Bảng Ký duyệt

| Vai trò | Họ và Tên | Chức vụ | Chữ ký | Ngày ký |
| :--- | :--- | :--- | :--- | :--- |
| **Soạn thảo** | `[TỰ ĐIỀN: Họ tên người soạn thảo]` | `[TỰ ĐIỀN: Chức vụ]` | `[TỰ ĐIỀN]` | `[TỰ ĐIỀN]` |
| **Kiểm tra** | `[TỰ ĐIỀN: Họ tên người kiểm tra]` | `[TỰ ĐIỀN: Chức vụ]` | `[TỰ ĐIỀN]` | `[TỰ ĐIỀN]` |
| **Phê duyệt** | `[TỰ ĐIỀN: Họ tên người phê duyệt]` | `[TỰ ĐIỀN: Chức vụ]` | `[TỰ ĐIỀN]` | `[TỰ ĐIỀN]` |

### Bảng Theo dõi sửa đổi

| Phiên bản | Ngày sửa đổi | Nội dung thay đổi | Người thực hiện |
| :--- | :--- | :--- | :--- |
| `1.0` | `[TỰ ĐIỀN: Ngày ban hành]` | Ban hành lần đầu theo mã nguồn hiện hành | `[TỰ ĐIỀN: Họ tên]` |
| `1.1` | `05/12/2026` | Bổ sung module **Bảng chấm công** (`BCC_BD_YYYY-MM.xlsx`, kỳ công 21→21, đồng bộ 3 chiều Tăng ca ↔ Lịch làm việc ↔ Bảng chấm công), cơ chế **Sao lưu SQLite WAL nóng hằng ngày**, **Đồng bộ dự phòng Google Drive** và **Chính sách tự động lưu trữ/dọn file** (30 ngày / hết năm). | Bộ phận IT / Vận hành |

---

## 1. MỤC ĐÍCH

Quy trình này chuẩn hóa việc vận hành, sử dụng và quản trị hệ thống **BOT Quản lý Bộ phận Bảo dưỡng (`Bot_HRMB`)** nhằm:
1. **Tiếp nhận và xử lý tập trung các yêu cầu nhân sự qua Zalo Nhóm:** Đăng ký định danh (`dk`), xin nghỉ các loại (`xnt`, `xnp`, `xnol`, `xnb`, `xnl`, `xnbl`, `xnbt`, `xnbh`, `xnts`, `xnct`), điều chỉnh/hủy đơn (`dc`, `huy`), ghi nhận tăng ca (`tc`) và tra cứu quỹ phép/nghỉ bù (`tracuu`).
2. **Tự động hóa kiểm tra nghiệp vụ và sổ cái phép:** Kiểm tra trùng lịch, giới hạn nghỉ tuần (`WEEKLY`: tối đa 1 ngày = 2 buổi/tuần ISO Thứ Hai–Chủ Nhật), phép năm lũy kế theo tháng (`DEFAULT_ANNUAL_LIMIT_DAYS = 15`, `DEFAULT_MONTHLY_LIMIT_DAYS = 2`), quỹ giờ nghỉ bù (`comp_hour_transactions`) và ghi nhận bất biến vào SQLite.
3. **Tổng hợp báo cáo công việc & kế hoạch ngày theo Tổ:** Tiếp nhận báo cáo hoàn thành (`baocaongay`, `baocaongaybs`, `bc`) và phân công kế hoạch 3 ca (`kehoachngay`, `kehoachngaybs`, `kh`, `khbs`), tự động tổng hợp quân số từng tổ và xuất file Excel chuẩn (`BC_BD_YYYY-MM-DD.xlsx`, `KH_BD_YYYY-MM-DD.xlsx`).
4. **Đồng bộ 3 chiều Lịch làm việc ↔ Tăng ca ↔ Bảng chấm công & Sao lưu tự động:** Tự động cập nhật ký hiệu nghỉ phép và tăng ca (`+Xh`) lên Lịch làm việc tuần (`BD_YYYY-Www.xlsx`), tự động tổng hợp **Bảng chấm công kỳ 21→21** (`BCC_BD_YYYY-MM.xlsx` theo đúng mẫu Excel Bảo dưỡng với quy ước `+`, ký hiệu nghỉ, `-[giờ]` nghỉ bù, `+[giờ]` tăng ca), xuất Báo cáo lịch nghỉ tuần vào **16:00 Thứ Sáu hằng tuần**, chạy **Sao lưu SQLite WAL nóng hằng ngày lúc 23:00** và đồng bộ dự phòng sang **Google Drive**.

---

## 2. PHẠM VI ÁP DỤNG

### 2.1. Đối tượng quản lý
Hệ thống quản lý vận hành nhân sự và công việc của **Bộ phận Bảo dưỡng (`BD`)**, bao gồm:
- **Các Tổ / Nhóm chuyên môn** (được định nghĩa trong `WORK_REPORT_TEAM_KEYS`):
  - `TO_MAY` (**Tổ Máy** — mục `1.`)
  - `TO_CANH_QUAN` (**Tổ Cảnh quan** — mục `2.`)
  - `TO_BVTV` (**Tổ Phun tưới – Nhóm Bảo vệ thực vật** — mục `3A.`)
  - `TO_PHUN_TUOI` (**Tổ Phun tưới – Nhóm Tưới nước** — mục `3B.`)
- **Nhân sự (`employees`):** Hồ sơ nhân viên (`employee_code`, `full_name`, `department`, `position`, `team_name`, `can_register_zalo`, `zalo_user_id`, trạng thái hoạt động/xóa mềm).
- **Quỹ phép & Nghỉ bù:** Quỹ phép năm (`leave_balances`, `leave_transactions`), quỹ giờ tăng ca / nghỉ bù (`overtime_records`, `comp_hour_transactions`).
- **Đơn từ, Lịch làm việc & Bảng chấm công:** Đơn xin nghỉ 10 loại (`leave_requests`), Lịch làm việc tuần theo mẫu Excel (`work_schedule_templates`, `work_schedule_weeks`), và Bảng chấm công kỳ `21/(M-1) → 21/M` (`timesheet_templates`, `timesheet_periods`, `timesheet_cell_overrides`).
- **Báo cáo & Kế hoạch công việc ngày:** Báo cáo kết quả công việc (`daily_work_reports`, `daily_work_report_entries`) và Kế hoạch phân công 3 ca (`daily_work_plan_items`) gắn với các hạng mục sân golf (green, bunker, tee, fairway, đồi, sườn hồ, đường golf, máy móc...). *(Lưu ý: Hệ thống hiện tại không quản lý danh mục thiết bị/kho vật tư riêng lẻ mà quản lý nhân sự, lịch nghỉ và công việc bảo dưỡng).*

### 2.2. Người thực hiện (Các vai trò trong code)
- **Admin chính (`SUPER_ADMIN`):** Toàn quyền hệ thống trên Web Admin Dashboard (quản lý tài khoản quản trị, cấu hình nhiều Zalo Bot, phân quyền, toàn bộ dữ liệu).
- **Quản lý Bộ phận Bảo dưỡng (`DEPARTMENT_MANAGER`, `department = 'BD'`):** Duyệt/từ chối đơn nghỉ, quản lý nhân viên, quỹ phép, tăng ca, lịch tuần, báo cáo ngày trong phạm vi phòng `BD`.
- **Tổ trưởng / Nhân sự được cấp quyền Zalo (`can_register_zalo = 1`):** Được phép gửi lệnh xin nghỉ, sửa/hủy, tăng ca, báo cáo ngày, kế hoạch ngày trên các nhóm Zalo đã cấu hình.
- **Nhân viên Bộ phận Bảo dưỡng (`employees`):** Đối tượng được ghi nhận nghỉ phép, tăng ca, phân công ca làm việc; có thể được tra cứu thông tin qua lệnh `tracuu` (hoặc tự tra cứu nếu đã liên kết Zalo).

### 2.3. Thời điểm áp dụng
`[TỰ ĐIỀN: Ngày bắt đầu thử nghiệm và ngày áp dụng chính thức]`

---

## 3. TÀI LIỆU VIỆN DẪN

`[TỰ ĐIỀN: Danh sách các dự án, quy định nội bộ, quy trình bảo dưỡng kỹ thuật và quy chế nhân sự liên quan]`

---

## 4. THUẬT NGỮ (Bảng 1)

| Thuật ngữ / Mã | Giải thích trong mã nguồn |
| :--- | :--- |
| **`units` (Đơn vị phép)** | Đơn vị lưu trữ số nguyên: `1 unit = 0.5 ngày = 1 buổi` (`UNITS_PER_DAY = 2`). Giúp tính toán nửa ngày chính xác tuyệt đối, không sai số dấu phẩy động. |
| **Buổi nghỉ (`LeaveSession`)** | Gồm 3 giá trị: `MORNING` (Sáng = 1 unit), `AFTERNOON` (Chiều = 1 unit), `FULL_DAY` (Cả ngày = 2 units). Nếu bỏ trống buổi khi nhắn tin, hệ thống mặc định là `FULL_DAY`. |
| **`SUBMITTED` (Đã gửi)** | Trạng thái đơn mới khởi tạo trước khi phân loại xử lý. |
| **`PENDING` (Đang chờ xử lý)** | Trạng thái đơn cần Quản lý Bộ phận (`DEPARTMENT_MANAGER`) hoặc `SUPER_ADMIN` duyệt (áp dụng cho mọi loại nghỉ trừ `WEEKLY`, và mọi đơn ngày quá khứ). |
| **`APPROVED` (Được chấp thuận)** | Trạng thái đơn đã được duyệt (hoặc tự động duyệt với `WEEKLY` hợp lệ). Khi chuyển sang `APPROVED`, hệ thống mới trừ quỹ phép năm (`DEDUCT_ANNUAL`) hoặc quỹ giờ nghỉ bù (nếu sau mốc áp dụng). |
| **`REJECTED` (Bị từ chối)** | Trạng thái đơn bị từ chối (thủ công bởi quản lý, hoặc tự động từ chối với `WEEKLY` vượt hạn mức / `ANNUAL` hết phép). Không trừ quỹ phép. |
| **10 Loại nghỉ (`LeaveType`) & Mã Excel** | `WEEKLY` (Nghỉ tuần - `NT`), `ANNUAL` (Nghỉ phép năm - `NP`), `UNPAID` (Nghỉ không lương - `OL`), `COMPENSATORY` (Nghỉ bù - `NB` / `NB-<giờ>`), `HOLIDAY_COMP` (Nghỉ bù lễ - `BL`), `WEEKLY_COMP` (Bù tuần - `BT`), `INSURANCE` (Nghỉ bảo hiểm - `BH`), `MATERNITY` (Nghỉ thai sản - `TS`), `BUSINESS_TRIP` (Công tác - `CT`), `HOLIDAY` (Nghỉ lễ - `L`). Buổi sáng/chiều thêm tiền tố `1/2` (ví dụ `1/2NP`). |
| **Hạn mức Nghỉ tuần (`WEEKLY`)** | Tối đa `WEEKLY_MAX_UNITS_PER_WEEK = 2` units (= 1 ngày / 2 buổi) mỗi người trong 1 tuần ISO (Thứ Hai đến Chủ Nhật, `YYYY-Www`). Hợp lệ sẽ tự động `APPROVED`, vượt mức sẽ tự động `REJECTED`. |
| **Phép năm lũy kế (`calculateAccruedAvailableUnits`)** | Mặc định: `15 ngày/năm` (`DEFAULT_ANNUAL_LIMIT_DAYS`), `2 ngày/tháng` (`DEFAULT_MONTHLY_LIMIT_DAYS`). Số phép khả dụng đến tháng `M` = `min(remainingAnnualUnits, max(0, min(creditedUnits, min(annualLimitUnits, M * monthlyLimitUnits) + carriedOverUnits) - usedAnnualUnits))`. |
| **Mốc siết quỹ giờ nghỉ bù (`COMP_HOURS_ENFORCEMENT_START_DATE`)** | Ngày `2027-01-01`. Trước ngày này, đơn `xnb` (`COMPENSATORY`) vẫn tạo/duyệt bình thường nhưng **không kiểm tra và không trừ/giữ chỗ** quỹ giờ nghỉ bù. Từ `2027-01-01` trở đi, đơn `xnb` bắt buộc đủ giờ khả dụng (`usableHours = availableHours - pendingHours`). |
| **Quy đổi tăng ca (`tc`) & nghỉ bù (`xnb`)** | Tăng ca (`tc`) cộng số giờ dương (`0 < hours <= 24`) vào sổ cái `comp_hour_transactions`. Nghỉ bù (`xnb`) nhận số giờ `0.5 <= hours < 24` (ghi trên Excel dạng `NB-<giờ>`). |
| **Phạm vi Bot (`botScope`) & Loại Nhóm (`groupType`)** | Gồm 3 giá trị: `LEAVE` (chỉ Lịch nghỉ/Tăng ca), `WORK_REPORT` (chỉ Báo cáo/Kế hoạch ngày), `BOTH` (cả hai). Tin nhắn gửi sai loại nhóm sẽ bị từ chối và hướng dẫn gửi đúng nhóm. |
| **Quy tắc 3 ca (`kehoachngay`)** | Tách các công việc bằng dấu `;`: 1 CV → điền cả 3 ca; 2 CV → Ca 1 (Sáng) làm CV1, Ca 2 & Ca 3 (Chiều) làm CV2; 3 CV → điền lần lượt Ca 1, Ca 2, Ca 3. |
| **Kỳ Bảng chấm công (`21 → 21`) & Ký hiệu** | Mỗi kỳ chấm công tháng `M` tính từ **ngày 21 tháng `M-1` đến hết ngày 21 tháng `M`** (29–32 ngày). Ký hiệu ô: `+` (đi làm bình thường), `NT`/`NP`/`1/2NP`/`OL`/`L`/`BL`/`BT`/`BH`/`TS`/`CT` (giống Lịch làm việc), `-[giờ]` (nghỉ bù, vd `-4`, `-2.5`), `+[giờ]` (tăng ca, vd `+4`, `+2.5`), ghép cùng ngày vd `1/2NP +2`. |

---

## 5. SƠ ĐỒ KHỐI HỆ THỐNG (Hình 1)

```mermaid
flowchart TD
    subgraph T1["1. NGƯỜI DÙNG"]
        U1["Tổ trưởng / Nhân sự được cấp quyền Zalo<br/>(can_register_zalo = 1)"]
        U2["Quản lý Bộ phận Bảo dưỡng<br/>(DEPARTMENT_MANAGER - BD)"]
        U3["Admin Hệ thống<br/>(SUPER_ADMIN)"]
    end

    subgraph T2["2. KÊNH NHẬP"]
        C1["Zalo Nhóm Lịch Nghỉ / Làm Việc<br/>(Webhook 24/7 qua Cloudflare Relay hoặc Polling)"]
        C2["Web Admin Dashboard<br/>(HTTP + Cookie Session + CSRF)"]
        C3["Upload File Excel Mẫu & Import CLI<br/>(Lịch tuần, Báo cáo ngày, DS Nhân viên)"]
    end

    subgraph T3["3. XỬ LÝ (BOT_HRMB BACKEND)"]
        P1["ZaloInboxWorker & ZaloEventRouter<br/>(Khử trùng lặp, kiểm tra nhóm & quyền, bóc tách @Bot)"]
        P2["Deterministic Parser<br/>(zalo.parser & zalo.work-report-parser; hỗ trợ đa dòng)"]
        P3["Business Services & Validate<br/>(Kiểm tra trùng ca, quỹ phép, nghỉ tuần, giờ bù, phân tổ)"]
        P4["Schedulers & Sync Runners<br/>(Báo cáo tuần T6 16:00, Sync Excel, Google Sheets)"]
    end

    subgraph T4["4. DỮ LIỆU"]
        D1[("SQLite WAL (hrmb.db)<br/>employees, leave_requests, leave_transactions,<br/>overtime_records, comp_hour_transactions,<br/>daily_work_reports, daily_work_plan_items, audit_logs")]
        D2["File Server (./data/)<br/>schedules/, work-reports/, reports/"]
    end

    subgraph T5["5. ĐẦU RA"]
        O1["Phản hồi Zalo tức thì<br/>(Kết quả duyệt/chờ/từ chối, lỗi cú pháp, tracuu, hd)"]
        O2["File Excel tự động<br/>(BC_BD_YYYY-MM-DD.xlsx, KH_BD_YYYY-MM-DD.xlsx,<br/>BD_YYYY-Www.xlsx, Bao_cao_lich_nghi_YYYY-Www.xlsx)"]
        O3["Google Sheets 1 chiều<br/>(Tổng quan, Nhân viên, Yêu cầu nghỉ, Giao dịch phép)"]
    end

    subgraph T6["6. HÀNH ĐỘNG CON NGƯỜI"]
        A1["Quản lý duyệt/từ chối đơn PENDING trên Web Admin"]
        A2["Tổ trưởng điều chỉnh nhân lực, theo dõi tiến độ 3 ca"]
        A3["Bộ phận lưu trữ, đối soát công/phép & báo cáo Ban Giám đốc"]
    end

    U1 --> C1
    U2 --> C2
    U2 --> C3
    U3 --> C2
    U3 --> C3

    C1 --> P1 --> P2 --> P3
    C2 --> P3
    C3 --> P3

    P3 --> D1
    P3 --> D2
    P4 --> D1
    P4 --> D2

    P3 --> O1
    P4 --> O2
    P4 --> O3

    O1 --> A2
    O2 --> A2
    O2 --> A3
    O3 --> A3
    D1 --> A1
```

**Giải thích luồng xử lý tổng quan:**
Tin nhắn từ Tổ trưởng/nhân sự được cấp quyền tại các **Nhóm Zalo** được tiếp nhận qua **Webhook (Cloudflare Worker Relay 24/7)** hoặc **Polling**, đưa vào hàng đợi bền vững `zalo_inbox_events`. `ZaloInboxWorker` tuần tự đẩy sự kiện qua `ZaloEventRouter` để xác thực nhóm (`zalo_groups`), kiểm tra phạm vi bot (`botScope`), định danh người gửi (`employee_zalo_links` / `can_register_zalo`), rồi phân tích cú pháp bằng **Deterministic Parser** (không dùng AI tự do) cho cả tin nhắn đơn dòng và đa dòng (`BATCH`). Kết quả được kiểm tra nghiệp vụ và ghi vào **SQLite (`hrmb.db`)**, đồng thời phản hồi ngay lên nhóm Zalo và đồng bộ ra các file **Excel** (Lịch tuần, Báo cáo ngày, Kế hoạch ngày, Báo cáo tuần thứ Sáu) cũng như **Google Sheets** một chiều. Quản lý Bộ phận và Admin sử dụng **Web Admin Dashboard** để duyệt đơn `PENDING`, điều chỉnh quỹ phép/tăng ca và tải các báo cáo Excel.

---

## 6. DỮ LIỆU CẤP VÀO (Bảng 2)

| TT | Dữ liệu | Người cấp | Kênh | Thời điểm |
| :-: | :--- | :--- | :--- | :--- |
| 1 | Danh mục nhân viên gốc (`import-bd-employees.ts` hoặc CRUD) | Admin / Quản lý BD | CLI / Web Admin | Khởi tạo hệ thống & khi có nhân sự mới/thay đổi |
| 2 | Cấu hình quỹ phép năm (`annualLimitUnits`, `monthlyLimitUnits`, `CARRY_OVER`, `ADJUSTMENT`) | Admin / Quản lý BD | Web Admin (`POST /api/employees/:id/balances`) | Đầu năm tài chính hoặc khi điều chỉnh |
| 3 | File Excel mẫu Lịch làm việc tuần, Mẫu Bảng chấm công, Mẫu Báo cáo ngày, Mẫu Kế hoạch ngày | Admin / Quản lý BD | Web Admin | Khi khởi tạo hoặc thay đổi biểu mẫu Excel |
| 4 | Lệnh định danh tài khoản Zalo (`dk`) | Tổ trưởng / Nhân sự được cấp quyền | Nhóm Zalo | Lần đầu sử dụng Bot hoặc khi đổi tài khoản Zalo |
| 5 | Đơn xin nghỉ các loại (`xnt`, `xnp`, `xnol`, `xnb`, `xnl`, `xnbl`, `xnbt`, `xnbh`, `xnts`, `xnct`) & Sửa/Hủy (`dc`, `huy`) | Tổ trưởng / Nhân sự được cấp quyền | Nhóm Zalo Lịch Nghỉ (hoặc Web Admin) | Khi phát sinh nhu cầu nghỉ / thay đổi lịch nghỉ |
| 6 | Ghi nhận tăng ca (`tc`) | Tổ trưởng / Nhân sự được cấp quyền | Nhóm Zalo Lịch Nghỉ (hoặc Web Admin) | Sau ca làm thêm giờ |
| 7 | Báo cáo công việc hoàn thành (`baocaongay`, `baocaongaybs`, `bc`) | Tổ trưởng các tổ | Nhóm Zalo Làm Việc | Cuối ca / cuối ngày làm việc |
| 8 | Kế hoạch công việc ngày (`kehoachngay`, `kehoachngaybs`, `kh`, `khbs`) | Tổ trưởng các tổ | Nhóm Zalo Làm Việc | Cuối ngày hôm trước hoặc đầu ngày |
| 9 | Quyết định duyệt / từ chối đơn `PENDING` | Quản lý BD / Super Admin | Web Admin | Định kỳ trong ngày khi có đơn chờ duyệt |

---

## 7. KẾT QUẢ NHẬN ĐƯỢC (Bảng 3)

| TT | Kết quả | Thời điểm | Nơi nhận | Nội dung chính |
| :-: | :--- | :--- | :--- | :--- |
| 1 | Phản hồi xử lý lệnh Zalo tức thì | Ngay sau khi nhận tin nhắn (poll worker mỗi `1000ms`) | Nhóm Zalo phát sinh lệnh | Kết quả tự động duyệt (`APPROVED`), chờ duyệt (`PENDING`), từ chối (`REJECTED`), báo lỗi cú pháp kèm mẫu đúng (`USAGE_HINTS`), hoặc xác nhận đã lưu báo cáo/kế hoạch |
| 2 | Kết quả tra cứu quỹ phép & nghỉ bù (`tracuu`) | Ngay khi nhắn lệnh `tracuu` | Nhóm Zalo Lịch Nghỉ | Chi tiết nghỉ tuần, phép năm khả dụng theo tháng, giờ nghỉ bù và số đơn chờ duyệt *(xem mục 7.1)* |
| 3 | File Excel Lịch làm việc tuần (`BD_YYYY-Www.xlsx`) | Tự động đồng bộ ngay khi có đơn nghỉ/sửa/hủy/duyệt hoặc ghi nhận/sửa/xóa tăng ca (`tc`) | `./data/schedules/copies/<YYYY>/`, Google Drive `03_Lich_Lam_Viec/<YYYY>/` & Web Admin | Điền ký hiệu nghỉ (`NT`, `NP`, `1/2NP`, `OL`, `NB-4`...) và gắn tăng ca (`+Xh`) vào đúng ô nhân viên và ngày trong tuần |
| 4 | File Excel Bảng chấm công (`BCC_BD_YYYY-MM.xlsx`) | Tự động đồng bộ ngay khi có thay đổi nghỉ phép, tăng ca (`tc`), chỉnh tay ô công hoặc hằng ngày qua Scheduler | `./data/timesheets/copies/<YYYY>/`, Google Drive `04_Bang_Cham_Cong/<YYYY>/` & Web Admin (`/timesheets`) | Xuất đúng biểu mẫu `Bảng chấm công Bảo dưỡng.xlsx` (kỳ `21/(M-1) → 21/M`) với ký hiệu `+`, ký hiệu nghỉ, `-[giờ]` nghỉ bù, `+[giờ]` tăng ca |
| 5 | File Excel Báo cáo ngày (`BC_BD_YYYY-MM-DD.xlsx`) | Tự động sinh/cập nhật ngay khi nhận `baocaongay` / `baocaongaybs` hoặc `kehoachngay` ngày kế tiếp | `./data/work-reports/daily/`, Google Drive `05_Bao_Cao_Ngay/` & Web Admin | Tổng hợp quân số từng tổ, danh sách công việc hoàn thành (`%`), ghi chú và cột "KẾ HOẠCH NGÀY KẾ TIẾP" |
| 6 | File Excel Kế hoạch ngày (`KH_BD_YYYY-MM-DD.xlsx`) | Tự động sinh/cập nhật ngay khi nhận `kehoachngay` / `kehoachngaybs` | `./data/work-reports/plans/`, Google Drive `06_Ke_Hoach_Ngay/` & Web Admin | Bảng phân công chi tiết từng nhân viên theo 3 ca (Sáng / Ca 2 / Chiều) và tự động đồng bộ sang báo cáo ngày hôm trước |
| 7 | Báo cáo Lịch nghỉ Tuần tự động (`Bao_cao_lich_nghi_YYYY-Www.xlsx`) | **16:00 Thứ Sáu hằng tuần** (hoặc bất kỳ lúc nào Thứ Bảy/Chủ Nhật nếu chưa chạy; kiểm tra mỗi `60000ms`, giờ `Asia/Ho_Chi_Minh`) | `./data/reports/` & Web Admin | Bảng tổng hợp lịch nghỉ toàn Bộ phận Bảo dưỡng trong tuần ISO hiện tại (lưu trữ `12 tháng`) |
| 8 | Bản sao lưu CSDL SQLite WAL nóng (`hrmb_YYYY-MM-DD.db`) | **23:00 hằng ngày** (tự động bù khi khởi động nếu lỡ lịch) hoặc bấm "Sao lưu ngay" trên Web Admin | `./data/backups/` & Google Drive `01_Database_Backups/` | Bản sao lưu nhất quán nóng (`better-sqlite3 db.backup()`) đã qua kiểm tra toàn vẹn `PRAGMA integrity_check = ok` và mã băm SHA-256 |
| 9 | Đồng bộ Google Sheets một chiều | Thủ công trên Web Admin hoặc tự động theo `GOOGLE_SHEETS_SYNC_INTERVAL_MS` (mặc định `0` = thủ công) | Google Spreadsheet cấu hình | 4 tab dữ liệu: `Tổng quan`, `Nhân viên`, `Yêu cầu nghỉ`, `Giao dịch phép` |

### 7.1. Chi tiết cấu trúc tin nhắn trả về của lệnh tra cứu (`tracuu`)
Khi người dùng nhắn `tracuu` (hoặc `tracuu [Họ và Tên]`) tại Nhóm Lịch Nghỉ, hàm `formatZaloLookupReply` trong `zalo.formatter.ts` trả về cấu trúc tin nhắn chuẩn gồm các dòng sau:

```text
📊 TRA CỨU: [Mã NV] - [Họ và Tên]
• Nghỉ tuần (YYYY-Www): đã dùng [X]/[1] ngày (còn [Y] ngày)
• Phép năm YYYY (T[Tháng]): khả dụng [A] ngày | chờ duyệt [B] ngày | còn [C] ngày
• Quỹ nghỉ bù: [H1]h (đang chờ duyệt: [H2]h)
• Đơn đang chờ duyệt: [N] đơn
```
*(Nếu nhân viên chưa được cấu hình quỹ phép năm, dòng Phép năm sẽ hiển thị: `• Phép năm YYYY: chưa cấu hình`).*

---

## 8. CÚ PHÁP SOẠN TIN (Bảng 4)

### 8.1. Quy tắc chung khi nhắn với BOT
- **Chỉ hoạt động trong Nhóm Zalo:** Bot bỏ qua toàn bộ tin nhắn riêng (`IGNORED_PRIVATE_CHAT`). Nhóm phải được đăng ký và kích hoạt (`is_active = 1`, hoặc tự đăng ký khi `ZALO_AUTO_REGISTER_GROUPS=true`).
- **Tag `@BOT` trong nhóm:** Có thể gõ trực tiếp lệnh hoặc tag `@TenBot` ở đầu tin nhắn (ví dụ `@Bot Nghỉ phép xnp ...`); hệ thống tự động bóc tách tối đa 5 lần tag lặp ở đầu câu (`stripBotMentionPrefix`).
- **Xử lý ngôn ngữ & thiếu thông tin:** Hệ thống **không dùng AI tự do** mà dùng bộ phân tích cú pháp xác định. Hỗ trợ nhập tên **không dấu hoặc thiếu chữ đệm** (nếu trùng tên trong bộ phận, hệ thống yêu cầu ghi rõ họ đệm hoặc ký hiệu phân biệt như `(green)`, `(bunker)`, `A`, `B`). Khi thiếu tham số hoặc sai cú pháp, Bot trả về thông báo lỗi kèm **mẫu chuẩn và ví dụ thực tế** (`USAGE_HINTS`).
- **Gửi nhiều lệnh cùng lúc (`BATCH`):** Có thể xuống dòng để gửi nhiều đơn xin nghỉ/sửa/hủy trong 1 tin nhắn; Bot xử lý từng dòng và trả về kết quả tổng hợp.

### 8.2. Bảng tổng hợp toàn bộ cú pháp lệnh

| Nhóm | Việc cần làm | Cú pháp chuẩn | Ví dụ thực tế | Người dùng |
| :--- | :--- | :--- | :--- | :--- |
| **Hệ thống & Định danh** | Giới thiệu Bot | `intro` | `intro` | Mọi thành viên nhóm |
| **Hệ thống & Định danh** | Xem hướng dẫn cú pháp | `hd` | `hd` | Mọi thành viên nhóm |
| **Hệ thống & Định danh** | Liên kết Zalo với hồ sơ NV | `dk [Họ và Tên]` hoặc `dk [Mã NV] [Họ và Tên]` | `dk Nguyễn Thị Chinh` | Nhân sự có `can_register_zalo = 1` |
| **Nghỉ phép** | Xin nghỉ tuần (cả ngày, tối đa 1 ngày/tuần) | `xnt [Họ và Tên] [Ngày]` | `xnt Nguyễn Thị Chinh 20/11` | Tổ trưởng / NV có quyền |
| **Nghỉ phép** | Xin nghỉ phép năm | `xnp [Tên] [Ngày/Từ-Đến/Ngày rời] [Buổi] Lý do [Nội dung]` | `xnp Nguyễn Thị Chinh 11/12 0,5 chiều, 12/12 0,5 sáng Lý do Việc gia đình` | Tổ trưởng / NV có quyền |
| **Nghỉ phép** | Xin nghỉ không lương | `xnol [Tên] [Ngày/Khoảng ngày] [Buổi] Lý do [Nội dung]` | `xnol Bùi Thị Hương 20/11 cả ngày Lý do Việc cá nhân` | Tổ trưởng / NV có quyền |
| **Nghỉ phép** | Xin nghỉ bù theo giờ (`0.5 <= giờ < 24`) | `xnb [Tên] [Giờ] [Ngày], ... [Lý do (tùy chọn)]` | `xnb Nguyễn Thị Lê 2.5 6/10, 2,5 12/10` | Tổ trưởng / NV có quyền |
| **Nghỉ phép** | Xin nghỉ lễ | `xnl [Tên] [Ngày] [Buổi] Lý do [Nội dung]` *(hoặc `xl`)* | `xnl Trần Thị Thơm A 02/09 0,5 sáng Lý do Nghỉ lễ` | Tổ trưởng / NV có quyền |
| **Nghỉ phép** | Xin nghỉ bù lễ | `xnbl [Tên] [Ngày] [Buổi] Lý do [Nội dung]` *(hoặc `xbl`)* | `xnbl Lưu Văn Công 20/11 cả ngày Lý do Bù lễ 2/9` | Tổ trưởng / NV có quyền |
| **Nghỉ phép** | Xin nghỉ bù tuần trực | `xnbt [Tên] [Ngày] [Buổi] Lý do [Nội dung]` *(hoặc `xbt`)* | `xnbt Hoàng Văn Thiết 20/11 Lý do Bù tuần trực` | Tổ trưởng / NV có quyền |
| **Nghỉ phép** | Xin nghỉ bảo hiểm (BHXH) | `xnbh [Tên] [Ngày] [Buổi] Lý do [Nội dung]` *(hoặc `xbh`)* | `xnbh Đỗ Thị Thủy 20/11 Lý do Nghỉ ốm hưởng BHXH` | Tổ trưởng / NV có quyền |
| **Nghỉ phép** | Xin nghỉ thai sản | `xnts [Tên] [Từ-Đến] [Buổi] Lý do [Nội dung]` *(hoặc `xts`)* | `xnts Nguyễn Thị Lê 20/11-25/11 Lý do Nghỉ thai sản` | Tổ trưởng / NV có quyền |
| **Nghỉ phép** | Xin đi công tác | `xnct [Tên] [Ngày] [Buổi] Lý do [Nội dung]` *(hoặc `xct`)* | `xnct Nguyễn Nhật Minh 20/11 Lý do Công tác Hà Nội` | Tổ trưởng / NV có quyền |
| **Điều chỉnh & Tăng ca** | Sửa/đổi ngày hoặc buổi nghỉ | `dc [Tên] [Loại] [Ngày cũ (Buổi)] - [Ngày mới (Buổi)]` | `dc Nguyễn Thị Chinh xnp 20/11 0,5 sáng - 21/11 0,5 chiều` | Tổ trưởng / NV có quyền |
| **Điều chỉnh & Tăng ca** | Hủy đơn nghỉ | `huy [Tên] [Loại] [Ngày] [Buổi (tùy chọn)]` | `huy Nguyễn Thị Chinh xnp 20/11` | Tổ trưởng / NV có quyền |
| **Điều chỉnh & Tăng ca** | Ghi nhận tăng ca | `tc [Tên 1, Tên 2] [Ngày] [Từ-Đến] [Công việc]` | `tc Lưu Văn Công, Hoàng Văn Thiết 28/11 17:00-21:00 Sửa máy cắt green` | Tổ trưởng / NV có quyền |
| **Tra cứu** | Tra cứu quỹ phép & nghỉ bù | `tracuu [Họ và Tên]` *(bỏ trống = tự tra cứu)* | `tracuu Nguyễn Nhật Minh` | Mọi thành viên Nhóm Lịch Nghỉ |
| **Công việc (Nhóm Làm Việc)** | Nộp báo cáo ngày (`bc` = viết tắt) | `baocaongay [Tên Tổ] [Ngày]:` `<xuống dòng> [Công việc], [%]` | `baocaongay Tổ Máy 05/12:`<br>`Cắt green 18 hố, 100` | Tổ trưởng / NV có quyền |
| **Công việc (Nhóm Làm Việc)** | Nộp báo cáo ngày bổ sung | `baocaongaybs [Tên Tổ] [Ngày]:` `<xuống dòng> [Công việc], [%]` | `baocaongaybs Tổ Cảnh quan 05/12:`<br>`Thổi lá đường golf, 100` | Tổ trưởng / NV có quyền |
| **Công việc (Nhóm Làm Việc)** | Nộp kế hoạch ngày (`kh` = viết tắt) | `kehoachngay [Tên Tổ] [Ngày]:` `<xuống dòng> [Người 1, Người 2]: [CV1]; [CV2]; [CV3]` | `kehoachngay Tổ Máy 06/12:`<br>`Minh, An: Cắt green 18 hố; Cào bunker` | Tổ trưởng / NV có quyền |
| **Công việc (Nhóm Làm Việc)** | Nộp kế hoạch ngày bổ sung (`khbs`) | `kehoachngaybs [Tên Tổ] [Ngày]:` `<xuống dòng> [Người]: [CV1]; [CV2]` | `kehoachngaybs Tổ BVTV 06/12:`<br>`Hùng: Phun thuốc green 1-9` | Tổ trưởng / NV có quyền |

---

## 9. PHÂN CẤP XỬ LÝ

### 9.1. Các cấp và quyền hạn (Bảng 5)

| Cấp | Chức danh / Role trong code | Trách nhiệm | Quyền trên hệ thống |
| :-: | :--- | :--- | :--- |
| **Cấp 1** | **Tổ trưởng / Nhân sự được cấp quyền** (`can_register_zalo = 1`) | Định danh Zalo; gửi đơn nghỉ, tăng ca, sửa/hủy cho bản thân và thành viên trong tổ; nộp báo cáo & kế hoạch ngày | Gửi lệnh trên Nhóm Zalo đúng `groupType`. Không có tài khoản đăng nhập Web Admin. |
| **Cấp 2** | **Quản lý Bộ phận Bảo dưỡng** (`DEPARTMENT_MANAGER`, `department = 'BD'`) | Phê duyệt/từ chối đơn `PENDING`; quản lý nhân sự, quỹ phép, giờ nghỉ bù, lịch tuần, báo cáo ngày của phòng `BD` | Đăng nhập Web Admin; toàn quyền CRUD dữ liệu trong phạm vi `department = 'BD'` (`assertDepartmentAccess`). |
| **Cấp 3** | **Admin chính Hệ thống** (`SUPER_ADMIN`) | Quản trị kỹ thuật, bảo mật, cấu hình đa Bot/Nhóm Zalo, tạo/phân quyền tài khoản `DEPARTMENT_MANAGER`, xử lý sự cố | Đăng nhập Web Admin; toàn quyền không giới hạn phòng ban (`requireSuperAdmin`). |

### 9.2. Xử lý theo tình huống và thời hạn (Bảng 6)

| Tình huống | Cấp 1 (Bot / Tổ trưởng) xử lý ngay | Chuyển cấp trên (Cấp 2 / Cấp 3) khi | Thời hạn |
| :--- | :--- | :--- | :--- |
| Đơn **Nghỉ tuần (`xnt`)** trong tuần hiện tại/tương lai | Bot tự động kiểm tra hạn mức `<= 2 units/tuần`: hợp lệ → `APPROVED`, vượt mức → `REJECTED` | Đơn ngày quá khứ (luôn vào `PENDING`) hoặc cần hủy/sửa sau khi đã qua tuần | Tức thì (Bot) / `[TỰ ĐIỀN: Thời hạn duyệt đơn quá khứ]` |
| Đơn **Nghỉ phép năm (`xnp`)** & các loại cần duyệt (`xnol`, `xnb`, `xnl`...) | Bot tạo đơn trạng thái `PENDING` (riêng `xnp` nếu hết quỹ phép năm sẽ tự động `REJECTED`) | Mọi đơn `PENDING` đều chuyển Quản lý Bộ phận (`DEPARTMENT_MANAGER`) duyệt trên Web Admin | `[TỰ ĐIỀN: Thời hạn duyệt đơn PENDING, ví dụ: trong vòng 24h]` |
| Đơn **Nghỉ bù (`xnb`)** từ `2027-01-01` trở đi | Bot kiểm tra `usableHours >= compHours`: thiếu giờ sẽ báo lỗi từ chối ngay | Cần điều chỉnh tay giờ nghỉ bù (`comp_hour_transactions`) do sai sót nhập liệu | Tức thì (Bot) / `[TỰ ĐIỀN: Thời hạn xử lý điều chỉnh]` |
| Tin nhắn báo lỗi trùng tên nhân viên hoặc sai cú pháp | Tổ trưởng kiểm tra thông báo lỗi của Bot và nhắn lại đúng họ đệm / đúng mẫu | Nhân viên chưa có trên hệ thống hoặc chưa được bật `can_register_zalo = 1` | Ngay trong ca / `[TỰ ĐIỀN: Thời hạn bổ sung nhân sự]` |
| Lỗi hệ thống / Mất kết nối Zalo / Lỗi đồng bộ Excel | Kiểm tra lại nhóm gửi đúng loại (`LEAVE` vs `WORK_REPORT`) | Lỗi `DEAD_LETTER` trong `zalo_inbox_events`, hết hạn token Bot hoặc lỗi Cloudflare Relay | `[TỰ ĐIỀN: Thời hạn SLA xử lý sự cố IT, ví dụ: <= 2 giờ]` |

---

## 10. TRÌNH TỰ THỰC HIỆN HẰNG NGÀY (Bảng 7)

| Thời điểm | Việc cần làm | Người thực hiện |
| :--- | :--- | :--- |
| **Đầu ca sáng** | Kiểm tra `KH_BD_<hôm nay>.xlsx` và danh sách nhân sự nghỉ (`NT`, `NP`, `OL`...) trên nhóm Zalo / Web Admin để phân công thực tế | Tổ trưởng các tổ |
| **Trong ca làm việc** | Nhắn lệnh xin nghỉ đột xuất (`xnp`, `xnol`, `xnt`...), điều chỉnh/hủy (`dc`, `huy`) tại **Nhóm Lịch Nghỉ**; Quản lý BD duyệt các đơn `PENDING` trên Web Admin | Tổ trưởng / Quản lý BD |
| **Khi phát sinh tăng ca** | Nhắn lệnh `tc [Tên] [Ngày] [Từ-Đến] [Công việc]` tại **Nhóm Lịch Nghỉ** để hệ thống tự tính số giờ và cộng vào quỹ nghỉ bù | Tổ trưởng các tổ |
| **Cuối ngày làm việc** | Nộp **Báo cáo công việc ngày** (`baocaongay [Tên Tổ] [Ngày]: ...`) tại **Nhóm Làm Việc**; hệ thống tự xuất `BC_BD_YYYY-MM-DD.xlsx` | Tổ trưởng các tổ |
| **Cuối ngày (cho ngày hôm sau)** | Nộp **Kế hoạch ngày mai** (`kehoachngay [Tên Tổ] [Ngày mai]: ...`) tại **Nhóm Làm Việc**; hệ thống tự xuất `KH_BD_YYYY-MM-DD.xlsx` và cập nhật sang báo cáo hôm nay | Tổ trưởng các tổ |
| **Hằng tuần (Thứ Sáu 16:00)** | Hệ thống tự động chạy `WeeklyReportScheduler` xuất file `Bao_cao_lich_nghi_YYYY-Www.xlsx`; Quản lý BD tải và kiểm tra đối chiếu với `BD_YYYY-Www.xlsx` | BOT (Tự động) & Quản lý BD |
| **Hằng ngày (23:00)** | Hệ thống tự động chạy `DailyMaintenanceScheduler`: sao lưu nóng `hrmb_YYYY-MM-DD.db` (kiểm tra `integrity_check`), đồng bộ sang Google Drive và tự động dọn các file Báo cáo/Kế hoạch ngày quá **30 ngày** | BOT (Tự động) |
| **Chốt công tháng (Ngày 21)** | Kiểm tra **Bảng chấm công** (`/timesheets`, kỳ `21 tháng trước → 21 tháng này`), đối chiếu các ô nghỉ phép / `-giờ` / `+giờ`, chỉnh tay ngoại lệ nếu có và xuất file `Bang_Cham_Cong_BD_YYYY-MM.xlsx` nộp Nhân sự | Quản lý BD |
| **Hằng tháng / Định kỳ** | Đồng bộ Google Sheets (nếu cấu hình thủ công), rà soát quỹ phép năm, giờ tăng ca và kiểm tra trạng thái sao lưu Google Drive tại trang **Báo cáo** | Quản lý BD / Super Admin |

---

## 11. HƯỚNG DẪN SỬ DỤNG THEO VAI TRÒ

### 11.1. Dành cho Tổ trưởng / Nhân sự được cấp quyền Zalo (`can_register_zalo = 1`)
1. **Định danh lần đầu:** Vào đúng nhóm Zalo Bộ phận, nhắn `dk [Họ và Tên]` (ví dụ: `dk Nguyễn Thị Chinh`).
2. **Xem lại cú pháp bất kỳ lúc nào:** Nhắn `hd` tại nhóm tương ứng (Nhóm Lịch Nghỉ sẽ hiện hướng dẫn nghỉ phép, Nhóm Làm Việc sẽ hiện hướng dẫn báo cáo/kế hoạch).
3. **Gửi đơn nghỉ / tăng ca tại Nhóm Lịch Nghỉ:** Soạn đúng mã lệnh (`xnt`, `xnp`, `xnb`, `tc`...), có thể gộp nhiều dòng trong 1 tin nhắn. Luôn kiểm tra tin nhắn phản hồi của Bot để chắc chắn đơn đã được ghi nhận (`APPROVED` hoặc `PENDING`).
4. **Nộp báo cáo & kế hoạch tại Nhóm Làm Việc:**
   - Báo cáo ngày: Dòng đầu ghi `baocaongay [Tên Tổ] [Ngày]:`, các dòng dưới ghi `[Công việc], [%]` (không cần ghi tên người hay quân số).
   - Kế hoạch ngày: Dòng đầu ghi `kehoachngay [Tên Tổ] [Ngày]:`, các dòng dưới ghi `[Tên 1, Tên 2]: [CV1]; [CV2]; [CV3]` (**bắt buộc có dấu `:`** sau tên người). Nếu cần bổ sung sau khi đã nộp, dùng `baocaongaybs` hoặc `kehoachngaybs`.

### 11.2. Dành cho Quản lý Bộ phận Bảo dưỡng (`DEPARTMENT_MANAGER`)
1. Đăng nhập **Web Admin Dashboard** bằng tài khoản quản lý phòng `BD`.
2. Hằng ngày vào mục **Đơn xin nghỉ** lọc trạng thái `Đang chờ xử lý` (`PENDING`) để bấm **Duyệt** hoặc **Từ chối** (nhập lý do nếu từ chối).
3. Cập nhật/tải lên **Mẫu Excel Lịch tuần**, **Mẫu Báo cáo ngày**, **Mẫu Kế hoạch ngày** khi có thay đổi nhân sự hoặc biểu mẫu.
4. Cuối tuần (sau 16:00 Thứ Sáu) vào mục **Báo cáo tuần** tải file `Bao_cao_lich_nghi_YYYY-Www.xlsx` và kiểm tra Lịch tuần `BD_YYYY-Www.xlsx`.

### 11.3. Dành cho Admin Hệ thống (`SUPER_ADMIN`)
1. Khởi tạo và quản lý tài khoản `DEPARTMENT_MANAGER` trên Web Admin.
2. Cấu hình Zalo Bot (`zalo_bots`), gán `botScope` (`LEAVE` / `WORK_REPORT` / `BOTH`), liên kết và phân loại nhóm (`zalo_groups`: `groupType`), cấp quyền `can_register_zalo` cho các Tổ trưởng.
3. Tùy chỉnh mẫu tin nhắn (`bot_message_templates`) và theo dõi nhật ký `audit_logs`, trạng thái `zalo_inbox_events`.

---

## 12. QUẢN TRỊ HỆ THỐNG VÀ XỬ LÝ SỰ CỐ

### 12.1. Quản trị hệ thống
- **Phân loại dữ liệu được phép sửa / không được sửa tay:**
  - **Được phép chỉnh sửa qua Web Admin / Biểu mẫu:** Hồ sơ nhân viên (`employees`), cấu hình hạn mức phép (`leave_balances`), mẫu Excel (`work_schedule_templates`, `work_report_templates`), cấu hình Bot & Template tin nhắn (`zalo_bots`, `bot_message_templates`, `zalo_groups`).
  - **KHÔNG ĐƯỢC sửa tay trực tiếp trong SQLite:**
    - Các bảng sổ cái bất biến có Trigger chặn `UPDATE`/`DELETE`: `leave_transactions` (`LEDGER_IS_APPEND_ONLY`), `comp_hour_transactions` (`trg_comp_hour_tx_no_update`, `trg_comp_hour_tx_no_delete`), `audit_logs` (`AUDIT_LOG_IS_APPEND_ONLY`).
    - Các bảng trạng thái hệ thống: `schema_migrations`, `sessions`, `zalo_inbox_events`, và các View tính toán (`v_leave_balance_summary`, `v_employee_comp_hours`).
    - Trên **Google Sheets** (4 tab: `Tổng quan`, `Nhân viên`, `Yêu cầu nghỉ`, `Giao dịch phép`): Đây là đồng bộ **một chiều** từ Server lên Sheet (`clearRanges` + `batchUpdateValues`), mọi chỉnh sửa tay trên Google Sheets sẽ bị ghi đè ở lần đồng bộ kế tiếp.
- **Quy trình triển khai, cập nhật phiên bản & lệnh CLI:**
  - Cài đặt & build: `npm install` → `npm run build` (hoặc `docker compose up -d --build --wait`).
  - Chạy migration CSDL: `npm run db:migrate`.
  - Khởi tạo/đặt lại tài khoản Admin: `npm run admin:init -- --username <user> --full-name "<Tên>"` hoặc `npm run accounts:reset`.
  - Import danh sách nhân viên Bảo dưỡng từ Excel: `tsx src/scripts/import-bd-employees.ts <đường_dẫn_xlsx> [sheetName] [department]`.
  - Cài đặt Webhook Zalo (qua Cloudflare Worker Relay): `npm run zalo:set-webhook -- --bot <botCode> --url <relay_url>`.
  - Kiểm tra hệ thống & kiểm thử tự động: `npm run typecheck` và `npm test` (Vitest), kiểm tra sức khỏe server tại `GET /api/health`.
- **Sao lưu tự động, Google Drive dự phòng & Bảo mật:**
  - `DailyMaintenanceScheduler` tự động sao lưu nóng SQLite (`db.backup()` + `PRAGMA integrity_check`) mỗi ngày lúc **23:00** vào `./data/backups/hrmb_YYYY-MM-DD.db`, đồng thời đẩy dự phòng sang **Google Drive** theo 2 phương thức độc lập có thể dùng song song:
    1. **Google Drive for Desktop (đơn giản nhất):** Trỏ `GOOGLE_DRIVE_SYNC_DIR` tới thư mục Google Drive đồng bộ trên máy chủ (ví dụ `G:\My Drive\Bot_HRMB_Backup`).
    2. **Google Drive API v3 trực tiếp:** Cấu hình `GOOGLE_DRIVE_API_ENABLED=true`, `GOOGLE_DRIVE_FOLDER_ID`, `GOOGLE_DRIVE_CLIENT_ID`, `GOOGLE_DRIVE_CLIENT_SECRET` và chạy `npm run gdrive:auth` một lần để lấy `GOOGLE_DRIVE_REFRESH_TOKEN`.
  - Cấu trúc thư mục chuẩn trên Google Drive: `01_Database_Backups/`, `02_Templates_Goc/`, `03_Lich_Lam_Viec/<YYYY>/`, `04_Bang_Cham_Cong/<YYYY>/`, `05_Bao_Cao_Ngay/`, `06_Ke_Hoach_Ngay/`.
  - Tuyệt đối không commit file `.env`. Các biến nhạy cảm bắt buộc bảo mật: `BOT_SECRETS_ENCRYPTION_KEY` (khóa AES-256-GCM mã hóa token Bot trong DB), `ZALO_BOT_TOKEN`, `ZALO_WEBHOOK_SECRET`, `ZALO_RELAY_API_KEY`, `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY`, `GOOGLE_DRIVE_CLIENT_SECRET`, `GOOGLE_DRIVE_REFRESH_TOKEN`.
  - Đăng nhập Web Admin được bảo vệ bằng mật khẩu băm **Argon2id**, Cookie `HttpOnly` + `SameSite=Strict`, header `X-CSRF-Token` và giới hạn tốc độ đăng nhập (`LOGIN_RATE_LIMIT_MAX=5` lần / `15` phút).

### 12.2. Xử lý sự cố (Bảng 8)

| Hiện tượng | Nguyên nhân thường gặp | Cách xử lý |
| :--- | :--- | :--- |
| Bot không trả lời tin nhắn trong nhóm | Nhắn tin riêng cho Bot (`IGNORED_PRIVATE_CHAT`); hoặc nhóm chưa kích hoạt / sai `bot_id`; hoặc tin nhắn không bắt đầu bằng từ khóa lệnh | Nhắn trong Nhóm Zalo đã liên kết; kiểm tra trạng thái nhóm trong Web Admin (`zalo_groups`) và `ZALO_MODE` trong `.env`. |
| Bot báo lỗi *"Chỉ Tổ trưởng được cấp quyền định danh mới được gửi lệnh"* | Người gửi chưa nhắn `dk`, hoặc nhân viên có `can_register_zalo = 0`, hoặc `is_active = 0` | Kiểm tra hồ sơ nhân viên trên Web Admin, bật quyền `can_register_zalo = 1` và yêu cầu người dùng nhắn `dk [Họ và Tên]`. |
| Bot từ chối lệnh vì sai nhóm (`Nhóm Lịch Nghỉ` vs `Nhóm Làm Việc`) | Gửi lệnh xin nghỉ vào nhóm `WORK_REPORT` hoặc gửi `baocaongay`/`kehoachngay` vào nhóm `LEAVE` | Nhắc người dùng gửi đúng nhóm quy định, hoặc cập nhật `groupType = 'BOTH'` trên Web Admin nếu dùng chung 1 nhóm. |
| Tin nhắn bị kẹt / không xử lý sau khi mất mạng | Sự kiện nằm ở trạng thái `FAILED` chờ retry hoặc vượt quá `ZALO_INBOX_MAX_ATTEMPTS = 5` chuyển sang `DEAD_LETTER` | Kiểm tra bảng `zalo_inbox_events` (`last_error`), khắc phục lỗi kết nối/token rồi khởi động lại server (`recoverStaleOnStartup`). |
| Không sinh file Báo cáo tuần thứ Sáu 16:00 | `WEEKLY_REPORT_ENABLED=false`, hoặc server tắt suốt từ 16:00 Thứ Sáu đến hết Chủ Nhật | Kiểm tra `.env`, bật `WEEKLY_REPORT_ENABLED=true` và bấm tạo thủ công trên Web Admin. |
| Lỗi đồng bộ Google Sheets (`GoogleSheetsApiError`) | Chưa chia sẻ quyền **Editor** cho `GOOGLE_SERVICE_ACCOUNT_EMAIL`, sai `SPREADSHEET_ID` hoặc sai định dạng `\n` trong `PRIVATE_KEY` | Kiểm tra lại quyền Editor trên Google Sheet và cấu hình biến môi trường `GOOGLE_SHEETS_*`. |
| Lỗi *"LEDGER_IS_APPEND_ONLY"* hoặc lệch số dư | Cố gắng `UPDATE`/`DELETE` trực tiếp bảng `leave_transactions` hoặc `comp_hour_transactions` | Không sửa DB trực tiếp; dùng chức năng **Điều chỉnh (`ADJUSTMENT`)** trên Web Admin để ghi thêm giao dịch bù trừ hợp lệ. |

---

## 13. CHỈ TIÊU THEO DÕI (Bảng 9)

| TT | Chỉ tiêu | Mục tiêu | Nguồn số liệu |
| :-: | :--- | :--- | :--- |
| 1 | Tỷ lệ xử lý đơn nghỉ `PENDING` đúng hạn | `[TỰ ĐIỀN: Ví dụ >= 95% trong 24h]` | Bảng `leave_requests` (`created_at`, `decided_at`, `status`) |
| 2 | Tỷ lệ nộp Báo cáo ngày & Kế hoạch ngày đúng hạn của các Tổ | `[TỰ ĐIỀN: Ví dụ 100% trước 17:30 hằng ngày]` | Bảng `daily_work_reports`, `daily_work_report_entries`, `daily_work_plan_items` |
| 3 | Mức độ hoàn thành công việc theo ngày (`completion_pct`) | `[TỰ ĐIỀN: Ví dụ >= 90%]` | File `BC_BD_YYYY-MM-DD.xlsx` & `daily_work_report_entries` |
| 4 | Tỷ lệ sự kiện Zalo xử lý thành công (không rơi vào `DEAD_LETTER`) | `[TỰ ĐIỀN: Ví dụ >= 99.9%]` | Bảng `zalo_inbox_events` (`status = 'PROCESSED'` vs `'DEAD_LETTER'`) |
| 5 | Số giờ tăng ca & số dư quỹ giờ nghỉ bù theo nhân sự | `[TỰ ĐIỀN: Định mức kiểm soát tăng ca]` | Bảng `overtime_records` & View `v_employee_comp_hours` |

---

## 14. HỒ SƠ LƯU

| Hồ sơ | Nơi lưu (Cục bộ & Google Drive) | Thời gian lưu & Tự động dọn |
| :--- | :--- | :--- |
| Cơ sở dữ liệu vận hành SQLite (`hrmb.db`) & Bản sao lưu nóng (`hrmb_YYYY-MM-DD.db`) | `./data/hrmb.db`, `./data/backups/` & Google Drive `01_Database_Backups/` | Bản sao lưu hằng ngày giữ **30 ngày** (`BACKUP_DB_RETENTION_DAYS=30`) + tự động giữ **1 bản chốt cuối mỗi tháng trong năm** |
| File Excel mẫu gốc (`templates`) | `./data/{schedules,timesheets,work-reports}/templates/` & Google Drive `02_Templates_Goc/` | Lưu vĩnh viễn theo phiên bản hiện hành |
| Lịch làm việc tuần Excel (`BD_YYYY-Www.xlsx`) | `./data/schedules/copies/<YYYY>/` & Google Drive `03_Lich_Lam_Viec/<YYYY>/` | **Lưu đến hết năm** (chỉ tự động dọn file của năm cũ sau `YEARLY_FILE_GRACE_DAYS=31` ngày sang năm mới) |
| Bảng chấm công Excel (`BCC_BD_YYYY-MM.xlsx`, kỳ `21 → 21`) | `./data/timesheets/copies/<YYYY>/` & Google Drive `04_Bang_Cham_Cong/<YYYY>/` | **Lưu đến hết năm** (chỉ tự động dọn file của năm cũ sau `YEARLY_FILE_GRACE_DAYS=31` ngày sang năm mới) |
| Báo cáo ngày & Kế hoạch ngày Excel (`BC_BD_YYYY-MM-DD.xlsx`, `KH_BD_YYYY-MM-DD.xlsx`) | `./data/work-reports/{daily,plans}/` & Google Drive `05_Bao_Cao_Ngay/`, `06_Ke_Hoach_Ngay/` | **Lưu 30 ngày** (`WORK_REPORT_FILE_RETENTION_DAYS=30`), tự động xóa cả bản cục bộ và bản trên Google Drive sau 30 ngày *(dữ liệu trong SQLite vẫn được giữ để tra cứu)* |
| Báo cáo lịch nghỉ tuần Excel (`Bao_cao_lich_nghi_YYYY-Www.xlsx`) | `./data/reports/` & bảng `weekly_reports` | `12 tháng` theo cấu hình `WEEKLY_REPORT_RETENTION_MONTHS=12` (tự động xóa file hết hạn) |
| Nhật ký kiểm toán hệ thống (`audit_logs`) | Bảng `audit_logs` trong `hrmb.db` (bất biến) | Lưu vĩnh viễn cùng CSDL & bản sao lưu |

---

## 15. TỔ CHỨC THỰC HIỆN

1. **Hiệu lực thi hành:** Quy trình này có hiệu lực kể từ ngày `[TỰ ĐIỀN: Ngày hiệu lực]`. Mọi quy định trước đây trái với quy trình này đều bãi bỏ.
2. **Trách nhiệm thi hành:** `[TỰ ĐIỀN: Trưởng Bộ phận Bảo dưỡng]`, các Tổ trưởng và toàn thể nhân sự thuộc Bộ phận Bảo dưỡng có trách nhiệm thực hiện nghiêm túc quy trình này. `[TỰ ĐIỀN: Bộ phận IT / Admin hệ thống]` chịu trách nhiệm duy trì hạ tầng, sao lưu dữ liệu và hỗ trợ kỹ thuật.
3. **Sửa đổi, bổ sung:** Trong quá trình vận hành, nếu có vướng mắc phát sinh hoặc thay đổi về nghiệp vụ/mã nguồn, các bên liên quan báo cáo về `[TỰ ĐIỀN: Người có thẩm quyền]` để xem xét sửa đổi, bổ sung kịp thời.

| Soạn thảo | Kiểm tra | Phê duyệt |
| :---: | :---: | :---: |
| `[TỰ ĐIỀN: Ký & ghi rõ họ tên]` | `[TỰ ĐIỀN: Ký & ghi rõ họ tên]` | `[TỰ ĐIỀN: Ký & ghi rõ họ tên]` |

---

## PHỤ LỤC PL-01: THẺ CÚ PHÁP NHANH (CHEAT SHEET)

*Ghi chú: Chỉ nhắn trong **Nhóm Zalo** đúng loại (Nhóm Lịch Nghỉ hoặc Nhóm Làm Việc). Tên có thể gõ không dấu; bỏ trống buổi = Cả ngày.*

### A. Dành cho Tổ trưởng / Nhân sự tại Nhóm Lịch Nghỉ

| Muốn làm gì | Nhắn gì |
| :--- | :--- |
| **Định danh lần đầu** | `dk Nguyễn Thị Chinh` |
| **Xem hướng dẫn / Giới thiệu** | `hd` hoặc `intro` |
| **Xin nghỉ tuần (cả ngày)** | `xnt Nguyễn Thị Chinh 20/11` |
| **Xin nghỉ phép năm (cả ngày / nửa ngày)** | `xnp Nguyễn Thị Chinh 25/11 0,5 sáng Lý do Việc nhà` |
| **Xin nghỉ phép nhiều ngày rời / liền** | `xnp Nguyễn Thị Chinh 11/12 0,5 chiều, 12/12 0,5 sáng Lý do Việc nhà` |
| **Xin nghỉ không lương** | `xnol Bùi Thị Hương 20/11 Lý do Việc riêng` |
| **Xin nghỉ bù theo giờ** | `xnb Nguyễn Thị Lê 2.5 6/10, 3h 12/10` |
| **Xin nghỉ lễ / Bù lễ / Bù tuần trực** | `xnl` / `xnbl` / `xnbt [Tên] [Ngày] [Buổi] Lý do [Nội dung]` |
| **Xin nghỉ BHXH / Thai sản / Công tác** | `xnbh` / `xnts` / `xnct [Tên] [Ngày] [Buổi] Lý do [Nội dung]` |
| **Sửa ngày / buổi nghỉ** | `dc Nguyễn Thị Chinh xnp 20/11 - 21/11 0,5 sáng` |
| **Hủy đơn nghỉ** | `huy Nguyễn Thị Chinh xnp 20/11` |
| **Ghi nhận tăng ca** | `tc Lưu Văn Công, Hoàng Văn Thiết 28/11 17:00-21:00 Sửa máy cắt green` |
| **Tra cứu quỹ phép & nghỉ bù** | `tracuu` (hoặc `tracuu Nguyễn Nhật Minh`) |

### B. Dành cho Tổ trưởng tại Nhóm Làm Việc

| Muốn làm gì | Nhắn gì |
| :--- | :--- |
| **Nộp báo cáo công việc cuối ngày** | `baocaongay Tổ Máy 05/12:`<br>`Cắt green 18 hố, 100`<br>`Cào mép bunker hố 1-18, 90` |
| **Bổ sung báo cáo công việc** | `baocaongaybs Tổ Máy 05/12:`<br>`Thổi lá đường golf, 100` |
| **Nộp kế hoạch ngày mai (1 CV cả ngày)** | `kehoachngay Tổ Cảnh quan 06/12:`<br>`Minh, An: Nhổ cỏ đồi hố 5` |
| **Nộp kế hoạch ngày mai (2–3 ca, dùng `;`)** | `kehoachngay Tổ Máy 06/12:`<br>`Minh, An: Cắt green 18 hố; Cắt bc35 sườn hồ; Cào mép bunker` |
| **Bổ sung kế hoạch ngày** | `kehoachngaybs Tổ BVTV 06/12:`<br>`Hùng: Phun thuốc green 1-9` |
