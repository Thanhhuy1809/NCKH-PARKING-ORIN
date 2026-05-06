const User = require("../models/User.model");
const WalletTransaction = require("../models/WalletTransaction.model");
const { successResponse, errorResponse } = require("../utils/response");
const { sequelize } = require("../config/database");

/**
 * Wallet Controller — Quản lý ví điện tử người dùng
 */
class WalletController {
  /**
   * [1] Lấy số dư ví + cài đặt auto-pay
   * GET /api/auth/wallet
   */
  static async getWallet(req, res, next) {
    try {
      const userId = req.user?.userId;
      if (!userId) return errorResponse(res, "Vui lòng đăng nhập", 401);

      const user = await User.findByPk(userId, {
        attributes: ["id", "balance", "auto_pay_enabled"],
      });

      if (!user) return errorResponse(res, "Không tìm thấy tài khoản", 404);

      return successResponse(res, {
        balance: parseFloat(user.balance) || 0,
        auto_pay_enabled: Boolean(user.auto_pay_enabled),
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * [2] Bật/tắt thanh toán tự động
   * POST /api/auth/wallet/auto-pay
   */
  static async toggleAutoPay(req, res, next) {
    try {
      const userId = req.user?.userId;
      if (!userId) return errorResponse(res, "Vui lòng đăng nhập", 401);

      const { enabled } = req.body;
      if (typeof enabled !== "boolean") {
        return errorResponse(res, 'Thiếu trường "enabled" (true/false)', 400);
      }

      await User.update(
        { auto_pay_enabled: enabled, updated_at: new Date() },
        { where: { id: userId } },
      );

      return successResponse(res, {
        message: enabled
          ? "Đã bật thanh toán tự động"
          : "Đã tắt thanh toán tự động",
        auto_pay_enabled: enabled,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * [3] Nạp tiền vào ví (tạo mã QR SePay)
   * POST /api/auth/wallet/topup
   */
  static async topup(req, res, next) {
    try {
      const userId = req.user?.userId;
      if (!userId) return errorResponse(res, "Vui lòng đăng nhập", 401);

      const { amount } = req.body;
      const numAmount = parseFloat(amount);

      if (!numAmount || numAmount < 10000) {
        return errorResponse(res, "Số tiền nạp tối thiểu 10.000đ", 400);
      }

      if (numAmount > 10000000) {
        return errorResponse(res, "Số tiền nạp tối đa 10.000.000đ", 400);
      }

      // Tạo payment code duy nhất cho topup
      const paymentCode = `TOPUP${userId}T${Date.now()}`;

      // Tạo giao dịch pending
      const transaction = await WalletTransaction.create({
        user_id: userId,
        type: "topup",
        amount: numAmount,
        balance_after: 0, // Sẽ cập nhật khi thanh toán thành công
        payment_code: paymentCode,
        description: `Nạp tiền vào ví: ${numAmount.toLocaleString("vi-VN")}đ`,
        status: "pending",
      });

      // Generate QR code URL (SePay VietQR)
      let qrCodeUrl = null;
      try {
        const sepayService = require("../services/sepayService");
        const qrResult = await sepayService.createPaymentQRByCode(
          paymentCode,
          numAmount,
          `Nap vi Smart Parking`,
        );
        if (qrResult.success) {
          qrCodeUrl = qrResult.qrCodeUrl;
        }
      } catch (e) {
        console.error("[Wallet] SePay QR error:", e.message);
      }

      return successResponse(
        res,
        {
          message: "Tạo yêu cầu nạp tiền thành công",
          transaction_id: transaction.id,
          payment_code: paymentCode,
          amount: numAmount,
          qr_code_url: qrCodeUrl,
          status: "pending",
        },
        201,
      );
    } catch (error) {
      next(error);
    }
  }

  /**
   * [4] Xác nhận nạp tiền (verify qua SePay polling hoặc webhook)
   * POST /api/auth/wallet/topup/verify
   */
  static async verifyTopup(req, res, next) {
    try {
      const userId = req.user?.userId;
      if (!userId) return errorResponse(res, "Vui lòng đăng nhập", 401);

      const { payment_code } = req.body;
      if (!payment_code) {
        return errorResponse(res, "Thiếu payment_code", 400);
      }

      const transaction = await WalletTransaction.findOne({
        where: { payment_code, user_id: userId, type: "topup" },
      });

      if (!transaction) {
        return errorResponse(res, "Không tìm thấy giao dịch nạp tiền", 404);
      }

      if (transaction.status === "completed") {
        return successResponse(res, {
          status: "completed",
          message: "Đã nạp tiền thành công",
        });
      }

      // Gọi SePay API để kiểm tra giao dịch
      let found = false;
      try {
        const sepayConfig = require("../config/sepay");
        if (sepayConfig.apiKey) {
          const sepayService = require("../services/sepayService");
          const checkResult = await sepayService.checkTransaction(
            payment_code,
            parseFloat(transaction.amount),
          );
          found = checkResult.found;
        }
      } catch (e) {
        console.error("[Wallet] Verify topup error:", e.message);
      }

      if (!found) {
        return successResponse(res, {
          status: "pending",
          message: "Chưa nhận được tiền",
        });
      }

      // Cộng tiền vào ví bằng transaction
      const t = await sequelize.transaction();
      try {
        const user = await User.findByPk(userId, {
          lock: t.LOCK.UPDATE,
          transaction: t,
        });

        const currentBalance = parseFloat(user.balance) || 0;
        const newBalance = currentBalance + parseFloat(transaction.amount);

        await user.update(
          { balance: newBalance, updated_at: new Date() },
          { transaction: t },
        );

        await transaction.update(
          { status: "completed", balance_after: newBalance },
          { transaction: t },
        );

        await t.commit();

        return successResponse(res, {
          status: "completed",
          message: "Nạp tiền thành công",
          balance: newBalance,
        });
      } catch (err) {
        await t.rollback();
        throw err;
      }
    } catch (error) {
      next(error);
    }
  }

  /**
   * [5] Lịch sử giao dịch ví
   * GET /api/auth/wallet/history
   */
  static async getHistory(req, res, next) {
    try {
      const userId = req.user?.userId;
      if (!userId) return errorResponse(res, "Vui lòng đăng nhập", 401);

      const limit = Math.min(parseInt(req.query.limit) || 50, 200);

      const transactions = await WalletTransaction.findAll({
        where: { user_id: userId },
        order: [["created_at", "DESC"]],
        limit,
      });

      return successResponse(res, { transactions });
    } catch (error) {
      next(error);
    }
  }

  /**
   * [INTERNAL] Xử lý trừ tiền tự động khi xe ra bãi
   * Được gọi từ aiWebhook.controller.js
   */
  static async processAutoPayment(userId, sessionId, amount) {
    const t = await sequelize.transaction();
    try {
      const user = await User.findByPk(userId, {
        lock: t.LOCK.UPDATE,
        transaction: t,
      });

      if (!user || !user.auto_pay_enabled) {
        await t.rollback();
        return { success: false, reason: "auto_pay_disabled" };
      }

      const currentBalance = parseFloat(user.balance) || 0;

      if (currentBalance < amount) {
        await t.rollback();
        return {
          success: false,
          reason: "insufficient_balance",
          balance: currentBalance,
          amount,
        };
      }

      const newBalance = currentBalance - amount;

      await user.update(
        { balance: newBalance, updated_at: new Date() },
        { transaction: t },
      );

      await WalletTransaction.create(
        {
          user_id: userId,
          type: "auto_pay",
          amount: amount,
          balance_after: newBalance,
          session_id: sessionId,
          description: `Thanh toán tự động phiên #${sessionId}`,
          status: "completed",
        },
        { transaction: t },
      );

      await t.commit();

      return {
        success: true,
        balance_before: currentBalance,
        balance_after: newBalance,
        amount,
      };
    } catch (err) {
      await t.rollback();
      console.error("[Wallet] Auto-pay error:", err.message);
      return { success: false, reason: "error", error: err.message };
    }
  }

  /**
   * [INTERNAL] Thanh toán tất cả công nợ
   * POST /api/auth/wallet/pay-debts
   */
  static async payAllDebts(req, res, next) {
    try {
      const userId = req.user?.userId;
      if (!userId) return errorResponse(res, "Vui lòng đăng nhập", 401);

      const UserVehicle = require("../models/UserVehicle.model");
      const ParkingSession = require("../models/ParkingSession.model");
      const { Op } = require("sequelize");

      const { license_plate } = req.body || {};

      // Tìm tất cả xe của user
      const userVehicles = await UserVehicle.findAll({
        where: { user_id: userId },
      });

      if (!userVehicles.length) {
        return errorResponse(res, "Người dùng chưa liên kết xe nào", 400);
      }

      const compactPlate = (value) => {
        return (value ?? "")
          .toString()
          .trim()
          .toUpperCase()
          .replace(/[^A-Z0-9]/g, "");
      };

      const plateVariants = (value) => {
        const variants = new Set();
        const raw = (value ?? "").toString().trim().toUpperCase();
        const compact = compactPlate(raw);
        if (raw) variants.add(raw);
        if (compact) {
          variants.add(compact);
          if (compact.length > 3) {
            variants.add(`${compact.slice(0, 3)}-${compact.slice(3)}`);
            variants.add(`${compact.slice(0, 3)}.${compact.slice(3)}`);
            variants.add(`${compact.slice(0, 3)} ${compact.slice(3)}`);
          }
        }
        return variants;
      };

      const plateSet = new Set();
      for (const vehicle of userVehicles) {
        if (license_plate) {
          if (compactPlate(vehicle.license_plate) === compactPlate(license_plate)) {
            for (const variant of plateVariants(vehicle.license_plate)) {
              if (variant) plateSet.add(variant);
            }
          }
        } else {
          for (const variant of plateVariants(vehicle.license_plate)) {
            if (variant) plateSet.add(variant);
          }
        }
      }

      const plates = Array.from(plateSet);
      if (!plates.length) {
        return errorResponse(res, license_plate ? "Không tìm thấy xe khớp với biển số cung cấp" : "Người dùng chưa liên kết xe nào", 400);
      }

      // Lấy tất cả session nợ của các xe này
      const debtSessions = await ParkingSession.findAll({
        where: {
          license_plate: { [Op.in]: plates },
          status: { [Op.in]: ["WAIT_PAYMENT", "UNPAID", "DEBT"] },
        },
      });

      if (!debtSessions.length) {
        return successResponse(res, {
          message: "Không có công nợ nào cần thanh toán",
          paid_count: 0,
        });
      }

      let totalDebt = 0;
      for (const session of debtSessions) {
        totalDebt += parseFloat(session.amount) || 0;
      }

      if (totalDebt <= 0) {
        return successResponse(res, {
          message: "Tổng công nợ bằng 0",
          paid_count: 0,
        });
      }

      const t = await sequelize.transaction();
      try {
        const user = await User.findByPk(userId, {
          lock: t.LOCK.UPDATE,
          transaction: t,
        });

        const currentBalance = parseFloat(user.balance) || 0;

        if (currentBalance < totalDebt) {
          await t.rollback();
          return errorResponse(
            res,
            `Số dư ví (${currentBalance}đ) không đủ để thanh toán tổng nợ (${totalDebt}đ)`,
            400,
          );
        }

        const newBalance = currentBalance - totalDebt;

        // Trừ tiền user
        await user.update(
          { balance: newBalance, updated_at: new Date() },
          { transaction: t },
        );

        // Ghi transaction ví
        await WalletTransaction.create(
          {
            user_id: user.id,
            amount: totalDebt,
            type: "auto_pay",
            description: `Thanh toán ${debtSessions.length} phiên nợ`,
            status: "completed",
            balance_after: newBalance,
          },
          { transaction: t },
        );

        // Cập nhật tất cả các session thành PAID
        const sessionIds = debtSessions.map((s) => s.id);
        await ParkingSession.update(
          { status: "PAID", payment_status: "paid" },
          { where: { id: { [Op.in]: sessionIds } }, transaction: t },
        );

        await t.commit();

        return successResponse(res, {
          message: `Thanh toán thành công ${debtSessions.length} phiên nợ`,
          paid_count: debtSessions.length,
          total_paid: totalDebt,
          balance_after: newBalance,
        });
      } catch (err) {
        await t.rollback();
        throw err;
      }
    } catch (error) {
      next(error);
    }
  }

  /**
   * [INTERNAL] Trừ tiền ví cho đặt chỗ
   */
  static async deductForReservation(userId, reservationId, amount, plate) {
    const t = await sequelize.transaction();
    try {
      const user = await User.findByPk(userId, {
        lock: t.LOCK.UPDATE,
        transaction: t,
      });

      if (!user) {
        await t.rollback();
        return { success: false, reason: "user_not_found" };
      }

      const currentBalance = parseFloat(user.balance) || 0;
      if (currentBalance < amount) {
        await t.rollback();
        return {
          success: false,
          reason: "insufficient_balance",
          balance: currentBalance,
        };
      }

      const newBalance = currentBalance - amount;
      await user.update(
        { balance: newBalance, updated_at: new Date() },
        { transaction: t },
      );

      await WalletTransaction.create(
        {
          user_id: userId,
          type: "auto_pay",
          amount: amount,
          balance_after: newBalance,
          description: `Thanh toán đặt chỗ ${plate}`,
          status: "completed",
        },
        { transaction: t },
      );

      await t.commit();
      return { success: true, newBalance };
    } catch (err) {
      await t.rollback();
      console.error("[Wallet] Reservation deduct error:", err.message);
      return { success: false, reason: "error", error: err.message };
    }
  }
}

module.exports = WalletController;
