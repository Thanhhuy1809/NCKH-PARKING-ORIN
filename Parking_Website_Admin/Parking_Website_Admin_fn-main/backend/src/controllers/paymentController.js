const sepayService = require("../services/sepayService");
const Payment = require("../models/Payment");
const ParkingSession = require("../models/ParkingSession.model");
const sepayConfig = require("../config/sepay");
const { calculateFeeByMinutes } = require("../utils/feeCalculator");

function emitPaymentAndSessionUpdate(req, session, payload = {}) {
  const io = req.app.get("io");
  if (!io || !session) return;

  io.emit("payment:success", {
    session_id: session.id,
    amount: session.amount,
    ...payload,
  });

  io.emit("session:updated", {
    type: "PAYMENT_SUCCESS",
    session: session.toJSON ? session.toJSON() : session,
    ...payload,
  });
}

/**
 * Payment Controller - Xử lý thanh toán
 */
class PaymentController {
  /**
   * [1] Tạo thanh toán mới (generate QR code)
   * POST /api/payment/create
   */
  async createPayment(req, res) {
    try {
      const { session_id } = req.body;

      if (!session_id) {
        return res.status(400).json({
          success: false,
          message: "Thiếu session_id",
        });
      }

      // Tìm parking session
      const session = await ParkingSession.findByPk(session_id);
      if (!session) {
        return res.status(404).json({
          success: false,
          message: "Không tìm thấy phiên gửi xe",
        });
      }

      // Kiểm tra đã thanh toán chưa
      if (session.status === "PAID") {
        return res.status(400).json({
          success: false,
          message: "Phiên này đã thanh toán",
        });
      }

      // Tìm payment hiện tại (pending hoặc expired) cho session này
      let payment = await Payment.findOne({
        where: {
          session_id: session_id,
        },
        order: [["created_at", "DESC"]],
      });

      // Tính số tiền cần thanh toán từ session
      let sessionAmount = parseFloat(session.amount) || 0;
      const now = new Date();

      // Nếu session chưa có amount, tính phí
      if (!sessionAmount || sessionAmount <= 0) {
        const timeIn = new Date(session.time_in);
        const timeOut = session.time_out ? new Date(session.time_out) : now;
        const minutes = Math.floor((timeOut - timeIn) / (1000 * 60));
        sessionAmount = calculateFeeByMinutes(minutes, session.vehicle_type);
        await session.update({ amount: sessionAmount });
        console.log(
          `[Payment] Calculated fee: ${minutes}min -> ${sessionAmount} VND for ${session.vehicle_type}`,
        );
      }

      // Nếu đã có payment
      if (payment) {
        // Đã thanh toán rồi → trả về luôn
        if (payment.status === "paid") {
          return res.json({
            success: true,
            message: "Đã thanh toán",
            data: {
              payment_id: payment.id,
              payment_code: payment.payment_code,
              amount: payment.amount,
              status: "paid",
            },
          });
        }

        // Payment còn hạn & đúng amount → reuse
        const isExpired =
          payment.expired_at && now > new Date(payment.expired_at);
        const isWrongAmount =
          Math.abs(parseFloat(payment.amount) - sessionAmount) > 1;

        if (!isExpired && !isWrongAmount && payment.status === "pending") {
          // Payment vẫn valid, trả về luôn
          return res.status(201).json({
            success: true,
            message: "Tạo thanh toán thành công",
            data: {
              payment_id: payment.id,
              payment_code: payment.payment_code,
              amount: payment.amount,
              qr_code_url: payment.qr_code_url,
              account_number: payment.account_number,
              bank_code: payment.bank_code,
              account_name: sepayConfig.accountName,
              expired_at: payment.expired_at,
              status: payment.status,
            },
          });
        }

        // Payment hết hạn hoặc sai amount → cập nhật lại (reuse record, tránh unique constraint)
        console.log(
          `[Payment] Refreshing payment #${payment.id} (expired=${isExpired}, wrongAmount=${isWrongAmount}: ${payment.amount} -> ${sessionAmount})`,
        );

        const qrResult = await sepayService.createPaymentQR(
          session_id,
          sessionAmount,
          `Phi gửi xe ${session.license_plate}`,
        );

        if (!qrResult.success) {
          return res.status(500).json(qrResult);
        }

        const expiredAt = new Date(Date.now() + sepayConfig.timeout);
        await payment.update({
          amount: sessionAmount,
          status: "pending",
          qr_code_url: qrResult.qrCodeUrl,
          expired_at: expiredAt,
          transaction_id: null,
          paid_at: null,
          metadata: null,
        });

        return res.status(201).json({
          success: true,
          message: "Tạo thanh toán thành công",
          data: {
            payment_id: payment.id,
            payment_code: payment.payment_code,
            amount: payment.amount,
            qr_code_url: payment.qr_code_url,
            account_number: payment.account_number,
            bank_code: payment.bank_code,
            account_name: sepayConfig.accountName,
            expired_at: payment.expired_at,
            status: payment.status,
          },
        });
      }

      // Chưa có payment nào → tạo mới hoàn toàn
      {
        const paymentCode = sepayConfig.generatePaymentCode(session_id);
        const amount = sessionAmount;

        // Tạo QR code
        const qrResult = await sepayService.createPaymentQR(
          session_id,
          amount,
          `Phi gửi xe ${session.license_plate}`,
        );

        if (!qrResult.success) {
          return res.status(500).json(qrResult);
        }

        // Lưu vào database
        const expiredAt = new Date(Date.now() + sepayConfig.timeout);

        payment = await Payment.create({
          session_id: session_id,
          payment_code: paymentCode,
          amount: amount,
          status: "pending",
          payment_method: "sepay",
          bank_code: sepayConfig.bankCode,
          account_number: sepayConfig.accountNumber,
          qr_code_url: qrResult.qrCodeUrl,
          expired_at: expiredAt,
        });
      }

      return res.status(201).json({
        success: true,
        message: "Tạo thanh toán thành công",
        data: {
          payment_id: payment.id,
          payment_code: payment.payment_code,
          amount: payment.amount,
          qr_code_url: payment.qr_code_url,
          account_number: payment.account_number,
          bank_code: payment.bank_code,
          account_name: sepayConfig.accountName,
          expired_at: payment.expired_at,
          status: payment.status,
        },
      });
    } catch (error) {
      console.error("[ERROR][Payment] Create Error:", error);
      return res.status(500).json({
        success: false,
        message: "Lỗi tạo thanh toán",
        error: process.env.NODE_ENV === "production" ? undefined : error.message,
      });
    }
  }

  /**
   * [2] Kiểm tra trạng thái thanh toán
   * GET /api/payment/status/:payment_code
   */
  async checkStatus(req, res) {
    try {
      const { payment_code } = req.params;

      const result = await sepayService.checkPaymentStatus(payment_code);

      if (!result.success) {
        return res.status(404).json(result);
      }

      return res.json({
        success: true,
        status: result.status,
        payment: result.payment,
      });
    } catch (error) {
      console.error("[ERROR][Payment] Check Status Error:", error);
      return res.status(500).json({
        success: false,
        message: "Lỗi kiểm tra trạng thái",
        error: process.env.NODE_ENV === "production" ? undefined : error.message,
      });
    }
  }

  /**
   * [3] Polling xác minh giao dịch (CGV-style)
   * Frontend gọi mỗi 5 giây: lấy 20 GD gần nhất từ SePay → so khớp
   * POST /api/payment/verify
   */
  async verifyPayment(req, res) {
    try {
      const { payment_code } = req.body;

      if (!payment_code) {
        return res.status(400).json({
          success: false,
          message: "Thiếu payment_code",
        });
      }

      // Tìm payment trong DB
      const payment = await Payment.findOne({
        where: { payment_code: payment_code },
      });

      if (!payment) {
        return res.status(404).json({
          success: false,
          message: "Không tìm thấy thanh toán",
        });
      }

      // Đã paid rồi → trả về luôn (nhanh, không gọi SePay API)
      if (payment.status === "paid") {
        return res.json({
          success: true,
          status: "paid",
          message: "Đã thanh toán",
          data: {
            session_id: payment.session_id,
            payment_code: payment.payment_code,
            amount: payment.amount,
            paid_at: payment.paid_at,
            transaction_id: payment.transaction_id,
          },
        });
      }

      // Chờ webhook nếu API key chưa cấu hình
      if (!sepayConfig.apiKey) {
        return res.json({
          success: true,
          status: "pending",
          message: "Chờ webhook",
        });
      }

      // Gọi SePay API lấy 20 giao dịch gần nhất và so khớp
      const checkResult = await sepayService.checkTransaction(
        payment.payment_code,
        payment.amount,
      );

      if (!checkResult.found) {
        return res.json({
          success: true,
          status: "pending",
          message: checkResult.message || "Chưa thanh toán",
        });
      }

      // Tìm thấy giao dịch gian khớp ─────────────────────────────────────

      // Deduplication: kiểm tra transaction_id này đã xử lý chưa
      const txId = String(checkResult.transaction.id);
      const dupCheck = await Payment.findOne({
        where: { transaction_id: txId, status: "paid" },
      });
      if (dupCheck) {
        // Giao dịch này map sang payment khác → vẫn coi là paid của payment hiện tại
        await payment.update({
          status: "paid",
          paid_at: new Date(),
          transaction_id: txId,
        });
      } else {
        // Cập nhật payment
        await payment.update({
          status: "paid",
          transaction_id: txId,
          paid_at: new Date(),
          metadata: checkResult.transaction,
        });
      }

      // Cập nhật parking session
      const session = await ParkingSession.findByPk(payment.session_id);
      if (session) {
        const sessionUpdate = { status: "PAID", payment_status: "paid" };
        if (!session.time_out) {
          sessionUpdate.time_out = new Date();
        }
        await session.update(sessionUpdate);
      }

      // Emit Socket.IO → frontend tự chuyển modal sang PAID
      emitPaymentAndSessionUpdate(req, session, {
        payment_code: payment.payment_code,
        paid_at: payment.paid_at,
        transaction_id: txId,
        gateway: checkResult.transaction.bankCode,
      });

      return res.json({
        success: true,
        status: "paid",
        message: "Thanh toán thành công",
        data: {
          session_id: payment.session_id,
          payment_code: payment.payment_code,
          amount: payment.amount,
          paid_at: payment.paid_at,
          transaction_id: txId,
          gateway: checkResult.transaction.bankCode,
        },
      });
    } catch (error) {
      console.error("[ERROR][Payment] Verify Error:", error);
      return res.status(500).json({
        success: false,
        message: "Lỗi xác minh thanh toán",
        error: process.env.NODE_ENV === "production" ? undefined : error.message,
      });
    }
  }

  /**
   * [4a] Xác nhận thanh toán thủ công (tiền mặt / admin xác nhận)
   * POST /api/payment/confirm
   */
  async confirmPayment(req, res) {
    try {
      const { session_id } = req.body;

      if (!session_id) {
        return res
          .status(400)
          .json({ success: false, message: "Thiếu session_id" });
      }

      const session = await ParkingSession.findByPk(session_id);
      if (!session) {
        return res
          .status(404)
          .json({ success: false, message: "Không tìm thấy phiên gửi xe" });
      }

      const confirmUpdate = { status: "PAID", payment_status: "paid" };
      if (!session.time_out) {
        confirmUpdate.time_out = new Date();
      }
      await session.update(confirmUpdate);

      // Hủy payment pending nếu có
      await Payment.update(
        { status: "paid", paid_at: new Date() },
        { where: { session_id, status: "pending" } },
      );

      emitPaymentAndSessionUpdate(req, session, {
        type: "manual",
      });

      return res.json({
        success: true,
        message: "Xác nhận thanh toán thành công",
        data: session,
      });
    } catch (error) {
      console.error("[ERROR][Payment] Confirm Error:", error);
      return res.status(500).json({
        success: false,
        message: "Lỗi xác nhận thanh toán",
        error: process.env.NODE_ENV === "production" ? undefined : error.message,
      });
    }
  }

  /**
   * [4b] Thu nợ (đánh dấu session DEBT/UNPAID thành PAID)
   * POST /api/payment/collect-debt
   */
  async collectDebt(req, res) {
    try {
      const { session_id } = req.body;

      if (!session_id) {
        return res.status(400).json({
          success: false,
          message: "Thiếu session_id",
        });
      }

      const session = await ParkingSession.findByPk(session_id);
      if (!session) {
        return res.status(404).json({
          success: false,
          message: "Không tìm thấy phiên gửi xe",
        });
      }

      if (!["DEBT", "UNPAID", "WAIT_PAYMENT"].includes(session.status)) {
        return res.status(400).json({
          success: false,
          message: `Trạng thái xe (${session.status}) không hợp lệ để thu nợ`,
        });
      }

      const debtUpdate = { status: "PAID", payment_status: "paid" };
      if (!session.time_out) {
        debtUpdate.time_out = new Date();
      }
      await session.update(debtUpdate);

      // Emit WebSocket event
      emitPaymentAndSessionUpdate(req, session, {
        type: "collect_debt",
      });

      return res.json({
        success: true,
        message: "Thu nợ thành công",
        data: session,
      });
    } catch (error) {
      console.error("[ERROR][Payment] Collect Debt Error:", error);
      return res.status(500).json({
        success: false,
        message: "Lỗi thu nợ",
        error: process.env.NODE_ENV === "production" ? undefined : error.message,
      });
    }
  }

  /**
   * [4c] Đánh dấu chưa thanh toán (nợ)
   * POST /api/payment/mark-unpaid
   */
  async markAsUnpaid(req, res) {
    try {
      const { session_id } = req.body;

      if (!session_id) {
        return res.status(400).json({
          success: false,
          message: "Thiếu session_id",
        });
      }

      const session = await ParkingSession.findByPk(session_id);
      if (!session) {
        return res.status(404).json({
          success: false,
          message: "Không tìm thấy phiên gửi xe",
        });
      }

      // Tính phí nếu chưa có amount hoặc chưa có time_out
      const updateData = {
        status: "DEBT",
        payment_status: "unpaid",
      };

      if (!session.time_out) {
        updateData.time_out = new Date();
      }

      if (!parseFloat(session.amount)) {
        const timeOut = updateData.time_out || new Date(session.time_out);
        const timeIn = new Date(session.time_in);
        const minutes = Math.floor((timeOut - timeIn) / (1000 * 60));
        updateData.amount = calculateFeeByMinutes(minutes, session.vehicle_type);
      }

      await session.update(updateData);

      return res.json({
        success: true,
        message: "Đã đánh dấu xe nợ",
        data: session,
      });
    } catch (error) {
      console.error("[ERROR][Payment] Mark Unpaid Error:", error);
      return res.status(500).json({
        success: false,
        message: "Lỗi đánh dấu xe nợ",
        error: process.env.NODE_ENV === "production" ? undefined : error.message,
      });
    }
  }

  /**
   * [4] Lấy danh sách thanh toán
   * GET /api/payment/list
   */
  async getPayments(req, res) {
    try {
      const { status, limit = 50 } = req.query;

      const where = {};
      if (status) {
        where.status = status;
      }

      const payments = await Payment.findAll({
        where,
        limit: parseInt(limit),
        order: [["created_at", "DESC"]],
        include: [
          {
            model: ParkingSession,
            as: "session",
            attributes: [
              "id",
              "license_plate",
              "vehicle_type",
              "time_in",
              "time_out",
            ],
          },
        ],
      });

      return res.json({
        success: true,
        count: payments.length,
        data: payments,
      });
    } catch (error) {
      console.error("[ERROR][Payment] List Error:", error);
      return res.status(500).json({
        success: false,
        message: "Lỗi lấy danh sách thanh toán",
        error: process.env.NODE_ENV === "production" ? undefined : error.message,
      });
    }
  }

  /**
   * [8] Tải biên lai PDF
   * GET /api/payment/:id/receipt
   */
  async downloadReceipt(req, res) {
    try {
      const { id } = req.params;
      const { Op } = require("sequelize");
      const PDFDocument = require("pdfkit");

      const payment = await Payment.findOne({
        where: {
          [Op.or]: [{ id: id }, { session_id: id }],
        },
        include: [
          {
            model: ParkingSession,
            as: "session",
          },
        ],
        order: [["created_at", "DESC"]],
      });

      if (!payment || !payment.session) {
        return res.status(404).json({
          success: false,
          message: "Không tìm thấy giao dịch hoặc phiên gửi xe",
        });
      }

      const session = payment.session;

      // Set headers cho PDF download
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename=receipt_${payment.payment_code || session.id}.pdf`
      );

      // Tạo file PDF
      const doc = new PDFDocument({ margin: 50, size: "A5" });
      doc.pipe(res);

      // Vẽ hóa đơn đơn giản
      doc.fontSize(20).text("BIEN LAI THANH TOAN", { align: "center" });
      doc.moveDown(0.5);
      doc.fontSize(12).text("Smart Parking System", { align: "center", color: "gray" });
      doc.moveDown(2);

      doc.fillColor("black").fontSize(12);
      
      // Các dòng thông tin
      const drawRow = (label, value) => {
        doc.text(`${label}: `, { continued: true }).font("Helvetica-Bold").text(value);
        doc.font("Helvetica").moveDown(0.5);
      };

      drawRow("Ma giao dich", payment.payment_code || payment.transaction_id || payment.id);
      drawRow("Bien so xe", session.license_plate);
      drawRow("Loai xe", session.vehicle_type);
      drawRow("Thoi gian vao", new Date(session.time_in).toLocaleString("vi-VN"));
      if (session.time_out) {
        drawRow("Thoi gian ra", new Date(session.time_out).toLocaleString("vi-VN"));
      }
      
      const statusText = payment.status === "paid" ? "Da thanh toan" : "Chua thanh toan";
      drawRow("Trang thai", statusText);
      if (payment.paid_at) {
        drawRow("Ngay thanh toan", new Date(payment.paid_at).toLocaleString("vi-VN"));
      }

      doc.moveDown();
      doc.fontSize(16).text(`So tien: ${payment.amount} VND`, { align: "right" });
      
      doc.moveDown(3);
      doc.fontSize(10).fillColor("gray").text("Cam on quy khach da su dung dich vu!", { align: "center" });

      doc.end();
    } catch (error) {
      console.error("[ERROR][Payment] Download Receipt Error:", error);
      if (!res.headersSent) {
        return res.status(500).json({
          success: false,
          message: "Lỗi tạo biên lai PDF",
          error: process.env.NODE_ENV === "production" ? undefined : error.message,
        });
      }
    }
  }
}

module.exports = new PaymentController();
