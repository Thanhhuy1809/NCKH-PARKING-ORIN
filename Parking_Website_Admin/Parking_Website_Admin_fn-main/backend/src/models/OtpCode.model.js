const { DataTypes } = require("sequelize");
const { sequelize } = require("../config/database");

/**
 * OTP Codes — Lưu mã OTP cho xác thực đăng ký / quên mật khẩu.
 *
 * Quy tắc:
 *  - Mỗi phone/email chỉ có 1 OTP active tại 1 thời điểm.
 *  - OTP hết hạn sau 2 phút (120s).
 *  - Tối đa 5 lần thử sai.
 *  - Rate-limit: tối đa 5 OTP trong 15 phút cho cùng 1 target.
 */
const OtpCode = sequelize.define(
  "OtpCode",
  {
    id: {
      type: DataTypes.INTEGER,
      primaryKey: true,
      autoIncrement: true,
    },
    target: {
      type: DataTypes.STRING(100),
      allowNull: false,
      comment: "Số điện thoại (chuẩn hóa) hoặc email",
    },
    target_type: {
      type: DataTypes.ENUM("phone", "email"),
      allowNull: false,
      defaultValue: "phone",
    },
    code: {
      type: DataTypes.STRING(6),
      allowNull: false,
    },
    purpose: {
      type: DataTypes.ENUM("register", "forgot_password"),
      allowNull: false,
      defaultValue: "register",
    },
    attempts: {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 0,
      comment: "Số lần nhập sai",
    },
    max_attempts: {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 5,
    },
    verified: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false,
    },
    expires_at: {
      type: DataTypes.DATE,
      allowNull: false,
    },
    created_at: {
      type: DataTypes.DATE,
      allowNull: false,
      defaultValue: DataTypes.NOW,
    },
  },
  {
    tableName: "otp_codes",
    timestamps: false,
    indexes: [
      { fields: ["target", "purpose"] },
      { fields: ["expires_at"] },
    ],
  },
);

// ============ STATIC HELPERS ============

const OTP_LENGTH = 6;
const OTP_EXPIRY_SECONDS = 120; // 2 phút
const OTP_MAX_ATTEMPTS = 5;
const OTP_RATE_LIMIT_WINDOW = 15 * 60; // 15 phút
const OTP_RATE_LIMIT_MAX = 5; // Tối đa 5 lần gửi trong 15 phút

/**
 * Tạo mã OTP ngẫu nhiên 6 chữ số.
 */
OtpCode.generateCode = () => {
  // Dùng crypto để tạo OTP an toàn hơn Math.random
  const crypto = require("crypto");
  const max = Math.pow(10, OTP_LENGTH);
  const randomInt = crypto.randomInt(0, max);
  return randomInt.toString().padStart(OTP_LENGTH, "0");
};

/**
 * Kiểm tra rate-limit: không cho gửi quá 5 OTP trong 15 phút.
 * @returns {boolean} true nếu bị rate-limit
 */
OtpCode.isRateLimited = async (target, purpose) => {
  const { Op } = require("sequelize");
  const windowStart = new Date(Date.now() - OTP_RATE_LIMIT_WINDOW * 1000);

  const count = await OtpCode.count({
    where: {
      target,
      purpose,
      created_at: { [Op.gte]: windowStart },
    },
  });

  return count >= OTP_RATE_LIMIT_MAX;
};

/**
 * Tạo OTP mới. Vô hiệu hóa tất cả OTP cũ chưa dùng cho cùng target+purpose.
 */
OtpCode.createOtp = async (target, targetType, purpose) => {
  const { Op } = require("sequelize");

  // Vô hiệu hóa OTP cũ (set expired)
  await OtpCode.update(
    { expires_at: new Date(0) },
    {
      where: {
        target,
        purpose,
        verified: false,
        expires_at: { [Op.gt]: new Date() },
      },
    },
  );

  const code = OtpCode.generateCode();
  const expiresAt = new Date(Date.now() + OTP_EXPIRY_SECONDS * 1000);

  const otp = await OtpCode.create({
    target,
    target_type: targetType,
    code,
    purpose,
    attempts: 0,
    max_attempts: OTP_MAX_ATTEMPTS,
    verified: false,
    expires_at: expiresAt,
    created_at: new Date(),
  });

  return { otp, code, expiresAt };
};

/**
 * Xác minh OTP. Trả về kết quả + lý do nếu thất bại.
 */
OtpCode.verifyOtp = async (target, code, purpose) => {
  const { Op } = require("sequelize");

  const otp = await OtpCode.findOne({
    where: {
      target,
      purpose,
      verified: false,
      expires_at: { [Op.gt]: new Date() },
    },
    order: [["created_at", "DESC"]],
  });

  if (!otp) {
    return { success: false, reason: "OTP_NOT_FOUND" };
  }

  if (otp.attempts >= otp.max_attempts) {
    return { success: false, reason: "MAX_ATTEMPTS" };
  }

  if (otp.code !== code) {
    const nextAttempts = otp.attempts + 1;
    await otp.update({ attempts: nextAttempts });
    const remaining = Math.max(otp.max_attempts - nextAttempts, 0);

    if (remaining <= 0) {
      return { success: false, reason: "MAX_ATTEMPTS" };
    }

    return { success: false, reason: "WRONG_CODE", remaining };
  }

  // Xác minh thành công
  await otp.update({ verified: true });
  return { success: true, otpId: otp.id };
};

/**
 * Kiểm tra xem target+purpose đã có OTP verified chưa (cho register flow).
 */
OtpCode.hasVerified = async (target, purpose) => {
  const { Op } = require("sequelize");
  const tenMinutesAgo = new Date(Date.now() - 10 * 60 * 1000);

  const verified = await OtpCode.findOne({
    where: {
      target,
      purpose,
      verified: true,
      created_at: { [Op.gte]: tenMinutesAgo },
    },
    order: [["created_at", "DESC"]],
  });

  return Boolean(verified);
};

/**
 * Dọn dẹp OTP đã hết hạn quá 24h (chạy định kỳ).
 */
OtpCode.cleanup = async () => {
  const { Op } = require("sequelize");
  const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);

  const deleted = await OtpCode.destroy({
    where: {
      expires_at: { [Op.lt]: oneDayAgo },
    },
  });

  return deleted;
};

module.exports = OtpCode;
