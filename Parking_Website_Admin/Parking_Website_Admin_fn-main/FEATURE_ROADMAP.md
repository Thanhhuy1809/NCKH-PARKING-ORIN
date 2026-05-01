# 🗺️ LỘ TRÌNH PHÁT TRIỂN TÍNH NĂNG MỚI

> Cập nhật: 25/04/2026
> Trạng thái: ⬜ Chưa làm | 🔨 Đang làm | ✅ Hoàn thành

---

## 📊 Tổng quan các Sprint

| Sprint | Nội dung | Effort | Platform |
|--------|----------|--------|----------|
| **S1** | OTP + SMS + Email xác thực | 3-4 ngày | Backend + App |
| **S2** | Biên lai (receipt) tải xuống trên App | 2 ngày | App |
| **S3** | Quá giờ — thông báo + phạt + gia hạn | 4-5 ngày | Backend + App |
| **S4** | Ảnh xe vào/ra + tọa độ xe gửi | 3 ngày | Backend + Web + App |
| **S5** | Admin App — Camera + Upload + AI YOLO | 5-6 ngày | Backend + Admin App (mới) |
| **S6** | Admin App — Quản lý Bills + Map | 3-4 ngày | Admin App |
| **S7** | User App — Bills, History, Over Time, Tra cứu biển số | 2-3 ngày | App |

---

## Sprint 1: OTP + SMS + Email Xác Thực

> **Hiện trạng:** ✅ Hoàn thành Sprint 1 core flow (OTP Email + Verify + Register gating) và đã có bộ test `test:sprint1` để verify regression.

### Backend

- [x] **S1-B1:** Tích hợp Email provider (Nodemailer) ✅
  - File: `backend/src/services/emailService.js` (tạo mới)
  - Env: `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`
  - Dev mode: log OTP ra console khi chưa cấu hình SMTP
  - Template HTML email đẹp với gradient header

- [x] **S1-B2:** OTP generation + verification logic ✅
  - File: `backend/src/models/OtpCode.model.js` (tạo mới)
  - Bảng `otp_codes` (target, code, purpose, attempts, expires_at, verified)
  - OTP 6 số (crypto.randomInt), hết hạn 2 phút, tối đa 5 lần thử
  - Rate-limit: tối đa 5 OTP trong 15 phút
  - Auto-cleanup OTP quá 24h

- [x] **S1-B3:** API send-otp + verify-otp ✅
  - File: `backend/src/controllers/otpController.js` (tạo mới)
  - `POST /api/auth/send-otp` → gửi OTP qua email
  - `POST /api/auth/verify-otp` → verify OTP code
  - Routes: `backend/src/routes/auth.routes.js` (cập nhật)

- [x] **S1-B4:** Sửa flow register: bắt buộc verify OTP trước khi tạo tài khoản ✅
  - `authController.js` giờ kiểm tra `OtpCode.hasVerified()` trước khi cho đăng ký
  - Email bắt buộc trong register payload

### App Flutter

- [x] **S1-A1:** Kết nối `otp_verification_screen.dart` với backend ✅
  - Gọi `verifyOtp()` khi nhấn XÁC NHẬN
  - Gọi `sendOtp()` khi nhấn "Gửi lại"
  - Hiển thị error messages từ backend
  - Loading states, red borders khi sai

- [x] **S1-A2:** Sửa `register_screen.dart` flow ✅
  - Thêm field Email ở Step 1
  - Step 1 → gửi OTP → OTP screen → verified → Step 2
  - Email truyền vào register API

- [ ] **S1-A3:** Gửi SMS khi đặt chỗ thành công (optional — chờ SMS provider)
  - Sau `createReservation` thành công → backend tự gửi SMS xác nhận

---

## Sprint 2: Biên Lai (Receipt) Tải Xuống Trên App

> **Hiện trạng:** ✅ Đã triển khai App-side receipt PDF generator + action tải/chia sẻ trên các màn hình giao dịch chính. Backend fallback API vẫn để optional.

### App Flutter

- [x] **S2-A1:** Tạo service tải biên lai PDF ✅
  - File: `lib/services/receipt_service.dart` (tạo mới)
  - Dùng package `pdf` + `printing` của Flutter
  - Generate PDF với info: biển số, thời gian, số tiền, mã GD, QR code

- [x] **S2-A2:** Kết nối nút "Tải hóa đơn" trong `payment_success_screen.dart` ✅
  - Nhấn → generate PDF → save vào Downloads / share

- [x] **S2-A3:** Thêm nút tải biên lai trong `transaction_detail_screen.dart` ✅
  - Cho phép tải lại hóa đơn từ lịch sử giao dịch

### Backend (optional)

- [x] **S2-B1:** API trả biên lai PDF server-side (fallback) ✅
  - `GET /api/payment/:id/receipt` → trả PDF binary
  - Dùng pdfkit hoặc tương tự

---

## Sprint 3: Quá Giờ — Thông Báo + Phạt + Gia Hạn

> **Hiện trạng:** `overtime_fee_screen.dart` có UI hiển thị phí phạt nhưng **toàn bộ là hardcoded mockup** (biển số `30A-123.45`, phí `28,000đ`). Backend chưa có logic phạt quá giờ.

### Backend

- [x] **S3-B1:** Tạo cron job kiểm tra quá giờ ✅
  - File: `backend/src/jobs/overtimeChecker.js` (đã tạo)
  - Chạy mỗi 5 phút, kiểm tra reservations đã hết hạn
  - Quá 15 phút → đánh dấu `overtime: true`, tính phí phạt

- [x] **S3-B2:** Bảng giá phạt + logic tính phí ✅
  - File: `backend/src/utils/penaltyCalculator.js` (đã tạo)
  - Config: phí phạt theo loại xe, thời gian ân hạn (15 phút)
  - Quá 15 phút: bắt đầu tính phạt
  - Quá 30 phút: tăng mức phạt + cảnh báo

- [x] **S3-B3:** Push notification service (FCM) ✅
  - File: `backend/src/services/pushNotificationService.js` (đã tạo)
  - Dùng Firebase Cloud Messaging (đã mock)
  - Gửi khi: quá giờ 15 phút, quá giờ 30 phút, gia hạn thành công

- [x] **S3-B4:** API gia hạn giờ gửi xe ✅
  - `POST /api/parking/reservations/:id/extend`
  - Body: `{ extra_hours: 2 }`
  - Tính thêm phí → tạo payment mới → chờ thanh toán

- [x] **S3-B5:** API lấy danh sách xe quá giờ ✅
  - `GET /api/parking/overtime` → list reservations đã quá hạn + phí phạt

### App Flutter

- [x] **S3-A1:** Kết nối `overtime_fee_screen.dart` với backend ✅
  - Nhận data thật từ API thay vì hardcoded
  - Hiển thị: biển số, thời gian quá, phí phạt realtime

- [x] **S3-A2:** Push notification khi quá giờ ✅
  - Tích hợp `firebase_messaging` package
  - Nhận thông báo: "Bạn đã quá giờ 15 phút, sẽ bị phạt phí"
  - Tap notification → mở overtime_fee_screen

- [x] **S3-A3:** Màn hình gia hạn giờ ✅
  - File: `lib/screens/extend_parking_screen.dart` (đã tạo)
  - Chọn số giờ gia hạn → hiển thị phí → QR thanh toán

- [x] **S3-A4:** Cảnh báo quá 30 phút ✅
  - Notification mạnh hơn: "Xe quá giờ 30 phút! Phí phạt tăng gấp đôi"
  - Tự động tính phí phạt tăng cao

---

## Sprint 4: Ảnh Xe Vào/Ra + Tọa Độ Xe Gửi

> **Hiện trạng:** Backend `aiWebhook.controller.js` nhận ảnh crop từ Jetson nhưng **không lưu URL vào DB session**. App + Web không hiển thị ảnh xe vào/ra.

### Backend

- [ ] **S4-B1:** Thêm cột ảnh vào bảng parking_sessions
  - Migration: thêm `entry_image_url`, `exit_image_url`, `parking_lat`, `parking_lng`
  - Sửa `ParkingSession.model.js`

- [ ] **S4-B2:** Lưu ảnh crop khi xe vào/ra
  - Sửa `aiWebhook.controller.js`: lưu path ảnh crop vào session
  - Upload ảnh lên `/uploads/` hoặc cloud storage

- [ ] **S4-B3:** API trả ảnh xe + tọa độ
  - `GET /api/parking/sessions/:id` → include `entry_image_url`, `exit_image_url`, `parking_lat`, `parking_lng`

### Web Admin

- [ ] **S4-W1:** Hiển thị ảnh xe vào/ra trong modal chi tiết session
  - Sửa `ActiveParking.jsx` + `PaidParking.jsx`
  - Hiển thị 2 ảnh cạnh nhau: "Xe vào" | "Xe ra"

### App Flutter

- [ ] **S4-A1:** Hiển thị ảnh xe + tọa độ trong `transaction_detail_screen.dart`
  - Show ảnh xe vào/ra
  - Show map mini với marker tọa độ xe gửi

- [ ] **S4-A2:** Hiển thị ảnh trong `vehicle_detail_screen.dart`
  - Ảnh chứng minh xe đã gửi tại bãi

---

## Sprint 5: Admin App — Camera + Upload + AI YOLO

> **Hiện trạng:** Chưa có Admin App Flutter. Admin hiện chỉ dùng Web.

### Admin App Flutter (tạo mới)

- [ ] **S5-AA1:** Khởi tạo project Admin App
  - Tạo project Flutter mới: `Parking-Admin-App/`
  - Cấu trúc: screens, services, models, constants
  - Login screen dùng admin credentials

- [ ] **S5-AA2:** HomeAdmin — Camera + Upload ảnh
  - Chụp ảnh / chọn từ thư viện
  - Chọn loại xe (motorcycle, car, truck, bus)
  - Lấy GPS location hiện tại
  - Upload: ảnh + vị trí + loại xe + timestamp

- [ ] **S5-AA3:** Gọi AI YOLOv10 detect biển số
  - Upload ảnh → `POST /api/ai/vehicle-entry`
  - Xử lý response: OK → tiếp | LỖI → hiển thị thông báo

- [ ] **S5-AA4:** Kiểm tra bán kính 10m
  - So sánh GPS admin với GPS bãi đỗ xe (config)
  - Nếu ngoài 10m → báo lỗi vị trí
  - Dùng Haversine formula

- [ ] **S5-AA5:** Logic tạo Fee + Bill
  - Chưa có Fee → tính tiền theo loại xe → chọn trả trước / chưa trả → tạo Fee + Bill
  - Đã có Fee + đã TT → tạo mới Bill
  - Đã có Fee + chưa TT → cập nhật giá tiền Bill
  - Xe đậu chỗ mới → tạo Bill mới + cập nhật Bill cũ

### Backend

- [ ] **S5-B1:** API upload ảnh từ Admin App
  - `POST /api/ai/admin-upload` → nhận ảnh + metadata (multipart/form-data)
  - Gọi YOLO detect → trả kết quả

- [ ] **S5-B2:** API kiểm tra bán kính
  - `POST /api/parking/check-radius`
  - Body: `{ lat, lng, max_distance: 10 }`
  - Tính Haversine distance → OK/FAIL

- [ ] **S5-B3:** Logic Fee + Bill
  - Tạo bảng `fees`, `bills` nếu chưa có
  - API: `POST /api/parking/create-fee-bill`
  - Logic: check fee tồn tại → tạo/cập nhật bill tương ứng

---

## Sprint 6: Admin App — Quản Lý Bills + Map

### Admin App Flutter

- [ ] **S6-AA1:** List xe đang đậu (is parking)
  - Gọi `GET /api/parking/sessions?status=IN_PARKING`
  - Hiển thị danh sách card

- [ ] **S6-AA2:** List xe quá giờ (over time)
  - Gọi `GET /api/parking/overtime`
  - Highlight xe quá giờ, hiển thị phí phạt

- [ ] **S6-AA3:** Chi tiết Bill → Detail Payment
  - Tap card → mở detail screen
  - Hiển thị: biển số, thời gian, phí, trạng thái, ảnh xe

- [ ] **S6-AA4:** List Bills CRUD
  - Xóa bill
  - Chuyển trạng thái: Over Parking / is Paid
  - Tab: During Parking | Paid

- [ ] **S6-AA5:** Map screen
  - Google Maps SDK
  - Mặc định: vị trí admin hiện tại
  - Button "My Location" → center map
  - Button "Refresh" → reload data xe đang đỗ
  - Markers cho từng xe đang đỗ (nếu có tọa độ)

---

## Sprint 7: User App — Bills, History, Over Time, Tra Cứu

> **Hiện trạng:** App có `transaction_history_screen.dart`, `reservations_screen.dart`. Nhưng chưa có tab xe quá giờ riêng và chưa có tra cứu biển số bằng ảnh.

### App Flutter

- [ ] **S7-A1:** Tab xe đang quá giờ trong Profile
  - File: sửa `profile_screen.dart` hoặc tạo `my_overtime_screen.dart`
  - Gọi API lấy list reservations/sessions đang quá giờ của user
  - Hiển thị: biển số, thời gian quá, phí phạt, nút gia hạn

- [ ] **S7-A2:** Nút "Tra cứu xe bằng biển số" (upload ảnh)
  - File: `lib/screens/plate_lookup_screen.dart` (tạo mới)
  - Chụp ảnh biển số → upload lên AI → trả về biển số text
  - Tìm kiếm xe theo biển số → hiển thị thông tin

- [ ] **S7-A3:** Cải thiện `transaction_history_screen.dart`
  - Thêm filter: tất cả / đang gửi / đã thanh toán / quá giờ
  - Pagination cho danh sách dài

---

## 📌 Thứ tự ưu tiên đề xuất

```
S1 (OTP) → S2 (Receipt) → S3 (Overtime) → S4 (Ảnh xe) → S5 (Admin App) → S6 (Admin Bills) → S7 (User extras)
```

**Lý do (đã quyết định 25/04/2026):**
1. **S1** — Nền tảng bảo mật, register hiện ai cũng tạo được
2. **S3** — Core business + ấn tượng demo NCKH
3. **S2** — Quick win 2 ngày
4. **S4** — Kết nối AI pipeline
5. **S7** — Polish user experience
6. **S5 + S6** — Admin App mới, effort lớn nhất

---

*Cập nhật lần cuối: 25/04/2026*
