import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useWebSocket } from "@/hooks/useWebSocket";
import Loading from "@/components/common/Loading";
import parkingService from "@/services/parkingService";
import reservationService from "@/services/reservationService";
import { calculateDuration, formatDateTime } from "@/utils/formatters";

const normalizePlate = (value) =>
  (value || "")
    .toString()
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");

const formatReservationDuration = (durationHours, reservationType) => {
  const normalizedType = (reservationType || "").toString().trim().toLowerCase();
  if (normalizedType === "monthly") return "1 tháng";
  const value = Number(durationHours);
  if (!Number.isFinite(value)) return "--";
  if (value === -1) return "Cả ngày";
  if (value <= 0) return "1 giờ";
  return `${value} giờ`;
};

const reservationStatusLabel = (status) => {
  const normalized = (status || "").toString().trim().toUpperCase();
  switch (normalized) {
    case "UPCOMING":
      return "Sắp đến";
    case "ACTIVE":
      return "Đang giữ";
    case "WAIT_PAYMENT":
      return "Chờ thanh toán";
    case "COMPLETED":
      return "Đã dùng";
    case "CANCELLED":
      return "Đã hủy";
    default:
      return normalized || "--";
  }
};

const reservationEndTime = (arrivalTime, durationHours, reservationType) => {
  if (!arrivalTime) return null;
  const start = new Date(arrivalTime);
  if (Number.isNaN(start.getTime())) return null;

  const normalizedType = (reservationType || "").toString().trim().toLowerCase();
  if (normalizedType === "monthly") {
    const end = new Date(start);
    end.setDate(end.getDate() + 30);
    return end;
  }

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

const statusChipClass = (status) => {
  const normalized = (status || "").toString().trim().toUpperCase();
  if (normalized === "IN_PARKING" || normalized === "ACTIVE") {
    return "status-badge status-badge-parking";
  }
  if (normalized === "UPCOMING" || normalized === "WAIT_PAYMENT") {
    return "status-badge status-badge-pending";
  }
  if (normalized === "PAID" || normalized === "COMPLETED") {
    return "status-badge status-badge-success";
  }
  if (normalized === "CANCELLED" || normalized === "EXPIRED") {
    return "status-badge status-badge-debt";
  }
  return "status-badge status-badge-parking";
};

const ParkingOccupancy = () => {
  const [inParkingSessions, setInParkingSessions] = useState([]);
  const [reservedVehicles, setReservedVehicles] = useState([]);
  const [slotOverview, setSlotOverview] = useState(null);
  const [searchPlate, setSearchPlate] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState(null);

  const loadOccupancy = useCallback(async () => {
    setIsLoading(true);
    setError(null);

    const [sessionsResult, reservationsResult, overviewResult] =
      await Promise.all([
        parkingService.getAllSessions({
          status: "IN_PARKING",
          limit: 1000,
          sort_by: "time_in",
          order: "DESC",
        }),
        reservationService.getOccupyingReservations(),
        reservationService.getSlotOverview(),
      ]);

    if (sessionsResult.success) {
      setInParkingSessions(
        Array.isArray(sessionsResult.data) ? sessionsResult.data : [],
      );
    } else {
      setInParkingSessions([]);
    }

    if (reservationsResult.success) {
      setReservedVehicles(
        Array.isArray(reservationsResult.data) ? reservationsResult.data : [],
      );
    } else {
      setReservedVehicles([]);
    }

    if (overviewResult.success) {
      setSlotOverview(overviewResult.data || null);
    } else {
      setSlotOverview(null);
    }

    if (!sessionsResult.success || !reservationsResult.success) {
      setError(
        sessionsResult.message ||
          reservationsResult.message ||
          "Không thể tải dữ liệu tổng hợp trong bãi",
      );
    }

    setIsLoading(false);
  }, []);

  useEffect(() => {
    loadOccupancy();
  }, [loadOccupancy]);

  useWebSocket(
    () => {
      loadOccupancy();
    },
    () => {
      loadOccupancy();
    },
  );

  const mergedRows = useMemo(() => {
    const inRows = inParkingSessions.map((session) => ({
      id: `in-${session.id}`,
      source: "IN_PARKING",
      sourceLabel: "Xe đang trong bãi",
      plate: session.license_plate || "--",
      status: session.status || "IN_PARKING",
      statusLabel: "Đang trong bãi",
      startTime: session.time_in,
      endTime: null,
      duration: calculateDuration(session.time_in, null),
      spot: "--",
      camera: session.camera_id || "--",
      note: "Phiên gửi xe đang hoạt động",
    }));

    const reservedRows = reservedVehicles.map((reservation) => {
      const endTime = reservationEndTime(
        reservation.arrival_time,
        reservation.duration_hours,
        reservation.reservation_type || reservation.reservationType,
      );

      const zone = (reservation.zone || "").toString().trim();
      const spot = (reservation.spot_number || "").toString().trim();
      const spotLabel =
        zone && spot ? `Ô ${spot} - Khu ${zone}` : spot ? `Ô ${spot}` : "--";

      return {
        id: `res-${reservation.id}`,
        source: "RESERVATION",
        sourceLabel: "Xe đã đặt",
        plate: reservation.license_plate || "--",
        status: reservation.status || "upcoming",
        statusLabel: reservationStatusLabel(reservation.status),
        startTime: reservation.arrival_time,
        endTime,
        duration: formatReservationDuration(
          reservation.duration_hours,
          reservation.reservation_type || reservation.reservationType,
        ),
        spot: spotLabel,
        camera: "App",
        note: reservation.booking_code || "Đặt chỗ từ app",
      };
    });

    return [...inRows, ...reservedRows].sort((a, b) => {
      const ta = a.startTime ? new Date(a.startTime).getTime() : 0;
      const tb = b.startTime ? new Date(b.startTime).getTime() : 0;
      return tb - ta;
    });
  }, [inParkingSessions, reservedVehicles]);

  const filteredRows = useMemo(() => {
    const needle = normalizePlate(searchPlate);
    if (!needle) return mergedRows;

    return mergedRows.filter((row) =>
      normalizePlate(row.plate).includes(needle),
    );
  }, [mergedRows, searchPlate]);

  if (isLoading && !slotOverview && mergedRows.length === 0) {
    return <Loading fullScreen message="Đang tải toàn bộ xe trong bãi..." />;
  }

  const inCount = inParkingSessions.length;
  const reservedCount = reservedVehicles.length;
  const totalInYard = inCount + reservedCount;

  return (
    <div className="space-y-6">
      <div className="glass-card rounded-2xl p-6">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div>
            <h2 className="text-2xl font-bold text-slate-900 mb-2">
              Toàn bộ xe trong bãi
            </h2>
            <p className="text-slate-600">
              Gồm xe đang trong bãi và xe đã đặt chỗ (đang giữ slot).
            </p>
          </div>

          <div className="flex items-center gap-2">
            <input
              type="text"
              value={searchPlate}
              onChange={(e) => setSearchPlate(e.target.value)}
              placeholder="Tìm theo biển số"
              className="input w-52"
            />
            <button
              type="button"
              onClick={loadOccupancy}
              className="btn btn-primary"
            >
              Làm mới
            </button>
          </div>
        </div>

        {error ? (
          <div className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-red-700 text-sm">
            {error}
          </div>
        ) : null}
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="glass-card rounded-2xl p-4">
          <p className="text-xs text-slate-500 uppercase">Xe trong bãi</p>
          <p className="text-2xl font-bold text-blue-700 mt-1">{inCount}</p>
        </div>
        <div className="glass-card rounded-2xl p-4">
          <p className="text-xs text-slate-500 uppercase">Xe đã đặt</p>
          <p className="text-2xl font-bold text-indigo-700 mt-1">
            {reservedCount}
          </p>
        </div>
        <div className="glass-card rounded-2xl p-4">
          <p className="text-xs text-slate-500 uppercase">Đang chiếm slot</p>
          <p className="text-2xl font-bold text-violet-700 mt-1">
            {slotOverview?.occupied_total ?? totalInYard}
          </p>
        </div>
        <div className="glass-card rounded-2xl p-4">
          <p className="text-xs text-slate-500 uppercase">Còn trống</p>
          <p className="text-2xl font-bold text-emerald-700 mt-1">
            {slotOverview?.available_slots ?? "--"}
          </p>
        </div>
        <div className="glass-card rounded-2xl p-4">
          <p className="text-xs text-slate-500 uppercase">Tổng slot</p>
          <p className="text-2xl font-bold text-slate-800 mt-1">
            {slotOverview?.total_slots ?? "--"}
          </p>
        </div>
      </div>

      <div className="glass-card rounded-2xl overflow-hidden">
        {filteredRows.length === 0 ? (
          <div className="empty-state">
            <div className="text-6xl mb-4 text-slate-300">—</div>
            <p className="text-lg font-medium text-slate-600">
              Không có xe nào trong danh sách
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-slate-100 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3 text-left text-xs font-medium text-slate-700 uppercase">
                    Loại
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-slate-700 uppercase">
                    Biển số
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-slate-700 uppercase">
                    Trạng thái
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-slate-700 uppercase">
                    Bắt đầu
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-slate-700 uppercase">
                    Kết thúc
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-slate-700 uppercase">
                    Thời lượng
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-slate-700 uppercase">
                    Vị trí
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-slate-700 uppercase">
                    Nguồn
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-slate-700 uppercase">
                    Ghi chú
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filteredRows.map((row) => (
                  <tr key={row.id} className="table-row-hover">
                    <td className="px-4 py-3 text-slate-700 font-medium">
                      {row.sourceLabel}
                    </td>
                    <td className="px-4 py-3 text-slate-900 font-semibold">
                      {row.plate}
                    </td>
                    <td className="px-4 py-3">
                      <span className={statusChipClass(row.status)}>
                        {row.statusLabel}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-slate-700">
                      {formatDateTime(row.startTime)}
                    </td>
                    <td className="px-4 py-3 text-slate-700">
                      {formatDateTime(row.endTime)}
                    </td>
                    <td className="px-4 py-3 text-slate-700">{row.duration}</td>
                    <td className="px-4 py-3 text-slate-700">{row.spot}</td>
                    <td className="px-4 py-3 text-slate-700">{row.camera}</td>
                    <td className="px-4 py-3 text-slate-700">{row.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};

export default ParkingOccupancy;
