const { DataTypes } = require("sequelize");
const { sequelize } = require("../config/database");

const DEFAULT_TOTAL_SLOTS = Number.parseInt(
  process.env.PARKING_TOTAL_SPOTS || "100",
  10,
);
const DEFAULT_ZONE = (process.env.PARKING_DEFAULT_ZONE || "A").toString();

const ParkingCapacity = sequelize.define(
  "ParkingCapacity",
  {
    id: {
      type: DataTypes.INTEGER,
      primaryKey: true,
      autoIncrement: true,
    },
    total_slots: {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: Number.isFinite(DEFAULT_TOTAL_SLOTS)
        ? DEFAULT_TOTAL_SLOTS
        : 100,
    },
    default_zone: {
      type: DataTypes.STRING(20),
      allowNull: false,
      defaultValue: DEFAULT_ZONE,
    },
    updated_by: {
      type: DataTypes.INTEGER,
      allowNull: true,
      defaultValue: null,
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
    tableName: "parking_capacity",
    timestamps: false,
  },
);

module.exports = ParkingCapacity;
