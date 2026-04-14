const sepayService = require("../services/sepayService");
const sepayConfig = require("../config/sepay");
const ParkingReservation = require("../models/ParkingReservation.model");
const ReservationPayment = require("../models/ReservationPayment.model");
const ReservationController = require("./reservation.controller");
const { successResponse, errorResponse } = require("../utils/response");
const {
  createOrRefreshReservationPayment,
  toPublicReservationPayment,
} = require("../services/reservationPaymentService");

const normalizePaymentCode = (value) => {
  if (!value) return "";
  return value.toString().trim().toUpperCase();
};

const getSlotOverviewSafe = async () => {
  try {
    return await ReservationController.getLatestSlotOverview();
  } catch (error) {
    return null;
  }
};

class ReservationPaymentController {
  // App tạo QR thanh toán cho đặt chỗ
  static async createPayment(req, res, next) {
    try {
      const reservationId = Number(req.params.id || req.body?.reservation_id);
      if (!reservationId) {
        return errorResponse(res, "Thiếu reservation_id", 400);
      }

      const reservation = await ParkingReservation.findByPk(reservationId);
      if (!reservation) {
        return errorResponse(res, "Không tìm thấy đặt chỗ", 404);
      }

      const amount = parseFloat(reservation.estimated_fee) || 0;
      if (amount <= 0) {
        if (reservation.status !== "active") {
          await reservation.update({ status: "active" });
        }

        const io = req.app?.get?.("io");
        if (io) {
          io.emit("reservation:paid", {
            reservation_id: reservation.id,
            booking_code: reservation.booking_code,
            license_plate: reservation.license_plate,
            zone: reservation.zone,
            spot_number: reservation.spot_number,
            amount: 0,
            payment_code: null,
            paid_at: new Date(),
            type: "no_payment",
          });
        }

        return successResponse(
          res,
          {
            message: "Không cần thanh toán",
            reservation,
            payment: null,
            status: "paid",
            slot_overview: await getSlotOverviewSafe(),
          },
          201,
        );
      }

      const { payment } = await createOrRefreshReservationPayment({
        reservationId: reservation.id,
        amount,
        description: `Dat cho ${reservation.license_plate}`,
      });

      return successResponse(
        res,
        {
          message: "Tạo thanh toán thành công",
          reservation_id: reservation.id,
          payment: toPublicReservationPayment(payment),
          slot_overview: await getSlotOverviewSafe(),
        },
        201,
      );
    } catch (error) {
      next(error);
    }
  }

  // App kiểm tra trạng thái thanh toán
  static async checkStatus(req, res, next) {
    try {
      const paymentCode = normalizePaymentCode(req.params.payment_code);
      if (!paymentCode) {
        return errorResponse(res, "Thiếu payment_code", 400);
      }

      const payment = await ReservationPayment.findOne({
        where: { payment_code: paymentCode },
      });

      if (!payment) {
        return errorResponse(res, "Không tìm thấy thanh toán", 404);
      }

      // Kiểm tra hết hạn
      if (payment.expired_at && new Date() > new Date(payment.expired_at)) {
        if (payment.status === "pending") {
          await payment.update({ status: "expired" });
        }
      }

      return successResponse(res, {
        status: payment.status,
        payment: toPublicReservationPayment(payment),
        slot_overview: await getSlotOverviewSafe(),
      });
    } catch (error) {
      next(error);
    }
  }

  // Polling verify (nếu có SEPAY_API_KEY)
  static async verifyPayment(req, res, next) {
    try {
      const paymentCode = normalizePaymentCode(req.body?.payment_code);
      if (!paymentCode) {
        return errorResponse(res, "Thiếu payment_code", 400);
      }

      const payment = await ReservationPayment.findOne({
        where: { payment_code: paymentCode },
      });

      if (!payment) {
        return errorResponse(res, "Không tìm thấy thanh toán", 404);
      }

      if (payment.status === "paid") {
        const reservation = await ParkingReservation.findByPk(
          payment.reservation_id,
        );

        if (reservation && reservation.status !== "active") {
          await reservation.update({ status: "active" });
        }

        const io = req.app?.get?.("io");
        if (io && reservation) {
          io.emit("reservation:paid", {
            reservation_id: reservation.id,
            booking_code: reservation.booking_code,
            license_plate: reservation.license_plate,
            zone: reservation.zone,
            spot_number: reservation.spot_number,
            payment_code: payment.payment_code,
            amount: payment.amount,
            paid_at: payment.paid_at,
            transaction_id: payment.transaction_id,
            type: "already_paid",
          });
        }

        return successResponse(res, {
          status: "paid",
          message: "Đã thanh toán",
          payment: toPublicReservationPayment(payment),
          slot_overview: await getSlotOverviewSafe(),
        });
      }

      if (payment.expired_at && new Date() > new Date(payment.expired_at)) {
        if (payment.status === "pending") {
          await payment.update({ status: "expired" });
        }
        return successResponse(res, {
          status: "expired",
          message: "Thanh toán đã hết hạn",
          payment: toPublicReservationPayment(payment),
          slot_overview: await getSlotOverviewSafe(),
        });
      }

      // Chờ webhook nếu API key chưa cấu hình
      if (!sepayConfig.apiKey) {
        return successResponse(res, {
          status: "pending",
          message: "Chờ webhook",
          slot_overview: await getSlotOverviewSafe(),
        });
      }

      const checkResult = await sepayService.checkTransaction(
        payment.payment_code,
        payment.amount,
      );

      if (!checkResult.found) {
        return successResponse(res, {
          status: "pending",
          message: checkResult.message || "Chưa thanh toán",
          slot_overview: await getSlotOverviewSafe(),
        });
      }

      const txId = String(checkResult.transaction.id);
      const dupCheck = await ReservationPayment.findOne({
        where: { transaction_id: txId, status: "paid" },
      });

      if (dupCheck) {
        await payment.update({
          status: "paid",
          paid_at: new Date(),
          transaction_id: txId,
        });
      } else {
        await payment.update({
          status: "paid",
          paid_at: new Date(),
          transaction_id: txId,
          metadata: checkResult.transaction,
        });
      }

      const reservation = await ParkingReservation.findByPk(
        payment.reservation_id,
      );
      if (reservation && reservation.status !== "active") {
        await reservation.update({ status: "active" });
      }

      const io = req.app?.get?.("io");
      if (io && reservation) {
        io.emit("reservation:paid", {
          reservation_id: reservation.id,
          booking_code: reservation.booking_code,
          license_plate: reservation.license_plate,
          zone: reservation.zone,
          spot_number: reservation.spot_number,
          payment_code: payment.payment_code,
          amount: payment.amount,
          paid_at: payment.paid_at,
          transaction_id: txId,
          gateway: checkResult.transaction.bankCode,
        });
      }

      return successResponse(res, {
        status: "paid",
        message: "Thanh toán thành công",
        reservation_id: payment.reservation_id,
        payment: toPublicReservationPayment(payment),
        slot_overview: await getSlotOverviewSafe(),
      });
    } catch (error) {
      next(error);
    }
  }
}

module.exports = ReservationPaymentController;
