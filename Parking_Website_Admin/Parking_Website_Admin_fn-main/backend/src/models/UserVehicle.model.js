const { DataTypes } = require("sequelize");
const { sequelize } = require("../config/database");

const UserVehicle = sequelize.define(
  "UserVehicle",
  {
    id: {
      type: DataTypes.INTEGER,
      primaryKey: true,
      autoIncrement: true,
    },
    user_id: {
      type: DataTypes.INTEGER,
      allowNull: false,
    },
    license_plate: {
      type: DataTypes.STRING(20),
      allowNull: false,
    },
    vehicle_type: {
      type: DataTypes.ENUM("motorbike", "car", "truck"),
      allowNull: false,
      defaultValue: "motorbike",
    },
    is_default: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false,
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
    tableName: "user_vehicles",
    timestamps: false,
    indexes: [
      { fields: ["user_id"] },
      { fields: ["license_plate"] },
      { fields: ["user_id", "license_plate"], unique: true },
      { fields: ["is_default"] },
    ],
  },
);

module.exports = UserVehicle;
