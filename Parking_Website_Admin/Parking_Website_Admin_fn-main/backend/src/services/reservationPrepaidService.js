const ParkingReservation = require("../models/ParkingReservation.model");
const ReservationPayment = require("../models/ReservationPayment.model");

const toAmount = (value) => {
  const num = parseFloat(value);
  if (!Number.isFinite(num) || num < 0) return 0;
  return num;
};

const PAID_RESERVATION_STATUSES = new Set(["active", "completed"]);

/**
 * Determine how much money has been prepaid for a reservation.
 *
 * Priority:
 * 1) Sum of ReservationPayment rows with status=paid (covers SePay, and wallet if recorded)
 * 2) Fallback to ParkingReservation.estimated_fee for legacy wallet-paid reservations
 */
const getReservationPrepaidAmount = async (reservationId) => {
  const numericId = Number(reservationId);
  if (!Number.isFinite(numericId) || numericId <= 0) {
    return { prepaid_amount: 0, source: null };
  }

  const paidPayments = await ReservationPayment.findAll({
    where: { reservation_id: numericId, status: "paid" },
    attributes: ["amount"],
    order: [
      ["paid_at", "DESC"],
      ["created_at", "DESC"],
      ["id", "DESC"],
    ],
  });

  const prepaidFromPayments = paidPayments.reduce(
    (sum, row) => sum + toAmount(row.amount),
    0,
  );

  if (prepaidFromPayments > 0) {
    return {
      prepaid_amount: prepaidFromPayments,
      source: "reservation_payments",
    };
  }

  const reservation = await ParkingReservation.findByPk(numericId, {
    attributes: ["id", "status", "estimated_fee"],
  });

  if (!reservation) {
    return { prepaid_amount: 0, source: null };
  }

  const normalizedStatus = (reservation.status || "")
    .toString()
    .trim()
    .toLowerCase();

  if (!PAID_RESERVATION_STATUSES.has(normalizedStatus)) {
    return { prepaid_amount: 0, source: null };
  }

  const fallbackAmount = toAmount(reservation.estimated_fee);
  if (fallbackAmount <= 0) {
    return { prepaid_amount: 0, source: null };
  }

  return {
    prepaid_amount: fallbackAmount,
    source: "reservation_estimated_fee_fallback",
  };
};

module.exports = {
  getReservationPrepaidAmount,
};
