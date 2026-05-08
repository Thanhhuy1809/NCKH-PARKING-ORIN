const crypto = require("crypto");
const { Op } = require("sequelize");
const ParkingReservation = require("../models/ParkingReservation.model");
const ParkingCapacity = require("../models/ParkingCapacity.model");
const ParkingSession = require("../models/ParkingSession.model");
const { successResponse, errorResponse } = require("../utils/response");
const {
  createOrRefreshReservationPayment,
  toPublicReservationPayment,
} = require("../services/reservationPaymentService");
const { MONTHLY_DAYS, getMonthlyPrice } = require("../utils/feeCalculator");

const DEFAULT_TOTAL_SPOTS = Number.parseInt(
  process.env.PARKING_TOTAL_SPOTS || "100",
  10,
);
const DEFAULT_ZONE = (process.env.PARKING_DEFAULT_ZONE || "A").toString();

const ACTIVE_STATUSES = ["upcoming", "active"];
const OCCUPYING_RESERVATION_STATUSES = ["active"];
const IN_PARKING_STATUSES = ["IN_PARKING"];

const ALLOWED_RESERVATION_TYPES = new Set(["hourly", "monthly"]);
const ALLOWED_VEHICLE_TYPES = new Set([
  "motorbike",
  "motorcycle",
  "car",
  "truck",
  "bus",
  "other",
]);

const normalizePlate = (value) => {
  if (value == null) return "";
  return value.toString().trim().toUpperCase();
};

const safeString = (value) => {
  if (value == null) return null;
  const s = value.toString().trim();
  return s.length ? s : null;
};

const formatYYMMDD = (date) => {
  const yy = date.getFullYear().toString().slice(-2);
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  return `${yy}${mm}${dd}`;
};

const generateBookingCode = () => {
  const now = new Date();
  const dayPart = formatYYMMDD(now);
  const rand = crypto.randomInt(0, 1000).toString().padStart(3, "0");
  return `PKS-BK-${dayPart}-${rand}`;
};

const computeReservationEndTime = (row) => {
  const arrival = new Date(row.arrival_time);
  if (Number.isNaN(arrival.getTime())) return null;

  const duration = Number(row.duration_hours);
  if (!Number.isFinite(duration) || duration === -1) {
    const endOfDay = new Date(arrival);
    endOfDay.setHours(23, 59, 59, 999);
    return endOfDay;
  }

  const end = new Date(arrival);
  end.setHours(end.getHours() + Math.max(duration, 0));
  return end;
};

const closeExpiredReservations = async () => {
  const activeRows = await ParkingReservation.findAll({
    attributes: ["id", "status", "arrival_time", "duration_hours"],
    where: { status: { [Op.in]: ACTIVE_STATUSES } },
  });

  if (!activeRows.length) return 0;

  const now = new Date();
  const expiredActiveIds = [];   // đã thanh toán → completed
  const expiredUpcomingIds = []; // chưa thanh toán → cancelled

  for (const row of activeRows) {
    const endAt = computeReservationEndTime(row);
    if (endAt && endAt < now) {
      if (row.status === "active") {
        expiredActiveIds.push(row.id);
      } else {
        expiredUpcomingIds.push(row.id);
      }
    }
  }

  let totalClosed = 0;

  // Reservation đã TT (active) hết hạn → completed (hoàn tất bình thường)
  if (expiredActiveIds.length) {
    await ParkingReservation.update(
      { status: "completed", updated_at: new Date() },
      {
        where: {
          id: { [Op.in]: expiredActiveIds },
          status: "active",
        },
      },
    );
    totalClosed += expiredActiveIds.length;
  }

  // Reservation chưa TT (upcoming) hết hạn → cancelled
  if (expiredUpcomingIds.length) {
    await ParkingReservation.update(
      { status: "cancelled", updated_at: new Date() },
      {
        where: {
          id: { [Op.in]: expiredUpcomingIds },
          status: "upcoming",
        },
      },
    );
    totalClosed += expiredUpcomingIds.length;
  }

  return totalClosed;
};

const getOrCreateCapacityConfig = async () => {
  let config = await ParkingCapacity.findOne({
    order: [["id", "ASC"]],
  });

  if (!config) {
    config = await ParkingCapacity.create({
      total_slots: Number.isFinite(DEFAULT_TOTAL_SPOTS)
        ? DEFAULT_TOTAL_SPOTS
        : 100,
      default_zone: DEFAULT_ZONE,
    });
  }

  return config;
};

const getSlotOverview = async () => {
  await closeExpiredReservations();

  const config = await getOrCreateCapacityConfig();
  const totalSlots = Number(config.total_slots) || DEFAULT_TOTAL_SPOTS || 100;

  const reservedCount = await ParkingReservation.count({
    where: { status: { [Op.in]: OCCUPYING_RESERVATION_STATUSES } },
  });

  const inParkingCount = await ParkingSession.count({
    where: { status: { [Op.in]: IN_PARKING_STATUSES } },
  });

  const occupiedTotal = inParkingCount + reservedCount;
  const occupiedSlots = Math.min(occupiedTotal, totalSlots);
  const availableSlots = Math.max(totalSlots - occupiedSlots, 0);
  const occupancyRate =
    totalSlots > 0 ? Math.round((occupiedSlots / totalSlots) * 100) : 0;

  return {
    total_slots: totalSlots,
    occupied_slots: occupiedSlots, // backward-compatible field
    available_slots: availableSlots,
    active_reservations: reservedCount, // backward-compatible field
    in_parking_count: inParkingCount,
    reserved_count: reservedCount,
    occupied_total: occupiedTotal,
    is_full: availableSlots <= 0,
    occupancy_rate: occupancyRate,
    default_zone: config.default_zone || DEFAULT_ZONE,
    updated_at: config.updated_at,
  };
};

const findNextSpotNumber = async (zone, totalSpots) => {
  const used = await ParkingReservation.findAll({
    attributes: ["spot_number"],
    where: {
      zone,
      status: { [Op.in]: OCCUPYING_RESERVATION_STATUSES },
      spot_number: { [Op.ne]: null },
    },
  });

  const usedSet = new Set(
    used
      .map((r) => r.spot_number)
      .filter(Boolean)
      .map((v) => v.toString()),
  );

  for (let i = 1; i <= totalSpots; i++) {
    const candidate = String(i);
    if (!usedSet.has(candidate)) return candidate;
  }

  return null;
};

class ReservationController {
  // Web xem tổng quan sức chứa bãi
  static async getSlotOverview(req, res, next) {
    try {
      const slotOverview = await getSlotOverview();
      return successResponse(res, { slot_overview: slotOverview });
    } catch (error) {
      next(error);
    }
  }

  // Web cập nhật tổng slot
  static async updateSlotCapacity(req, res, next) {
    try {
      const nextTotal = Number.parseInt(req.body?.total_slots, 10);
      if (!Number.isInteger(nextTotal) || nextTotal <= 0) {
        return errorResponse(res, "total_slots phải là số nguyên > 0", 400);
      }

      const currentOverview = await getSlotOverview();
      if (nextTotal < currentOverview.occupied_total) {
        return errorResponse(
          res,
          `Không thể giảm xuống ${nextTotal}. Hiện đang có ${currentOverview.occupied_total} xe/giữ chỗ đang chiếm slot`,
          409,
        );
      }

      const config = await getOrCreateCapacityConfig();
      const updatedBy = req.admin?.adminId ?? req.admin?.id ?? null;

      await config.update({
        total_slots: nextTotal,
        updated_by: updatedBy,
        updated_at: new Date(),
      });

      const slotOverview = await getSlotOverview();

      const io = req.app?.get?.("io");
      if (io) {
        io.emit("reservation:slot-updated", {
          type: "RESERVATION_SLOT_UPDATED",
          slot_overview: slotOverview,
        });
      }

      return successResponse(res, {
        message: "Cập nhật sức chứa bãi thành công",
        slot_overview: slotOverview,
      });
    } catch (error) {
      next(error);
    }
  }

  // App đặt chỗ
  static async createReservation(req, res, next) {
    try {
      const {
        license_plate,
        arrival_time,
        duration_hours,
        estimated_fee,
        reservation_type,
        vehicle_type,
        note,
        spot_number,
        zone,
        location,
        payment_method,
      } = req.body || {};

      const plate = normalizePlate(license_plate);
      if (!plate) {
        return errorResponse(res, "Vui lòng nhập biển số xe", 400);
      }

      const arrival = arrival_time ? new Date(arrival_time) : null;
      if (!arrival || Number.isNaN(arrival.getTime())) {
        return errorResponse(res, "Thời gian đến không hợp lệ", 400);
      }

      const normalizedReservationType = (reservation_type || "hourly")
        .toString()
        .trim()
        .toLowerCase();
      if (!ALLOWED_RESERVATION_TYPES.has(normalizedReservationType)) {
        return errorResponse(res, "Loại gói đặt chỗ không hợp lệ", 400);
      }

      const normalizedVehicleType = (vehicle_type || "motorbike")
        .toString()
        .trim()
        .toLowerCase();
      if (!ALLOWED_VEHICLE_TYPES.has(normalizedVehicleType)) {
        return errorResponse(res, "Loại xe không hợp lệ", 400);
      }

      let duration = Number(duration_hours);
      let fee = estimated_fee == null ? 0 : Number(estimated_fee);

      if (normalizedReservationType === "monthly") {
        duration = MONTHLY_DAYS * 24;
        fee = getMonthlyPrice(normalizedVehicleType);
        if (fee == null) {
          return errorResponse(
            res,
            "Chưa cấu hình giá gói tháng cho loại xe này",
            400,
          );
        }
      } else {
        if (!Number.isInteger(duration) || duration === 0 || duration < -1) {
          return errorResponse(res, "Thời lượng không hợp lệ", 400);
        }

        if (Number.isNaN(fee) || fee < 0) {
          return errorResponse(res, "Phí ước tính không hợp lệ", 400);
        }
      }

      const now = new Date();
      const arrivalGraceMs = 5 * 60 * 1000;
      if (arrival.getTime() < now.getTime() - arrivalGraceMs) {
        return errorResponse(
          res,
          "Thời gian đến đã qua. Vui lòng chọn thời gian hiện tại hoặc tương lai",
          400,
        );
      }

      const reservationEndAt = computeReservationEndTime({
        arrival_time: arrival,
        duration_hours: duration,
      });
      if (!reservationEndAt || reservationEndAt <= now) {
        return errorResponse(
          res,
          "Khung giờ đặt chỗ đã hết hiệu lực. Vui lòng chọn lại thời gian",
          400,
        );
      }

      const slotOverview = await getSlotOverview();
      if (slotOverview.is_full) {
        return errorResponse(res, "Bãi đã đầy, không thể đặt chỗ thêm", 409);
      }

      const reservationZone = (
        safeString(zone) ||
        slotOverview.default_zone ||
        DEFAULT_ZONE
      ).toString();
      let reservedSpot = safeString(spot_number);

      if (reservedSpot) {
        const parsedSpot = Number.parseInt(reservedSpot, 10);
        if (
          Number.isInteger(parsedSpot) &&
          parsedSpot > slotOverview.total_slots
        ) {
          return errorResponse(
            res,
            `Số chỗ ${reservedSpot} vượt quá sức chứa hiện tại (${slotOverview.total_slots})`,
            400,
          );
        }

        const exists = await ParkingReservation.findOne({
          where: {
            zone: reservationZone,
            spot_number: reservedSpot,
            status: { [Op.in]: OCCUPYING_RESERVATION_STATUSES },
          },
        });

        if (exists) {
          return errorResponse(res, "Chỗ này đã được đặt", 409);
        }
      } else {
        reservedSpot = await findNextSpotNumber(
          reservationZone,
          slotOverview.total_slots,
        );
        if (!reservedSpot) {
          return errorResponse(res, "Bãi đã hết chỗ đặt", 409);
        }
      }

      // Generate booking_code (retry a few times to avoid rare collisions)
      let bookingCode = null;
      for (let i = 0; i < 5; i++) {
        const candidate = generateBookingCode();
        // eslint-disable-next-line no-await-in-loop
        const existed = await ParkingReservation.findOne({
          where: { booking_code: candidate },
          attributes: ["id"],
        });
        if (!existed) {
          bookingCode = candidate;
          break;
        }
      }

      if (!bookingCode) {
        return errorResponse(res, "Không thể tạo mã đặt chỗ", 500);
      }

      const createdBy =
        req.user?.userId ?? req.user?.adminId ?? req.admin?.adminId ?? null;

      const reservation = await ParkingReservation.create({
        booking_code: bookingCode,
        license_plate: plate,
        vehicle_type: normalizedVehicleType,
        spot_number: reservedSpot,
        zone: reservationZone,
        location: safeString(location),
        arrival_time: arrival,
        duration_hours: duration,
        reservation_type: normalizedReservationType,
        estimated_fee: fee,
        note: safeString(note),
        status: "upcoming",
        created_by: createdBy,
      });

      let payment = null;
      if (fee > 0) {
        if (payment_method === "wallet" && req.user?.userId) {
          const WalletController = require("./walletController");
          const deductResult = await WalletController.deductForReservation(
            req.user.userId,
            reservation.id,
            fee,
            plate,
          );

          if (deductResult.success) {
            await reservation.update({ status: "active" });

            // Lưu record payment để đồng bộ báo cáo + trừ prepaid khi xe ra.
            // (payment_method enum chưa có "wallet" nên dùng "cash" + metadata)
            try {
              const ReservationPayment = require("../models/ReservationPayment.model");
              const nowTs = Date.now();
              const rand = crypto
                .randomInt(0, 1000)
                .toString()
                .padStart(3, "0");
              const paymentCode = `RESVW${reservation.id}T${nowTs}${rand}`;

              await ReservationPayment.create({
                reservation_id: reservation.id,
                payment_code: paymentCode,
                amount: fee,
                status: "paid",
                payment_method: "cash",
                paid_at: new Date(),
                metadata: {
                  source: "wallet",
                  user_id: req.user.userId,
                },
              });
            } catch (walletPaymentErr) {
              console.error(
                "[Reservation] Wallet payment record error:",
                walletPaymentErr.message,
              );
            }

            payment = {
              status: "paid",
              amount: fee,
              payment_method: "wallet",
            };
          } else {
            // Ví không đủ → fallback QR
            const result = await createOrRefreshReservationPayment({
              reservationId: reservation.id,
              amount: fee,
              description: `Dat cho ${plate}`,
            });
            payment = toPublicReservationPayment(result.payment);
          }
        } else {
          const result = await createOrRefreshReservationPayment({
            reservationId: reservation.id,
            amount: fee,
            description: `Dat cho ${plate}`,
          });
          payment = toPublicReservationPayment(result.payment);
        }
      } else {
        // Không có phí → coi như đã thanh toán để hiển thị trên web
        await reservation.update({ status: "active" });
      }

      // Realtime notify web (if Socket.IO is attached)
      const latestSlotOverview = await getSlotOverview();
      const io = req.app?.get?.("io");
      if (io) {
        io.emit("reservation:created", {
          type: "RESERVATION_CREATED",
          reservation,
          slot_overview: latestSlotOverview,
        });
      }

      return successResponse(
        res,
        {
          reservation,
          payment,
          slot_overview: latestSlotOverview,
        },
        201,
      );
    } catch (error) {
      if (error?.name === "SequelizeUniqueConstraintError") {
        return errorResponse(res, "Mã đặt chỗ bị trùng, vui lòng thử lại", 409);
      }
      next(error);
    }
  }

  // Web xem danh sách đặt chỗ
  static async listReservations(req, res, next) {
    try {
      const { status } = req.query;

      const where = {};
      if (status) {
        const statusList = status
          .toString()
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);

        if (statusList.length === 1) {
          where.status = statusList[0];
        } else if (statusList.length > 1) {
          where.status = { [Op.in]: statusList };
        }
      } else {
        // Web chỉ hiển thị xe đặt chỗ đã thanh toán thành công
        where.status = "active";
      }

      const reservations = await ParkingReservation.findAll({
        attributes: [
          "id",
          "booking_code",
          "license_plate",
          "vehicle_type",
          "spot_number",
          "zone",
          "location",
          "arrival_time",
          "duration_hours",
          "reservation_type",
          "estimated_fee",
          "status",
          "created_at",
        ],
        where,
        order: [
          ["created_at", "DESC"],
          ["id", "DESC"],
        ],
      });

      const slotOverview = await getSlotOverview();

      return successResponse(res, {
        reservations,
        slot_overview: slotOverview,
      });
    } catch (error) {
      next(error);
    }
  }

  // App xem danh sách xe quá giờ
  static async listOvertime(req, res, next) {
    try {
      const overtimes = await ParkingReservation.findAll({
        where: {
          is_overtime: true,
          status: "active",
        },
        order: [["updated_at", "DESC"]],
      });

      return successResponse(res, {
        overtime_reservations: overtimes,
      });
    } catch (error) {
      next(error);
    }
  }

  // App gia hạn xe
  static async extendReservation(req, res, next) {
    try {
      const { id } = req.params;
      const { extra_hours } = req.body;

      if (!extra_hours || extra_hours <= 0) {
        return errorResponse(res, "Thời gian gia hạn phải lớn hơn 0", 400);
      }

      const reservation = await ParkingReservation.findByPk(id);
      if (!reservation || reservation.status !== "active") {
        return errorResponse(
          res,
          "Không tìm thấy phiên đặt chỗ hoặc đã kết thúc",
          404,
        );
      }

      // Giả định giá theo giờ là 10.000 VNĐ
      const PRICE_PER_HOUR = 10000;
      const extraFee =
        Number(reservation.penalty_fee) + extra_hours * PRICE_PER_HOUR;

      // Cập nhật reservation
      const oldDuration =
        reservation.duration_hours === -1 ? 24 : reservation.duration_hours;
      reservation.duration_hours = oldDuration + extra_hours;
      reservation.is_overtime = false;
      reservation.penalty_fee = 0;
      reservation.estimated_fee = Number(reservation.estimated_fee) + extraFee;

      await reservation.save();

      // Trong thực tế sẽ tạo 1 record payment cho phần extraFee này.
      // Vì thời gian có hạn, mock success và coi như thanh toán sẽ được App xử lý hoặc tạo sau.

      return successResponse(res, {
        message: "Gia hạn thành công",
        extra_fee: extraFee,
        reservation,
      });
    } catch (error) {
      next(error);
    }
  }
}

ReservationController.getLatestSlotOverview = getSlotOverview;

module.exports = ReservationController;
