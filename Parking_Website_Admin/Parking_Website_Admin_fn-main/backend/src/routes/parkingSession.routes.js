const express = require("express");
const router = express.Router();
const parkingController = require("../controllers/parkingSession.controller");
const ReservationController = require("../controllers/reservation.controller");
const ReservationPaymentController = require("../controllers/reservationPayment.controller");
const { authenticate, authenticateAdmin } = require("../middlewares/auth");

// ========== ROUTES ==========

// GET /api/parking/sessions - Lấy tất cả sessions
router.get("/sessions", parkingController.getAllSessions);

// GET /api/parking/sessions/active - Lấy xe đang gửi
router.get("/sessions/active", parkingController.getActiveSessions);

// GET /api/parking/sessions/stats - Thống kê
router.get("/sessions/stats", parkingController.getStats);

// GET /api/parking/sessions/:id - Lấy chi tiết 1 session
router.get("/sessions/:id", parkingController.getSessionById);

// POST /api/parking/sessions - Tạo session mới (xe vào)
router.post("/sessions", parkingController.createSession);

// PUT /api/parking/sessions/:id - Cập nhật session
router.put("/sessions/:id", parkingController.updateSession);

// DELETE /api/parking/sessions/:id - Xóa session
router.delete("/sessions/:id", parkingController.deleteSession);

// POST /api/parking/sessions/:id/checkout - Xe ra + tính phí
router.post("/sessions/:id/checkout", parkingController.checkoutSession);

// POST /api/parking/sessions/:id/pay - Thanh toán
router.post("/sessions/:id/pay", parkingController.processPayment);

// ========== RESERVATIONS (Đặt chỗ từ mobile app) ==========

// POST /api/parking/reservations - App đặt chỗ
router.post(
  "/reservations",
  authenticate,
  ReservationController.createReservation,
);

// GET /api/parking/reservations - Web xem danh sách đặt chỗ
router.get(
  "/reservations",
  authenticateAdmin,
  ReservationController.listReservations,
);

// GET /api/parking/reservations/slots/overview - Web xem sức chứa bãi
router.get(
  "/reservations/slots/overview",
  authenticateAdmin,
  ReservationController.getSlotOverview,
);

// GET /api/parking/reservations/slots/overview/app - App xem sức chứa bãi
router.get(
  "/reservations/slots/overview/app",
  authenticate,
  ReservationController.getSlotOverview,
);

// PUT /api/parking/reservations/slots/capacity - Web cập nhật tổng slot
router.put(
  "/reservations/slots/capacity",
  authenticateAdmin,
  ReservationController.updateSlotCapacity,
);

// POST /api/parking/reservations/:id/payment - App tạo QR thanh toán đặt chỗ
router.post(
  "/reservations/:id/payment",
  authenticate,
  ReservationPaymentController.createPayment,
);

// GET /api/parking/reservations/payment/status/:payment_code - App check status
router.get(
  "/reservations/payment/status/:payment_code",
  authenticate,
  ReservationPaymentController.checkStatus,
);

// POST /api/parking/reservations/payment/verify - Polling verify
router.post(
  "/reservations/payment/verify",
  authenticate,
  ReservationPaymentController.verifyPayment,
);

module.exports = router;
