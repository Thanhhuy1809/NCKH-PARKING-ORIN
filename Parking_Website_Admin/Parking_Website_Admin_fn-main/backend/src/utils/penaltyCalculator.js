/**
 * Penalty Calculator - Logic tính phí phạt khi quá giờ
 * 
 * - Thời gian ân hạn: 15 phút (không bị phạt).
 * - Quá 15 phút: tính 1 lần phí phạt.
 * - Quá 30 phút trở lên: tính phí phạt tăng dần theo mỗi block 30 phút tiếp theo.
 */

const PENALTY_RATES = {
  car: {
    base: 30000, // Phí phạt gốc
    increment: 20000, // Phí tăng thêm mỗi 30 phút sau
  },
  motorcycle: {
    base: 10000,
    increment: 5000,
  },
  truck: {
    base: 50000,
    increment: 30000,
  },
  bus: {
    base: 50000,
    increment: 30000,
  },
  other: {
    base: 20000,
    increment: 10000,
  }
};

/**
 * Tính phí phạt quá giờ
 * @param {Date} expectedEndTime - Thời gian kết thúc đặt chỗ dự kiến
 * @param {Date} currentTime - Thời gian hiện tại
 * @param {string} vehicleType - Loại xe ('car', 'motorcycle',...)
 * @returns {number} - Phí phạt (VND)
 */
function calculatePenalty(expectedEndTime, currentTime, vehicleType) {
  if (!expectedEndTime || !currentTime) return 0;
  
  const diffMs = currentTime.getTime() - expectedEndTime.getTime();
  if (diffMs <= 0) return 0; // Chưa hết hạn

  const diffMinutes = Math.floor(diffMs / (1000 * 60));

  // Trong thời gian ân hạn 15 phút đầu -> không phạt
  if (diffMinutes <= 15) return 0;

  // Lấy bảng giá theo loại xe
  const rate = PENALTY_RATES[vehicleType] || PENALTY_RATES.other;
  
  // Từ phút 16 đến 30 -> base fee
  if (diffMinutes <= 30) {
    return rate.base;
  }

  // Quá 30 phút: base + increment * số block 30 phút
  const extraMinutes = diffMinutes - 30;
  const extraBlocks = Math.ceil(extraMinutes / 30); // Cứ mỗi 30p tính thêm 1 block
  
  return rate.base + (rate.increment * extraBlocks);
}

module.exports = {
  PENALTY_RATES,
  calculatePenalty,
};
