/**
 * Fee Calculator — Single source of truth cho bảng giá và logic tính phí gửi xe.
 *
 * TẤT CẢ controller (parkingSession, payment, aiWebhook) phải dùng module này.
 * KHÔNG được copy logic tính phí ra chỗ khác.
 */

// ══════════════════════════════════════
// Bảng giá (VND)
// ══════════════════════════════════════

const PRICING = {
  motorcycle: { first_hour: 5000, per_30min: 2000 },
  motorbike: { first_hour: 5000, per_30min: 2000 }, // alias cho motorcycle
  car: { first_hour: 10000, per_30min: 5000 },
  truck: { first_hour: 20000, per_30min: 10000 },
  bus: { first_hour: 30000, per_30min: 15000 },
  other: { first_hour: 15000, per_30min: 7000 },
};

// Phí tối thiểu khi gửi xe dưới 15 phút
const MIN_FEE = 2000;

// ══════════════════════════════════════
// Gói tháng (đặt chỗ) — giá theo loại xe
// ══════════════════════════════════════

const MONTHLY_DAYS = Number.parseInt(process.env.MONTHLY_DAYS || "30", 10);

const MONTHLY_PRICING = {
  motorbike: Number.parseInt(process.env.MONTHLY_PRICE_MOTORBIKE || "0", 10),
  motorcycle: Number.parseInt(process.env.MONTHLY_PRICE_MOTORBIKE || "0", 10),
  car: Number.parseInt(process.env.MONTHLY_PRICE_CAR || "0", 10),
  truck: Number.parseInt(process.env.MONTHLY_PRICE_TRUCK || "0", 10),
  bus: Number.parseInt(process.env.MONTHLY_PRICE_BUS || "0", 10),
  other: Number.parseInt(process.env.MONTHLY_PRICE_OTHER || "0", 10),
};

// ══════════════════════════════════════
// Tính phí theo số phút
// ══════════════════════════════════════

/**
 * Tính phí gửi xe theo số phút và loại xe.
 *
 * Logic:
 *   - Dưới 15 phút       → phí tối thiểu 2,000đ
 *   - Từ 15–60 phút      → phí giờ đầu
 *   - Sau 60 phút        → giờ đầu + ceil((phút - 60) / 30) × giá mỗi 30 phút
 *
 * @param {number} minutes  - Thời gian gửi xe (phút)
 * @param {string} vehicleType - Loại xe: motorcycle, car, truck, bus, bicycle, other
 * @returns {number} Số tiền (VND)
 */
function calculateFeeByMinutes(minutes, vehicleType) {
  const price = PRICING[vehicleType] || PRICING.car;

  if (minutes <= 15) return MIN_FEE;
  if (minutes <= 60) return price.first_hour;

  const extraBlocks = Math.ceil((minutes - 60) / 30);
  return price.first_hour + extraBlocks * price.per_30min;
}

// ══════════════════════════════════════
// Tính phí theo thời gian vào/ra
// ══════════════════════════════════════

/**
 * Tính phí gửi xe từ thời gian vào → ra.
 * Wrapper tiện dùng cho AI webhook (nhận Date thay vì minutes).
 *
 * @param {string} vehicleType - Loại xe
 * @param {Date|string} timeIn  - Thời gian vào
 * @param {Date|string} timeOut - Thời gian ra
 * @returns {{ duration: string, minutes: number, amount: number, currency: string }}
 */
function calculateFeeByTime(vehicleType, timeIn, timeOut) {
  const msIn = new Date(timeIn).getTime();
  const msOut = new Date(timeOut).getTime();
  const minutes = Math.max(0, Math.floor((msOut - msIn) / (1000 * 60)));

  const amount = calculateFeeByMinutes(minutes, vehicleType);

  return {
    duration: (minutes / 60).toFixed(2),
    minutes,
    amount,
    currency: "VND",
  };
}

function getMonthlyPrice(vehicleType) {
  const key = (vehicleType || "").toString().trim().toLowerCase();
  const price = MONTHLY_PRICING[key] ?? MONTHLY_PRICING.other;
  if (!price || price <= 0) return null;
  return price;
}

module.exports = {
  PRICING,
  MIN_FEE,
  MONTHLY_PRICING,
  MONTHLY_DAYS,
  calculateFeeByMinutes,
  calculateFeeByTime,
  getMonthlyPrice,
};
