# 🏢 Bot_HRMB - Hệ Thống Quản Lý Đơn Xin Nghỉ Phép Tự Động

[![GitHub Repository](https://img.shields.io/badge/GitHub-Bot__HRMB-blue?logo=github)](https://github.com/Soetiee2207/Bot_HRMB.git)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)
[![Python Version](https://img.shields.io/badge/Python-3.10%2B-blue?logo=python)](https://www.python.org/)

Hệ thống tự động tiếp nhận, phân tích cú pháp và xử lý đơn xin nghỉ phép qua tin nhắn (tích hợp **Zalo Bot**), quản lý hạn mức nghỉ phép nhân viên theo quy chuẩn doanh nghiệp, được thiết kế theo kiến trúc module hóa giúp dễ bảo trì và dễ dàng mở rộng tích hợp.

---

## 📌 Mục Tiêu & Điểm Nổi Bật

- **Chuẩn hóa quy trình xin nghỉ:** Tiếp nhận và xử lý tự động các tin nhắn xin nghỉ phép theo định dạng quy chuẩn từ nhân viên.
- **Quản lý dữ liệu nhân viên thông minh:** Lưu trữ và theo dõi thông tin nhân viên (Mã NV, Họ tên, SĐT, Hạn mức nghỉ tối đa/năm, Hạn mức nghỉ tối đa/tuần, số ngày đã sử dụng).
- **Rule Engine linh hoạt:** Kiểm tra tính hợp lệ của đơn xin nghỉ dựa trên các quy tắc nghiệp vụ (sẽ tiếp tục thảo luận và mở rộng theo chính sách thực tế).
- **Kết nối Bot Zalo an toàn:** Tích hợp với Bot Zalo thông qua webhook/API token.
- **Bảo mật tuyệt đối:** Cam kết không lưu trữ cứng (hardcode) token hay secret key trong mã nguồn; toàn bộ cấu hình nhạy cảm được quản lý qua biến môi trường (`.env`).
- **Khả năng mở rộng cao:** Kiến trúc phân lớp (Modular / Layered Architecture) cho phép dễ dàng kết nối thêm các nền tảng khác (Telegram, Slack, Google Sheets, phần mềm nhân sự ERP,...).

---

## 🏗️ Kiến Trúc Hệ Thống (System Architecture)

```mermaid
flowchart TD
    A["👤 Nhân viên (Gửi tin nhắn qua Zalo)"] -->|Webhook / API| B["🔌 Connector: Zalo Bot"]
    B --> C["📝 Parser: Chuẩn hóa & Phân tích cú pháp tin nhắn"]
    C --> D["⚙️ Rule Engine: Kiểm tra quy định nghỉ phép"]
    D <--> E["💾 Database: Quản lý nhân viên & Lịch sử nghỉ"]
    D -->|Hợp lệ / Không hợp lệ| F["📢 Response Generator: Tạo phản hồi tự động"]
    F --> B
    B -->|Gửi kết quả| A
```

---

## 🗂️ Cấu Trúc Thư Mục Dự Kiến (Proposed Project Structure)

```text
Bot_HRMB/
├── .env.example              # Mẫu cấu hình biến môi trường
├── .gitignore                # Khai báo file bỏ qua (bảo mật .env, cache, database)
├── README.md                 # Tài liệu dự án
├── requirements.txt          # Danh sách thư viện phụ thuộc
├── app/
│   ├── __init__.py
│   ├── config.py             # Đọc và quản lý cấu hình từ .env
│   ├── connectors/           # Tầng tích hợp nền tảng chat
│   │   ├── __init__.py
│   │   ├── base.py           # Interface cho các kênh chat
│   │   └── zalo.py           # Bộ kết nối Zalo Bot (Webhook / API client)
│   ├── core/                 # Nghiệp vụ cốt lõi
│   │   ├── __init__.py
│   │   ├── parser.py         # Phân tích cú pháp tin nhắn xin nghỉ phép
│   │   └── rule_engine.py    # Kiểm tra quy tắc và hạn mức nghỉ phép
│   ├── database/             # Quản lý cơ sở dữ liệu
│   │   ├── __init__.py
│   │   ├── connection.py     # Kết nối database (SQLite / PostgreSQL)
│   │   ├── models.py         # Định nghĩa bảng (Employees, LeaveRequests,...)
│   │   └── repository.py     # Các hàm truy vấn dữ liệu
│   └── api/                  # API tiếp nhận Webhook (FastAPI / Flask)
│       ├── __init__.py
│       └── routes.py         # Endpoints nhận sự kiện từ webhook
└── tests/                    # Unit tests & Integration tests
    ├── test_parser.py
    └── test_rules.py
```

---

## 🗄️ Thiết Kế Cơ Sở Dữ Liệu Nhân Viên (Sơ Bộ)

Bảng **`employees`** (Thông tin nhân sự):
| Trường dữ liệu | Kiểu dữ liệu | Mô tả |
| :--- | :--- | :--- |
| `employee_id` | String / PK | Mã nhân viên (ví dụ: `NV001`) |
| `full_name` | String | Họ và tên nhân viên |
| `phone_number`| String | Số điện thoại liên hệ |
| `max_leave_per_year` | Integer | Số ngày phép tối đa được nghỉ trong 1 năm |
| `max_leave_per_week` | Integer | Số ngày phép tối đa được nghỉ trong 1 tuần |
| `created_at` | DateTime | Thời điểm tạo bản ghi |

Bảng **`leave_requests`** (Lịch sử đơn xin nghỉ):
| Trường dữ liệu | Kiểu dữ liệu | Mô tả |
| :--- | :--- | :--- |
| `id` | Integer / PK | Mã định danh đơn xin nghỉ |
| `employee_id` | String / FK | Mã nhân viên gửi đơn |
| `leave_start_date` | Date | Ngày bắt đầu nghỉ |
| `leave_end_date` | Date | Ngày kết thúc nghỉ |
| `total_days` | Float | Tổng số ngày xin nghỉ |
| `reason` | Text | Lý do xin nghỉ phép |
| `status` | String | Trạng thái (`APPROVED`, `REJECTED`, `PENDING`) |
| `raw_message` | Text | Nội dung tin nhắn gốc nhận từ bot |
| `created_at` | DateTime | Thời gian gửi đơn |

---

## 🚀 Hướng Dẫn Cài Đặt & Chạy Thử Nghiệm

### 1. Khởi tạo mã nguồn
```bash
git clone https://github.com/Soetiee2207/Bot_HRMB.git
cd Bot_HRMB
```

### 2. Cấu hình môi trường ảo
```bash
python3 -m venv .venv
source .venv/bin/activate  # Trên Linux/macOS
# Hoặc: .venv\Scripts\activate trên Windows
```

### 3. Cấu hình file `.env`
Sao chép mẫu cấu hình và điền các khóa bí mật của bạn:
```bash
cp .env.example .env
```
Mở `.env` và cập nhật thông tin:
```env
BOT_API_TOKEN=sk-...           # Token kết nối bot (tuyệt đối không chia sẻ)
BOT_TRACKING_ID=key_...        # Tracking ID nếu dùng qua gateway
DATABASE_URL=sqlite:///./data/hrmb.db
```

> [!WARNING]
> **Quy định bảo mật:** Không commit file `.env` chứa token lên Git. Luôn đảm bảo `.env` nằm trong danh sách loại trừ của file `.gitignore`.

---

## 📋 Định Dạng Tin Nhắn Mẫu (Dự Kiến)

Hệ thống tiếp nhận tin nhắn có cú pháp quy chuẩn (ví dụ):
```text
XIN NGHỈ PHÉP
Mã NV: NV102
Họ tên: Nguyễn Văn A
Từ ngày: 20/11/2026
Đến ngày: 21/11/2026
Lý do: Việc gia đình
```
*(Cú pháp chi tiết và các trường thông tin có thể tùy chỉnh thêm theo nhu cầu thực tế).*

---

## 🗺️ Lộ Trình Phát Triển (Next Steps)

- [ ] **Giai đoạn 1:** Xây dựng cơ sở dữ liệu mẫu & Module phân tích cú pháp tin nhắn (Parser).
- [ ] **Giai đoạn 2:** Thống nhất và hiện thực hóa các **quy tắc nghỉ phép** (Rule Engine).
- [ ] **Giai đoạn 3:** Kết nối Webhook Zalo Bot xử lý phản hồi hai chiều.
- [ ] **Giai đoạn 4:** Mở rộng thông báo tự động tới Trưởng bộ phận / Quản lý duyệt nghỉ.
