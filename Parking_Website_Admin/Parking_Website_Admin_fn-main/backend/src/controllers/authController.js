const jwt = require("jsonwebtoken");
const bcrypt = require("bcrypt");
const { Op } = require("sequelize");
const User = require("../models/User.model");
const UserVehicle = require("../models/UserVehicle.model");
const ParkingSession = require("../models/ParkingSession.model");
const OtpCode = require("../models/OtpCode.model");
const { successResponse, errorResponse } = require("../utils/response");
const { JWT_SECRET, JWT_EXPIRES_IN } = require("../config/auth");
const { calculateFeeByTime } = require("../utils/feeCalculator");

const normalizeVietnamPhone = (input) => {
  const digits = (input ?? "").toString().replace(/\D/g, "");
  if (!digits) return "";

  if (digits.startsWith("84")) return digits;
  if (digits.startsWith("0")) return `84${digits.slice(1)}`;

  // If user types without leading 0, treat it as VN national number.
  if (digits.length >= 9 && digits.length <= 10) return `84${digits}`;

  return digits;
};

const normalizePlate = (value) => {
  const raw = (value ?? "").toString().trim().toUpperCase();
  if (!raw) return "";

  const clean = raw.replace(/[^A-Z0-9]/g, "");
  if (!clean) return "";

  if (clean.length <= 3) return clean;
  return `${clean.slice(0, 3)}-${clean.slice(3)}`;
};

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
    }
  }
  return variants;
};

const toPublicUser = (user) => {
  if (!user) return null;
  return {
    id: user.id,
    phone: user.phone,
    fullName: user.full_name,
    email: user.email,
    createdAt: user.created_at,
  };
};

const toPublicVehicle = (vehicle) => {
  if (!vehicle) return null;
  return {
    id: vehicle.id,
    licensePlate: vehicle.license_plate,
    vehicleType: vehicle.vehicle_type,
    isDefault: Boolean(vehicle.is_default),
    createdAt: vehicle.created_at,
  };
};

const requireUserId = (req) => {
  const userId = req.user?.userId;
  if (!userId || !Number.isInteger(Number(userId))) return null;
  return Number(userId);
};

class AuthController {
  // POST /api/auth/register
  static async register(req, res, next) {
    try {
      const {
        phone,
        username,
        password,
        full_name,
        fullName,
        email,
        license_plates,
        licensePlates,
      } = req.body || {};

      const normalizedPhone = normalizeVietnamPhone(phone || username);
      const displayName = (full_name || fullName || "").toString().trim();
      const plainPassword = (password ?? "").toString();
      const trimmedEmail = (email || "").toString().trim().toLowerCase();

      if (!normalizedPhone) {
        return errorResponse(res, "Vui lòng nhập số điện thoại", 400);
      }

      if (!displayName) {
        return errorResponse(res, "Vui lòng nhập họ và tên", 400);
      }

      if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
        return errorResponse(res, "Vui lòng nhập email hợp lệ", 400);
      }

      if (plainPassword.length < 8) {
        return errorResponse(res, "Mật khẩu phải có ít nhất 8 ký tự", 400);
      }

      const requireOtp =
        (process.env.REQUIRE_OTP_REGISTER || "true").toLowerCase() === "true";
      if (requireOtp) {
        const otpVerified = await OtpCode.hasVerified(trimmedEmail, "register");
        if (!otpVerified) {
          return errorResponse(
            res,
            "Vui lòng xác minh OTP qua email trước khi đăng ký",
            400,
          );
        }
      }

      const existed = await User.findByPhone(normalizedPhone);
      if (existed) {
        return errorResponse(res, "Số điện thoại đã được đăng ký", 409);
      }

      const hashedPassword = await bcrypt.hash(plainPassword, 10);
      const created = await User.create({
        phone: normalizedPhone,
        password: hashedPassword,
        full_name: displayName,
        email: trimmedEmail || null,
      });

      const rawPlates = Array.isArray(license_plates)
        ? license_plates
        : Array.isArray(licensePlates)
          ? licensePlates
          : [];

      const uniquePlates = Array.from(
        new Set(rawPlates.map(normalizePlate).filter(Boolean)),
      );

      const vehicles = [];
      if (uniquePlates.length) {
        const now = new Date();
        for (let i = 0; i < uniquePlates.length; i++) {
          // eslint-disable-next-line no-await-in-loop
          const v = await UserVehicle.create({
            user_id: created.id,
            license_plate: uniquePlates[i],
            vehicle_type: "motorbike",
            is_default: i === 0,
            created_at: now,
            updated_at: now,
          });
          vehicles.push(v);
        }
      }

      return successResponse(
        res,
        {
          message: "Đăng ký thành công",
          user: toPublicUser(created),
          vehicles: vehicles.map(toPublicVehicle),
        },
        201,
      );
    } catch (error) {
      if (error?.name === "SequelizeUniqueConstraintError") {
        return errorResponse(res, "Số điện thoại đã được đăng ký", 409);
      }
      next(error);
    }
  }

  // POST /api/auth/login
  static async login(req, res, next) {
    try {
      const { phone, username, password } = req.body || {};

      const normalizedPhone = normalizeVietnamPhone(phone || username);
      const plainPassword = (password ?? "").toString();

      if (!normalizedPhone || !plainPassword) {
        return errorResponse(
          res,
          "Vui lòng nhập số điện thoại và mật khẩu",
          400,
        );
      }

      const user = await User.findByPhone(normalizedPhone);
      if (!user) {
        return errorResponse(
          res,
          "Số điện thoại hoặc mật khẩu không đúng",
          401,
        );
      }

      const ok = await User.verifyPassword(plainPassword, user.password);
      if (!ok) {
        return errorResponse(
          res,
          "Số điện thoại hoặc mật khẩu không đúng",
          401,
        );
      }

      const token = jwt.sign(
        {
          userId: user.id,
          phone: user.phone,
          role: "user",
        },
        JWT_SECRET,
        { expiresIn: JWT_EXPIRES_IN },
      );

      return successResponse(res, {
        message: "Đăng nhập thành công",
        token,
        user: toPublicUser(user),
      });
    } catch (error) {
      next(error);
    }
  }

  // GET /api/auth/profile
  static async getProfile(req, res, next) {
    try {
      const userId = requireUserId(req);
      if (!userId) {
        return errorResponse(res, "Vui lòng đăng nhập", 401);
      }

      const user = await User.findPublicById(userId);
      if (!user) {
        return errorResponse(res, "Không tìm thấy tài khoản", 404);
      }

      const vehicles = await UserVehicle.findAll({
        where: { user_id: userId },
        order: [
          ["is_default", "DESC"],
          ["created_at", "DESC"],
          ["id", "DESC"],
        ],
      });

      return successResponse(res, {
        user: toPublicUser(user),
        vehicles: vehicles.map(toPublicVehicle),
      });
    } catch (error) {
      next(error);
    }
  }

  // PUT /api/auth/profile
  static async updateProfile(req, res, next) {
    try {
      const userId = requireUserId(req);
      if (!userId) {
        return errorResponse(res, "Vui lòng đăng nhập", 401);
      }

      const { full_name, fullName, email } = req.body || {};

      const nextName = (full_name || fullName || "").toString().trim();
      const nextEmail = email == null ? null : email.toString().trim();

      if (!nextName) {
        return errorResponse(res, "Vui lòng nhập họ và tên", 400);
      }

      await User.update(
        {
          full_name: nextName,
          email: nextEmail && nextEmail.length ? nextEmail : null,
          updated_at: new Date(),
        },
        { where: { id: userId } },
      );

      const updated = await User.findPublicById(userId);
      return successResponse(res, {
        message: "Cập nhật hồ sơ thành công",
        user: toPublicUser(updated),
      });
    } catch (error) {
      next(error);
    }
  }

  // POST /api/auth/change-password
  static async changePassword(req, res, next) {
    try {
      const userId = requireUserId(req);
      if (!userId) {
        return errorResponse(res, "Vui lòng đăng nhập", 401);
      }

      const { oldPassword, newPassword } = req.body || {};
      const oldPw = (oldPassword ?? "").toString();
      const newPw = (newPassword ?? "").toString();

      if (!oldPw || !newPw) {
        return errorResponse(res, "Vui lòng nhập mật khẩu cũ và mới", 400);
      }

      if (newPw.length < 8) {
        return errorResponse(res, "Mật khẩu mới phải có ít nhất 8 ký tự", 400);
      }

      const user = await User.findOne({ where: { id: userId } });
      if (!user) {
        return errorResponse(res, "Không tìm thấy tài khoản", 404);
      }

      const ok = await User.verifyPassword(oldPw, user.password);
      if (!ok) {
        return errorResponse(res, "Mật khẩu cũ không đúng", 400);
      }

      await User.changePassword(userId, newPw);

      return successResponse(res, { message: "Đổi mật khẩu thành công" });
    } catch (error) {
      next(error);
    }
  }

  // GET /api/auth/vehicles
  static async listVehicles(req, res, next) {
    try {
      const userId = requireUserId(req);
      if (!userId) {
        return errorResponse(res, "Vui lòng đăng nhập", 401);
      }

      const vehicles = await UserVehicle.findAll({
        where: { user_id: userId },
        order: [
          ["is_default", "DESC"],
          ["created_at", "DESC"],
          ["id", "DESC"],
        ],
      });

      return successResponse(res, { vehicles: vehicles.map(toPublicVehicle) });
    } catch (error) {
      next(error);
    }
  }

  // POST /api/auth/vehicles
  static async addVehicle(req, res, next) {
    try {
      const userId = requireUserId(req);
      if (!userId) {
        return errorResponse(res, "Vui lòng đăng nhập", 401);
      }

      const { license_plate, licensePlate, vehicle_type, vehicleType } =
        req.body || {};

      const plate = normalizePlate(license_plate || licensePlate);
      if (!plate) {
        return errorResponse(res, "Vui lòng nhập biển số xe", 400);
      }

      const safeType = new Set(["motorbike", "car", "truck"]).has(
        (vehicle_type || vehicleType || "").toString(),
      )
        ? (vehicle_type || vehicleType).toString()
        : "motorbike";

      const existed = await UserVehicle.findOne({
        where: { user_id: userId, license_plate: plate },
        attributes: ["id"],
      });

      if (existed) {
        return errorResponse(res, "Biển số đã tồn tại", 409);
      }

      const hasAny = await UserVehicle.findOne({
        where: { user_id: userId },
        attributes: ["id"],
      });

      const now = new Date();
      const created = await UserVehicle.create({
        user_id: userId,
        license_plate: plate,
        vehicle_type: safeType,
        is_default: !hasAny,
        created_at: now,
        updated_at: now,
      });

      return successResponse(
        res,
        {
          message: "Thêm biển số thành công",
          vehicle: toPublicVehicle(created),
        },
        201,
      );
    } catch (error) {
      if (error?.name === "SequelizeUniqueConstraintError") {
        return errorResponse(res, "Biển số đã tồn tại", 409);
      }
      next(error);
    }
  }

  // DELETE /api/auth/vehicles/:id
  static async deleteVehicle(req, res, next) {
    try {
      const userId = requireUserId(req);
      if (!userId) {
        return errorResponse(res, "Vui lòng đăng nhập", 401);
      }

      const id = Number(req.params.id);
      if (!Number.isInteger(id)) {
        return errorResponse(res, "ID không hợp lệ", 400);
      }

      const vehicle = await UserVehicle.findOne({
        where: { id, user_id: userId },
      });

      if (!vehicle) {
        return errorResponse(res, "Không tìm thấy biển số", 404);
      }

      const wasDefault = Boolean(vehicle.is_default);
      await vehicle.destroy();

      if (wasDefault) {
        const replacement = await UserVehicle.findOne({
          where: { user_id: userId },
          order: [
            ["created_at", "DESC"],
            ["id", "DESC"],
          ],
        });
        if (replacement) {
          await UserVehicle.update(
            { is_default: true, updated_at: new Date() },
            { where: { id: replacement.id, user_id: userId } },
          );
        }
      }

      return successResponse(res, { message: "Xóa biển số thành công" });
    } catch (error) {
      next(error);
    }
  }

  // POST /api/auth/vehicles/:id/default
  static async setDefaultVehicle(req, res, next) {
    try {
      const userId = requireUserId(req);
      if (!userId) {
        return errorResponse(res, "Vui lòng đăng nhập", 401);
      }

      const id = Number(req.params.id);
      if (!Number.isInteger(id)) {
        return errorResponse(res, "ID không hợp lệ", 400);
      }

      const vehicle = await UserVehicle.findOne({
        where: { id, user_id: userId },
      });

      if (!vehicle) {
        return errorResponse(res, "Không tìm thấy biển số", 404);
      }

      await UserVehicle.update(
        { is_default: false, updated_at: new Date() },
        { where: { user_id: userId, is_default: true } },
      );

      await UserVehicle.update(
        { is_default: true, updated_at: new Date() },
        { where: { id, user_id: userId } },
      );

      const updated = await UserVehicle.findOne({
        where: { id, user_id: userId },
      });
      return successResponse(res, {
        message: "Đã đặt làm biển số mặc định",
        vehicle: toPublicVehicle(updated),
      });
    } catch (error) {
      next(error);
    }
  }

  // Utility endpoint for app: list my reservations filtered by my plates.
  // GET /api/auth/reservations
  static async listMyReservations(req, res, next) {
    try {
      const userId = requireUserId(req);
      if (!userId) {
        return errorResponse(res, "Vui lòng đăng nhập", 401);
      }

      const ParkingReservation = require("../models/ParkingReservation.model");

      const vehicles = await UserVehicle.findAll({
        where: { user_id: userId },
        attributes: ["license_plate"],
      });

      const displayPlateByCompact = new Map();
      const queryPlates = new Set();
      for (const v of vehicles) {
        const rawPlate = (v.license_plate ?? "")
          .toString()
          .trim()
          .toUpperCase();
        const compact = compactPlate(rawPlate);
        if (!compact) continue;
        if (!displayPlateByCompact.has(compact)) {
          displayPlateByCompact.set(compact, rawPlate);
        }
        for (const variant of plateVariants(rawPlate)) {
          queryPlates.add(variant);
        }
      }

      const plateList = Array.from(queryPlates);
      if (!plateList.length) {
        return successResponse(res, { reservations: [] });
      }

      const statusRaw = (req.query?.status ?? "").toString().trim();
      const requestedPlate = normalizePlate(req.query?.license_plate);
      const limitRaw = Number.parseInt((req.query?.limit ?? "").toString(), 10);
      const limit = Number.isFinite(limitRaw)
        ? Math.min(Math.max(limitRaw, 1), 500)
        : 200;

      const allowedStatuses = new Set([
        "upcoming",
        "active",
        "cancelled",
        "completed",
      ]);

      const where = {
        license_plate: { [Op.in]: plateList },
      };

      if (requestedPlate) {
        const requestedVariants = Array.from(plateVariants(requestedPlate));
        const filteredPlateList = plateList.filter((plate) =>
          requestedVariants.includes(plate),
        );

        if (!filteredPlateList.length) {
          return successResponse(res, { reservations: [] });
        }

        where.license_plate = { [Op.in]: filteredPlateList };
      }

      if (statusRaw) {
        const statuses = statusRaw
          .split(",")
          .map((s) => s.trim().toLowerCase())
          .filter((s) => allowedStatuses.has(s));

        if (statuses.length === 1) {
          where.status = statuses[0];
        } else if (statuses.length > 1) {
          where.status = { [Op.in]: statuses };
        }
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
          "note",
          "arrival_time",
          "duration_hours",
          "reservation_type",
          "estimated_fee",
          "status",
          "created_at",
          "updated_at",
        ],
        where,
        order: [
          ["created_at", "DESC"],
          ["id", "DESC"],
        ],
        limit,
      });

      const mappedReservations = reservations.map((row) => {
        const data = row.toJSON ? row.toJSON() : { ...row };
        const compact = compactPlate(data.license_plate);
        const display = displayPlateByCompact.get(compact);
        if (display) data.license_plate = display;
        return data;
      });

      return successResponse(res, { reservations: mappedReservations });
    } catch (error) {
      next(error);
    }
  }

  // Utility endpoint for app: list my parking sessions filtered by my plates.
  // GET /api/auth/sessions
  static async listMySessions(req, res, next) {
    try {
      const userId = requireUserId(req);
      if (!userId) {
        return errorResponse(res, "Vui lòng đăng nhập", 401);
      }

      const ParkingSession = require("../models/ParkingSession.model");

      const vehicles = await UserVehicle.findAll({
        where: { user_id: userId },
        attributes: ["license_plate"],
      });

      const displayPlateByCompact = new Map();
      const queryPlates = new Set();
      for (const v of vehicles) {
        const rawPlate = (v.license_plate ?? "")
          .toString()
          .trim()
          .toUpperCase();
        const compact = compactPlate(rawPlate);
        if (!compact) continue;
        if (!displayPlateByCompact.has(compact)) {
          displayPlateByCompact.set(compact, rawPlate);
        }
        for (const variant of plateVariants(rawPlate)) {
          queryPlates.add(variant);
        }
      }

      const plateList = Array.from(queryPlates);
      if (!plateList.length) {
        return successResponse(res, { sessions: [] });
      }

      const allowedStatuses = new Set([
        "IN_PARKING",
        "WAIT_PAYMENT",
        "PAID",
        "UNPAID",
        "DEBT",
        "CANCELLED",
      ]);

      const status = (req.query?.status ?? "").toString().trim();
      const limitRaw = Number.parseInt((req.query?.limit ?? "").toString(), 10);
      const limit = Number.isFinite(limitRaw)
        ? Math.min(Math.max(limitRaw, 1), 500)
        : 200;

      const where = {
        license_plate: { [Op.in]: plateList },
      };
      if (status && allowedStatuses.has(status)) {
        where.status = status;
      }

      const sessions = await ParkingSession.findAll({
        attributes: [
          "id",
          "license_plate",
          "vehicle_type",
          "status",
          "amount",
          "time_in",
          "time_out",
          "image_url",
          "image_url_out",
        ],
        where,
        order: [
          ["time_in", "DESC"],
          ["id", "DESC"],
        ],
        limit,
      });

      const now = new Date();

      const mappedSessions = sessions.map((row) => {
        const data = row.toJSON ? row.toJSON() : { ...row };

        if (data?.status === "IN_PARKING" && data?.time_in) {
          const fee = calculateFeeByTime(data.vehicle_type, data.time_in, now);
          data.estimated_amount = fee.amount;
          data.estimated_minutes = fee.minutes;
          data.amount = fee.amount;
        }

        const compact = compactPlate(data.license_plate);
        const display = displayPlateByCompact.get(compact);
        if (display) data.license_plate = display;
        return data;
      });

      return successResponse(res, { sessions: mappedSessions });
    } catch (error) {
      next(error);
    }
  }

  /**
   * Lấy thống kê gửi xe của user (dùng cho profile screen Flutter).
   * GET /api/auth/stats
   */
  static async getMyStats(req, res, next) {
    try {
      const userId = requireUserId(req);
      if (!userId) {
        return errorResponse(res, "Vui lòng đăng nhập", 401);
      }

      const vehicles = await UserVehicle.findAll({
        where: { user_id: userId },
        attributes: ["license_plate"],
      });

      if (!vehicles.length) {
        return successResponse(res, {
          total_sessions: 0,
          total_paid: 0,
          currently_parking: 0,
        });
      }

      // Tạo tất cả variant biển số (giống listMySessions)
      const queryPlates = new Set();
      for (const v of vehicles) {
        for (const variant of plateVariants(v.license_plate)) {
          queryPlates.add(variant);
        }
      }

      const plateList = Array.from(queryPlates);
      if (!plateList.length) {
        return successResponse(res, {
          total_sessions: 0,
          total_paid: 0,
          currently_parking: 0,
        });
      }

      // Đếm sessions liên quan
      const allSessions = await ParkingSession.findAll({
        attributes: ["status", "payment_status"],
        where: {
          license_plate: { [Op.in]: plateList },
        },
      });

      const totalSessions = allSessions.length;
      const totalPaid = allSessions.filter(
        (s) => s.payment_status === "paid" || s.status === "PAID",
      ).length;
      const currentlyParking = allSessions.filter(
        (s) => s.status === "IN_PARKING",
      ).length;

      return successResponse(res, {
        total_sessions: totalSessions,
        total_paid: totalPaid,
        currently_parking: currentlyParking,
      });
    } catch (error) {
      next(error);
    }
  }
}

module.exports = AuthController;
