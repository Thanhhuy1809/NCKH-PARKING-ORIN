const sepayService = require("./sepayService");
const sepayConfig = require("../config/sepay");
const ReservationPayment = require("../models/ReservationPayment.model");

const toPublicReservationPayment = (payment) => {
  if (!payment) return null;

  return {
    payment_id: payment.id,
    reservation_id: payment.reservation_id,
    payment_code: payment.payment_code,
    amount: payment.amount,
    qr_code_url: payment.qr_code_url,
    account_number: payment.account_number,
    bank_code: payment.bank_code,
    account_name: sepayConfig.accountName,
    expired_at: payment.expired_at,
    status: payment.status,
    paid_at: payment.paid_at,
    transaction_id: payment.transaction_id,
  };
};

const createOrRefreshReservationPayment = async ({
  reservationId,
  amount,
  description = "",
}) => {
  const now = new Date();
  const paymentCode = sepayConfig.generateReservationPaymentCode(reservationId);

  let payment = await ReservationPayment.findOne({
    where: { reservation_id: reservationId },
    order: [["created_at", "DESC"]],
  });

  const expiredAt = new Date(Date.now() + sepayConfig.timeout);

  if (payment) {
    if (payment.status === "paid") {
      return { payment, isPaid: true, reused: true };
    }

    const isExpired = payment.expired_at && now > new Date(payment.expired_at);
    const isWrongAmount = Math.abs(parseFloat(payment.amount) - amount) > 1;

    if (!isExpired && !isWrongAmount && payment.status === "pending") {
      return { payment, isPaid: false, reused: true };
    }

    const qrResult = await sepayService.createPaymentQRByCode(
      paymentCode,
      amount,
      description,
    );

    if (!qrResult.success) {
      const msg = qrResult.message || "Không thể tạo mã QR thanh toán";
      throw new Error(msg);
    }

    await payment.update({
      amount: amount,
      status: "pending",
      payment_method: "sepay",
      bank_code: sepayConfig.bankCode,
      account_number: sepayConfig.accountNumber,
      qr_code_url: qrResult.qrCodeUrl,
      expired_at: expiredAt,
      transaction_id: null,
      paid_at: null,
      metadata: null,
    });

    return { payment, isPaid: false, reused: false };
  }

  const qrResult = await sepayService.createPaymentQRByCode(
    paymentCode,
    amount,
    description,
  );

  if (!qrResult.success) {
    const msg = qrResult.message || "Không thể tạo mã QR thanh toán";
    throw new Error(msg);
  }

  payment = await ReservationPayment.create({
    reservation_id: reservationId,
    payment_code: paymentCode,
    amount: amount,
    status: "pending",
    payment_method: "sepay",
    bank_code: sepayConfig.bankCode,
    account_number: sepayConfig.accountNumber,
    qr_code_url: qrResult.qrCodeUrl,
    expired_at: expiredAt,
  });

  return { payment, isPaid: false, reused: false };
};

module.exports = {
  toPublicReservationPayment,
  createOrRefreshReservationPayment,
};
