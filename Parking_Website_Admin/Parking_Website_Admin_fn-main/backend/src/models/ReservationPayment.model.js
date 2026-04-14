const { DataTypes } = require("sequelize");
const { sequelize } = require("../config/database");

const ReservationPayment = sequelize.define(
  "ReservationPayment",
  {
    id: {
      type: DataTypes.INTEGER,
      primaryKey: true,
      autoIncrement: true,
    },

    reservation_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: {
        model: "parking_reservations",
        key: "id",
      },
    },

    payment_code: {
      type: DataTypes.STRING(50),
      allowNull: false,
      unique: true,
      comment: "Mã thanh toán đặt chỗ (RESV123)",
    },

    amount: {
      type: DataTypes.DECIMAL(12, 2),
      allowNull: false,
      comment: "Số tiền cần thanh toán",
    },

    status: {
      type: DataTypes.ENUM("pending", "paid", "expired", "failed"),
      allowNull: false,
      defaultValue: "pending",
    },

    payment_method: {
      type: DataTypes.ENUM("cash", "bank_transfer", "sepay"),
      allowNull: false,
      defaultValue: "sepay",
    },

    bank_code: {
      type: DataTypes.STRING(20),
      allowNull: true,
      comment: "Mã ngân hàng (MBBank, VietcomBank, ...)",
    },

    account_number: {
      type: DataTypes.STRING(50),
      allowNull: true,
      comment: "Số tài khoản nhận tiền",
    },

    transaction_id: {
      type: DataTypes.STRING(100),
      allowNull: true,
      comment: "Mã giao dịch từ ngân hàng",
    },

    qr_code_url: {
      type: DataTypes.TEXT,
      allowNull: true,
      comment: "URL của QR code thanh toán",
    },

    paid_at: {
      type: DataTypes.DATE,
      allowNull: true,
      comment: "Thời gian thanh toán thành công",
    },

    expired_at: {
      type: DataTypes.DATE,
      allowNull: true,
      comment: "Thời gian hết hạn thanh toán",
    },

    metadata: {
      type: DataTypes.JSON,
      allowNull: true,
      comment: "Thông tin bổ sung (webhook data, error logs)",
    },

    created_at: {
      type: DataTypes.DATE,
      allowNull: false,
      defaultValue: DataTypes.NOW,
    },

    updated_at: {
      type: DataTypes.DATE,
      allowNull: false,
      defaultValue: DataTypes.NOW,
    },
  },
  {
    tableName: "reservation_payments",
    timestamps: false,
    indexes: [
      { fields: ["reservation_id"] },
      { fields: ["payment_code"], unique: true },
      { fields: ["status"] },
      { fields: ["transaction_id"] },
    ],
  },
);

module.exports = ReservationPayment;
