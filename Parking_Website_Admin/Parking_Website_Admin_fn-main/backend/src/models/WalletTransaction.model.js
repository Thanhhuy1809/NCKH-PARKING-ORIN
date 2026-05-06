const { DataTypes } = require("sequelize");
const { sequelize } = require("../config/database");

/**
 * WalletTransaction — Lịch sử giao dịch ví (nạp tiền / trừ tiền tự động)
 */
const WalletTransaction = sequelize.define(
  "WalletTransaction",
  {
    id: {
      type: DataTypes.INTEGER,
      primaryKey: true,
      autoIncrement: true,
    },
    user_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
      comment: "FK → users.id",
    },
    type: {
      type: DataTypes.ENUM("topup", "auto_pay", "refund"),
      allowNull: false,
      comment: "Loại giao dịch: nạp tiền / trừ tự động / hoàn tiền",
    },
    amount: {
      type: DataTypes.DECIMAL(12, 2),
      allowNull: false,
      comment: "Số tiền giao dịch (VND)",
    },
    balance_after: {
      type: DataTypes.DECIMAL(12, 2),
      allowNull: false,
      comment: "Số dư sau giao dịch",
    },
    session_id: {
      type: DataTypes.INTEGER,
      allowNull: true,
      comment: "FK → parking_sessions.id (nếu là auto_pay)",
    },
    payment_code: {
      type: DataTypes.STRING(50),
      allowNull: true,
      comment: "Mã thanh toán SePay (nếu là topup)",
    },
    description: {
      type: DataTypes.STRING(255),
      allowNull: true,
      comment: "Mô tả giao dịch",
    },
    status: {
      type: DataTypes.ENUM("pending", "completed", "failed"),
      allowNull: false,
      defaultValue: "completed",
    },
    created_at: {
      type: DataTypes.DATE,
      allowNull: false,
      defaultValue: DataTypes.NOW,
    },
  },
  {
    tableName: "wallet_transactions",
    timestamps: false,
    indexes: [
      { fields: ["user_id"] },
      { fields: ["type"] },
      { fields: ["session_id"] },
      { fields: ["payment_code"] },
      { fields: ["created_at"] },
    ],
  },
);

module.exports = WalletTransaction;
