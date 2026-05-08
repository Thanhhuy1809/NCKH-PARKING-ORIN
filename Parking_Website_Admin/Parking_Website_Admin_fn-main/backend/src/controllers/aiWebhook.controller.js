const ParkingSession = require("../models/ParkingSession.model");
const ParkingReservation = require("../models/ParkingReservation.model");
const { Op } = require("sequelize");
const { sequelize } = require("../config/database");
const fs = require("fs");
const path = require("path");
const { calculateFeeByTime } = require("../utils/feeCalculator");

function normalizePlate(input) {
  return String(input || "")
    .trim()
    .toUpperCase();
}

function compactPlate(input) {
  return normalizePlate(input).replace(/[^A-Z0-9]/g, "");
}

// ==============================================================================
// Validate biển số VN — chạy trên backend, không tốn tài nguyên Jetson
// ==============================================================================
const PLATE_BLACKLIST = new Set([
  "CAMERA",
  "CAMERA01",
  "CAMERA1",
  "CAM",
  "CAM01",
  "SENSOR",
  "LOGO",
  "NULL",
  "NONE",
  "TEST",
]);

function isValidPlate(text) {
  if (!text) return false;
  const clean = compactPlate(text);

  // Blacklist
  for (const bw of PLATE_BLACKLIST) {
    if (clean.includes(bw)) return false;
  }
  // Độ dài hợp lệ
  if (clean.length < 5 || clean.length > 12) return false;
  // Phải có chữ cái và ít nhất 4 chữ số (biển VN: 51A-12345)
  const digits = (clean.match(/\d/g) || []).length;
  const alphas = (clean.match(/[A-Z]/g) || []).length;
  if (digits < 4 || alphas < 1) return false;
  // Chuỗi chữ cái liên tiếp > 3 → không phải biển (CAMER, LOGO...)
  if (/[A-Z]{4,}/.test(clean)) return false;
  return true;
}

async function findActiveSessionByPlate(plateInput) {
  const target = compactPlate(plateInput);
  if (!target) return null;

  const activeSessions = await ParkingSession.findAll({
    where: { status: "IN_PARKING" },
    order: [["time_in", "DESC"]],
  });

  for (const row of activeSessions) {
    if (compactPlate(row.license_plate) === target) {
      return row;
    }
  }

  return null;
}

async function findActiveReservationByPlate(plateInput, transaction = null) {
  const target = compactPlate(plateInput);
  if (!target) return null;

  const queryOpts = {
    where: {
      status: { [Op.in]: ["active", "upcoming"] },
    },
    order: [
      // Ưu tiên reservation đã thanh toán (active) trước upcoming
      ["status", "ASC"],
      ["arrival_time", "ASC"],
      ["created_at", "ASC"],
      ["id", "ASC"],
    ],
  };
  if (transaction) queryOpts.transaction = transaction;

  const activeReservations = await ParkingReservation.findAll(queryOpts);

  for (const row of activeReservations) {
    if (compactPlate(row.license_plate) === target) {
      return row;
    }
  }

  return null;
}

// Chỉ lưu cảnh OCR đủ tốt
const OCR_MIN_CONF = 0.55;

/**
 * AI Webhook Controller
 * Xử lý các sự kiện từ Jetson Nano / AI Camera
 */
class AIWebhookController {
  /**
   * [1] Xe vào - Nhận diện từ camera
   * POST /api/ai/vehicle-entry
   */
  async vehicleEntry(req, res) {
    try {
      const {
        license_plate,
        vehicle_type,
        camera_id,
        timestamp,
        image_url,
        image_base64,
      } = req.body;

      // Lưu ảnh base64 từ Jetson vào file
      let savedImageUrl = image_url || null;
      if (image_base64) {
        try {
          const uploadsDir = path.join(__dirname, "..", "..", "uploads");
          if (!fs.existsSync(uploadsDir))
            fs.mkdirSync(uploadsDir, { recursive: true });
          const fname = `plate_${Date.now()}.jpg`;
          const fpath = path.join(uploadsDir, fname);
          fs.writeFileSync(fpath, Buffer.from(image_base64, "base64"));
          savedImageUrl = `/uploads/${fname}`;
        } catch (e) {
          console.error("[AI] Save image error:", e.message);
        }
      }

      // ── Validate biển số (chạy ở backend, không tốn CPU Jetson) ──
      if (!license_plate) {
        return res
          .status(400)
          .json({ success: false, message: "Thiếu biển số xe" });
      }

      const normalizedPlate = normalizePlate(license_plate);
      const compactNormalizedPlate = compactPlate(license_plate);
      const ocrConf = parseFloat(req.body.ocr_confidence) || 0;

      if (!isValidPlate(normalizedPlate)) {
        console.log(
          `[AI] SKIP '${normalizedPlate}' — không phải biển số hợp lệ`,
        );
        return res.status(422).json({
          success: false,
          message: "Không phải biển số hợp lệ",
          plate: normalizedPlate,
        });
      }

      if (ocrConf > 0 && ocrConf < OCR_MIN_CONF) {
        console.log(
          `[AI] SKIP '${normalizedPlate}' — OCR conf quá thấp (${(ocrConf * 100).toFixed(0)}%)`,
        );
        return res.status(422).json({
          success: false,
          message: "OCR confidence quá thấp",
          ocr_confidence: ocrConf,
        });
      }
      // ────────────────────────────────────────────────────────────

      // ── Dùng transaction để tránh race condition (2 camera bắn cùng lúc) ──
      const t = await sequelize.transaction();
      let session = null;
      let matchedReservation = null;

      try {
        // Kiểm tra xe có đang gửi trong bãi không (lock rows to prevent race)
        const activeSessions = await ParkingSession.findAll({
          where: { status: "IN_PARKING" },
          transaction: t,
          lock: t.LOCK.UPDATE,
        });

        const existingSession = activeSessions.find(
          (row) => compactPlate(row.license_plate) === compactNormalizedPlate,
        );

        if (existingSession) {
          await t.rollback();
          return res.status(409).json({
            success: false,
            message: "Xe này đang gửi trong bãi",
            data: existingSession,
          });
        }

        // Nếu xe đã giữ chỗ trước đó, chuyển giữ chỗ -> đã vào bãi
        // Tìm cả reservation 'active' (đã thanh toán) và 'upcoming' (chưa TT)
        matchedReservation = await findActiveReservationByPlate(
          compactNormalizedPlate,
          t,
        );
        if (matchedReservation) {
          await matchedReservation.update(
            { status: "completed", updated_at: new Date() },
            { transaction: t },
          );
        }

        // Tạo phiên gửi xe mới
        session = await ParkingSession.create(
          {
            license_plate: compactNormalizedPlate,
            vehicle_type: vehicle_type || "car",
            time_in: timestamp ? new Date(timestamp) : new Date(),
            status: "IN_PARKING",
            payment_status: "pending",
            amount: 0,
            source: "ai_camera",
            camera_id: camera_id || null,
            image_url: savedImageUrl,
            reservation_id: matchedReservation ? matchedReservation.id : null,
          },
          { transaction: t },
        );

        await t.commit();
      } catch (txErr) {
        await t.rollback();
        throw txErr;
      }

      console.log(
        `[AI] Xe vao: ${compactNormalizedPlate} | Camera: ${camera_id}${matchedReservation ? ` | Reservation #${matchedReservation.id} → completed` : ""}`,
      );

      // Emit WebSocket event để Web Admin cập nhật realtime (SAU commit)
      const io = req.app.get("io");
      if (io) {
        io.emit("session:created", {
          type: "VEHICLE_ENTRY",
          session: session,
          camera_id: camera_id,
          reservation: matchedReservation
            ? {
                id: matchedReservation.id,
                booking_code: matchedReservation.booking_code,
                status: "completed",
              }
            : null,
        });

        if (matchedReservation) {
          io.emit("reservation:updated", {
            type: "RESERVATION_CONSUMED_BY_ENTRY",
            reservation_id: matchedReservation.id,
            booking_code: matchedReservation.booking_code,
            license_plate: matchedReservation.license_plate,
            status: "completed",
          });
        }
      }

      return res.status(201).json({
        success: true,
        message: "Xe vào thành công",
        data: session,
      });
    } catch (error) {
      console.error(" [AI] Vehicle Entry Error:", error);
      return res.status(500).json({
        success: false,
        message: "Lỗi xử lý xe vào",
        error:
          process.env.NODE_ENV === "production" ? undefined : error.message,
      });
    }
  }

  /**
   * [2] Xe ra - Nhận diện từ camera + tính phí
   * POST /api/ai/vehicle-exit
   */
  async vehicleExit(req, res) {
    try {
      const { license_plate, camera_id, timestamp, image_url, image_base64 } =
        req.body;

      // Lưu ảnh base64 từ Jetson vào file
      let savedImageUrlOut = image_url || null;
      if (image_base64) {
        try {
          const uploadsDir = path.join(__dirname, "..", "..", "uploads");
          if (!fs.existsSync(uploadsDir))
            fs.mkdirSync(uploadsDir, { recursive: true });
          const fname = `plate_out_${Date.now()}.jpg`;
          const fpath = path.join(uploadsDir, fname);
          fs.writeFileSync(fpath, Buffer.from(image_base64, "base64"));
          savedImageUrlOut = `/uploads/${fname}`;
        } catch (e) {
          console.error("[AI] Save exit image error:", e.message);
        }
      }

      // Validate
      if (!license_plate) {
        return res.status(400).json({
          success: false,
          message: "Thiếu thông tin biển số xe",
        });
      }

      const normalizedPlate = normalizePlate(license_plate);
      const compactNormalizedPlate = compactPlate(license_plate);

      // Tìm phiên gửi xe đang active
      const session = await findActiveSessionByPlate(compactNormalizedPlate);

      if (!session) {
        return res.status(404).json({
          success: false,
          message: "Không tìm thấy xe trong bãi",
          license_plate: normalizedPlate,
          license_plate_compact: compactNormalizedPlate,
        });
      }

      // Ghi nhận thời gian ra
      const timeOut = timestamp ? new Date(timestamp) : new Date();
      const timeIn = new Date(session.time_in);

      // Tính phí
      const parkingFee = calculateFeeByTime(
        session.vehicle_type,
        timeIn,
        timeOut,
      );

      // Dùng biến riêng để tránh mutate object gốc
      let finalAmount = parkingFee.amount;

      // Xử lý trừ tiền nếu đã đặt chỗ và thanh toán trước
      if (session.reservation_id) {
        const {
          getReservationPrepaidAmount,
        } = require("../services/reservationPrepaidService");

        const prepaid = await getReservationPrepaidAmount(
          session.reservation_id,
        );

        if (prepaid.prepaid_amount > 0) {
          finalAmount = Math.max(0, finalAmount - prepaid.prepaid_amount);
        }
      }

      const nextStatus = finalAmount > 0 ? "WAIT_PAYMENT" : "PAID";
      const nextPaymentStatus = finalAmount > 0 ? "pending" : "paid";

      // ── Auto-Pay: trừ tiền tự động từ ví nếu user bật ──
      let autoPayResult = null;
      let finalStatus = nextStatus;
      let finalPaymentStatus = nextPaymentStatus;

      if (finalAmount > 0) {
        try {
          const UserVehicle = require("../models/UserVehicle.model");
          const User = require("../models/User.model");

          // Tìm user sở hữu biển số này
          const allVehicles = await UserVehicle.findAll({
            attributes: ["user_id", "license_plate"],
          });

          const matchedVehicle = allVehicles.find((v) => {
            const vc = (v.license_plate || "")
              .replace(/[^A-Z0-9]/g, "")
              .toUpperCase();
            return vc === compactNormalizedPlate;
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
                finalAmount,
              );

              if (autoPayResult.success) {
                finalStatus = "PAID";
                finalPaymentStatus = "paid";
                console.log(
                  ` [AI] Auto-pay OK: ${session.license_plate} | ${finalAmount}đ | Còn lại: ${autoPayResult.balance_after}đ`,
                );
              } else if (autoPayResult.reason === "insufficient_balance") {
                finalStatus = "DEBT";
                finalPaymentStatus = "unpaid";
                console.log(
                  ` [AI] Auto-pay FAIL: ${session.license_plate} | Thiếu tiền (cần ${finalAmount}đ, có ${autoPayResult.balance}đ) → DEBT`,
                );
              }
              // Nếu auto_pay_disabled hoặc lỗi khác → giữ nguyên WAIT_PAYMENT
            }
          }
        } catch (autoPayErr) {
          console.error("[AI] Auto-pay check error:", autoPayErr.message);
          // Không crash — fallback về WAIT_PAYMENT bình thường
        }
      }

      // Cập nhật session
      await session.update({
        time_out: timeOut,
        amount: finalAmount,
        status: finalStatus,
        payment_status: finalPaymentStatus,
        image_url_out: savedImageUrlOut,
      });

      console.log(
        ` [AI] Xe ra: ${session.license_plate} | Phí: ${finalAmount}đ (gốc: ${parkingFee.amount}đ) | Camera: ${camera_id}`,
      );

      // Emit WebSocket event
      const io = req.app.get("io");
      if (io) {
        io.emit("session:updated", {
          type: "VEHICLE_EXIT",
          session: session,
          parking_fee: parkingFee,
          camera_id: camera_id,
          auto_pay: autoPayResult,
        });
      }

      return res.json({
        success: true,
        message: "Xe ra thành công",
        data: {
          session: session,
          parking_duration: parkingFee.duration,
          parking_fee: parkingFee.amount,
          qr_payment_url: `/api/payment/qr/${session.id}`,
        },
      });
    } catch (error) {
      console.error(" [AI] Vehicle Exit Error:", error);
      return res.status(500).json({
        success: false,
        message: "Lỗi xử lý xe ra",
        error:
          process.env.NODE_ENV === "production" ? undefined : error.message,
      });
    }
  }

  /**
   * [4] Health check cho Jetson Nano
   * GET /api/ai/health
   */
  async healthCheck(req, res) {
    return res.json({
      success: true,
      message: "AI Webhook API is ready",
      timestamp: new Date(),
      endpoints: {
        vehicle_entry: "POST /api/ai/vehicle-entry",
        vehicle_exit: "POST /api/ai/vehicle-exit",
      },
    });
  }

  /**
   * [5] Lấy thống kê cho Jetson Nano
   * GET /api/ai/stats
   */
  async getStats(req, res) {
    try {
      const stats = {
        total_in_parking: await ParkingSession.count({
          where: { status: "IN_PARKING" },
        }),
        total_sessions: await ParkingSession.count(),
        recent_entries: await ParkingSession.findAll({
          where: { status: "IN_PARKING" },
          order: [["time_in", "DESC"]],
          limit: 10,
          attributes: ["id", "license_plate", "vehicle_type", "time_in"],
        }),
      };

      return res.json({
        success: true,
        data: stats,
      });
    } catch (error) {
      console.error("Get stats error:", error);
      return res.status(500).json({
        success: false,
        message:
          process.env.NODE_ENV === "production"
            ? "Lỗi hệ thống"
            : error.message,
      });
    }
  }
}

module.exports = new AIWebhookController();
