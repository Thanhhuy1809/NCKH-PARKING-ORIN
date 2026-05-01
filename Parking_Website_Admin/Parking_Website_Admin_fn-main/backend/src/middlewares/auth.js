const jwt = require("jsonwebtoken");
const { errorResponse } = require("../utils/response");
const { JWT_SECRET } = require("../config/auth");

/**
 * Trích xuất JWT token từ request.
 * Ưu tiên: httpOnly cookie (web dashboard) → Authorization header (mobile app).
 */
const extractToken = (req) => {
  // 1. httpOnly cookie (set bởi admin login endpoint)
  if (req.cookies?.admin_token) {
    return req.cookies.admin_token;
  }

  // 2. Authorization: Bearer <token> (mobile app / legacy)
  const authHeader = req.headers.authorization;
  if (authHeader?.startsWith("Bearer ")) {
    return authHeader.slice(7);
  }

  return null;
};

// Middleware xác thực admin
const authenticateAdmin = (req, res, next) => {
  try {
    const token = extractToken(req);

    if (!token) {
      return errorResponse(res, "Vui lòng đăng nhập", 401);
    }

    const decoded = jwt.verify(token, JWT_SECRET);

    if (decoded.role !== "admin") {
      return errorResponse(res, "Bạn không có quyền truy cập", 403);
    }

    req.admin = decoded;
    next();
  } catch (error) {
    if (error.name === "JsonWebTokenError") {
      return errorResponse(res, "Token không hợp lệ", 401);
    }
    if (error.name === "TokenExpiredError") {
      return errorResponse(res, "Token đã hết hạn", 401);
    }
    return errorResponse(res, "Xác thực thất bại", 401);
  }
};

// Middleware xác thực cả admin và user (mobile + web)
const authenticate = (req, res, next) => {
  try {
    const token = extractToken(req);

    if (!token) {
      return errorResponse(res, "Vui lòng đăng nhập", 401);
    }

    const decoded = jwt.verify(token, JWT_SECRET);
    req.user = decoded;
    next();
  } catch (error) {
    if (error.name === "JsonWebTokenError") {
      return errorResponse(res, "Token không hợp lệ", 401);
    }
    if (error.name === "TokenExpiredError") {
      return errorResponse(res, "Token đã hết hạn", 401);
    }
    return errorResponse(res, "Xác thực thất bại", 401);
  }
};

module.exports = {
  authenticateAdmin,
  authenticate,
};
