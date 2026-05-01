const express = require("express");
const router = express.Router();
const sepayService = require("../services/sepayService");

/**
 * Webhook Routes - Nhận callback từ SePay
 * Docs: https://docs.sepay.vn/tich-hop-webhooks.html
 *
 * SePay gửi POST JSON khi có giao dịch:
 * {
 *   id, gateway, transactionDate, accountNumber, code,
 *   content, transferType, transferAmount, accumulated,
 *   subAccount, referenceCode, description
 * }
 */

// ─── Middleware verify API Key của SePay (nếu có cấu hình) ───────────────────
const verifySePayApiKey = (req, res, next) => {
  const webhookSecret = process.env.SEPAY_WEBHOOK_SECRET;
  if (!webhookSecret) {
    // Chưa cấu hình secret → bỏ qua xác thực (chế độ phát triển)
    return next();
  }

  // SePay gửi header: "Authorization: Apikey <SECRET>"
  const authHeader = req.headers["authorization"] || "";
  const sentKey = authHeader.replace(/^Apikey\s+/i, "").trim();

  if (sentKey !== webhookSecret) {
    console.warn("[WARN][Webhook] Invalid API Key, rejected");
    return res.status(401).json({ success: false, message: "Unauthorized" });
  }
  next();
};

/**
 * GET /api/webhook/sepay
 * SePay verify URL hoạt động không trước khi lưu
 */
router.get("/sepay", (req, res) => {
  return res.json({ success: true, message: "SePay Webhook endpoint ready" });
});

/**
 * POST /api/webhook/sepay
 * SePay bắn vào đây mỗi khi có giao dịch chuyển khoản
 */
router.post("/sepay", verifySePayApiKey, async (req, res) => {
  try {
    const webhookData = req.body;

    // ── Validate dữ liệu đầu vào ──────────────────────────────────────────
    if (!webhookData || !webhookData.id) {
      console.warn("[WARN][Webhook] Empty or invalid body received");
      return res.status(400).json({ success: false, message: "Invalid data" });
    }

    // Chỉ xử lý giao dịch tiền VÀO (transferType = "in")
    if (webhookData.transferType && webhookData.transferType !== "in") {
      console.log(
        `ℹ️ [Webhook] Skip transfer type: ${webhookData.transferType}`,
      );
      return res.json({ success: true, message: "Skipped (not transfer in)" });
    }

    console.log(
      `🔔 [Webhook] SePay callback: txId=${webhookData.id} | amount=${webhookData.transferAmount} | content="${webhookData.content}"`,
    );

    // ── Xử lý webhook ────────────────────────────────────────────────────
    const result = await sepayService.handleWebhook(webhookData);

    console.log(
      `📋 [Webhook] Result: success=${result.success} | msg=${result.message}`,
    );

    if (result.success && !result.duplicate) {
      const io = req.app.get("io");
      if (io) {
        // Reservation payment → show booking on web only after paid
        if (result.paymentType === "reservation") {
          const r = result.reservation;
          const payload = {
            reservation_id: result.payment.reservation_id,
            booking_code: r?.booking_code,
            license_plate: r?.license_plate,
            zone: r?.zone,
            spot_number: r?.spot_number,
            payment_code: result.payment.payment_code,
            amount: result.payment.amount,
            transaction_id: result.payment.transaction_id,
            paid_at: result.payment.paid_at,
            gateway: webhookData.gateway,
            reference_code: webhookData.referenceCode,
          };
          io.emit("reservation:paid", payload);
          console.log(
            `📡 [Webhook] Emitted reservation:paid → reservation #${payload.reservation_id}`,
          );
        } else {
          // Session payment → Frontend tự động cập nhật modal thành "ĐÃ THANH TOÁN"
          const payload = {
            payment_code: result.payment.payment_code,
            amount: result.payment.amount,
            session_id: result.payment.session_id,
            transaction_id: result.payment.transaction_id,
            paid_at: result.payment.paid_at,
            gateway: webhookData.gateway,
            reference_code: webhookData.referenceCode,
          };
          io.emit("payment:success", payload);
          console.log(
            `📡 [Webhook] Emitted payment:success → session #${result.payment.session_id}`,
          );
        }
      }
    }

    // SePay yêu cầu trả về { success: true } với HTTP 200/201
    return res.status(200).json({ success: true, message: "OK" });
  } catch (error) {
    console.error("[ERROR][Webhook] Unhandled error:", error);
    // Vẫn trả 200 để SePay không retry liên tục với lỗi nghiêm trọng
    return res.status(200).json({ success: false, message: process.env.NODE_ENV === "production" ? "Internal error" : error.message });
  }
});

module.exports = router;
