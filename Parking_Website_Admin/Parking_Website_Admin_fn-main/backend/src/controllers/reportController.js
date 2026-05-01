const ExcelJS = require("exceljs");
const ParkingSession = require("../models/ParkingSession.model");
const ParkingReservation = require("../models/ParkingReservation.model");
const Payment = require("../models/Payment");
const ReservationPayment = require("../models/ReservationPayment.model");
const { Op } = require("sequelize");

const computeReservationEndTime = (arrivalTime, durationHours) => {
  const start = new Date(arrivalTime);
  if (Number.isNaN(start.getTime())) return null;

  const duration = Number(durationHours);
  if (!Number.isFinite(duration) || duration === -1) {
    const endOfDay = new Date(start);
    endOfDay.setHours(23, 59, 59, 999);
    return endOfDay;
  }

  const end = new Date(start);

  end.setHours(end.getHours() + Math.max(duration, 0));
  return end;
};

const parseUtcDateRange = (dateStr) => {
  const rawDate = (dateStr || "").toString().trim();
  if (!rawDate) {
    return {
      date: "",
      startOfDay: null,
      endOfDay: null,
      hasFilter: false,
    };
  }

  const startOfDay = new Date(`${rawDate}T00:00:00.000Z`);
  const endOfDay = new Date(`${rawDate}T23:59:59.999Z`);

  if (Number.isNaN(startOfDay.getTime()) || Number.isNaN(endOfDay.getTime())) {
    const error = new Error(
      "Tham số date không hợp lệ, yêu cầu dạng YYYY-MM-DD",
    );
    error.statusCode = 400;
    throw error;
  }

  return {
    date: rawDate,
    startOfDay,
    endOfDay,
    hasFilter: true,
  };
};

const collectPaidTransactions = async (dateStr = "") => {
  const dateRange = parseUtcDateRange(dateStr);

  const paidSessionPaymentsWhere = { status: "paid" };
  const paidReservationPaymentsWhere = { status: "paid" };

  if (dateRange.hasFilter) {
    paidSessionPaymentsWhere.paid_at = {
      [Op.between]: [dateRange.startOfDay, dateRange.endOfDay],
    };
    paidReservationPaymentsWhere.paid_at = {
      [Op.between]: [dateRange.startOfDay, dateRange.endOfDay],
    };
  }

  const [sessionPayments, reservationPayments] = await Promise.all([
    Payment.findAll({
      where: paidSessionPaymentsWhere,
      attributes: [
        "id",
        "session_id",
        "payment_code",
        "amount",
        "status",
        "payment_method",
        "transaction_id",
        "paid_at",
        "created_at",
      ],
      order: [["paid_at", "DESC"]],
    }),
    ReservationPayment.findAll({
      where: paidReservationPaymentsWhere,
      attributes: [
        "id",
        "reservation_id",
        "payment_code",
        "amount",
        "status",
        "payment_method",
        "transaction_id",
        "paid_at",
        "created_at",
      ],
      order: [["paid_at", "DESC"]],
    }),
  ]);

  const sessionIds = [
    ...new Set(
      sessionPayments.map((p) => Number(p.session_id)).filter(Boolean),
    ),
  ];
  const reservationIds = [
    ...new Set(
      reservationPayments.map((p) => Number(p.reservation_id)).filter(Boolean),
    ),
  ];

  const [sessionsByIds, reservationsByIds] = await Promise.all([
    sessionIds.length
      ? ParkingSession.findAll({
          where: { id: { [Op.in]: sessionIds } },
          attributes: [
            "id",
            "license_plate",
            "vehicle_type",
            "time_in",
            "time_out",
            "amount",
            "status",
            "payment_status",
          ],
        })
      : [],
    reservationIds.length
      ? ParkingReservation.findAll({
          where: { id: { [Op.in]: reservationIds } },
          attributes: [
            "id",
            "booking_code",
            "license_plate",
            "spot_number",
            "zone",
            "arrival_time",
            "duration_hours",
            "estimated_fee",
            "status",
          ],
        })
      : [],
  ]);

  const sessionMap = new Map();
  for (const row of sessionsByIds) {
    sessionMap.set(Number(row.id), row);
  }

  const reservationMap = new Map();
  for (const row of reservationsByIds) {
    reservationMap.set(Number(row.id), row);
  }

  const transactions = [];
  const coveredSessionIds = new Set();

  for (const payment of sessionPayments) {
    const session = sessionMap.get(Number(payment.session_id));
    if (!session) continue;

    coveredSessionIds.add(Number(session.id));

    transactions.push({
      id: `session-${payment.id}`,
      record_type: "session",
      session_id: session.id,
      payment_id: payment.id,
      payment_code: payment.payment_code,
      transaction_id: payment.transaction_id,
      payment_method: payment.payment_method,
      payment_status: payment.status,
      paid_at: payment.paid_at || payment.created_at || session.time_out,
      license_plate: session.license_plate,
      vehicle_type: session.vehicle_type || "other",
      time_in: session.time_in,
      time_out: session.time_out,
      amount: parseFloat(payment.amount || session.amount || 0),
      status: session.status,
      booking_code: null,
      spot_number: null,
      zone: null,
    });
  }

  const fallbackPaidSessionsWhere = {
    status: "PAID",
  };
  if (dateRange.hasFilter) {
    fallbackPaidSessionsWhere.time_out = {
      [Op.between]: [dateRange.startOfDay, dateRange.endOfDay],
    };
  }

  const fallbackPaidSessions = await ParkingSession.findAll({
    where: fallbackPaidSessionsWhere,
    attributes: [
      "id",
      "license_plate",
      "vehicle_type",
      "time_in",
      "time_out",
      "amount",
      "status",
      "payment_status",
    ],
    order: [["time_out", "DESC"]],
  });

  for (const session of fallbackPaidSessions) {
    if (coveredSessionIds.has(Number(session.id))) continue;

    transactions.push({
      id: `session-fallback-${session.id}`,
      record_type: "session",
      session_id: session.id,
      payment_id: null,
      payment_code: null,
      transaction_id: null,
      payment_method: session.payment_status === "paid" ? "manual" : null,
      payment_status: session.payment_status,
      paid_at: session.time_out,
      license_plate: session.license_plate,
      vehicle_type: session.vehicle_type || "other",
      time_in: session.time_in,
      time_out: session.time_out,
      amount: parseFloat(session.amount || 0),
      status: session.status,
      booking_code: null,
      spot_number: null,
      zone: null,
    });
  }

  for (const payment of reservationPayments) {
    const reservation = reservationMap.get(Number(payment.reservation_id));
    if (!reservation) continue;

    const start = reservation.arrival_time;
    const end = computeReservationEndTime(
      reservation.arrival_time,
      reservation.duration_hours,
    );

    transactions.push({
      id: `reservation-${payment.id}`,
      record_type: "reservation",
      reservation_id: reservation.id,
      booking_code: reservation.booking_code,
      payment_id: payment.id,
      payment_code: payment.payment_code,
      transaction_id: payment.transaction_id,
      payment_method: payment.payment_method,
      payment_status: payment.status,
      paid_at: payment.paid_at || payment.created_at,
      license_plate: reservation.license_plate,
      vehicle_type: reservation.vehicle_type || "other",
      time_in: start,
      time_out: end,
      amount: parseFloat(payment.amount || reservation.estimated_fee || 0),
      status: reservation.status,
      session_id: null,
      spot_number: reservation.spot_number || null,
      zone: reservation.zone || null,
    });
  }

  transactions.sort((a, b) => {
    const ta = new Date(a.paid_at || a.time_out || a.time_in || 0).getTime();
    const tb = new Date(b.paid_at || b.time_out || b.time_in || 0).getTime();
    return tb - ta;
  });

  return transactions;
};

/**
 * Report Controller - Xuất báo cáo Excel doanh thu
 */
class ReportController {
  /**
   * GET /api/report/paid-transactions?date=YYYY-MM-DD
   * Danh sách giao dịch đã thanh toán (bao gồm phiên gửi xe + đặt chỗ)
   */
  async getPaidTransactions(req, res) {
    try {
      const dateStr = (req.query.date || "").toString().trim();
      const transactions = await collectPaidTransactions(dateStr);

      return res.json({
        success: true,
        data: {
          transactions,
        },
      });
    } catch (error) {
      if (error?.statusCode) {
        return res.status(error.statusCode).json({
          success: false,
          message: process.env.NODE_ENV === "production" ? "Lỗi hệ thống" : error.message,
        });
      }

      console.error("[ERROR][Report] getPaidTransactions Error:", error);
      return res.status(500).json({
        success: false,
        message: "Lỗi lấy danh sách giao dịch đã thanh toán",
        error: process.env.NODE_ENV === "production" ? undefined : error.message,
      });
    }
  }

  /**
   * GET /api/report/export-excel?date=YYYY-MM-DD
   * Xuất file Excel doanh thu trong ngày (hoặc ngày chỉ định)
   */
  async exportExcel(req, res) {
    try {
      const dateStr =
        (req.query.date || "").toString().trim() ||
        new Date().toISOString().split("T")[0];
      const transactions = await collectPaidTransactions(dateStr);

      // Tạo workbook
      const workbook = new ExcelJS.Workbook();
      workbook.creator = "Bãi Xe Admin";
      workbook.created = new Date();

      const sheet = workbook.addWorksheet("Doanh Thu", {
        pageSetup: { paperSize: 9, orientation: "landscape" },
      });

      // ===== TIÊU ĐỀ =====
      sheet.mergeCells("A1:I1");
      const titleCell = sheet.getCell("A1");
      titleCell.value = `BÁO CÁO DOANH THU NGÀY ${dateStr}`;
      titleCell.font = { bold: true, size: 16, color: { argb: "FF1a56db" } };
      titleCell.alignment = { horizontal: "center", vertical: "middle" };
      sheet.getRow(1).height = 36;

      sheet.mergeCells("A2:I2");
      const subTitle = sheet.getCell("A2");
      subTitle.value = `Tổng số giao dịch: ${transactions.length} | Tổng doanh thu: ${new Intl.NumberFormat(
        "vi-VN",
      ).format(
        transactions.reduce((s, r) => s + parseFloat(r.amount || 0), 0),
      )}đ`;
      subTitle.font = { italic: true, size: 11, color: { argb: "FF475569" } };
      subTitle.alignment = { horizontal: "center" };
      sheet.getRow(2).height = 24;

      sheet.addRow([]); // khoảng trống

      // ===== HEADER =====
      const headerRow = sheet.addRow([
        "STT",
        "Loại",
        "Biển số xe",
        "Mã giao dịch",
        "Trạng thái",
        "Thời gian bắt đầu",
        "Thời gian kết thúc",
        "Thời gian thanh toán",
        "Số tiền (VNĐ)",
      ]);

      const headerStyle = {
        font: { bold: true, color: { argb: "FFFFFFFF" } },
        fill: {
          type: "pattern",
          pattern: "solid",
          fgColor: { argb: "FF1a56db" },
        },
        alignment: { horizontal: "center", vertical: "middle" },
        border: {
          top: { style: "thin" },
          bottom: { style: "thin" },
          left: { style: "thin" },
          right: { style: "thin" },
        },
      };
      headerRow.eachCell((cell) => Object.assign(cell, headerStyle));
      headerRow.height = 28;

      // ===== DỮ LIỆU =====
      const vehicleTypeLabel = {
        motorcycle: "Xe máy",
        car: "Ô tô",
        truck: "Xe tải",
        bus: "Xe buýt",
        other: "Khác",
      };

      const formatVN = (date) => {
        if (!date) return "";
        return new Date(date).toLocaleString("vi-VN", {
          day: "2-digit",
          month: "2-digit",
          year: "numeric",
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
        });
      };

      let totalRevenue = 0;
      transactions.forEach((item, idx) => {
        const amount = parseFloat(item.amount || 0);
        totalRevenue += amount;

        const sourceLabel =
          item.record_type === "reservation" ? "Đặt chỗ" : "Gửi xe";
        const statusLabel =
          item.record_type === "reservation"
            ? `Đặt: ${item.status || "--"}`
            : `Phiên: ${item.status || "--"}`;

        const txnCode =
          item.payment_code ||
          item.booking_code ||
          (item.record_type === "session"
            ? `SES-${item.session_id || "--"}`
            : `RES-${item.reservation_id || "--"}`);

        const vehicleInfo =
          item.record_type === "reservation"
            ? [
                item.zone && item.spot_number
                  ? `Ô ${item.spot_number} - Khu ${item.zone}`
                  : item.spot_number
                    ? `Ô ${item.spot_number}`
                    : null,
                item.booking_code || null,
              ]
                .filter(Boolean)
                .join(" | ") || "--"
            : vehicleTypeLabel[item.vehicle_type] || item.vehicle_type || "--";

        const row = sheet.addRow([
          idx + 1,
          sourceLabel,
          item.license_plate || "--",
          txnCode,
          `${statusLabel}${vehicleInfo !== "--" ? ` | ${vehicleInfo}` : ""}`,
          formatVN(item.time_in),
          formatVN(item.time_out),
          formatVN(item.paid_at || item.time_out),
          amount,
        ]);

        const rowStyle = {
          alignment: { vertical: "middle" },
          border: {
            top: { style: "thin", color: { argb: "FFe2e8f0" } },
            bottom: { style: "thin", color: { argb: "FFe2e8f0" } },
            left: { style: "thin", color: { argb: "FFe2e8f0" } },
            right: { style: "thin", color: { argb: "FFe2e8f0" } },
          },
        };

        row.eachCell((cell) => Object.assign(cell, rowStyle));

        // Zebra rows
        if (idx % 2 === 1) {
          row.eachCell((cell) => {
            cell.fill = {
              type: "pattern",
              pattern: "solid",
              fgColor: { argb: "FFf8fafc" },
            };
          });
        }

        // Số tiền căn phải + màu xanh
        const amountCell = row.getCell(9);
        amountCell.numFmt = '#,##0 "đ"';
        amountCell.font = { bold: true, color: { argb: "FF16a34a" } };
        amountCell.alignment = { horizontal: "right", vertical: "middle" };

        // STT căn giữa
        row.getCell(1).alignment = { horizontal: "center", vertical: "middle" };
        row.getCell(2).alignment = { horizontal: "center", vertical: "middle" };
        row.height = 24;
      });

      // ===== TỔNG CỘNG =====
      sheet.addRow([]);
      const totalRow = sheet.addRow([
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        "TỔNG DOANH THU:",
        totalRevenue,
      ]);
      const totalCell = totalRow.getCell(8);
      totalCell.font = { bold: true, size: 13 };
      totalCell.alignment = { horizontal: "right" };
      const totalAmountCell = totalRow.getCell(9);
      totalAmountCell.numFmt = '#,##0 "đ"';
      totalAmountCell.font = {
        bold: true,
        size: 14,
        color: { argb: "FFdc2626" },
      };
      totalAmountCell.alignment = { horizontal: "right" };
      totalRow.height = 32;

      // ===== COLUMN WIDTH =====
      sheet.getColumn(1).width = 6;
      sheet.getColumn(2).width = 12;
      sheet.getColumn(3).width = 16;
      sheet.getColumn(4).width = 18;
      sheet.getColumn(5).width = 34;
      sheet.getColumn(6).width = 22;
      sheet.getColumn(7).width = 22;
      sheet.getColumn(8).width = 22;
      sheet.getColumn(9).width = 18;

      // ===== TRẢ VỀ FILE =====
      res.setHeader(
        "Content-Type",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      );
      res.setHeader(
        "Content-Disposition",
        `attachment; filename=doanh-thu-${dateStr}.xlsx`,
      );

      await workbook.xlsx.write(res);
      res.end();
    } catch (error) {
      if (error?.statusCode) {
        return res.status(error.statusCode).json({
          success: false,
          message: process.env.NODE_ENV === "production" ? "Lỗi hệ thống" : error.message,
        });
      }

      console.error("[ERROR][Report] Export Excel Error:", error);
      res.status(500).json({
        success: false,
        message: "Lỗi xuất file Excel",
        error: process.env.NODE_ENV === "production" ? undefined : error.message,
      });
    }
  }

  /**
   * GET /api/report/summary?date=YYYY-MM-DD
   * Lấy tổng kết doanh thu ngày (JSON)
   */
  async getDailySummary(req, res) {
    try {
      const dateStr = req.query.date || new Date().toISOString().split("T")[0];
      // Dùng UTC midnight để đồng nhất với cách frontend filter theo UTC date
      const startOfDay = new Date(`${dateStr}T00:00:00.000Z`);
      const endOfDay = new Date(`${dateStr}T23:59:59.999Z`);

      const sessions = await ParkingSession.findAll({
        where: {
          status: "PAID",
          time_out: { [Op.between]: [startOfDay, endOfDay] },
        },
      });

      const totalRevenue = sessions.reduce(
        (sum, s) => sum + parseFloat(s.amount || 0),
        0,
      );
      const byType = {};
      sessions.forEach((s) => {
        byType[s.vehicle_type] = (byType[s.vehicle_type] || 0) + 1;
      });

      return res.json({
        success: true,
        data: {
          date: dateStr,
          totalSessions: sessions.length,
          totalRevenue,
          byVehicleType: byType,
        },
      });
    } catch (error) {
      return res.status(500).json({ success: false, message: process.env.NODE_ENV === "production" ? "Lỗi hệ thống" : error.message });
    }
  }
}

module.exports = new ReportController();
