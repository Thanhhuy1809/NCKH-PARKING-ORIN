const jwt = require("jsonwebtoken");
const bcrypt = require("bcrypt");
const { Op } = require("sequelize");
const Admin = require("../models/Admin.model");
const User = require("../models/User.model");
const UserVehicle = require("../models/UserVehicle.model");
const ParkingReservation = require("../models/ParkingReservation.model");
const ReservationPayment = require("../models/ReservationPayment.model");
const ParkingSession = require("../models/ParkingSession.model");
const Payment = require("../models/Payment");
const { successResponse, errorResponse } = require("../utils/response");
const { JWT_SECRET, JWT_EXPIRES_IN } = require("../config/auth");

class AdminController {
  // Danh sách user đăng ký từ mobile app
  static async listMobileUsers(req, res, next) {
    try {
      const users = await User.findAll({
        attributes: ["id", "phone", "full_name", "email", "created_at"],
        order: [
          ["created_at", "DESC"],
          ["id", "DESC"],
        ],
      });

      const userIds = users.map((u) => u.id);
      if (!userIds.length) {
        return successResponse(res, { users: [] });
      }

      const vehicles = await UserVehicle.findAll({
        where: { user_id: { [Op.in]: userIds } },
        attributes: ["user_id", "license_plate"],
      });

      const platesByUser = new Map();
      for (const v of vehicles) {
        const userId = Number(v.user_id);
        if (!platesByUser.has(userId)) platesByUser.set(userId, new Set());
        platesByUser.get(userId).add(v.license_plate);
      }

      const allPlates = Array.from(
        new Set(
          Array.from(platesByUser.values()).flatMap((set) => Array.from(set)),
        ),
      );

      let reservations = [];
      if (allPlates.length) {
        reservations = await ParkingReservation.findAll({
          where: { license_plate: { [Op.in]: allPlates } },
          attributes: ["id", "license_plate"],
        });
      }

      const reservationCountByPlate = new Map();
      for (const r of reservations) {
        const plate = (r.license_plate || "").toString();
        reservationCountByPlate.set(
          plate,
          (reservationCountByPlate.get(plate) || 0) + 1,
        );
      }

      const mapped = users.map((u) => {
        const uid = Number(u.id);
        const plateSet = platesByUser.get(uid) || new Set();
        const plateList = Array.from(plateSet);
        const reservationCount = plateList.reduce(
          (sum, p) => sum + (reservationCountByPlate.get(p) || 0),
          0,
        );

        return {
          id: u.id,
          phone: u.phone,
          full_name: u.full_name,
          email: u.email,
          created_at: u.created_at,
          license_plates: plateList,
          vehicle_count: plateList.length,
          reservation_count: reservationCount,
        };
      });

      return successResponse(res, { users: mapped });
    } catch (error) {
      next(error);
    }
  }

  // Chi tiết user mobile app + lịch sử đặt chỗ/thanh toán
  static async getMobileUserDetail(req, res, next) {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        return errorResponse(res, "ID user không hợp lệ", 400);
      }

      const user = await User.findOne({
        where: { id },
        attributes: ["id", "phone", "full_name", "email", "created_at"],
      });

      if (!user) {
        return errorResponse(res, "Không tìm thấy user", 404);
      }

      const vehicles = await UserVehicle.findAll({
        where: { user_id: id },
        attributes: [
          "id",
          "license_plate",
          "vehicle_type",
          "is_default",
          "created_at",
        ],
        order: [
          ["is_default", "DESC"],
          ["created_at", "DESC"],
          ["id", "DESC"],
        ],
      });

      const plates = vehicles.map((v) => v.license_plate).filter(Boolean);

      let reservations = [];
      let sessions = [];
      if (plates.length) {
        reservations = await ParkingReservation.findAll({
          where: {
            [Op.or]: [
              { created_by: id },
              { license_plate: { [Op.in]: plates } },
            ],
          },
          attributes: [
            "id",
            "booking_code",
            "license_plate",
            "spot_number",
            "zone",
            "arrival_time",
            "duration_hours",
            "estimated_fee",
            "status",
            "created_at",
          ],
          order: [
            ["created_at", "DESC"],
            ["id", "DESC"],
          ],
          limit: 500,
        });

        sessions = await ParkingSession.findAll({
          where: { license_plate: { [Op.in]: plates } },
          attributes: [
            "id",
            "license_plate",
            "vehicle_type",
            "status",
            "payment_status",
            "amount",
            "time_in",
            "time_out",
          ],
          order: [
            ["time_in", "DESC"],
            ["id", "DESC"],
          ],
          limit: 500,
        });
      }

      const reservationIds = reservations.map((r) => r.id);
      const sessionIds = sessions.map((s) => s.id);

      let reservationPayments = [];
      let sessionPayments = [];
      if (reservationIds.length) {
        reservationPayments = await ReservationPayment.findAll({
          where: { reservation_id: { [Op.in]: reservationIds } },
          attributes: [
            "id",
            "reservation_id",
            "payment_code",
            "amount",
            "status",
            "transaction_id",
            "paid_at",
            "created_at",
          ],
          order: [
            ["created_at", "DESC"],
            ["id", "DESC"],
          ],
        });
      }

      if (sessionIds.length) {
        sessionPayments = await Payment.findAll({
          where: { session_id: { [Op.in]: sessionIds } },
          attributes: [
            "id",
            "session_id",
            "payment_code",
            "amount",
            "status",
            "transaction_id",
            "paid_at",
            "created_at",
          ],
          order: [
            ["created_at", "DESC"],
            ["id", "DESC"],
          ],
        });
      }

      const latestReservationPaymentByReservationId = new Map();
      for (const p of reservationPayments) {
        const key = Number(p.reservation_id);
        if (!latestReservationPaymentByReservationId.has(key)) {
          latestReservationPaymentByReservationId.set(key, p);
        }
      }

      const latestSessionPaymentBySessionId = new Map();
      for (const p of sessionPayments) {
        const key = Number(p.session_id);
        if (!latestSessionPaymentBySessionId.has(key)) {
          latestSessionPaymentBySessionId.set(key, p);
        }
      }

      const reservationHistory = reservations.map((r) => {
        const payment = latestReservationPaymentByReservationId.get(
          Number(r.id),
        );
        return {
          id: r.id,
          booking_code: r.booking_code,
          license_plate: r.license_plate,
          vehicle_type: r.vehicle_type,
          spot_number: r.spot_number,
          zone: r.zone,
          arrival_time: r.arrival_time,
          duration_hours: r.duration_hours,
          reservation_type: r.reservation_type,
          estimated_fee: r.estimated_fee,
          reservation_status: r.status,
          created_at: r.created_at,
          payment: payment
            ? {
                id: payment.id,
                payment_code: payment.payment_code,
                amount: payment.amount,
                status: payment.status,
                transaction_id: payment.transaction_id,
                paid_at: payment.paid_at,
                created_at: payment.created_at,
              }
            : null,
        };
      });

      const sessionHistory = sessions.map((s) => {
        const payment = latestSessionPaymentBySessionId.get(Number(s.id));
        return {
          id: s.id,
          license_plate: s.license_plate,
          vehicle_type: s.vehicle_type,
          session_status: s.status,
          payment_status: s.payment_status,
          amount: s.amount,
          time_in: s.time_in,
          time_out: s.time_out,
          payment: payment
            ? {
                id: payment.id,
                payment_code: payment.payment_code,
                amount: payment.amount,
                status: payment.status,
                transaction_id: payment.transaction_id,
                paid_at: payment.paid_at,
                created_at: payment.created_at,
              }
            : null,
        };
      });

      return successResponse(res, {
        user: {
          id: user.id,
          phone: user.phone,
          full_name: user.full_name,
          email: user.email,
          created_at: user.created_at,
        },
        vehicles: vehicles.map((v) => ({
          id: v.id,
          license_plate: v.license_plate,
          vehicle_type: v.vehicle_type,
          is_default: Boolean(v.is_default),
          created_at: v.created_at,
        })),
        reservation_history: reservationHistory,
        session_history: sessionHistory,
      });
    } catch (error) {
      next(error);
    }
  }

  // Danh sách tài khoản đã đăng ký
  static async listAccounts(req, res, next) {
    try {
      const accounts = await Admin.findAll({
        attributes: [
          "id",
          "username",
          "full_name",
          "email",
          "role",
          "created_at",
        ],
        order: [
          ["created_at", "DESC"],
          ["id", "DESC"],
        ],
      });

      return successResponse(res, {
        accounts,
      });
    } catch (error) {
      next(error);
    }
  }

  // Đăng ký tài khoản (phục vụ mobile app)
  static async register(req, res, next) {
    try {
      const { username, password, full_name, fullName, email, role } = req.body;

      const normalizedUsername = username?.toString().trim();
      const displayName = (full_name || fullName || "").toString().trim();
      const plainPassword = password?.toString() || "";

      if (!normalizedUsername || !plainPassword) {
        return errorResponse(
          res,
          "Vui lòng nhập tên đăng nhập và mật khẩu",
          400,
        );
      }

      if (!displayName) {
        return errorResponse(res, "Vui lòng nhập họ và tên", 400);
      }

      if (plainPassword.length < 6) {
        return errorResponse(res, "Mật khẩu phải có ít nhất 6 ký tự", 400);
      }

      const existing = await Admin.findByUsername(normalizedUsername);
      if (existing) {
        return errorResponse(res, "Tài khoản đã tồn tại", 409);
      }

      const allowedRoles = new Set(["admin", "manager", "staff"]);
      const safeRole = allowedRoles.has(role) ? role : undefined;

      const hashedPassword = await bcrypt.hash(plainPassword, 10);
      const created = await Admin.create({
        username: normalizedUsername,
        password: hashedPassword,
        full_name: displayName,
        email: email ? email.toString().trim() : null,
        ...(safeRole ? { role: safeRole } : {}),
      });

      return successResponse(
        res,
        {
          message: "Đăng ký thành công",
          user: {
            id: created.id,
            username: created.username,
            fullName: created.full_name,
            email: created.email,
            role: created.role || "admin",
          },
        },
        201,
      );
    } catch (error) {
      // Friendly message on unique constraint
      if (error?.name === "SequelizeUniqueConstraintError") {
        return errorResponse(res, "Tài khoản đã tồn tại", 409);
      }
      next(error);
    }
  }

  // Đăng nhập admin
  static async login(req, res, next) {
    try {
      const { username, password } = req.body;

      // Validate
      if (!username || !password) {
        return errorResponse(
          res,
          "Vui lòng nhập tên đăng nhập và mật khẩu",
          400,
        );
      }

      // Tìm admin
      const admin = await Admin.findByUsername(username);
      if (!admin) {
        return errorResponse(
          res,
          "Tên đăng nhập hoặc mật khẩu không đúng",
          401,
        );
      }

      // Verify password
      const isValidPassword = await Admin.verifyPassword(
        password,
        admin.password,
      );
      if (!isValidPassword) {
        return errorResponse(
          res,
          "Tên đăng nhập hoặc mật khẩu không đúng",
          401,
        );
      }

      // Tạo JWT token
      const token = jwt.sign(
        {
          adminId: admin.id,
          username: admin.username,
          role: admin.role || "admin",
        },
        JWT_SECRET,
        { expiresIn: JWT_EXPIRES_IN },
      );

      // Set httpOnly cookie cho web dashboard (XSS-safe)
      const isProduction = process.env.NODE_ENV === "production";
      res.cookie("admin_token", token, {
        httpOnly: true,
        secure: isProduction,
        sameSite: isProduction ? "strict" : "lax",
        maxAge: 30 * 24 * 60 * 60 * 1000, // 30 ngày
        path: "/",
      });

      return successResponse(res, {
        message: "Đăng nhập thành công",
        token,
        must_change_password: !!admin.must_change_password,
        user: {
          id: admin.id,
          username: admin.username,
          fullName: admin.full_name,
          email: admin.email,
          role: admin.role || "admin",
        },
      });
    } catch (error) {
      next(error);
    }
  }

  // Lấy thông tin profile admin
  static async getProfile(req, res, next) {
    try {
      const adminId = req.admin.adminId;

      const admin = await Admin.findById(adminId);
      if (!admin) {
        return errorResponse(res, "Không tìm thấy admin", 404);
      }

      return successResponse(res, {
        user: admin,
      });
    } catch (error) {
      next(error);
    }
  }

  // Đổi mật khẩu
  static async changePassword(req, res, next) {
    try {
      const adminId = req.admin.adminId;
      const { oldPassword, newPassword } = req.body;

      if (!oldPassword || !newPassword) {
        return errorResponse(
          res,
          "Vui lòng nhập mật khẩu cũ và mật khẩu mới",
          400,
        );
      }

      if (newPassword.length < 6) {
        return errorResponse(res, "Mật khẩu mới phải có ít nhất 6 ký tự", 400);
      }

      // Lấy admin hiện tại
      const admin = await Admin.findByUsername(req.admin.username);
      if (!admin) {
        return errorResponse(res, "Không tìm thấy admin", 404);
      }

      // Verify mật khẩu cũ
      const isValid = await Admin.verifyPassword(oldPassword, admin.password);
      if (!isValid) {
        return errorResponse(res, "Mật khẩu cũ không đúng", 400);
      }

      // Đổi mật khẩu + xóa flag must_change_password
      await Admin.changePassword(adminId, newPassword);
      await Admin.update(
        { must_change_password: false },
        { where: { id: adminId } },
      );

      return successResponse(res, {
        message: "Đổi mật khẩu thành công",
      });
    } catch (error) {
      next(error);
    }
  }

  // Đăng xuất admin — xóa httpOnly cookie
  static async logout(req, res) {
    res.clearCookie("admin_token", { path: "/" });
    return successResponse(res, {
      message: "Đăng xuất thành công",
    });
  }

  /**
   * Tra cứu thông tin chủ xe theo biển số
   * GET /api/admin/vehicle-lookup/:plate
   */
  static async vehicleLookupByPlate(req, res, next) {
    try {
      const rawPlate = (req.params.plate || "").toString().trim().toUpperCase();
      if (!rawPlate) {
        return errorResponse(res, "Vui lòng nhập biển số xe", 400);
      }

      // Compact plate for flexible matching
      const compactInput = rawPlate.replace(/[^A-Z0-9]/g, "");

      // Find all UserVehicle records matching this plate
      const allVehicles = await UserVehicle.findAll({
        attributes: ["id", "user_id", "license_plate", "vehicle_type", "is_default", "created_at"],
      });

      const matchedVehicle = allVehicles.find((v) => {
        const compact = (v.license_plate || "").replace(/[^A-Z0-9]/g, "").toUpperCase();
        return compact === compactInput;
      });

      if (!matchedVehicle) {
        // Biển số chưa được đăng ký — trả về lịch sử session nếu có
        const sessions = await ParkingSession.findAll({
          where: { license_plate: rawPlate },
          order: [["time_in", "DESC"]],
          limit: 50,
        });

        // Thử tìm theo compact
        let sessionsCompact = [];
        if (!sessions.length) {
          const allSessions = await ParkingSession.findAll({
            order: [["time_in", "DESC"]],
            limit: 1000,
          });
          sessionsCompact = allSessions.filter((s) => {
            const compact = (s.license_plate || "").replace(/[^A-Z0-9]/g, "").toUpperCase();
            return compact === compactInput;
          }).slice(0, 50);
        }

        return successResponse(res, {
          registered: false,
          message: "Biển số xe chưa được đăng ký thông tin trên hệ thống",
          license_plate: rawPlate,
          user: null,
          vehicles: [],
          session_history: sessions.length ? sessions : sessionsCompact,
        });
      }

      // Tìm thấy — lấy thông tin user
      const user = await User.findByPk(matchedVehicle.user_id, {
        attributes: ["id", "phone", "full_name", "email", "balance", "auto_pay_enabled", "created_at"],
      });

      if (!user) {
        return successResponse(res, {
          registered: false,
          message: "Biển số xe chưa được đăng ký thông tin trên hệ thống",
          license_plate: rawPlate,
          user: null,
          vehicles: [],
          session_history: [],
        });
      }

      // Lấy tất cả xe của user
      const userVehicles = await UserVehicle.findAll({
        where: { user_id: user.id },
        attributes: ["id", "license_plate", "vehicle_type", "is_default", "created_at"],
        order: [["is_default", "DESC"], ["created_at", "DESC"]],
      });

      // Lấy lịch sử gửi xe cho tất cả biển số của user
      const allPlates = userVehicles.map((v) => v.license_plate).filter(Boolean);
      const compactPlates = allPlates.map((p) => (p || "").replace(/[^A-Z0-9]/g, "").toUpperCase());

      const allSessionsRaw = await ParkingSession.findAll({
        order: [["time_in", "DESC"]],
        limit: 2000,
      });

      const sessionHistory = allSessionsRaw
        .filter((s) => {
          const sc = (s.license_plate || "").replace(/[^A-Z0-9]/g, "").toUpperCase();
          return compactPlates.includes(sc);
        })
        .slice(0, 100);

      // Tính tổng nợ
      const totalDebt = sessionHistory
        .filter((s) => s.status === "DEBT" || s.status === "UNPAID")
        .reduce((sum, s) => sum + (parseFloat(s.amount) || 0), 0);

      // Tổng đã thanh toán
      const totalPaid = sessionHistory
        .filter((s) => s.status === "PAID")
        .reduce((sum, s) => sum + (parseFloat(s.amount) || 0), 0);

      return successResponse(res, {
        registered: true,
        message: "Tìm thấy thông tin chủ xe",
        license_plate: rawPlate,
        user: {
          id: user.id,
          phone: user.phone,
          full_name: user.full_name,
          email: user.email,
          balance: parseFloat(user.balance) || 0,
          auto_pay_enabled: Boolean(user.auto_pay_enabled),
          created_at: user.created_at,
        },
        vehicles: userVehicles.map((v) => ({
          id: v.id,
          license_plate: v.license_plate,
          vehicle_type: v.vehicle_type,
          is_default: Boolean(v.is_default),
          created_at: v.created_at,
        })),
        summary: {
          total_sessions: sessionHistory.length,
          total_paid: totalPaid,
          total_debt: totalDebt,
          currently_parking: sessionHistory.filter((s) => s.status === "IN_PARKING").length,
        },
        session_history: sessionHistory.map((s) => ({
          id: s.id,
          license_plate: s.license_plate,
          vehicle_type: s.vehicle_type,
          status: s.status,
          payment_status: s.payment_status,
          amount: s.amount,
          time_in: s.time_in,
          time_out: s.time_out,
          source: s.source,
        })),
      });
    } catch (error) {
      next(error);
    }
  }
}

module.exports = AdminController;
