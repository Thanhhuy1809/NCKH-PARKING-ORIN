const OtpCode = require("../models/OtpCode.model");
const User = require("../models/User.model");
const { sendOTPEmail } = require("../services/emailService");
const { successResponse, errorResponse } = require("../utils/response");

/**
 * OTP Controller — Xử lý gửi + xác minh OTP cho register & forgot password.
 *
 * Flow đăng ký:
 *   1. User nhập thông tin (tên, SĐT, email) → App gọi POST /api/auth/send-otp
 *   2. Backend tạo OTP, gửi qua email → trả về { expires_in, target_masked }
 *   3. User nhập OTP 6 số → App gọi POST /api/auth/verify-otp
 *   4. Backend verify → trả về { verified: true }
 *   5. User nhập mật khẩu → App gọi POST /api/auth/register (yêu cầu OTP đã verify)
 */

const normalizeVietnamPhone = (input) => {
  const digits = (input ?? "").toString().replace(/\D/g, "");
  if (!digits) return "";
  if (digits.startsWith("84")) return digits;
  if (digits.startsWith("0")) return `84${digits.slice(1)}`;
  if (digits.length >= 9 && digits.length <= 10) return `84${digits}`;
  return digits;
};

/**
 * Mask email để hiển thị: n***@gmail.com
 */
const maskEmail = (email) => {
  if (!email || !email.includes("@")) return "***";
  const [local, domain] = email.split("@");
  if (local.length <= 2) return `${local[0]}***@${domain}`;
  return `${local[0]}${local[1]}${"*".repeat(Math.min(local.length - 2, 5))}@${domain}`;
};

/**
 * Mask phone: 84901***567
 */
const maskPhone = (phone) => {
  if (!phone || phone.length < 6) return "***";
  return `${phone.slice(0, 5)}***${phone.slice(-3)}`;
};

class OtpController {
  /**
   * POST /api/auth/send-otp
   *
   * Body: { phone, email, purpose }
   * - phone: số điện thoại (bắt buộc cho register)
   * - email: email nhận OTP (bắt buộc)
   * - purpose: 'register' | 'forgot_password'
   */
  static async sendOtp(req, res, next) {
    try {
      const { phone, email, purpose = "register" } = req.body || {};

      // Validate purpose
      const validPurposes = ["register", "forgot_password"];
      if (!validPurposes.includes(purpose)) {
        return errorResponse(res, "Mục đích không hợp lệ", 400);
      }

      // Validate email
      const trimmedEmail = (email || "").toString().trim().toLowerCase();
      if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
        return errorResponse(res, "Vui lòng nhập email hợp lệ", 400);
      }

      // Validate phone cho register
      const normalizedPhone = normalizeVietnamPhone(phone);
      if (purpose === "register" && !normalizedPhone) {
        return errorResponse(res, "Vui lòng nhập số điện thoại", 400);
      }

      // Kiểm tra trùng SĐT khi đăng ký
      if (purpose === "register" && normalizedPhone) {
        const existingUser = await User.findByPhone(normalizedPhone);
        if (existingUser) {
          return errorResponse(res, "Số điện thoại đã được đăng ký", 409);
        }
      }

      // Kiểm tra trùng email khi đăng ký
      if (purpose === "register") {
        const existingEmail = await User.findOne({
          where: { email: trimmedEmail },
          attributes: ["id"],
        });
        if (existingEmail) {
          return errorResponse(res, "Email đã được sử dụng bởi tài khoản khác", 409);
        }
      }

      // Target = email (gửi OTP qua email)
      const target = trimmedEmail;
      const targetType = "email";

      // Rate-limit check
      const isLimited = await OtpCode.isRateLimited(target, purpose);
      if (isLimited) {
        return errorResponse(
          res,
          "Bạn đã yêu cầu quá nhiều mã OTP. Vui lòng thử lại sau 15 phút.",
          429,
        );
      }

      // Tạo OTP
      const { code, expiresAt } = await OtpCode.createOtp(
        target,
        targetType,
        purpose,
      );

      // Gửi email
      const emailResult = await sendOTPEmail(trimmedEmail, code, purpose);
      if (!emailResult.success) {
        return errorResponse(
          res,
          "Không thể gửi mã OTP. Vui lòng thử lại sau.",
          500,
        );
      }

      const expiresInSeconds = Math.round(
        (expiresAt.getTime() - Date.now()) / 1000,
      );

      return successResponse(res, {
        message: "Mã OTP đã được gửi đến email của bạn",
        target_masked: maskEmail(trimmedEmail),
        target_type: targetType,
        expires_in: expiresInSeconds,
        purpose,
      });
    } catch (error) {
      next(error);
    }
  }

  /**
   * POST /api/auth/verify-otp
   *
   * Body: { phone, email, code, purpose }
   */
  static async verifyOtp(req, res, next) {
    try {
      const { email, code, purpose = "register" } = req.body || {};

      const validPurposes = ["register", "forgot_password"];
      if (!validPurposes.includes(purpose)) {
        return errorResponse(res, "Mục đích không hợp lệ", 400);
      }

      // Validate
      const trimmedEmail = (email || "").toString().trim().toLowerCase();
      const otpCode = (code || "").toString().trim();

      if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
        return errorResponse(res, "Vui lòng cung cấp email hợp lệ", 400);
      }

      if (!/^\d{6}$/.test(otpCode)) {
        return errorResponse(res, "Mã OTP phải là 6 chữ số", 400);
      }

      // Verify
      const target = trimmedEmail;
      const result = await OtpCode.verifyOtp(target, otpCode, purpose);

      if (!result.success) {
        switch (result.reason) {
          case "OTP_NOT_FOUND":
            return errorResponse(
              res,
              "Mã OTP đã hết hạn hoặc không tồn tại. Vui lòng yêu cầu mã mới.",
              400,
            );
          case "MAX_ATTEMPTS":
            return errorResponse(
              res,
              "Bạn đã nhập sai quá nhiều lần. Vui lòng yêu cầu mã OTP mới.",
              400,
            );
          case "WRONG_CODE":
            return errorResponse(
              res,
              `Mã OTP không đúng. Còn ${result.remaining} lần thử.`,
              400,
            );
          default:
            return errorResponse(res, "Xác minh thất bại", 400);
        }
      }

      return successResponse(res, {
        message: "Xác minh OTP thành công",
        verified: true,
        purpose,
      });
    } catch (error) {
      next(error);
    }
  }
}

module.exports = OtpController;
