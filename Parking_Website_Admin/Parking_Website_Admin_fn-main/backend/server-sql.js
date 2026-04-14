const express = require("express");
const cors = require("cors");
const { sequelize, testConnection } = require("./src/config/database");
require("dotenv").config();

const app = express();
app.use(cors());
app.use(express.json());

// Test connection
testConnection();

const CREATE_TABLE_SQL = `
  IF NOT EXISTS (SELECT * FROM sysobjects WHERE name='parking_sessions' AND xtype='U')
  CREATE TABLE parking_sessions (
    id INT IDENTITY(1,1) PRIMARY KEY,
    license_plate NVARCHAR(20) NOT NULL,
    vehicle_type NVARCHAR(20) DEFAULT 'car',
    time_in DATETIME DEFAULT GETDATE(),
    time_out DATETIME NULL,
    status NVARCHAR(20) DEFAULT 'IN_PARKING',
    payment_status NVARCHAR(20) DEFAULT 'pending',
    amount DECIMAL(12,2) DEFAULT 0,
    created_at DATETIME DEFAULT GETDATE()
  )
`;

async function ensureTable() {
  await sequelize.query(CREATE_TABLE_SQL);
}

async function createParkingSession(licensePlate, vehicleType = "car") {
  const plate = String(licensePlate || "")
    .trim()
    .toUpperCase();
  const type = String(vehicleType || "car").trim();

  if (!plate) {
    const err = new Error("license_plate is required");
    err.status = 400;
    throw err;
  }

  const sql = `
    INSERT INTO parking_sessions (license_plate, vehicle_type)
    OUTPUT INSERTED.*
    VALUES (:license_plate, :vehicle_type)
  `;

  const [results] = await sequelize.query(sql, {
    replacements: {
      license_plate: plate,
      vehicle_type: type,
    },
  });

  return results[0];
}

function normalizePlate(input) {
  return String(input || "")
    .trim()
    .toUpperCase();
}

function ratePerHour(vehicleType) {
  const type = String(vehicleType || "car").toLowerCase();
  if (type === "motorbike" || type === "bike") {
    return Number(process.env.RATE_MOTORBIKE_PER_HOUR) || 3000;
  }
  if (type === "truck") {
    return Number(process.env.RATE_TRUCK_PER_HOUR) || 10000;
  }
  return Number(process.env.RATE_CAR_PER_HOUR) || 5000;
}

function calculateAmount(timeIn, timeOut, vehicleType) {
  const inTime = new Date(timeIn);
  const outTime = new Date(timeOut);
  const diffMs = Math.max(1, outTime - inTime);
  const parkedMinutes = Math.max(1, Math.ceil(diffMs / 60000));
  const billedHours = Math.max(1, Math.ceil(parkedMinutes / 60));
  const amount = billedHours * ratePerHour(vehicleType);

  return {
    parkedMinutes,
    billedHours,
    amount,
  };
}

async function closeParkingSession(licensePlate, timeOut = new Date()) {
  const plate = normalizePlate(licensePlate);
  if (!plate) {
    const err = new Error("license_plate is required");
    err.status = 400;
    throw err;
  }

  const findSql = `
    SELECT TOP 1 *
    FROM parking_sessions
    WHERE license_plate = :license_plate
      AND time_out IS NULL
    ORDER BY time_in DESC
  `;

  const [openRows] = await sequelize.query(findSql, {
    replacements: { license_plate: plate },
  });

  if (!openRows || openRows.length === 0) {
    const err = new Error("Không tìm thấy phiên xe đang ở trong bãi");
    err.status = 404;
    throw err;
  }

  const openSession = openRows[0];
  const outAt = Number.isNaN(new Date(timeOut).getTime())
    ? new Date()
    : new Date(timeOut);
  const fee = calculateAmount(
    openSession.time_in,
    outAt,
    openSession.vehicle_type,
  );

  const updateSql = `
    UPDATE parking_sessions
    SET time_out = :time_out,
        status = 'COMPLETED',
        payment_status = 'pending',
        amount = :amount
    OUTPUT INSERTED.*
    WHERE id = :id
  `;

  const [updatedRows] = await sequelize.query(updateSql, {
    replacements: {
      time_out: outAt,
      amount: fee.amount,
      id: openSession.id,
    },
  });

  const updated = updatedRows[0];
  return {
    session: updated,
    parkedMinutes: fee.parkedMinutes,
    billedHours: fee.billedHours,
  };
}

// ========== API ĐƠN GIẢN ==========

// 1. Tạo bảng nếu chưa có
app.get("/setup", async (req, res) => {
  try {
    await ensureTable();

    res.json({
      success: true,
      message: "Database đã sẵn sàng",
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

// 2. Xe vào bãi
app.post("/api/parking", async (req, res) => {
  try {
    const row = await createParkingSession(
      req.body.license_plate,
      req.body.vehicle_type,
    );

    console.log("Xe vào:", row.license_plate);

    res.status(201).json({
      success: true,
      message: "Xe vào thành công",
      data: row,
    });
  } catch (error) {
    res.status(error.status || 500).json({
      success: false,
      message: error.message,
    });
  }
});

// Endpoint tuong thich voi DeepStream sender
app.post("/api/ai/vehicle-entry", async (req, res) => {
  try {
    const plate =
      req.body.license_plate || req.body.plate || req.body.plate_text;
    const type = req.body.vehicle_type || "car";
    const row = await createParkingSession(plate, type);

    res.status(201).json({
      success: true,
      message: "Vehicle entry saved",
      data: row,
    });
  } catch (error) {
    res.status(error.status || 500).json({
      success: false,
      message: error.message,
    });
  }
});

// Endpoint tương thích DeepStream sender (camera xe ra)
app.post("/api/ai/vehicle-exit", async (req, res) => {
  try {
    const plate =
      req.body.license_plate || req.body.plate || req.body.plate_text;
    const eventTime = req.body.timestamp || new Date();

    const result = await closeParkingSession(plate, eventTime);

    res.status(200).json({
      success: true,
      message: "Vehicle exit saved",
      data: result.session,
      summary: {
        parked_minutes: result.parkedMinutes,
        billed_hours: result.billedHours,
        amount: result.session.amount,
      },
    });
  } catch (error) {
    res.status(error.status || 500).json({
      success: false,
      message: error.message,
    });
  }
});

// 3. Xem tất cả xe
app.get("/api/parking", async (req, res) => {
  try {
    const sql = "SELECT * FROM parking_sessions ORDER BY time_in DESC";
    const [results] = await sequelize.query(sql);

    res.json({
      success: true,
      count: results.length,
      data: results,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error.message,
    });
  }
});

// 4. Trang chủ
app.get("/", (req, res) => {
  res.json({
    message: "Parking System - SQL Server",
    version: "1.1.0",
    database: "Microsoft SQL Server",
    endpoints: {
      "GET /": "Thông tin API",
      "GET /setup": "Tạo bảng database",
      "POST /api/parking": "Xe vào bãi (legacy)",
      "POST /api/ai/vehicle-entry": "Xe vào bãi (DeepStream)",
      "POST /api/ai/vehicle-exit": "Xe ra bãi + tính tiền (DeepStream)",
      "GET /api/parking": "Danh sách xe",
      "GET /health": "Health check",
    },
  });
});

app.get("/health", (req, res) => {
  res.json({ ok: true });
});

app.get("/api/ai/health", (req, res) => {
  res.json({ success: true, status: "ok" });
});

// Khởi động server
const PORT = Number(process.env.PORT) || 5000;
const LAN_IP = process.env.LAN_IP || "192.168.1.31";
app.listen(PORT, "0.0.0.0", async () => {
  try {
    await ensureTable();
  } catch (e) {
    console.error("Create table warning:", e.message);
  }

  console.log("=".repeat(50));
  console.log("PARKING SYSTEM - SQL SERVER");
  console.log("=".repeat(50));
  console.log(`Server: http://0.0.0.0:${PORT}`);
  console.log("DeepStream URL:");
  console.log(`  http://${LAN_IP}:${PORT}/api/ai/vehicle-entry`);
  console.log("=".repeat(50));
});
