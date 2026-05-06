const express = require("express");
const rateLimit = require("express-rate-limit");
const router = express.Router();

const AuthController = require("../controllers/authController");
const OtpController = require("../controllers/otpController");
const { authenticate } = require("../middlewares/auth");

// Rate-limit cho OTP endpoints — chống spam email (IP level)
const otpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 phút
  max: 10, // tối đa 10 request / 15 phút / IP
  message: {
    success: false,
    message: "Quá nhiều yêu cầu OTP. Vui lòng thử lại sau 15 phút.",
  },
  standardHeaders: true,
  legacyHeaders: false,
});

// OTP (public — gọi trước register)
router.post("/send-otp", otpLimiter, OtpController.sendOtp);
router.post("/verify-otp", otpLimiter, OtpController.verifyOtp);

// Public
router.post("/register", AuthController.register);
router.post("/login", AuthController.login);

// Profile
router.get("/profile", authenticate, AuthController.getProfile);
router.put("/profile", authenticate, AuthController.updateProfile);
router.post("/change-password", authenticate, AuthController.changePassword);

// Vehicles
router.get("/vehicles", authenticate, AuthController.listVehicles);
router.post("/vehicles", authenticate, AuthController.addVehicle);
router.delete("/vehicles/:id", authenticate, AuthController.deleteVehicle);
router.post(
  "/vehicles/:id/default",
  authenticate,
  AuthController.setDefaultVehicle,
);

// App conveniences
router.get("/reservations", authenticate, AuthController.listMyReservations);
router.get("/sessions", authenticate, AuthController.listMySessions);
router.get("/stats", authenticate, AuthController.getMyStats);

// Wallet (ví điện tử)
const WalletController = require("../controllers/walletController");
router.get("/wallet", authenticate, WalletController.getWallet);
router.post("/wallet/auto-pay", authenticate, WalletController.toggleAutoPay);
router.post("/wallet/topup", authenticate, WalletController.topup);
router.post("/wallet/topup/verify", authenticate, WalletController.verifyTopup);
router.get("/wallet/history", authenticate, WalletController.getHistory);
router.post("/wallet/pay-debts", authenticate, WalletController.payAllDebts);

module.exports = router;
