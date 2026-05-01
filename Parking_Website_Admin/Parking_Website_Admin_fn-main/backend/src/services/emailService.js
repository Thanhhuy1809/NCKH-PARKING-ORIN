const nodemailer = require("nodemailer");

/**
 * Email Service — Gửi email OTP xác thực.
 *
 * Hỗ trợ:
 * - SMTP thật (Gmail, SendGrid, Mailgun, etc.) qua env vars.
 * - Dev mode: log OTP ra console khi chưa cấu hình SMTP.
 *
 * Env vars:
 *   SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM
 */

const SMTP_HOST = process.env.SMTP_HOST;
const SMTP_PORT = parseInt(process.env.SMTP_PORT || "587", 10);
const SMTP_USER = process.env.SMTP_USER;
const SMTP_PASS = process.env.SMTP_PASS;
const SMTP_FROM =
  process.env.SMTP_FROM || '"Smart Parking" <noreply@smartparking.vn>';

const IS_CONFIGURED = Boolean(SMTP_HOST && SMTP_USER && SMTP_PASS);

let _transporter = null;

/**
 * Lazy-init transporter (chỉ tạo khi gửi lần đầu).
 */
const getTransporter = () => {
  if (_transporter) return _transporter;

  if (!IS_CONFIGURED) {
    console.warn(
      "[EmailService] ⚠️ SMTP chưa cấu hình — OTP sẽ chỉ log ra console.",
    );
    return null;
  }

  _transporter = nodemailer.createTransport({
    host: SMTP_HOST,
    port: SMTP_PORT,
    secure: SMTP_PORT === 465,
    auth: {
      user: SMTP_USER,
      pass: SMTP_PASS,
    },
    // Pool connections để gửi nhiều email nhanh hơn
    pool: true,
    maxConnections: 3,
    maxMessages: 100,
  });

  return _transporter;
};

/**
 * Gửi OTP xác thực qua email.
 *
 * @param {string} toEmail - Địa chỉ email nhận
 * @param {string} otpCode - Mã OTP 6 số
 * @param {string} purpose - 'register' | 'forgot_password'
 * @returns {Promise<{success: boolean, messageId?: string}>}
 */
const sendOTPEmail = async (toEmail, otpCode, purpose = "register") => {
  const purposeText =
    purpose === "register" ? "đăng ký tài khoản" : "đặt lại mật khẩu";

  const subject = `[Smart Parking] Mã xác minh ${purposeText}`;

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 480px; margin: 0 auto; padding: 24px;">
      <div style="background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); border-radius: 16px; padding: 32px; text-align: center; margin-bottom: 24px;">
        <h1 style="color: white; margin: 0; font-size: 24px;">🅿️ Smart Parking</h1>
        <p style="color: rgba(255,255,255,0.9); margin: 8px 0 0; font-size: 14px;">Hệ thống đỗ xe thông minh</p>
      </div>

      <h2 style="color: #1a1a2e; font-size: 20px; margin-bottom: 8px;">Mã xác minh OTP</h2>
      <p style="color: #666; font-size: 14px; line-height: 1.6;">
        Bạn đang thực hiện <strong>${purposeText}</strong>. Vui lòng nhập mã OTP bên dưới:
      </p>

      <div style="background: #f8f9fa; border: 2px dashed #667eea; border-radius: 12px; padding: 24px; text-align: center; margin: 24px 0;">
        <span style="font-size: 36px; font-weight: 700; letter-spacing: 8px; color: #667eea;">${otpCode}</span>
      </div>

      <div style="background: #fff3cd; border-radius: 8px; padding: 12px 16px; margin-bottom: 24px;">
        <p style="color: #856404; font-size: 13px; margin: 0;">
          ⏰ Mã OTP có hiệu lực trong <strong>2 phút</strong>. Không chia sẻ mã này với bất kỳ ai.
        </p>
      </div>

      <p style="color: #999; font-size: 12px; text-align: center; margin-top: 32px;">
        Nếu bạn không yêu cầu mã này, vui lòng bỏ qua email này.<br/>
        © ${new Date().getFullYear()} Smart Parking System
      </p>
    </div>
  `;

  const text = `Mã OTP ${purposeText}: ${otpCode}\nMã có hiệu lực 2 phút. Không chia sẻ mã này.`;

  const transporter = getTransporter();

  if (!transporter) {
    // Dev mode — log ra console (chỉ khi không phải production)
    if (process.env.NODE_ENV !== "production") {
      console.log("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━");
      console.log(`📧 [DEV] OTP cho ${toEmail}`);
      console.log(`   Mã OTP: ${otpCode}`);
      console.log(`   Mục đích: ${purposeText}`);
      console.log("━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━");
      return { success: true, messageId: `dev-${Date.now()}` };
    } else {
      console.error(`[EmailService] ❌ SMTP chưa cấu hình — OTP cho ${toEmail} không gửi được`);
      return { success: false, error: "SMTP_NOT_CONFIGURED" };
    }
  }

  try {
    const info = await transporter.sendMail({
      from: SMTP_FROM,
      to: toEmail,
      subject,
      text,
      html,
    });

    console.log(`[EmailService] ✅ OTP sent to ${toEmail} — ID: ${info.messageId}`);
    return { success: true, messageId: info.messageId };
  } catch (error) {
    console.error(`[EmailService] ❌ Failed to send OTP to ${toEmail}:`, error.message);
    return { success: false, error: error.message };
  }
};

/**
 * Kiểm tra kết nối SMTP.
 */
const verifyConnection = async () => {
  const transporter = getTransporter();
  if (!transporter) {
    return { configured: false };
  }

  try {
    await transporter.verify();
    return { configured: true, connected: true };
  } catch (error) {
    return { configured: true, connected: false, error: error.message };
  }
};

module.exports = {
  sendOTPEmail,
  verifyConnection,
  IS_CONFIGURED,
};
