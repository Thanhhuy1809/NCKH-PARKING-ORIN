const ParkingSession = require("../models/ParkingSession.model");
const { Op } = require("sequelize");
const {
  calculateFeeByMinutes,
  calculateFeeByTime,
} = require("../utils/feeCalculator");

class ParkingSessionController {
  static attachLiveFeeIfNeeded(session, now = new Date()) {
    const data = session?.toJSON ? session.toJSON() : { ...session };

    if (data?.status === "IN_PARKING" && data?.time_in) {
      const fee = calculateFeeByTime(data.vehicle_type, data.time_in, now);
      data.estimated_amount = fee.amount;
      data.estimated_minutes = fee.minutes;

      // For IN_PARKING sessions, return the current estimated amount in `amount`
      // so existing clients automatically display an updating fee.
      data.amount = fee.amount;
    }

    return data;
  }

  // [1] Lấy tất cả sessions
  async getAllSessions(req, res) {
    try {
      const {
        page = 1,
        limit = 20,
        status,
        license_plate,
        sort_by = "time_in",
        order = "DESC",
      } = req.query;

      const allowedSortFields = new Set([
        "id",
        "license_plate",
        "vehicle_type",
        "time_in",
        "time_out",
        "status",
        "payment_status",
        "amount",
        "source",
        "camera_id",
      ]);

      const sortField = allowedSortFields.has(sort_by) ? sort_by : "time_in";
      const sortOrder =
        (order || "DESC").toString().toUpperCase() === "ASC" ? "ASC" : "DESC";
      const parsedLimit = Math.min(Math.max(parseInt(limit, 10) || 20, 1), 500);
      const parsedPage = Math.max(parseInt(page, 10) || 1, 1);

      // Xây dựng điều kiện where
      const where = {};
      if (status) {
        const statusList = status
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
        where.status =
          statusList.length > 1 ? { [Op.in]: statusList } : statusList[0];
      }
      if (license_plate) {
        where.license_plate = {
          [Op.like]: `%${license_plate.toString().toUpperCase()}%`,
        };
      }

      // Phân trang
      const offset = (parsedPage - 1) * parsedLimit;

      // Lấy dữ liệu
      const { count, rows } = await ParkingSession.findAndCountAll({
        where,
        order: [[sortField, sortOrder]],
        limit: parsedLimit,
        offset: parseInt(offset),
      });

      const now = new Date();
      const mappedRows = rows.map((row) =>
        ParkingSessionController.attachLiveFeeIfNeeded(row, now),
      );

      res.json({
        success: true,
        data: mappedRows,
        pagination: {
          page: parsedPage,
          limit: parsedLimit,
          total: count,
          total_pages: Math.ceil(count / parsedLimit),
        },
      });
    } catch (error) {
      console.error("getAllSessions error:", error);
      res.status(500).json({
        success: false,
        message: "Lỗi lấy danh sách xe",
        error:
          process.env.NODE_ENV === "production" ? undefined : error.message,
      });
    }
  }

  // [2] Lấy xe đang gửi (IN_PARKING)
  async getActiveSessions(req, res) {
    try {
      const sessions = await ParkingSession.findAll({
        where: { status: "IN_PARKING" },
        order: [["time_in", "ASC"]],
      });

      const now = new Date();
      const mappedSessions = sessions.map((row) =>
        ParkingSessionController.attachLiveFeeIfNeeded(row, now),
      );

      res.json({
        success: true,
        count: mappedSessions.length,
        data: mappedSessions,
      });
    } catch (error) {
      console.error("getActiveSessions error:", error);
      res.status(500).json({
        success: false,
        message: "Lỗi lấy danh sách xe đang gửi",
        error:
          process.env.NODE_ENV === "production" ? undefined : error.message,
      });
    }
  }

  // [3] Lấy chi tiết session
  async getSessionById(req, res) {
    try {
      const { id } = req.params;
      const session = await ParkingSession.findByPk(id);

      if (!session) {
        return res.status(404).json({
          success: false,
          message: "Không tìm thấy session",
        });
      }

      res.json({
        success: true,
        data: ParkingSessionController.attachLiveFeeIfNeeded(session),
      });
    } catch (error) {
      console.error("getSessionById error:", error);
      res.status(500).json({
        success: false,
        message: "Lỗi lấy chi tiết xe",
        error:
          process.env.NODE_ENV === "production" ? undefined : error.message,
      });
    }
  }

  // [4] Tạo session mới (xe vào) — từ Web Admin
  async createSession(req, res) {
    try {
      const { license_plate, vehicle_type } = req.body;

      // Validate
      if (!license_plate) {
        return res.status(400).json({
          success: false,
          message: "Vui lòng nhập biển số xe",
        });
      }

      const compactPlate = (value) =>
        (value ?? "").toString().trim().toUpperCase().replace(/[^A-Z0-9]/g, "");

      const inputCompact = compactPlate(license_plate);
      if (!inputCompact) {
        return res.status(400).json({
          success: false,
          message: "Biển số không hợp lệ",
        });
      }

      // Check xe đang có trong bãi — dùng compactPlate để so khớp fuzzy
      const activeSessions = await ParkingSession.findAll({
        where: { status: "IN_PARKING" },
      });

      const existing = activeSessions.find(
        (row) => compactPlate(row.license_plate) === inputCompact,
      );

      if (existing) {
        return res.status(409).json({
          success: false,
          message: `Xe này đang gửi trong bãi (${existing.license_plate})`,
        });
      }

      // Kiểm tra có reservation active/upcoming cho biển số này không
      const ParkingReservation = require("../models/ParkingReservation.model");
      const activeReservations = await ParkingReservation.findAll({
        where: { status: { [Op.in]: ["active", "upcoming"] } },
      });
      const matchedReservation = activeReservations.find(
        (row) => compactPlate(row.license_plate) === inputCompact,
      );

      // Consume reservation nếu tìm thấy
      if (matchedReservation) {
        await matchedReservation.update({
          status: "completed",
          updated_at: new Date(),
        });
        console.log(
          `[CreateSession] Reservation #${matchedReservation.id} (${matchedReservation.license_plate}) → completed`,
        );
      } else {
        console.log(
          `[CreateSession] No matching reservation for plate: ${inputCompact}`,
        );
      }

      // Tạo mới
      const session = await ParkingSession.create({
        license_plate: inputCompact,
        vehicle_type: vehicle_type || "car",
        status: "IN_PARKING",
        payment_status: "pending",
        amount: 0,
        source: "manual",
        camera_id: null,
        reservation_id: matchedReservation ? matchedReservation.id : null,
      });

      console.log(
        `[CreateSession] Created session #${session.id} | plate: ${inputCompact} | reservation_id: ${session.reservation_id}`,
      );

      // Emit WebSocket nếu reservation bị consumed
      const io = req.app?.get?.("io");
      if (io && matchedReservation) {
        io.emit("reservation:updated", {
          type: "RESERVATION_CONSUMED_BY_ENTRY",
          reservation_id: matchedReservation.id,
          booking_code: matchedReservation.booking_code,
          license_plate: matchedReservation.license_plate,
          status: "completed",
        });
      }

      res.status(201).json({
        success: true,
        message: "Xe vào thành công",
        data: session,
      });
    } catch (error) {
      console.error("createSession error:", error);
      res.status(500).json({
        success: false,
        message: "Lỗi tạo session",
        error:
          process.env.NODE_ENV === "production" ? undefined : error.message,
      });
    }
  }

  // [5] Cập nhật session
  async updateSession(req, res) {
    try {
      const { id } = req.params;
      const session = await ParkingSession.findByPk(id);

      if (!session) {
        return res.status(404).json({
          success: false,
          message: "Không tìm thấy session",
        });
      }

      // Chỉ cho phép cập nhật các field an toàn.
      // Các field nhạy cảm (status, payment_status, amount) chỉ được thay đổi
      // qua luồng checkout/payment riêng.
      const ALLOWED_FIELDS = ["license_plate", "vehicle_type", "camera_id"];
      const updates = {};

      for (const field of ALLOWED_FIELDS) {
        if (req.body[field] !== undefined) {
          updates[field] = req.body[field];
        }
      }

      if (Object.keys(updates).length === 0) {
        return res.status(400).json({
          success: false,
          message: "Không có dữ liệu hợp lệ để cập nhật",
        });
      }

      await session.update(updates);

      res.json({
        success: true,
        message: "Cập nhật thành công",
        data: session,
      });
    } catch (error) {
      console.error("updateSession error:", error);
      res.status(500).json({
        success: false,
        message: "Lỗi cập nhật",
      });
    }
  }

  // [6] Xóa session
  async deleteSession(req, res) {
    try {
      const { id } = req.params;
      const session = await ParkingSession.findByPk(id);

      if (!session) {
        return res.status(404).json({
          success: false,
          message: "Không tìm thấy session",
        });
      }

      await session.destroy();

      res.json({
        success: true,
        message: "Xóa thành công",
      });
    } catch (error) {
      console.error("deleteSession error:", error);
      res.status(500).json({
        success: false,
        message: "Lỗi xóa",
        error:
          process.env.NODE_ENV === "production" ? undefined : error.message,
      });
    }
  }

  // [7] Xe ra + tính phí
  async checkoutSession(req, res) {
    try {
      const { id } = req.params;
      const session = await ParkingSession.findByPk(id);

      if (!session) {
        return res.status(404).json({
          success: false,
          message: "Không tìm thấy session",
        });
      }

      if (session.status !== "IN_PARKING") {
        return res.status(400).json({
          success: false,
          message: "Xe không ở trong bãi",
        });
      }

      // Tính phí
      const time_out = new Date();
      const time_in = new Date(session.time_in);
      const minutes = Math.floor((time_out - time_in) / (1000 * 60));

      const rawFee = calculateFeeByMinutes(minutes, session.vehicle_type);
      let amount = rawFee;

      console.log(
        `[Checkout] Session #${session.id} | Plate: ${session.license_plate} | Minutes: ${minutes} | RawFee: ${rawFee}đ | reservation_id: ${session.reservation_id}`,
      );

      // Nếu session được tạo từ đặt chỗ đã thanh toán trước → trừ prepaid
      if (session.reservation_id) {
        try {
          const {
            getReservationPrepaidAmount,
          } = require("../services/reservationPrepaidService");

          const prepaid = await getReservationPrepaidAmount(
            session.reservation_id,
          );

          console.log(
            `[Checkout] Prepaid check: reservation_id=${session.reservation_id} | prepaid_amount=${prepaid.prepaid_amount}đ | source=${prepaid.source}`,
          );

          if (prepaid.prepaid_amount > 0) {
            amount = Math.max(0, amount - prepaid.prepaid_amount);
            console.log(
              `[Checkout] After prepaid deduction: ${rawFee}đ - ${prepaid.prepaid_amount}đ = ${amount}đ`,
            );
          }
        } catch (prepaidErr) {
          console.error(
            "[Checkout] Reservation prepaid check error:",
            prepaidErr.message,
          );
        }
      } else {
        console.log(
          `[Checkout] No reservation_id → no prepaid deduction → charge full ${amount}đ`,
        );
      }

      // ── Auto-Pay: trừ tiền tự động từ ví nếu user bật ──
      let autoPayResult = null;
      let finalStatus = amount > 0 ? "WAIT_PAYMENT" : "PAID";
      let finalPaymentStatus = amount > 0 ? "pending" : "paid";

      console.log(
        `[Checkout] Final amount=${amount}đ | Status=${finalStatus} | AutoPay=${amount > 0 ? "will check" : "SKIP (0đ)"}`,
      );

      if (amount > 0) {
        try {
          const UserVehicle = require("../models/UserVehicle.model");
          const User = require("../models/User.model");

          const compactPlate = (session.license_plate || "")
            .replace(/[^A-Z0-9]/g, "")
            .toUpperCase();

          const allVehicles = await UserVehicle.findAll({
            attributes: ["user_id", "license_plate"],
          });

          const matchedVehicle = allVehicles.find((v) => {
            const vc = (v.license_plate || "")
              .replace(/[^A-Z0-9]/g, "")
              .toUpperCase();
            return vc === compactPlate;
          });

          if (matchedVehicle) {
            const owner = await User.findByPk(matchedVehicle.user_id, {
              attributes: ["id", "balance", "auto_pay_enabled"],
            });

            if (owner && owner.auto_pay_enabled) {
              const WalletController = require("./walletController");
              autoPayResult = await WalletController.processAutoPayment(
                owner.id,
                session.id,
                amount,
              );

              if (autoPayResult.success) {
                finalStatus = "PAID";
                finalPaymentStatus = "paid";
                console.log(
                  `[Checkout] Auto-pay OK: ${session.license_plate} | ${amount}đ | Còn lại: ${autoPayResult.balance_after}đ`,
                );
              } else if (autoPayResult.reason === "insufficient_balance") {
                finalStatus = "DEBT";
                finalPaymentStatus = "unpaid";
                console.log(
                  `[Checkout] Auto-pay FAIL: ${session.license_plate} | Thiếu tiền (cần ${amount}đ, có ${autoPayResult.balance}đ) → DEBT`,
                );
              }
            }
          }
        } catch (autoPayErr) {
          console.error("[Checkout] Auto-pay check error:", autoPayErr.message);
        }
      }

      // Cập nhật
      await session.update({
        time_out,
        status: finalStatus,
        payment_status: finalPaymentStatus,
        amount,
      });

      // Nếu auto-pay thành công thì trả về thêm thông tin auto_pay
      const responseData = {
        ...session.toJSON(),
        parking_duration_minutes: minutes,
        amount_formatted: new Intl.NumberFormat("vi-VN", {
          style: "currency",
          currency: "VND",
        }).format(amount),
      };

      if (autoPayResult) {
        responseData.auto_pay = autoPayResult;
      }

      res.json({
        success: true,
        message: "Tính phí thành công",
        data: responseData,
      });
    } catch (error) {
      console.error("checkoutSession error:", error);
      res.status(500).json({
        success: false,
        message: "Lỗi tính phí",
        error:
          process.env.NODE_ENV === "production" ? undefined : error.message,
      });
    }
  }

  // [9] Thanh toán
  async processPayment(req, res) {
    try {
      const { id } = req.params;
      const { payment_method = "cash" } = req.body;

      const session = await ParkingSession.findByPk(id);

      if (!session) {
        return res.status(404).json({
          success: false,
          message: "Không tìm thấy session",
        });
      }

      if (!["WAIT_PAYMENT", "DEBT"].includes(session.status)) {
        return res.status(400).json({
          success: false,
          message: `Session không ở trạng thái chờ thanh toán (hiện tại: ${session.status})`,
        });
      }

      await session.update({
        status: "PAID",
        payment_status: "paid",
      });

      res.json({
        success: true,
        message: "Thanh toán thành công",
        data: session,
      });
    } catch (error) {
      console.error("processPayment error:", error);
      res.status(500).json({
        success: false,
        message: "Lỗi thanh toán",
        error:
          process.env.NODE_ENV === "production" ? undefined : error.message,
      });
    }
  }

  // [10] Thống kê
  async getStats(req, res) {
    try {
      const stats = {
        total: await ParkingSession.count(),
        in_parking: await ParkingSession.count({
          where: { status: "IN_PARKING" },
        }),
        paid: await ParkingSession.count({ where: { status: "PAID" } }),
        unpaid: await ParkingSession.count({
          where: { status: ["WAIT_PAYMENT", "UNPAID", "DEBT"] },
        }),
      };

      // Tính doanh thu hôm nay
      const today = new Date();
      today.setHours(0, 0, 0, 0);

      const todayRevenue = await ParkingSession.sum("amount", {
        where: {
          status: "PAID",
          time_out: { [Op.gte]: today },
        },
      });

      res.json({
        success: true,
        data: {
          ...stats,
          today_revenue: todayRevenue || 0,
        },
      });
    } catch (error) {
      console.error("getStats error:", error);
      res.status(500).json({
        success: false,
        message: "Lỗi lấy thống kê",
        error:
          process.env.NODE_ENV === "production" ? undefined : error.message,
      });
    }
  }
}

module.exports = new ParkingSessionController();
