import React, { useState, useEffect } from "react";
import { useParkingData } from "@/hooks/useParkingData";
import { useWebSocket } from "@/hooks/useWebSocket";
import StatCard from "@/components/dashboard/StatCard";
import RevenueChart from "@/components/dashboard/RevenueChart";
import Loading from "@/components/common/Loading";
import reservationService from "@/services/reservationService";
import { formatCurrency, getRelativeTime } from "@/utils/formatters";
import { PARKING_STATUS } from "@/utils/constants";

const Dashboard = () => {
  const { statistics, allSessions, isLoading, refreshData, handleAIEvent } =
    useParkingData();

  const [recentActivity, setRecentActivity] = useState([]);
  const [chartData, setChartData] = useState({
    labels: [],
    values: [],
  });

  const [reservations, setReservations] = useState([]);
  const [isReservationsLoading, setIsReservationsLoading] = useState(false);
  const [reservationsError, setReservationsError] = useState(null);
  const [slotOverview, setSlotOverview] = useState(null);
  const [slotCapacityInput, setSlotCapacityInput] = useState("");
  const [isSlotLoading, setIsSlotLoading] = useState(false);
  const [isSlotSaving, setIsSlotSaving] = useState(false);
  const [slotError, setSlotError] = useState(null);
  const [slotSuccess, setSlotSuccess] = useState(null);

  // WebSocket for real-time updates
  useWebSocket(
    (data) => {
      console.log("Dashboard received update:", data);

      // Nếu là event từ AI camera, show notification
      if (data.type === "VEHICLE_ENTRY" || data.type === "VEHICLE_EXIT") {
        if (handleAIEvent) {
          handleAIEvent(data);
        }
      }

      // Keep both sessions + reservations fresh
      refreshData();
      loadReservations();
      loadSlotOverview();
    },
    (data) => {
      console.log("Dashboard received payment:", data);
      refreshData();
      loadReservations();
      loadSlotOverview();
    },
  );

  const loadReservations = async () => {
    setIsReservationsLoading(true);
    setReservationsError(null);

    const result = await reservationService.getActiveReservations();
    if (result.success) {
      setReservations(Array.isArray(result.data) ? result.data : []);
      if (result.slotOverview) {
        setSlotOverview(result.slotOverview);
        setSlotCapacityInput(String(result.slotOverview.total_slots ?? ""));
      }
    } else {
      setReservationsError(result.message || "Không thể tải danh sách đặt chỗ");
    }

    setIsReservationsLoading(false);
  };

  const loadSlotOverview = async () => {
    setIsSlotLoading(true);
    setSlotError(null);

    const result = await reservationService.getSlotOverview();
    if (result.success && result.data) {
      setSlotOverview(result.data);
      setSlotCapacityInput(String(result.data.total_slots ?? ""));
    } else {
      setSlotError(result.message || "Không tải được thông tin sức chứa bãi");
    }

    setIsSlotLoading(false);
  };

  const handleUpdateSlotCapacity = async () => {
    if (isSlotSaving) return;

    const nextTotal = Number.parseInt(slotCapacityInput, 10);
    if (!Number.isInteger(nextTotal) || nextTotal <= 0) {
      setSlotError("Tổng slot phải là số nguyên lớn hơn 0");
      setSlotSuccess(null);
      return;
    }

    setIsSlotSaving(true);
    setSlotError(null);
    setSlotSuccess(null);

    const result = await reservationService.updateSlotCapacity(nextTotal);
    if (result.success) {
      if (result.data) {
        setSlotOverview(result.data);
        setSlotCapacityInput(String(result.data.total_slots ?? nextTotal));
      }
      setSlotSuccess(result.message || "Đã cập nhật tổng slot");
      loadReservations();
    } else {
      setSlotError(result.message || "Không thể cập nhật tổng slot");
    }

    setIsSlotSaving(false);
  };

  useEffect(() => {
    loadReservations();
    loadSlotOverview();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Update recent activity
  useEffect(() => {
    if (allSessions && allSessions.length > 0) {
      const recent = [...allSessions]
        .sort(
          (a, b) =>
            new Date(b.created_at || b.time_in) -
            new Date(a.created_at || a.time_in),
        )
        .slice(0, 10);
      setRecentActivity(recent);
    }
  }, [allSessions]);

  // Update chart data (last 7 days revenue)
  useEffect(() => {
    if (allSessions && allSessions.length > 0) {
      const last7Days = [];
      const today = new Date();

      for (let i = 6; i >= 0; i--) {
        const date = new Date(today);
        date.setDate(date.getDate() - i);
        last7Days.push(date);
      }

      const labels = last7Days.map((date) =>
        date.toLocaleDateString("vi-VN", { day: "2-digit", month: "2-digit" }),
      );

      const values = last7Days.map((date) => {
        const dateStr = date.toDateString();
        const dayRevenue = allSessions
          .filter(
            (s) =>
              s.status === PARKING_STATUS.PAID &&
              new Date(s.time_out).toDateString() === dateStr,
          )
          .reduce((sum, s) => sum + (s.amount || 0), 0);
        return dayRevenue;
      });

      setChartData({ labels, values });
    }
  }, [allSessions]);

  // Get status badge and icon
  const getActivityIcon = (status) => {
    switch (status) {
      case PARKING_STATUS.IN_PARKING:
        return "";
      case PARKING_STATUS.PAID:
        return "";
      case PARKING_STATUS.DEBT:
      case PARKING_STATUS.UNPAID:
        return "";
      default:
        return "";
    }
  };

  const getStatusBadge = (status) => {
    switch (status) {
      case PARKING_STATUS.IN_PARKING:
        return (
          <span className="status-badge status-badge-parking">Đang gửi</span>
        );
      case PARKING_STATUS.PAID:
        return <span className="status-badge status-badge-paid">Đã TT</span>;
      case PARKING_STATUS.DEBT:
      case PARKING_STATUS.UNPAID:
        return <span className="status-badge status-badge-debt">Nợ</span>;
      default:
        return null;
    }
  };

  if (isLoading) {
    return <Loading fullScreen message="Đang tải dữ liệu..." />;
  }

  const toNumberOrNull = (value) => {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  };

  const slotTotal = toNumberOrNull(slotOverview?.total_slots);
  const slotInParking = toNumberOrNull(slotOverview?.in_parking_count);
  const slotReserved = toNumberOrNull(slotOverview?.reserved_count);
  const slotOccupiedTotal = toNumberOrNull(slotOverview?.occupied_total);
  const slotAvailable = toNumberOrNull(slotOverview?.available_slots);

  const displayMetric = (value) => (value == null ? "--" : value);

  return (
    <div className="space-y-6">
      {/* Stats Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          // icon="🚗"
          label="Đang gửi"
          value={statistics.totalParking}
          color="blue"
        />
        <StatCard
          // icon="✅"
          label="Đã thanh toán"
          value={statistics.totalPaid}
          color="green"
        />
        <StatCard
          // icon="⚠️"
          label="Còn nợ"
          value={statistics.totalDebt}
          color="red"
        />
        <StatCard
          // icon="💰"
          label="Doanh thu hôm nay"
          value={formatCurrency(statistics.todayRevenue)}
          color="cyan"
        />
      </div>

      {/* Chart */}
      <RevenueChart
        data={chartData}
        type="bar"
        title="Doanh thu 7 ngày gần đây"
      />

      {/* Slot management */}
      <div className="glass-card rounded-2xl p-6">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <h3 className="text-lg font-semibold text-slate-900">
              Quản lý sức chứa bãi (slot)
            </h3>
            <p className="text-sm text-slate-600 mt-1">
              Hiển thị riêng xe đang ở bãi và xe đã giữ chỗ. Khi xe giữ chỗ vào
              bãi, hệ thống tự chuyển từ giữ chỗ sang đang ở bãi.
            </p>
          </div>

          <div className="flex gap-2 items-center">
            <input
              type="number"
              min="1"
              value={slotCapacityInput}
              onChange={(e) => setSlotCapacityInput(e.target.value)}
              className="w-32 rounded-lg border border-slate-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              placeholder="Tổng slot"
            />
            <button
              type="button"
              onClick={handleUpdateSlotCapacity}
              disabled={isSlotSaving}
              className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isSlotSaving ? "Đang lưu..." : "Lưu slot"}
            </button>
          </div>
        </div>

        {slotError ? (
          <div className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-red-700 text-sm">
            {slotError}
          </div>
        ) : null}

        {slotSuccess ? (
          <div className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-emerald-700 text-sm">
            {slotSuccess}
          </div>
        ) : null}

        {isSlotLoading ? (
          <div className="mt-4 text-sm text-slate-500">
            Đang tải sức chứa...
          </div>
        ) : slotOverview ? (
          <>
            <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 mt-4">
              <div className="rounded-xl bg-slate-100 p-3">
                <p className="text-xs text-slate-600">Tổng slot</p>
                <p className="text-xl font-bold text-slate-900">
                  {displayMetric(slotTotal)}
                </p>
              </div>
              <div className="rounded-xl bg-indigo-50 p-3">
                <p className="text-xs text-indigo-600">Xe đang ở bãi</p>
                <p className="text-xl font-bold text-indigo-700">
                  {displayMetric(slotInParking)}
                </p>
              </div>
              <div className="rounded-xl bg-blue-50 p-3">
                <p className="text-xs text-blue-600">Đã giữ chỗ</p>
                <p className="text-xl font-bold text-blue-700">
                  {displayMetric(slotReserved)}
                </p>
              </div>
              <div className="rounded-xl bg-violet-50 p-3">
                <p className="text-xs text-violet-600">Đang chiếm slot</p>
                <p className="text-xl font-bold text-violet-700">
                  {displayMetric(slotOccupiedTotal)}
                </p>
              </div>
              <div className="rounded-xl bg-emerald-50 p-3">
                <p className="text-xs text-emerald-600">Còn trống</p>
                <p className="text-xl font-bold text-emerald-700">
                  {displayMetric(slotAvailable)}
                </p>
              </div>
            </div>

            <div
              className={`mt-3 rounded-xl px-4 py-3 text-sm font-semibold ${slotOverview.is_full ? "bg-red-50 text-red-700" : "bg-amber-50 text-amber-700"}`}
            >
              Trạng thái bãi: {slotOverview.is_full ? "ĐẦY" : "CÒN CHỖ"}
            </div>

            <div className="mt-4">
              <div className="flex items-center justify-between text-xs text-slate-600 mb-1">
                <span>Tỷ lệ lấp đầy</span>
                <span>{slotOverview.occupancy_rate}%</span>
              </div>
              <div className="h-2 rounded-full bg-slate-200 overflow-hidden">
                <div
                  className={`h-full ${slotOverview.is_full ? "bg-red-500" : "bg-blue-600"}`}
                  style={{
                    width: `${Math.min(slotOverview.occupancy_rate, 100)}%`,
                  }}
                />
              </div>
            </div>
          </>
        ) : null}
      </div>

      {/* App Reservations */}
      <div className="glass-card rounded-2xl overflow-hidden">
        <div className="p-6 border-b border-slate-200">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h3 className="text-lg font-semibold text-slate-900">
                Đặt chỗ thành công (App)
              </h3>
              <p className="text-sm text-slate-600 mt-1">
                Chỉ hiển thị sau khi app thanh toán QR thành công.
              </p>
            </div>
            <div className="text-sm text-slate-600">
              Tổng: <span className="font-semibold">{reservations.length}</span>
            </div>
          </div>

          {reservationsError ? (
            <div className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-red-700">
              {reservationsError}
            </div>
          ) : null}
        </div>

        {isReservationsLoading ? (
          <Loading message="Đang tải đặt chỗ..." />
        ) : reservations.length === 0 ? (
          <div className="empty-state py-10">
            <div className="text-6xl mb-4 text-slate-300">—</div>
            <p className="text-slate-500">Chưa có đặt chỗ nào</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-slate-100 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3 text-left text-xs font-medium text-slate-700 uppercase">
                    Chỗ đặt
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-slate-700 uppercase">
                    Biển số
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-slate-700 uppercase">
                    Giờ đến
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-slate-700 uppercase">
                    Trạng thái
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {reservations.map((r) => (
                  <tr key={r.id} className="table-row-hover">
                    <td className="px-4 py-3 font-semibold text-slate-900">
                      {r.zone && r.spot_number
                        ? `Ô ${r.spot_number} - Khu ${r.zone}`
                        : r.spot_number || "--"}
                    </td>
                    <td className="px-4 py-3 text-slate-700">
                      {r.license_plate || "--"}
                    </td>
                    <td className="px-4 py-3 text-slate-700">
                      {r.arrival_time
                        ? new Date(r.arrival_time).toLocaleString("vi-VN")
                        : "--"}
                    </td>
                    <td className="px-4 py-3">
                      <span className="status-badge status-badge-parking">
                        {r.status || "upcoming"}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Recent Activity */}
      <div className="glass-card rounded-2xl p-6">
        <h3 className="text-lg font-semibold text-slate-900 mb-4 flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-green-500 status-pulse"></span>
          Hoạt động gần đây
        </h3>

        {recentActivity.length === 0 ? (
          <div className="empty-state py-12">
            <div className="text-6xl mb-4 text-slate-300">—</div>
            <p className="text-slate-500">Chưa có hoạt động nào</p>
          </div>
        ) : (
          <div className="space-y-3 max-h-96 overflow-auto scrollbar-thin">
            {recentActivity.map((activity, index) => (
              <div
                key={activity.id || activity._id || index}
                className="activity-item"
              >
                <div className="flex items-center gap-3">
                  <span className="text-xl">
                    {getActivityIcon(activity.status)}
                  </span>
                  <div>
                    <p className="font-medium text-slate-900">
                      {activity.plate_number}
                    </p>
                    <p className="text-xs text-slate-600">
                      {activity.vehicle_type} •{" "}
                      {getRelativeTime(activity.created_at || activity.time_in)}
                    </p>
                  </div>
                </div>
                {getStatusBadge(activity.status)}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Quick Stats */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="glass-card rounded-xl p-4">
          <h4 className="text-sm font-medium text-slate-600 mb-2">
            Trung bình thời gian gửi
          </h4>
          <p className="text-2xl font-bold text-slate-900">
            {(() => {
              const completed = allSessions.filter(
                (s) => s.time_in && s.time_out,
              );
              if (completed.length === 0) return "—";
              const totalMinutes = completed.reduce((sum, s) => {
                const mins =
                  (new Date(s.time_out) - new Date(s.time_in)) / (1000 * 60);
                return sum + Math.max(0, mins);
              }, 0);
              const avgHours = totalMinutes / completed.length / 60;
              return `${avgHours.toFixed(1)}h`;
            })()}
          </p>
        </div>
        <div className="glass-card rounded-xl p-4">
          <h4 className="text-sm font-medium text-slate-600 mb-2">
            Tổng lượt gửi hôm nay
          </h4>
          <p className="text-2xl font-bold text-slate-900">
            {statistics.totalParking + statistics.totalPaid}
          </p>
        </div>
        <div className="glass-card rounded-xl p-4">
          <h4 className="text-sm font-medium text-slate-600 mb-2">
            Tỷ lệ thanh toán
          </h4>
          <p className="text-2xl font-bold text-green-600">
            {statistics.totalPaid + statistics.totalDebt > 0
              ? Math.round(
                  (statistics.totalPaid /
                    (statistics.totalPaid + statistics.totalDebt)) *
                    100,
                )
              : 0}
            %
          </p>
        </div>
      </div>
    </div>
  );
};

export default Dashboard;
