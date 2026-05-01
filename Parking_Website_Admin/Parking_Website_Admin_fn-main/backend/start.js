const path = require("path");
require("dotenv").config({
  path: path.join(__dirname, ".env"),
});
const http = require("http");
const { Server } = require("socket.io");
const { sequelize, testConnection, pool } = require("./src/config/database");
const app = require("./src/app");
const bcrypt = require("bcrypt");
const cron = require("node-cron");

// Import models để đăng ký
const ParkingSession = require("./src/models/ParkingSession.model");
const Payment = require("./src/models/Payment");
const ParkingReservation = require("./src/models/ParkingReservation.model");
require("./src/models/ParkingCapacity.model");
const ReservationPayment = require("./src/models/ReservationPayment.model");
const User = require("./src/models/User.model");
const UserVehicle = require("./src/models/UserVehicle.model");
const OtpCode = require("./src/models/OtpCode.model");

// Associations
User.hasMany(UserVehicle, { foreignKey: "user_id", as: "vehicles" });
UserVehicle.belongsTo(User, { foreignKey: "user_id", as: "user" });

const parseBoolEnv = (value, fallback = false) => {
  if (value == null) return fallback;
  return value.toString().trim().toLowerCase() === "true";
};

const cleanupDuplicateAdminUniqueIndexes = async () => {
  try {
    const [tableRows] = await pool.execute(
      "SELECT COUNT(*) AS total FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'admins'",
    );

    if (!tableRows?.[0]?.total) return;

    const [indexes] = await pool.execute("SHOW INDEX FROM admins");

    const uniqueByColumn = new Map();
    for (const row of indexes) {
      if (!row || Number(row.Non_unique) !== 0) continue;
      if (row.Key_name === "PRIMARY") continue;

      const col = row.Column_name;
      if (!col) continue;

      if (!uniqueByColumn.has(col)) {
        uniqueByColumn.set(col, new Set());
      }
      uniqueByColumn.get(col).add(row.Key_name);
    }

    const drops = [];
    for (const [column, keySet] of uniqueByColumn.entries()) {
      const keys = Array.from(keySet);
      if (keys.length <= 1) continue;

      const preferred = keys.includes(column)
        ? column
        : keys.slice().sort((a, b) => a.length - b.length || a.localeCompare(b))[0];

      for (const key of keys) {
        if (key !== preferred) {
          drops.push(key);
        }
      }
    }

    for (const keyName of drops) {
      await pool.execute(`ALTER TABLE admins DROP INDEX \`${keyName}\``);
    }

    if (drops.length) {
      console.log(`[OK] Dọn ${drops.length} unique index trùng trên bảng admins`);
    }
  } catch (err) {
    console.error("[WARN] Không dọn được unique index trùng của admins:", err.message);
  }
};

// Các associations đã được khai báo trong model files tương ứng
// (Ví dụ: Payment.js, ReservationPayment.js)

// Tự động khởi tạo bảng admins và tài khoản admin mặc định
const initAdminTable = async () => {
  try {
    await pool.execute(`
      CREATE TABLE IF NOT EXISTS admins (
        id INT PRIMARY KEY AUTO_INCREMENT,
        username VARCHAR(50) UNIQUE NOT NULL,
        password VARCHAR(255) NOT NULL,
        full_name VARCHAR(100) NOT NULL,
        email VARCHAR(100),
        role VARCHAR(20) DEFAULT 'admin',
        is_active TINYINT(1) DEFAULT 1,
        must_change_password TINYINT(1) DEFAULT 0,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX idx_username (username)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    // Thêm cột must_change_password nếu bảng đã tồn tại từ trước
    try {
      await pool.execute(
        "ALTER TABLE admins ADD COLUMN must_change_password TINYINT(1) DEFAULT 0",
      );
    } catch (_) {
      // Cột đã tồn tại — bỏ qua
    }

    const [rows] = await pool.execute(
      "SELECT id FROM admins WHERE username = ?",
      ["admin"],
    );
    if (rows.length === 0) {
      const hashedPassword = await bcrypt.hash("admin123", 10);
      await pool.execute(
        "INSERT INTO admins (username, password, full_name, email, must_change_password) VALUES (?, ?, ?, ?, 1)",
        ["admin", hashedPassword, "Administrator", "admin@parking.com"],
      );
      console.log("[OK] Tạo tài khoản admin mặc định: admin / admin123 (yêu cầu đổi MK)");
    } else {
      console.log("[OK] Bảng admins sẵn sàng");
    }
  } catch (err) {
    console.error("[ERROR] Lỗi khởi tạo bảng admins:", err.message);
  }
};

// Tạo HTTP server
const server = http.createServer(app);

// Cấu hình Socket.IO
// ALLOWED_ORIGINS hỗ trợ nhiều origin (comma-separated), vd: "http://localhost:3000,http://localhost:8080"
const allowedOrigins = (process.env.ALLOWED_ORIGINS || process.env.FRONTEND_URL || "http://localhost:3000")
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);

const io = new Server(server, {
  cors: {
    origin: (origin, callback) => {
      // Cho phép request không có origin (mobile app, Postman, server-to-server)
      if (!origin) return callback(null, true);
      // Cho phép tất cả các cổng localhost (dùng cho Flutter Web)
      if (origin.startsWith("http://localhost:")) return callback(null, true);
      if (allowedOrigins.includes(origin)) return callback(null, true);
      callback(new Error(`Origin ${origin} not allowed by CORS`));
    },
    methods: ["GET", "POST"],
    credentials: true,
  },
  transports: ["websocket", "polling"],
});

// Xử lý kết nối Socket.IO
io.on("connection", (socket) => {
  // Hỗ trợ cả cookie auth (web) và token auth (Flutter)
  const token = socket.handshake.auth?.token
    || socket.request?.cookies?.admin_token;

  // Sự kiện session tạo mới
  socket.on("session:created", (data) => {
    io.emit("session:created", data);
  });

  // Sự kiện session cập nhật
  socket.on("session:updated", (data) => {
    io.emit("session:updated", data);
  });

  // Sự kiện session xóa
  socket.on("session:deleted", (data) => {
    io.emit("session:deleted", data);
  });

  // Sự kiện thanh toán
  socket.on("payment:received", (data) => {
    io.emit("payment:received", data);
  });

  // Sự kiện thêm nợ
  socket.on("debt:added", (data) => {
    io.emit("debt:added", data);
  });

  // Xử lý ngắt kết nối
  socket.on("disconnect", (reason) => {
    // silent
  });

  // Xử lý lỗi
  socket.on("error", (error) => {
    console.error("[SOCKET ERROR]", error);
  });
});

// Export io để sử dụng ở các file khác
app.set("io", io);

// Jobs
const { startOvertimeChecker } = require("./src/jobs/overtimeChecker");

// Lịch dọn dẹp hệ thống
cron.schedule("0 0 * * *", async () => {
  console.log("[CRON] Chạy dọn dẹp hệ thống lúc nửa đêm...");
  try {
    const deletedOtp = await require("./src/models/OtpCode.model").cleanup();
    console.log(`[CRON] Đã dọn dẹp ${deletedOtp} mã OTP hết hạn`);
  } catch (err) {
    console.error("[CRON] Lỗi dọn dẹp hệ thống:", err);
  }
});

// Chạy job kiểm tra quá giờ gửi xe
startOvertimeChecker();

const startOtpCleanupJob = () => {
  const parsedInterval = Number(process.env.OTP_CLEANUP_INTERVAL_MS);
  const intervalMs = Number.isFinite(parsedInterval) && parsedInterval > 0
    ? parsedInterval
    : 60 * 60 * 1000;

  const runCleanup = async () => {
    try {
      const deleted = await OtpCode.cleanup();
      if (deleted > 0) {
        console.log(`[OTP] Đã dọn ${deleted} bản ghi OTP hết hạn >24h`);
      }
    } catch (error) {
      console.error("[OTP] Lỗi cleanup OTP:", error.message);
    }
  };

  runCleanup();
  const timer = setInterval(runCleanup, intervalMs);
  if (typeof timer.unref === "function") {
    timer.unref();
  }
};

const startServer = async () => {
  try {
    // Test kết nối database
    await testConnection();

    // Dọn các unique key trùng do alter chạy nhiều lần.
    await cleanupDuplicateAdminUniqueIndexes();

    // Sync models với database.
    // Mặc định tắt alter để tránh phát sinh index trùng trên MySQL khi khởi động nhiều lần.
    const syncAlter = parseBoolEnv(process.env.DB_SYNC_ALTER, false);
    const syncForce = parseBoolEnv(process.env.DB_SYNC_FORCE, false);
    await sequelize.sync({ alter: syncAlter, force: syncForce });
    console.log(
      `[OK] Database models synced (alter=${syncAlter}, force=${syncForce})`,
    );

    // Tạo bảng admins và tài khoản mặc định nếu chưa có
    await initAdminTable();

    // Bật job cleanup OTP định kỳ
    startOtpCleanupJob();

    // Khởi động server với Socket.IO
    const PORT = process.env.PORT || 5000;
    server.listen(PORT, () => {
      console.log(`[SERVER] Backend running on port ${PORT}`);
      console.log(`[SERVER] API: http://localhost:${PORT}/api`);
    });
  } catch (error) {
    console.error("[ERROR] Lỗi khởi động:", error.message);
    process.exit(1);
  }
};

// Khởi chạy
startServer();

// Export io để module khác có thể emit events
module.exports = { io };

// Trigger restart

// Trigger restart for SMTP
