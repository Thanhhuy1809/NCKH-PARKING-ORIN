const cron = require("node-cron");
const { Op } = require("sequelize");
const ParkingReservation = require("../models/ParkingReservation.model");
const UserVehicle = require("../models/UserVehicle.model");
const { calculatePenalty } = require("../utils/penaltyCalculator");
const pushNotificationService = require("../services/pushNotificationService");

/**
 * Job kiểm tra quá giờ
 * Chạy mỗi 5 phút
 */
const startOvertimeChecker = () => {
  cron.schedule("*/5 * * * *", async () => {
    try {
      console.log("[CRON] Bắt đầu kiểm tra xe quá giờ...");
      const now = new Date();

      // Tìm tất cả các reservation đang active và có giới hạn giờ
      const activeReservations = await ParkingReservation.findAll({
        where: {
          status: "active",
        },
      });

      let updatedCount = 0;

      for (const res of activeReservations) {
        // Nếu duration_hours = -1 (cả ngày), giả định là 24h
        const durationH = res.duration_hours === -1 ? 24 : res.duration_hours;
        
        // Tính expected end time
        const expectedEndTime = new Date(res.arrival_time.getTime() + durationH * 60 * 60 * 1000);
        
        const diffMinutes = Math.floor((now.getTime() - expectedEndTime.getTime()) / (1000 * 60));

        // Kiểm tra xem có quá 15 phút không
        if (diffMinutes > 15) {
          const vehicleType = res.vehicle_type
            ? res.vehicle_type
            : (await UserVehicle.findOne({
                where: { license_plate: res.license_plate },
              }))?.vehicle_type || "car";

          const penaltyFee = calculatePenalty(expectedEndTime, now, vehicleType);

          // Cập nhật record
          res.is_overtime = true;
          res.penalty_fee = penaltyFee;
          await res.save();
          updatedCount++;

          // Gửi Push Notification tùy theo mức độ quá giờ
          if (res.created_by) {
            if (diffMinutes > 15 && diffMinutes <= 20) {
              // Vừa mới lố 15p
              pushNotificationService.sendToUser(
                res.created_by,
                "Cảnh báo quá giờ gửi xe",
                `Xe mang biển số ${res.license_plate} đã quá giờ gửi 15 phút. Hệ thống đã bắt đầu tính phí phạt.`,
                { reservation_id: res.id, type: "overtime_15" }
              );
            } else if (diffMinutes > 30 && diffMinutes <= 35) {
              // Lố 30p
              pushNotificationService.sendToUser(
                res.created_by,
                "Cảnh báo quá giờ nghiêm trọng",
                `Xe mang biển số ${res.license_plate} đã quá giờ gửi 30 phút! Phí phạt sẽ tiếp tục tăng, vui lòng gia hạn hoặc lấy xe ngay.`,
                { reservation_id: res.id, type: "overtime_30" }
              );
            }
          }
        }
      }

      console.log(`[CRON] Kiểm tra quá giờ hoàn tất. Đã cập nhật ${updatedCount} lượt đặt chỗ.`);
    } catch (error) {
      console.error("[CRON] Lỗi khi chạy overtime checker:", error);
    }
  });
};

module.exports = { startOvertimeChecker };
