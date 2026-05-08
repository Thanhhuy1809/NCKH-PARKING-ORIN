#!/usr/bin/env node

const path = require("path");
require("dotenv").config({
  path: path.join(__dirname, ".env"),
});
const app = require("./src/app");
const { testConnection } = require("./src/config/database");

const PORT = process.env.PORT || 5000;

// Test database connection first
testConnection();

// Start server
const server = app.listen(PORT, () => {
  console.log("\n" + "=".repeat(60));
  console.log("  PARKING ADMIN BACKEND SERVER");
  console.log("=".repeat(60));
  console.log(` Server: http://localhost:${PORT}`);
  console.log(` API: http://localhost:${PORT}/api`);
  console.log(` Health: http://localhost:${PORT}/api/health`);
  console.log("");
  console.log(" Endpoints:");
  console.log(`   POST   /api/admin/login           - Đăng nhập`);
  console.log(`   GET    /api/admin/profile        - Lấy thông tin profile`);
  console.log(`   POST   /api/admin/change-password - Đổi mật khẩu`);
  console.log(`   GET    /api/parking/sessions     - Danh sách xe`);
  console.log(`   POST   /api/ai/vehicle-entry     - Webhook từ camera`);
  console.log("");
  console.log(" Test Admin Accounts:");
  console.log(
    "   1. Username: admin (mật khẩu mặc định — yêu cầu đổi khi đăng nhập)",
  );
  console.log("   2. Username: manager");
  console.log("=".repeat(60) + "\n");
});

// Handle graceful shutdown
process.on("SIGTERM", () => {
  console.log(" SIGTERM received, shutting down gracefully...");
  server.close(() => {
    console.log(" Server closed");
    process.exit(0);
  });
});

process.on("SIGINT", () => {
  console.log(" SIGINT received, shutting down gracefully...");
  server.close(() => {
    console.log(" Server closed");
    process.exit(0);
  });
});

// Handle uncaught exceptions
process.on("uncaughtException", (error) => {
  console.error(" Uncaught Exception:", error);
  process.exit(1);
});

process.on("unhandledRejection", (reason, promise) => {
  console.error(" Unhandled Rejection at:", promise, "reason:", reason);
  process.exit(1);
});
