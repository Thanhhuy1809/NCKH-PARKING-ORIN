import { apiHelper } from "./api";

class AccountService {
  async getAccounts() {
    try {
      const response = await apiHelper.get("/admin/mobile-users");

      // Backend uses successResponse => { success, data: { accounts } }
      const payload = response?.data?.data || response?.data || {};
      const accounts = payload.users || [];

      return {
        success: true,
        data: accounts,
      };
    } catch (error) {
      console.error("Get accounts error:", error);
      return {
        success: false,
        message: error.message || "Lỗi khi lấy danh sách tài khoản",
      };
    }
  }

  async getAccountDetail(userId) {
    try {
      const response = await apiHelper.get(`/admin/mobile-users/${userId}`);
      const payload = response?.data?.data || response?.data || {};

      return {
        success: true,
        data: payload,
      };
    } catch (error) {
      console.error("Get account detail error:", error);
      return {
        success: false,
        message: error.message || "Lỗi khi lấy chi tiết tài khoản",
      };
    }
  }
}

export default new AccountService();
