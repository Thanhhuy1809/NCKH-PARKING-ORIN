import { apiHelper } from "./api";

class ReservationService {
  async getActiveReservations(status = "active") {
    try {
      const response = await apiHelper.get("/parking/reservations", {
        status,
      });

      const payload = response?.data?.data || response?.data || {};
      const reservations = payload.reservations || [];
      const slotOverview = payload.slot_overview || null;

      return {
        success: true,
        data: reservations,
        slotOverview,
      };
    } catch (error) {
      console.error("Get reservations error:", error);
      return {
        success: false,
        message: error.message || "Lỗi khi lấy danh sách đặt chỗ",
      };
    }
  }

  async getOccupyingReservations() {
    return this.getActiveReservations("active");
  }

  async getSlotOverview() {
    try {
      const response = await apiHelper.get(
        "/parking/reservations/slots/overview",
      );
      const payload = response?.data?.data || response?.data || {};
      return {
        success: true,
        data: payload.slot_overview || null,
      };
    } catch (error) {
      console.error("Get slot overview error:", error);
      return {
        success: false,
        message: error.message || "Không thể tải tổng quan slot",
      };
    }
  }

  async updateSlotCapacity(totalSlots) {
    try {
      const response = await apiHelper.put(
        "/parking/reservations/slots/capacity",
        {
          total_slots: totalSlots,
        },
      );
      const payload = response?.data?.data || response?.data || {};
      return {
        success: true,
        message: payload.message || "Cập nhật sức chứa thành công",
        data: payload.slot_overview || null,
      };
    } catch (error) {
      console.error("Update slot capacity error:", error);
      return {
        success: false,
        message: error.message || "Không thể cập nhật sức chứa bãi",
      };
    }
  }
}

export default new ReservationService();
