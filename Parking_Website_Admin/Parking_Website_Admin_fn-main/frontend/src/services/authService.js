import { apiHelper, clearAuthData, hasUserSession } from "./api";
import { STORAGE_KEYS } from "@/utils/constants";

/**
 * Authentication Service - Admin Login
 *
 * Token JWT được lưu trong httpOnly cookie (backend set).
 * Frontend chỉ lưu user info (display data) trong localStorage.
 */
class AuthService {
  /**
   * Login admin
   * Backend sẽ set httpOnly cookie chứa JWT token.
   * Frontend chỉ lưu user info để hiển thị UI.
   */
  async login(username, password) {
    try {
      const response = await apiHelper.post("/admin/login", {
        username,
        password,
      });

      const { user } = response.data.data || response.data;

      // Chỉ lưu user info (non-sensitive) cho UI state
      localStorage.setItem(STORAGE_KEYS.USER_INFO, JSON.stringify(user));

      return {
        success: true,
        data: { user },
      };
    } catch (error) {
      console.error("Login error:", error);
      return {
        success: false,
        message:
          error.response?.data?.message ||
          error.message ||
          "Tên đăng nhập hoặc mật khẩu không chính xác",
      };
    }
  }

  /**
   * Logout user
   * Gọi backend để clear httpOnly cookie, sau đó xóa user info local.
   */
  async logout() {
    try {
      await apiHelper.post("/admin/logout");
    } catch (error) {
      // Logout backend thất bại cũng không sao, vẫn clear local state
      console.error("Logout API error:", error);
    } finally {
      clearAuthData();
    }

    return {
      success: true,
      message: "Đăng xuất thành công",
    };
  }

  /**
   * Get current user info
   * @returns {object|null} User info or null
   */
  getCurrentUser() {
    try {
      const userJson = localStorage.getItem(STORAGE_KEYS.USER_INFO);
      return userJson ? JSON.parse(userJson) : null;
    } catch (error) {
      console.error("Error getting current user:", error);
      return null;
    }
  }

  /**
   * Check if user is authenticated.
   * Kiểm tra user info tồn tại — token thực nằm trong httpOnly cookie,
   * JS không đọc được (đó chính là mục đích bảo mật).
   */
  isAuthenticated() {
    return hasUserSession() && !!this.getCurrentUser();
  }

  /**
   * Update user profile
   * @param {object} userData - User data to update
   * @returns {Promise<object>} Update result
   */
  async updateProfile(userData) {
    try {
      const response = await apiHelper.put("/auth/profile", userData);

      // Update stored user info
      const currentUser = this.getCurrentUser();
      const updatedUser = { ...currentUser, ...response.data };
      localStorage.setItem(STORAGE_KEYS.USER_INFO, JSON.stringify(updatedUser));

      return {
        success: true,
        data: updatedUser,
      };
    } catch (error) {
      console.error("Update profile error:", error);
      return {
        success: false,
        message: error.message || "Cập nhật thất bại",
      };
    }
  }

  /**
   * Change password
   * @param {string} oldPassword - Old password
   * @param {string} newPassword - New password
   * @returns {Promise<object>} Change password result
   */
  async changePassword(oldPassword, newPassword) {
    try {
      const response = await apiHelper.post("/admin/change-password", {
        oldPassword,
        newPassword,
      });

      return {
        success: true,
        message: response.data.message || "Đổi mật khẩu thành công",
      };
    } catch (error) {
      console.error("Change password error:", error);
      return {
        success: false,
        message: error.message || "Đổi mật khẩu thất bại",
      };
    }
  }

  /**
   * Verify token — gọi backend, cookie tự gửi kèm.
   * @returns {Promise<boolean>} True if token is valid
   */
  async verifyToken() {
    try {
      const response = await apiHelper.get("/auth/verify");
      return response.data.valid || false;
    } catch (error) {
      console.error("Verify token error:", error);
      return false;
    }
  }
}

// Export singleton instance
export default new AuthService();
