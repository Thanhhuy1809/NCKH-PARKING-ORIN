# 🅿️ Smart Parking System — Project Overview

> **Hệ thống quản lý bãi đỗ xe thông minh** — Không barrier, nhận diện biển số bằng AI camera.
>
> **Ngày tạo tài liệu:** 24/04/2026 — Tự động tạo bởi quá trình code review.

---

## 1. Tổng quan kiến trúc

```
┌─────────────────────────────────────────────────────────────┐
│                    SMART PARKING SYSTEM                      │
├──────────┬──────────────┬──────────────┬────────────────────┤
│ AI Camera│  Backend API │ Web Admin    │ Mobile App (User)  │
│ (Orin)   │  (Node.js)   │ (React+Vite) │ (Flutter)          │
│          │              │              │                    │
│ DeepStr. │ Express      │ TailwindCSS  │ Dio HTTP Client    │
│ → Webhook│ Sequelize    │ Socket.IO    │ Secure Storage     │
│          │ MySQL        │ Chart.js     │                    │
│          │ Socket.IO    │ Axios        │                    │
│          │ JWT Auth     │              │                    │
└────┬─────┴──────┬───────┴──────┬───────┴────────┬───────────┘
     │            │              │                │
     │  webhook   │   REST API   │   REST API     │
     └───────────►│◄─────────────┘◄───────────────┘
                  │
          ┌───────┴───────┐
          │   MySQL DB    │
          │  (Sequelize)  │
          └───────────────┘
                  │
          ┌───────┴───────┐
          │   SePay API   │
          │  (VietQR/TT)  │
          └───────────────┘
```

### Tech Stack

| Thành phần | Công nghệ | Ghi chú |
|-----------|-----------|---------|
| **Backend** | Node.js + Express + Sequelize | REST API + Socket.IO realtime |
| **Database** | MySQL | Qua Sequelize ORM, sync bằng `alter` |
| **Frontend Web** | React 18 + Vite + TailwindCSS | Admin dashboard, quản lý bãi xe |
| **Mobile App** | Flutter (Dart) | App user, đặt chỗ + thanh toán |
| **Thanh toán** | SePay (VietQR) | QR banking transfer verification |
| **AI Camera** | NVIDIA Orin Nano + DeepStream | Nhận diện biển số qua webhook |
| **Realtime** | Socket.IO | Push events: session, payment, AI |

---

## 2. Cấu trúc thư mục

```
Parking_Website_Admin_fn-main/
├── backend/                    # Node.js API Server
│   ├── start.js                # Entry point (DB init, Socket.IO, Admin seed)
│   ├── package.json            # Dependencies & scripts
│   ├── .env.example            # Biến môi trường mẫu
│   └── src/
│       ├── app.js              # Express app (middleware, routes)
│       ├── config/
│       │   └── database.js     # Sequelize connection
│       ├── controllers/
│       │   ├── authController.js           # Auth user mobile
│       │   ├── adminController.js          # Auth admin web
│       │   ├── parkingSession.controller.js # Quản lý phiên gửi xe
│       │   ├── paymentController.js        # Thanh toán SePay
│       │   ├── aiWebhook.controller.js     # Webhook từ AI camera
│       │   └── reservationController.js    # Đặt chỗ trước
│       ├── models/
│       │   ├── User.model.js               # Bảng users (mobile)
│       │   ├── ParkingSession.model.js     # Bảng parking_sessions
│       │   ├── Payment.js                  # Bảng payments
│       │   ├── ParkingReservation.model.js # Bảng parking_reservations
│       │   ├── UserVehicle.model.js        # Bảng user_vehicles
│       │   └── ...
│       ├── middlewares/
│       │   └── auth.js                     # JWT verify middleware
│       ├── routes/
│       │   ├── authRoutes.js
│       │   ├── adminRoutes.js
│       │   ├── parkingRoutes.js
│       │   ├── paymentRoutes.js
│       │   └── aiRoutes.js
│       └── services/           # Business logic helpers
│
├── frontend/                   # React Web Admin
│   ├── package.json
│   ├── vite.config.js
│   ├── .env
│   └── src/
│       ├── index.jsx           # React entry point
│       ├── App.jsx             # Root: AuthProvider > ParkingProvider > Routes
│       ├── routes/
│       │   ├── AppRoutes.jsx   # Routing (7 pages)
│       │   └── PrivateRoute.jsx # Auth guard
│       ├── pages/
│       │   ├── Login.jsx       # Admin login
│       │   ├── Dashboard.jsx   # Thống kê + biểu đồ + slot
│       │   ├── ActiveParking.jsx # Xe đang gửi + checkout + QR
│       │   ├── PaidParking.jsx # Lịch sử đã thanh toán
│       │   ├── DebtParking.jsx # Xe nợ
│       │   ├── ParkingOccupancy.jsx # Sơ đồ bãi
│       │   └── Accounts.jsx   # Quản lý tài khoản
│       ├── context/
│       │   ├── AuthContext.jsx  # Auth state (login/logout/token)
│       │   └── ParkingContext.jsx # Parking data + Socket.IO
│       ├── services/
│       │   ├── api.js          # Axios instance + interceptors
│       │   ├── authService.js
│       │   ├── parkingService.js
│       │   ├── paymentService.js
│       │   └── reservationService.js
│       ├── hooks/              # Custom hooks
│       ├── components/         # UI components
│       └── utils/              # Formatters, validators, constants
│
└── App_Flutter/Parking-App-User/   # Flutter Mobile App
    ├── pubspec.yaml
    └── lib/
        ├── main.dart               # Entry point
        ├── config/
        │   └── app_config.dart     # API base URL
        ├── constants/
        │   ├── app_colors.dart
        │   └── app_theme.dart
        ├── models/backend/         # DTOs (ParkingSession, Reservation, Payment...)
        ├── services/
        │   ├── backend_http_client.dart   # Dio singleton + JWT interceptor
        │   ├── backend_auth_service.dart  # Login/Register
        │   ├── backend_parking_service.dart # Sessions, Reservations, Payments
        │   ├── backend_user_service.dart  # Profile, Vehicles
        │   └── auth_token_storage.dart    # flutter_secure_storage
        └── screens/                # 27 screens (Splash, Login, Home, Booking, QR, ...)
```

---

## 3. Database Schema (ERD)

```
┌──────────────┐     ┌──────────────────────┐     ┌──────────────────┐
│   admins     │     │   parking_sessions    │     │    payments      │
├──────────────┤     ├──────────────────────┤     ├──────────────────┤
│ id (PK)      │     │ id (PK)              │────►│ id (PK)          │
│ username (U) │     │ license_plate        │     │ session_id (FK)  │
│ password     │     │ vehicle_type (ENUM)  │     │ payment_code (U) │
│ full_name    │     │ time_in              │     │ amount           │
│ email        │     │ time_out             │     │ status (ENUM)    │
│ role         │     │ status (ENUM)        │     │ payment_method   │
└──────────────┘     │ payment_status       │     │ qr_code_url      │
                     │ amount               │     │ transaction_id   │
┌──────────────┐     │ source (ENUM)        │     │ paid_at          │
│   users      │     │ camera_id            │     │ expired_at       │
├──────────────┤     │ image_url            │     │ metadata (JSON)  │
│ id (PK)      │     └──────────────────────┘     └──────────────────┘
│ phone (U)    │
│ password     │     ┌──────────────────────┐     ┌──────────────────────────┐
│ full_name    │     │ parking_reservations │     │ reservation_payments     │
│ email        │     ├──────────────────────┤     ├──────────────────────────┤
└──────┬───────┘     │ id (PK)              │────►│ id (PK)                  │
       │             │ booking_code (U)     │     │ reservation_id (FK)      │
       │ 1:N         │ license_plate        │     │ payment_code (U)         │
       ▼             │ spot_number          │     │ amount                   │
┌──────────────┐     │ zone                 │     │ status                   │
│user_vehicles │     │ arrival_time         │     │ qr_code_url              │
├──────────────┤     │ duration_hours       │     │ ...                      │
│ id (PK)      │     │ estimated_fee        │     └──────────────────────────┘
│ user_id (FK) │     │ status (ENUM)        │
│ license_plate│     │ created_by           │
│ vehicle_type │     └──────────────────────┘
│ is_default   │
└──────────────┘
```

### Status ENUMs

| Bảng | Trường | Giá trị |
|------|--------|---------|
| `parking_sessions` | status | `IN_PARKING`, `WAIT_PAYMENT`, `PAID`, `UNPAID`, `DEBT`, `CANCELLED` |
| `parking_sessions` | payment_status | `pending`, `paid`, `unpaid`, `failed` |
| `parking_sessions` | source | `manual`, `ai_camera` |
| `parking_sessions` | vehicle_type | `car`, `motorcycle`, `truck`, `bus`, `other` |
| `payments` | status | `pending`, `paid`, `expired`, `failed` |
| `payments` | payment_method | `cash`, `bank_transfer`, `sepay` |
| `parking_reservations` | status | `upcoming`, `active`, `cancelled`, `completed` |

---

## 4. Luồng nghiệp vụ chính

### 4.1. Xe vào bãi (AI Camera)

```
AI Camera detect biển số
       │
       ▼
POST /api/ai/vehicle-entry
  { license_plate, camera_id, vehicle_type, image_url }
       │
       ├── Validate biển số VN (regex)
       ├── Check trùng session active
       ├── Check reservation (nếu có → complete reservation)
       │
       ▼
Tạo ParkingSession (status: IN_PARKING, source: ai_camera)
       │
       ▼
Socket.IO emit "session:created"
       │
       ▼
Web Dashboard + App tự cập nhật realtime
```

### 4.2. Xe ra bãi (AI Camera)

```
AI Camera detect biển số lúc ra
       │
       ▼
POST /api/ai/vehicle-exit
  { license_plate, camera_id }
       │
       ├── Tìm session active theo biển số
       ├── Tính phí (calculateParkingFee)
       │
       ▼
Update session (status: WAIT_PAYMENT, time_out, amount)
       │
       ▼
Socket.IO emit "session:updated"
```

### 4.3. Thanh toán (QR SePay)

```
Admin bấm "Checkout" / App bấm "Thanh toán"
       │
       ▼
POST /api/payment/create  { session_id }
       │
       ├── Tạo payment_code (PARKING + timestamp)
       ├── Generate QR URL (VietQR via SePay)
       ├── Lưu Payment record (pending)
       │
       ▼
Hiển thị QR + đếm ngược 5 phút
       │
       ├── Polling mỗi 5s: POST /api/payment/verify
       │   └── Gọi SePay API → lấy 20 GD gần nhất → so khớp payment_code
       │
       ├── HOẶC: SePay webhook callback → tự động update
       │
       ▼
Khi paid: Update Payment + Session = PAID
       │
       ▼
Socket.IO emit "payment:success"
       │
       ▼
Web modal → Thành công (xuất PDF)
App     → PaymentSuccessScreen
```

### 4.4. Đặt chỗ trước (Mobile App)

```
User chọn biển số + ngày giờ + thời gian
       │
       ▼
Check trùng giờ (client-side) + Check bãi đầy
       │
       ▼
POST /api/parking/reservations
  { license_plate, arrival_time, duration_hours, estimated_fee }
       │
       ▼
Backend tạo Reservation + tạo QR thanh toán
       │
       ▼
App hiển thị QR → Polling check thanh toán
       │
       ▼
Khi paid → Reservation status = "active"
       │
       ▼
Khi xe vào bãi (AI detect) → auto complete reservation
```

### 4.5. Bảng giá gửi xe

| Loại xe | Giờ đầu | Mỗi 30 phút tiếp | Ghi chú |
|---------|---------|-------------------|---------|
| Xe máy (motorcycle) | 5,000đ | 2,000đ | Tối thiểu 15 phút |
| Ô tô (car) | 10,000đ | 5,000đ | Tối thiểu 15 phút |
| Xe tải (truck) | 20,000đ | 10,000đ | Tối thiểu 15 phút |

> **Lưu ý:** App Flutter hardcode phí đặt chỗ = 10K/h, 80K/ngày — không khớp bảng giá backend.

---

## 5. API Endpoints

### 5.1. Auth — Admin (Web)

| Method | Endpoint | Mô tả |
|--------|----------|-------|
| `POST` | `/api/admin/login` | Đăng nhập admin |
| `GET` | `/api/admin/profile` | Lấy thông tin admin |
| `PUT` | `/api/admin/profile` | Cập nhật thông tin |
| `PUT` | `/api/admin/change-password` | Đổi mật khẩu |

### 5.2. Auth — User (Mobile App)

| Method | Endpoint | Mô tả |
|--------|----------|-------|
| `POST` | `/api/auth/register` | Đăng ký (phone + password) |
| `POST` | `/api/auth/login` | Đăng nhập (phone + password) |
| `GET` | `/api/auth/profile` | Lấy profile + vehicles |
| `PUT` | `/api/auth/profile` | Cập nhật profile |
| `PUT` | `/api/auth/change-password` | Đổi mật khẩu |
| `POST` | `/api/auth/vehicles` | Thêm xe |
| `DELETE` | `/api/auth/vehicles/:id` | Xóa xe |

### 5.3. Parking Sessions

| Method | Endpoint | Mô tả |
|--------|----------|-------|
| `GET` | `/api/parking/sessions` | Danh sách sessions |
| `POST` | `/api/parking/sessions` | Tạo session thủ công |
| `PUT` | `/api/parking/sessions/:id` | Cập nhật session |
| `POST` | `/api/parking/sessions/:id/checkout` | Checkout thủ công |

### 5.4. AI Webhook

| Method | Endpoint | Mô tả |
|--------|----------|-------|
| `POST` | `/api/ai/vehicle-entry` | Xe vào (từ camera) |
| `POST` | `/api/ai/vehicle-exit` | Xe ra (từ camera) |

### 5.5. Payments

| Method | Endpoint | Mô tả |
|--------|----------|-------|
| `POST` | `/api/payment/create` | Tạo QR thanh toán |
| `POST` | `/api/payment/verify` | Verify thanh toán (poll SePay) |
| `POST` | `/api/payment/confirm` | Xác nhận thủ công (tiền mặt) |
| `POST` | `/api/payment/mark-unpaid` | Đánh dấu nợ |
| `POST` | `/api/payment/collect-debt` | Thu nợ |
| `POST` | `/api/payment/webhook/sepay` | SePay callback |

### 5.6. Reservations

| Method | Endpoint | Mô tả |
|--------|----------|-------|
| `GET` | `/api/parking/reservations` | Danh sách đặt chỗ |
| `POST` | `/api/parking/reservations` | Tạo đặt chỗ mới |
| `POST` | `/api/parking/reservations/:id/payment` | Tạo TT cho đặt chỗ |
| `GET` | `/api/parking/reservations/payment/status/:code` | Check trạng thái TT |
| `POST` | `/api/parking/reservations/payment/verify` | Verify TT (SePay) |
| `GET` | `/api/parking/reservations/slots/overview` | Tổng quan slot (web) |
| `GET` | `/api/parking/reservations/slots/overview/app` | Tổng quan slot (app) |

---

## 6. Socket.IO Events

| Event | Direction | Data | Mô tả |
|-------|-----------|------|-------|
| `session:created` | Server → Client | `{ type, session }` | Có xe mới vào bãi |
| `session:updated` | Server → Client | `{ type, session }` | Session cập nhật (checkout, payment) |
| `session:deleted` | Server → Client | `{ type, sessionId }` | Session bị xóa |
| `payment:success` | Server → Client | `{ session_id, payment }` | Thanh toán thành công |
| `payment:received` | Server → Client | `{ session_id }` | Nhận được tiền |

---

## 7. Biến môi trường (.env)

```env
# --- Database ---
DB_HOST=localhost
DB_PORT=3306
DB_NAME=parking_db
DB_USER=root
DB_PASSWORD=<your_password>
DB_SYNC_ALTER=true          # Sequelize sync alter mode

# --- Server ---
PORT=5000
NODE_ENV=development

# --- Auth ---
JWT_SECRET=<strong-random-key>

# --- SePay Payment ---
SEPAY_API_KEY=<api_key>
SEPAY_ACCOUNT_NUMBER=<bank_account>
SEPAY_BANK_CODE=BIDV
SEPAY_WEBHOOK_SECRET=<webhook_secret>
```

---

## 8. Hướng dẫn chạy

### Backend
```bash
cd backend
cp .env.example .env          # Cấu hình biến môi trường
npm install
npm run dev                   # Development mode (nodemon)
# hoặc
npm start                     # Production mode
```

### Frontend Web
```bash
cd frontend
npm install
npm run dev                   # Vite dev server (port 5173)
```

### Mobile App (Flutter)
```bash
cd App_Flutter/Parking-App-User
flutter pub get
flutter run --dart-define=API_BASE_URL=http://<your-ip>:5000/api
```

---

## 9. Các vấn đề cần khắc phục

### CRITICAL

| # | Vấn đề | Vị trí | Hành động |
|---|--------|--------|-----------|
| 1 | ~~server.js hardcode mật khẩu DB~~ | backend/server.js | ĐÃ XÓA (Bước 5) |
| 2 | JWT_SECRET fallback yếu | backend/start.js | Bắt buộc set trong .env, throw error nếu thiếu |

### HIGH

| # | Vấn đề | Vị trí | Hành động |
|---|--------|--------|-----------|
| 3 | calculateParkingFee() duplicate ở 2 controller với logic khác nhau | parkingSession.controller + aiWebhook.controller | Tách thành utility function dùng chung |
| 4 | updateSession cho req.body trực tiếp → mass assignment | parkingSession.controller.js | Whitelist fields được phép update |
| 5 | App Flutter hardcode phí 10K/h — không match backend | booking_screen.dart | Lấy bảng giá từ API |

### MEDIUM

| # | Vấn đề | Vị trí | Hành động |
|---|--------|--------|-----------|
| 6 | Admin mặc định admin/admin123 — không bắt buộc đổi | backend/start.js | Force change password on first login |
| 7 | Frontend token lưu localStorage → XSS risk | frontend/services/api.js | Cân nhắc httpOnly cookie |
| 8 | frontend/.env chứa tên chủ TK ngân hàng | frontend/.env | Di chuyển sang backend |
| 9 | Flutter không dùng state management | Toàn bộ app | Cân nhắc Provider/Riverpod |
| 10 | HomeScreen 1142 dòng — monolithic | home_screen.dart | Tách thành widgets nhỏ |
| 11 | Flutter polling 3s/10s — tốn pin/data | qr_payment_screen + home_screen | Cân nhắc WebSocket |

### LOW

| # | Vấn đề | Vị trí | Hành động |
|---|--------|--------|-----------|
| 12 | Dashboard hardcode "TG gửi TB: 2.5h" | Dashboard.jsx | Tính thực tế từ data |
| 13 | UI text Flutter không dấu tiếng Việt | Nhiều screens | Thêm dấu cho UX |
| 14 | ~~File rác: ngrok.exe, xlsx tạm~~ | Root + backend | ĐÃ XÓA (Bước 5) |

---

## 10. Tóm tắt kiến trúc theo role

### Admin (Web Dashboard)
- Đăng nhập → Dashboard (thống kê, biểu đồ doanh thu 7 ngày, quản lý slot)
- Quản lý xe đang gửi: thêm thủ công, checkout, thanh toán QR/tiền mặt
- Xem xe đã thanh toán, xe nợ, thu nợ
- Nhận cập nhật realtime từ AI camera và thanh toán
- Xuất hóa đơn PDF

### User (Mobile App)
- Đăng ký/đăng nhập bằng SĐT
- Xem xe đang gửi, thời gian, số tiền nợ
- Quản lý biển số xe (nhiều xe)
- Đặt chỗ trước: chọn ngày/giờ/thời gian → thanh toán QR
- Thanh toán phiên nợ qua QR
- Xem lịch sử giao dịch

### AI Camera (Orin Nano + DeepStream)
- Tự động nhận diện biển số xe vào/ra
- Gửi webhook đến backend
- Không cần tương tác người dùng

---

*Tài liệu này được tạo tự động qua quá trình code review toàn diện. Cập nhật lần cuối: 24/04/2026.*
