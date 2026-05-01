const { DataTypes } = require("sequelize");
const { sequelize } = require("../config/database");
const bcrypt = require("bcrypt");

const Admin = sequelize.define(
  "Admin",
  {
    id: {
      type: DataTypes.INTEGER,
      primaryKey: true,
      autoIncrement: true,
    },
    username: {
      type: DataTypes.STRING(100),
      allowNull: false,
      unique: true,
    },
    password: {
      type: DataTypes.STRING(255),
      allowNull: false,
    },
    full_name: {
      type: DataTypes.STRING(255),
      defaultValue: null,
    },
    email: {
      type: DataTypes.STRING(255),
      unique: true,
      defaultValue: null,
    },
    role: {
      type: DataTypes.ENUM("admin", "manager", "staff"),
      defaultValue: "admin",
    },
    is_active: {
      type: DataTypes.BOOLEAN,
      defaultValue: true,
    },
    must_change_password: {
      type: DataTypes.BOOLEAN,
      defaultValue: false,
    },
    created_at: {
      type: DataTypes.DATE,
      defaultValue: DataTypes.NOW,
    },
    updated_at: {
      type: DataTypes.DATE,
      defaultValue: DataTypes.NOW,
    },
  },
  {
    tableName: "admins",
    timestamps: false,
  },
);

// Static methods
Admin.createAdmin = async (username, password, fullName, email) => {
  const hashedPassword = await bcrypt.hash(password, 10);
  return await Admin.create({
    username,
    password: hashedPassword,
    full_name: fullName,
    email,
  });
};

Admin.findByUsername = async (username) => {
  return await Admin.findOne({ where: { username } });
};

Admin.findById = async (id) => {
  return await Admin.findOne({
    where: { id },
    attributes: ["id", "username", "full_name", "email", "role", "created_at"],
  });
};

Admin.verifyPassword = async (plainPassword, hashedPassword) => {
  return await bcrypt.compare(plainPassword, hashedPassword);
};

Admin.changePassword = async (id, newPassword) => {
  const hashedPassword = await bcrypt.hash(newPassword, 10);
  return await Admin.update({ password: hashedPassword }, { where: { id } });
};

module.exports = Admin;
