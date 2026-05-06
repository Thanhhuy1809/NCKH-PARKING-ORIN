const axios = require("axios");
const sepayConfig = require("../config/sepay");
const Payment = require("../models/Payment");
const ParkingSession = require("../models/ParkingSession.model");
const ReservationPayment = require("../models/ReservationPayment.model");
const ParkingReservation = require("../models/ParkingReservation.model");

/**
 * SePay Service - Xử lý thanh toán qua ngân hàng
 * API Docs: https://my.sepay.vn/userapi/
 */
class SepayService {
  /**
   * [1] Tạo mã QR thanh toán
   */
  async createPaymentQRByCode(paymentCode, amount, description = "") {
    try {
      if (!paymentCode) {
        throw new Error("Thiếu paymentCode");
      }

      // Tạo nội dung chuyển khoản
      const content = `${paymentCode} ${description}`.trim();

      // URL tạo QR code (SePay sử dụng VietQR API)
      const qrUrl = this.generateQRCodeURL({
        accountNumber: sepayConfig.accountNumber,
        accountName: sepayConfig.accountName,
        bankCode: sepayConfig.bankCode,
        amount: amount,
        content: content,
      });

      return {
        success: true,
        qrCodeUrl: qrUrl,
        paymentCode: paymentCode,
        accountNumber: sepayConfig.accountNumber,
        accountName: sepayConfig.accountName,
        bankCode: sepayConfig.bankCode,
        amount: amount,
        content: content,
      };
    } catch (error) {
      console.error("[ERROR][SePay] Create QR Error:", error);
      return {
        success: false,
        message: "Không thể tạo mã QR thanh toán",
        error: error.message,
      };
    }
  }

  async createPaymentQR(sessionId, amount, description = "") {
    const paymentCode = sepayConfig.generatePaymentCode(sessionId);
    return this.createPaymentQRByCode(paymentCode, amount, description);
  }

  /**
   * [2] Tạo URL QR code theo chuẩn SePay
   * https://qr.sepay.vn/img?acc=SO_TAI_KHOAN&bank=NGAN_HANG&amount=SO_TIEN&des=NOI_DUNG
   */
  generateQRCodeURL({ accountNumber, accountName, bankCode, amount, content }) {
    const encodedContent = encodeURIComponent(content);

    return `https://qr.sepay.vn/img?acc=${accountNumber}&bank=${bankCode}&amount=${amount}&des=${encodedContent}`;
  }

  /**
   * [3] Lấy 20 giao dịch gần nhất rồi so khớp (CGV-style polling)
   * Theo SePay docs: GET /userapi/transactions/list?limit=20&account_number=...
   */
  async checkTransaction(paymentCode, amount) {
    try {
      if (!sepayConfig.apiKey) {
        throw new Error("SEPAY_API_KEY chưa được cấu hình trong .env");
      }

      console.log(
        `[SePay] Polling 20 giao dich gan nhat de tim: ${paymentCode} | ${amount} VND`,
      );

      // Lấy 20 giao dịch gần nhất của tài khoản theo SePay docs
      const response = await axios.get(
        `${sepayConfig.apiUrl}/transactions/list`,
        {
          headers: {
            Authorization: `Bearer ${sepayConfig.apiKey}`,
            "Content-Type": "application/json",
          },
          params: {
            account_number: sepayConfig.accountNumber,
            limit: 20,
          },
          timeout: 8000,
        },
      );

      const transactions = response.data?.transactions || [];
      console.log(
        `[SePay] Nhan duoc ${transactions.length} giao dich (HTTP ${response.status})`,
      );

      if (!transactions.length) {
        return {
          success: true,
          found: false,
          message: "Chưa có giao dịch nào",
        };
      }

      // Số tiền được lấy từ DB payment (đã tính phí chính xác)
      const expectedAmount = parseFloat(amount);

      // Tìm giao dịch khớp theo 3 tiêu chí (CGV-style):
      // 1. Nội dung chứa payment code (PARKING123)
      // 2. Tiền chuyển vào (amount_in) khớp ±1000 VND
      // 3. Giao dịch là tiền VÀO (amount_in > 0)
      const matched = transactions.find((tx) => {
        const content = (tx.transaction_content || "").toUpperCase();
        const amountIn = parseFloat(tx.amount_in || 0);

        const hasCode = content.includes(paymentCode.toUpperCase());
        const amountOk =
          amountIn > 0 && Math.abs(amountIn - expectedAmount) <= 1000;

        if (hasCode || amountOk) {
          console.log(
            `  >> txId=${tx.id} | amount_in=${amountIn} | content="${tx.transaction_content}" | hasCode=${hasCode} amountOk=${amountOk}`,
          );
        }

        return hasCode && amountOk;
      });

      if (matched) {
        console.log(
          `[SePay] Khop giao dich txId=${matched.id} | ${matched.amount_in} VND | "${matched.transaction_content}"`,
        );
        return {
          success: true,
          found: true,
          transaction: {
            id: matched.id,
            amount: matched.amount_in,
            content: matched.transaction_content,
            bankCode: matched.bank_brand_name,
            transactionDate: matched.transaction_date,
            referenceNumber: matched.reference_number,
          },
        };
      }

      return {
        success: true,
        found: false,
        message: "Chưa tìm thấy giao dịch khớp trong 20 GD gần nhất",
      };
    } catch (error) {
      const status = error.response?.status;
      const msg = error.response?.data?.message || error.message;
      console.error(`[ERROR][SePay] Polling Error: HTTP ${status} | ${msg}`);

      // 501/403/404: plan không hỗ trợ API này → chỉ dùng webhook
      if (status === 501 || status === 403 || status === 404) {
        return {
          success: true,
          found: false,
          message: `SePay API trả về ${status} - tài khoản này không hỗ trợ polling`,
        };
      }
      return {
        success: false,
        found: false,
        message: "Lỗi gọi SePay API",
        error: msg,
      };
    }
  }

  /**
   * [4] Xử lý webhook từ SePay khi có giao dịch mới
   * SePay gửi: { id, gateway, transactionDate, accountNumber, code, content, transferType, transferAmount, accumulated, subAccount, referenceCode, description }
   */
  async handleWebhook(webhookData) {
    try {
      // SePay dùng 'content' & 'transferAmount', normalize để hỗ trợ cả 2 format
      const transactionContent =
        webhookData.content || webhookData.transaction_content || "";
      const amountIn = parseFloat(
        webhookData.transferAmount || webhookData.amount_in || 0,
      );
      const transactionId = String(webhookData.id);

      console.log(
        `[SePay] Webhook: txId=${transactionId} | amount=${amountIn} | content="${transactionContent}"`,
      );

      // ── Chống trùng lặp theo transaction ID (SePay docs yêu cầu) ──────────
      const { Op } = require("sequelize");
      const existingSessionPayment = await Payment.findOne({
        where: { transaction_id: transactionId, status: "paid" },
      });
      if (existingSessionPayment) {
        console.log(
          `[SePay] Duplicate webhook ignored: txId=${transactionId} already processed`,
        );
        return {
          success: true,
          duplicate: true,
          paymentType: "session",
          message: "Giao dịch đã được xử lý trước đó (duplicate)",
          payment: existingSessionPayment,
        };
      }

      const existingReservationPayment = await ReservationPayment.findOne({
        where: { transaction_id: transactionId, status: "paid" },
      });
      if (existingReservationPayment) {
        console.log(
          `[SePay] Duplicate webhook ignored: txId=${transactionId} already processed (reservation)`,
        );
        return {
          success: true,
          duplicate: true,
          paymentType: "reservation",
          message: "Giao dịch đã được xử lý trước đó (duplicate)",
          payment: existingReservationPayment,
        };
      }

      // Trích xuất mã thanh toán từ nội dung (VD: "PARKING123 phi gui xe" | "RESV12 dat cho" | "TOPUP5T...")
      const paymentCodeMatch =
        transactionContent.match(/(PARKING\d+|RESV\d+|TOPUP\d+T\d+)/i);
      if (!paymentCodeMatch) {
        return {
          success: false,
          message: `Không tìm thấy mã thanh toán (PARKING.../RESV.../TOPUP...) trong nội dung: "${transactionContent}"`,
        };
      }

      const paymentCode = paymentCodeMatch[0].toUpperCase();
      console.log(`[SePay] Extracted payment code: ${paymentCode}`);

      // ── Wallet topup payments (TOPUP*) ──────────────────────────────────
      if (paymentCode.startsWith("TOPUP")) {
        const WalletTransaction = require("../models/WalletTransaction.model");
        const User = require("../models/User.model");
        const { sequelize: db } = require("../config/database");

        const walletTx = await WalletTransaction.findOne({
          where: {
            payment_code: paymentCode,
            type: "topup",
            status: { [Op.in]: ["pending"] },
          },
        });

        if (!walletTx) {
          return {
            success: false,
            message: `Không tìm thấy giao dịch nạp ví với mã: ${paymentCode}`,
          };
        }

        const expectedAmount = parseFloat(walletTx.amount);
        if (Math.abs(amountIn - expectedAmount) > 1000) {
          return {
            success: false,
            message: `Số tiền không khớp: nhận ${amountIn}, cần ${expectedAmount}`,
          };
        }

        // Cộng tiền vào ví atomically
        const t = await db.transaction();
        try {
          const user = await User.findByPk(walletTx.user_id, {
            lock: t.LOCK.UPDATE,
            transaction: t,
          });

          const currentBalance = parseFloat(user.balance) || 0;
          const newBalance = currentBalance + expectedAmount;

          await user.update(
            { balance: newBalance, updated_at: new Date() },
            { transaction: t },
          );

          await walletTx.update(
            { status: "completed", balance_after: newBalance },
            { transaction: t },
          );

          await t.commit();

          console.log(
            `[SePay] Wallet topup success: ${paymentCode} +${amountIn} VND → balance=${newBalance}`,
          );

          return {
            success: true,
            paymentType: "topup",
            message: "Nạp tiền ví thành công",
            balance: newBalance,
          };
        } catch (err) {
          await t.rollback();
          throw err;
        }
      }

      // ── Reservation payments (RESV*) ───────────────────────────────────
      if (paymentCode.startsWith("RESV")) {
        const payment = await ReservationPayment.findOne({
          where: {
            payment_code: paymentCode,
            status: { [Op.in]: ["pending", "expired"] },
          },
        });

        if (!payment) {
          return {
            success: false,
            message: `Không tìm thấy thanh toán đặt chỗ với mã: ${paymentCode}`,
          };
        }

        const expectedAmount = parseFloat(payment.amount);
        if (Math.abs(amountIn - expectedAmount) > 1000) {
          console.warn(
            `[WARN][SePay] Amount mismatch (reservation): received=${amountIn}, expected=${expectedAmount}`,
          );
          return {
            success: false,
            message: `Số tiền không khớp: nhận ${amountIn}, cần ${expectedAmount}`,
          };
        }

        await payment.update({
          status: "paid",
          transaction_id: transactionId,
          paid_at: new Date(),
          metadata: webhookData,
        });

        const reservation = await ParkingReservation.findByPk(
          payment.reservation_id,
        );
        if (reservation && reservation.status !== "active") {
          await reservation.update({ status: "active" });
        }

        console.log(
          `[SePay] Reservation payment success: ${paymentCode} - ${amountIn} VND (txId=${transactionId})`,
        );

        return {
          success: true,
          paymentType: "reservation",
          message: "Thanh toán thành công",
          payment,
          reservation,
        };
      }

      // ── Session payments (PARKING*) ───────────────────────────────────
      const payment = await Payment.findOne({
        where: {
          payment_code: paymentCode,
          status: { [Op.in]: ["pending", "expired"] },
        },
      });

      if (!payment) {
        return {
          success: false,
          message: `Không tìm thấy thanh toán với mã: ${paymentCode}`,
        };
      }

      // Kiểm tra số tiền (cho phép sai lệch < 1000 VND)
      const expectedAmount = parseFloat(payment.amount);
      if (Math.abs(amountIn - expectedAmount) > 1000) {
        console.warn(
          `[WARN][SePay] Amount mismatch: received=${amountIn}, expected=${expectedAmount}`,
        );
        return {
          success: false,
          message: `Số tiền không khớp: nhận ${amountIn}, cần ${expectedAmount}`,
        };
      }

      // Cập nhật trạng thái thanh toán
      await payment.update({
        status: "paid",
        transaction_id: transactionId,
        paid_at: new Date(),
        metadata: webhookData,
      });

      // Cập nhật parking session
      const session = await ParkingSession.findByPk(payment.session_id);
      if (session) {
        const sessionUpdate = {
          status: "PAID",
          payment_status: "paid",
        };
        if (!session.time_out) {
          sessionUpdate.time_out = new Date();
        }
        await session.update(sessionUpdate);
      }

      console.log(
        `[SePay] Thanh toan thanh cong: ${paymentCode} - ${amountIn} VND (txId=${transactionId})`,
      );

      return {
        success: true,
        paymentType: "session",
        message: "Thanh toán thành công",
        payment,
      };
    } catch (error) {
      console.error("[ERROR][SePay] Webhook Error:", error);
      return {
        success: false,
        message: "Lỗi xử lý webhook",
        error: error.message,
      };
    }
  }

  /**
   * [5] Kiểm tra trạng thái thanh toán (polling)
   */
  async checkPaymentStatus(paymentCode) {
    try {
      const payment = await Payment.findOne({
        where: { payment_code: paymentCode },
        include: [
          {
            model: ParkingSession,
            as: "session",
          },
        ],
      });

      if (!payment) {
        return {
          success: false,
          message: "Không tìm thấy thanh toán",
        };
      }

      // Kiểm tra hết hạn
      if (payment.expired_at && new Date() > new Date(payment.expired_at)) {
        if (payment.status === "pending") {
          await payment.update({ status: "expired" });
        }
        return {
          success: false,
          status: "expired",
          message: "Thanh toán đã hết hạn",
        };
      }

      return {
        success: true,
        status: payment.status,
        payment: payment,
      };
    } catch (error) {
      console.error("[ERROR][SePay] Check Status Error:", error);
      return {
        success: false,
        message: "Lỗi kiểm tra trạng thái",
        error: error.message,
      };
    }
  }
}

module.exports = new SepayService();
