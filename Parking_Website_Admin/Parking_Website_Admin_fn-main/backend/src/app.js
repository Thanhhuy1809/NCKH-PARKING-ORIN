const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const cookieParser = require("cookie-parser");
const path = require("path");
const fs = require("fs");
require("dotenv").config();

// Tạo thư mục uploads nếu chưa có
const uploadsDir = path.join(__dirname, "..", "uploads");
if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });

const parkingSessionRoutes = require("./routes/parkingSession.routes");
const aiRoutes = require("./routes/ai.routes");
const paymentRoutes = require("./routes/payment.routes");
const webhookRoutes = require("./routes/webhook.routes");
const adminRoutes = require("./routes/admin.routes");
const authRoutes = require("./routes/auth.routes");
const reportRoutes = require("./routes/report.routes");

const app = express();

// ========== MIDDLEWARE ==========

// HTTP security headers (X-Frame-Options, HSTS, CSP, etc.)
app.use(helmet({
  crossOriginResourcePolicy: { policy: "cross-origin" }, // cho phép load ảnh từ /uploads
}));

// CORS — đồng bộ với start.js, hỗ trợ multi-origin
const allowedOrigins = (process.env.ALLOWED_ORIGINS || process.env.FRONTEND_URL || "http://localhost:5173")
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);

app.use(
  cors({
    origin: (origin, callback) => {
      // Cho phép request không có origin (mobile app, Postman, server-to-server)
      if (!origin) return callback(null, true);
      // Cho phép tất cả các cổng localhost (dùng cho Flutter Web)
      if (origin.startsWith("http://localhost:")) return callback(null, true);
      if (allowedOrigins.includes(origin)) return callback(null, true);
      callback(new Error(`Origin ${origin} not allowed by CORS`));
    },
    credentials: true,
  }),
);
app.use(cookieParser());
app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ extended: true, limit: "10mb" }));

// Rate limiting — chống brute-force login
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 phút
  max: 10, // tối đa 10 lần thử login / 15 phút / IP
  message: {
    success: false,
    message: "Quá nhiều lần đăng nhập thất bại. Vui lòng thử lại sau 15 phút.",
  },
  standardHeaders: true,
  legacyHeaders: false,
});

// [DEBUG] Log webhook/external requests - đứng SAU express.json() để đọc req.body
app.use((req, res, next) => {
  const isWebhook = req.path.includes("webhook");
  const isExternal =
    req.headers["cf-connecting-ip"] ||
    req.headers["x-forwarded-for"] ||
    req.headers["x-real-ip"];
  if (isWebhook || isExternal) {
    console.log(`\n🌐 [INCOMING] ${req.method} ${req.path}`);
    console.log(
      `   IP: ${req.headers["x-forwarded-for"] || req.headers["x-real-ip"] || req.ip}`,
    );
    console.log(`   User-Agent: ${req.headers["user-agent"]}`);
    console.log(`   Content-Type: ${req.headers["content-type"]}`);
    if (req.method === "POST" && req.body) {
      console.log(`   Body: ${JSON.stringify(req.body).substring(0, 500)}`);
    }
  }
  next();
});

// Serve ảnh crop từ Jetson
app.use("/uploads", express.static(path.join(__dirname, "..", "uploads")));

// ========== ROUTES ==========

// Health check
app.get("/api/health", (req, res) => {
  res.json({
    success: true,
    status: "OK",
    message: "Backend is running",
    timestamp: new Date(),
  });
});

// Admin routes - /api/admin/*
// Rate limit chỉ áp dụng cho route login
app.use("/api/admin/login", loginLimiter);
app.use("/api/admin", adminRoutes);

// Mobile user auth routes - /api/auth/*
app.use("/api/auth", authRoutes);

// Parking routes - /api/parking/*
app.use("/api/parking", parkingSessionRoutes);

// AI Webhook routes - /api/ai/*
app.use("/api/ai", aiRoutes);

// Payment routes - /api/payment/*
app.use("/api/payment", paymentRoutes);

// Webhook routes - /api/webhook/*
app.use("/api/webhook", webhookRoutes);

// Report routes - /api/report/*
app.use("/api/report", reportRoutes);

// Root route
app.get("/", (req, res) => {
  res.json({
    message: "Smart Parking Admin Backend",
    version: "1.0.0",
    endpoints: {
      health: "/api/health",
      parking: "/api/parking/sessions",
    },
  });
});

// ========== ERROR HANDLING ==========

// 404 handler
app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: "Route not found",
    path: req.path,
  });
});

// Error handler
app.use((err, req, res, next) => {
  console.error(" Error:", err);
  const isProduction = process.env.NODE_ENV === "production";
  res.status(err.status || 500).json({
    success: false,
    message: isProduction ? "Lỗi hệ thống" : (err.message || "Internal server error"),
    error: isProduction ? undefined : err,
  });
});

module.exports = app;
