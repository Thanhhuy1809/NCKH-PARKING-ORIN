import { apiHelper } from "./api";

class ReportService {
  async getPaidTransactions(date = null) {
    try {
      const params = {};
      if (date) {
        params.date = date;
      }

      const response = await apiHelper.get("/report/paid-transactions", params);
      const payload = response?.data?.data || {};

      return {
        success: true,
        data: Array.isArray(payload.transactions) ? payload.transactions : [],
      };
    } catch (error) {
      console.error("Get paid transactions error:", error);
      return {
        success: false,
        data: [],
        message: error.message || "Lỗi khi lấy danh sách đã thanh toán",
      };
    }
  }
}

export default new ReportService();
