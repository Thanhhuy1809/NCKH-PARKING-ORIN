require("dotenv").config();
const http = require("http");
const { Server } = require("socket.io");
const { sequelize, testConnection, pool } = require("./src/config/database");
const app = require("./src/app");
const bcrypt = require("bcrypt");

// Import models để đăng ký
const ParkingSession = require("./src/models/ParkingSession.model");
const Payment = require("./src/models/Payment");
const ParkingReservation = require("./src/models/ParkingReservation.model");
require("./src/models/ParkingCapacity.model");
const ReservationPayment = require("./src/models/ReservationPayment.model");
const User = require("./src/models/User.model");
const UserVehicle = require("./src/models/UserVehicle.model");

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

// Khai báo associations giữa Payment và ParkingSession
Payment.belongsTo(ParkingSession, { foreignKey: "session_id", as: "session" });
ParkingSession.hasMany(Payment, { foreignKey: "session_id", as: "payments" });

// Khai báo associations giữa ReservationPayment và ParkingReservation
ReservationPayment.belongsTo(ParkingReservation, {
  foreignKey: "reservation_id",
  as: "reservation",
});
ParkingReservation.hasMany(ReservationPayment, {
  foreignKey: "reservation_id",
  as: "payments",
});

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
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX idx_username (username)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    const [rows] = await pool.execute(
      "SELECT id FROM admins WHERE username = ?",
      ["admin"],
    );
    if (rows.length === 0) {
      const hashedPassword = await bcrypt.hash("admin123", 10);
      await pool.execute(
        "INSERT INTO admins (username, password, full_name, email) VALUES (?, ?, ?, ?)",
        ["admin", hashedPassword, "Administrator", "admin@parking.com"],
      );
      console.log("[OK] Tạo tài khoản admin mặc định: admin / admin123");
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
const io = new Server(server, {
  cors: {
    origin: process.env.FRONTEND_URL || "http://localhost:3000",
    methods: ["GET", "POST"],
    credentials: true,
  },
  transports: ["websocket", "polling"],
});

// Xử lý kết nối Socket.IO
io.on("connection", (socket) => {
  // Xử lý authentication
  const token = socket.handshake.auth.token;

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
