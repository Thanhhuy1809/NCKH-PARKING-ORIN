# 🚀 Parking System Backend - Setup Guide

## ✅ Vấn đề đã được sửa:

1. ✓ **Tạo Admin Model** - Sử dụng Sequelize để quản lý bảng `admins`
2. ✓ **Sync Database** - init-database.js sẽ tự động tạo bảng `admins` và seed test accounts
3. ✓ **Server Entry Point** - Tạo `index.js` để start backend từ port 5000
4. ✓ **Dependencies** - Thêm `bcrypt` và `jsonwebtoken` vào package.json

## 📋 Hướng dẫn Setup & Run

### 1️⃣ Cài đặt Dependencies

Chạy lệnh này từ **root directory** của project:

```bash
npm install
```

### 2️⃣ Khởi tạo Database

Chạy script này để tạo bảng, sync models, và seed test admin accounts:

```bash
npm run init
```

**Output mong đợi:**

```
✓ Đang khởi tạo database...
✓ Database sync thành công
✓ Setting up admin account...
✓ Tạo admin: admin
✓ Tạo admin: manager

📝 Test Admin Accounts:
  1. Username: admin | Password: admin123
  2. Username: manager | Password: manager123
```

### 3️⃣ Chạy Backend Server

Chạy lệnh này để start server ở port 5000:

```bash
npm start
```

Hoặc dùng nodemon để auto-reload khi có thay đổi:

```bash
npm run dev
```

**Output mong đợi:**

```
============================================================
🚀 PARKING ADMIN BACKEND SERVER
============================================================
 Server: http://localhost:5000
 API: http://localhost:5000/api
 Health: http://localhost:5000/api/health

 Endpoints:
    POST   /api/admin/login           - Đăng nhập
    GET    /api/admin/profile        - Lấy thông tin profile
    POST   /api/admin/change-password - Đổi mật khẩu
    GET    /api/parking/sessions     - Danh sách xe
    POST   /api/ai/vehicle-entry     - Webhook từ camera

 Test Admin Accounts:
    1. Username: admin | Password: admin123
    2. Username: manager | Password: manager123
============================================================
```

## 🧪 Test API

### Test Login

Mở terminal hoặc Postman và gửi request:

```bash
curl -X POST http://localhost:5000/api/admin/login \
  -H "Content-Type: application/json" \
  -d '{"username":"admin","password":"admin123"}'
```

**Response mong đợi:**

```json
{
  "success": true,
  "data": {
    "message": "Đăng nhập thành công",
    "token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
    "user": {
      "id": 1,
      "username": "admin",
      "fullName": "Admin User",
      "email": "admin@parking.local",
      "role": "admin"
    }
  }
}
```

### Test Health Endpoint

```bash
curl http://localhost:5000/api/health
```

## 📱 Flutter App Configuration

Cập nhật Flutter app để gọi API đúng:

**File:** `lib/config/app_config.dart`

```dart
static const String _rawApiBaseUrl = String.fromEnvironment(
  'API_BASE_URL',
  defaultValue: 'http://localhost:5000/api',  // ✓ Đã sửa port từ 3000 → 5000
);
```

Hoặc build/run với environment variable:

```bash
flutter run -d windows --dart-define=API_BASE_URL=http://localhost:5000/api
```

## 🔧 Environment Variables (`.env`)

Confirm các biến trong `.env`:

```
PORT=5000
NODE_ENV=development
DB_HOST=localhost
DB_PORT=3306
DB_USER=root
DB_PASSWORD=Huy18092004123@
DB_NAME=parking_system
JWT_SECRET=your_jwt_secret_key_here
```

## ⚠️ Troubleshooting

### ❌ "ECONNREFUSED: Connection refused"

- **Nguyên nhân:** MySQL server không chạy
- **Giải pháp:** Start MySQL từ Services hoặc terminal

### ❌ "Access denied for user 'root'@'localhost'"

- **Nguyên nhân:** MySQL password sai
- **Giải pháp:** Cập nhật `DB_PASSWORD` trong `.env` file

### ❌ "Table 'parking_system.admins' doesn't exist"

- **Nguyên nhân:** Chưa chạy `npm run init`
- **Giải pháp:** Chạy lệnh: `npm run init`

### ❌ Flutter App Không Kết Nối

- **Kiểm tra:**
  1. Backend chạy ở port 5000? → Check `npm start` output
  2. CORS enabled? → ✓ Đã cấu hình trong `src/app.js`
  3. URL đúng? → Check `APP_CONFIG` trong Flutter
  4. Firewall blocked? → Kiểm tra Windows Firewall

## 📝 Files Đã Thay Đổi

- ✓ `backend/src/models/Admin.model.js` - Tạo mới (Sequelize Admin model)
- ✓ `backend/src/utils/init-database.js` - Cập nhật (Thêm Admin sync + seed)
- ✓ `backend/src/controllers/adminController.js` - Cập nhật (Sử dụng Admin.model.js)
- ✓ `backend/index.js` - Tạo mới (Server entry point, port 5000)
- ✓ `backend/package.json` - Cập nhật (Thêm bcrypt, jsonwebtoken, start scripts)

## 🎉 Success Checklist

- ✓ Backend start ở port 5000
- ✓ Database `admins` table tạo thành công
- ✓ Test admin accounts có thể login
- ✓ Flutter app kết nối được backend
- ✓ Profile Flutter app có thể show user info

---

**Note:** Lần đầu chạy sau khi pull code mới, chạy `npm run init` để setup database.
