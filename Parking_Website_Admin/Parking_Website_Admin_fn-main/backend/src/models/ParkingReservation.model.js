const { DataTypes } = require("sequelize");
const { sequelize } = require("../config/database");

const ParkingReservation = sequelize.define(
  "ParkingReservation",
  {
    id: {
      type: DataTypes.INTEGER,
      primaryKey: true,
      autoIncrement: true,
    },

    booking_code: {
      type: DataTypes.STRING(50),
      allowNull: false,
      unique: true,
    },

    license_plate: {
      type: DataTypes.STRING(20),
      allowNull: false,
    },

    vehicle_type: {
      type: DataTypes.ENUM(
        "motorbike",
        "motorcycle",
        "car",
        "truck",
        "bus",
        "other",
      ),
      allowNull: false,
      defaultValue: "motorbike",
    },

    spot_number: {
      type: DataTypes.STRING(20),
      allowNull: true,
      defaultValue: null,
    },

    zone: {
      type: DataTypes.STRING(20),
      allowNull: true,
      defaultValue: null,
    },

    location: {
      type: DataTypes.STRING(255),
      allowNull: true,
      defaultValue: null,
    },

    arrival_time: {
      type: DataTypes.DATE,
      allowNull: false,
    },

    duration_hours: {
      type: DataTypes.INTEGER,
      allowNull: false,
      comment: "-1 = cả ngày",
    },

    reservation_type: {
      type: DataTypes.ENUM("hourly", "monthly"),
      allowNull: false,
      defaultValue: "hourly",
    },

    estimated_fee: {
      type: DataTypes.DECIMAL(12, 2),
      allowNull: false,
      defaultValue: 0.0,
    },

    note: {
      type: DataTypes.TEXT,
      allowNull: true,
      defaultValue: null,
    },

    is_overtime: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false,
    },

    penalty_fee: {
      type: DataTypes.DECIMAL(12, 2),
      allowNull: false,
      defaultValue: 0.0,
    },

    status: {
      type: DataTypes.ENUM("upcoming", "active", "cancelled", "completed"),
      allowNull: false,
      defaultValue: "upcoming",
    },

    created_by: {
      type: DataTypes.INTEGER,
      allowNull: true,
      defaultValue: null,
      comment: "admins.id (người đặt trên app)",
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
    tableName: "parking_reservations",
    timestamps: false,
    indexes: [
      { fields: ["booking_code"], unique: true },
      { fields: ["license_plate"] },
      { fields: ["status"] },
      { fields: ["zone", "spot_number"] },
      { fields: ["arrival_time"] },
    ],
  },
);

module.exports = ParkingReservation;
