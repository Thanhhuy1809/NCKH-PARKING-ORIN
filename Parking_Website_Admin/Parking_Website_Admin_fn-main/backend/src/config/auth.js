/**
 * Auth Configuration
 * Single source of truth cho JWT_SECRET và các auth config khác.
 * Bắt buộc phải set JWT_SECRET trong .env — không có fallback mặc định.
 */

const JWT_SECRET = process.env.JWT_SECRET;

if (!JWT_SECRET) {
  console.error(
    "[FATAL] JWT_SECRET chưa được cấu hình trong file .env\n" +
      "        Hệ thống không thể khởi động nếu thiếu biến này.\n" +
      '        Thêm dòng: JWT_SECRET="<chuỗi-bí-mật-ngẫu-nhiên>" vào file .env',
  );
  process.exit(1);
}

const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || "30d";

module.exports = { JWT_SECRET, JWT_EXPIRES_IN };
