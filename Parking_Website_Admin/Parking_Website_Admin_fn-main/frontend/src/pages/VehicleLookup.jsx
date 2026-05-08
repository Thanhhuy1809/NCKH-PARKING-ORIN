import React, { useState, useCallback } from "react";

const formatDate = (d) => {
  if (!d) return "—";
  return new Date(d).toLocaleString("vi-VN", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
};

const formatCurrency = (v) => {
  const num = parseFloat(v) || 0;
  return num.toLocaleString("vi-VN") + "đ";
};

const statusBadge = (status) => {
  const map = {
    IN_PARKING: { text: "Đang gửi", cls: "bg-blue-100 text-blue-700" },
    WAIT_PAYMENT: { text: "Chờ TT", cls: "bg-yellow-100 text-yellow-700" },
    PAID: { text: "Đã TT", cls: "bg-green-100 text-green-700" },
    DEBT: { text: "Nợ", cls: "bg-red-100 text-red-700" },
    UNPAID: { text: "Chưa TT", cls: "bg-orange-100 text-orange-700" },
    CANCELLED: { text: "Hủy", cls: "bg-gray-100 text-gray-500" },
  };
  const s = map[status] || { text: status, cls: "bg-gray-100 text-gray-600" };
  return (
    <span className={`px-2 py-0.5 rounded-full text-xs font-semibold ${s.cls}`}>
      {s.text}
    </span>
  );
};

const vehicleTypeLabel = (t) => {
  const map = {
    car: "Ô tô",
    motorcycle: "Xe máy",
    motorbike: "Xe máy",
    truck: "Xe tải",
    bus: "Xe buýt",
  };
  return map[t] || t || "—";
};

const VehicleLookup = () => {
  const [query, setQuery] = useState("");
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  const doSearch = useCallback(async () => {
    const plate = query.trim();
    if (!plate) return;

    setLoading(true);
    setError(null);
    setResult(null);

    try {
      const { apiHelper } = await import("@/services/api");
      const response = await apiHelper.get(
        `/admin/vehicle-lookup/${encodeURIComponent(plate)}`,
      );
      const data = response?.data?.data || response?.data;
      setResult(data);
    } catch (err) {
      console.error("Vehicle lookup error:", err);
      setError(err.message || "Lỗi tra cứu biển số");
    } finally {
      setLoading(false);
    }
  }, [query]);

  const handleKeyDown = (e) => {
    if (e.key === "Enter") doSearch();
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-bold text-slate-900">
          Tra cứu biển số xe
        </h1>
        <p className="text-sm text-slate-500 mt-1">
          Nhập biển số để xem thông tin chủ xe, danh sách xe đăng ký và lịch sử
          đỗ xe
        </p>
      </div>

      {/* Search bar */}
      <div className="glass-card p-4 rounded-xl flex gap-3 items-center">
        <div className="flex-1 relative">
          <input
            id="vehicle-lookup-input"
            type="text"
            placeholder="Nhập biển số xe, ví dụ: 29A12345 hoặc 29A-123.45"
            value={query}
            onChange={(e) => setQuery(e.target.value.toUpperCase())}
            onKeyDown={handleKeyDown}
            className="w-full px-4 py-3 rounded-lg border border-slate-300 focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none text-lg font-mono tracking-wider bg-white"
          />
        </div>
        <button
          id="vehicle-lookup-btn"
          onClick={doSearch}
          disabled={loading || !query.trim()}
          className="px-6 py-3 bg-gradient-to-r from-blue-600 to-cyan-500 text-white rounded-lg font-semibold hover:shadow-lg transition-all disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {loading ? (
            <span className="flex items-center gap-2">
              <svg className="animate-spin h-5 w-5" viewBox="0 0 24 24">
                <circle
                  className="opacity-25"
                  cx="12"
                  cy="12"
                  r="10"
                  stroke="currentColor"
                  strokeWidth="4"
                  fill="none"
                />
                <path
                  className="opacity-75"
                  fill="currentColor"
                  d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
                />
              </svg>
              Đang tìm...
            </span>
          ) : (
            "Tra cứu"
          )}
        </button>
      </div>

      {/* Error */}
      {error && (
        <div className="bg-red-50 border border-red-200 rounded-xl p-4 text-red-700">
          {error}
        </div>
      )}

      {/* Results */}
      {result && (
        <div className="space-y-6 animate-fadeIn">
          {/* NOT registered */}
          {!result.registered && (
            <div className="glass-card rounded-xl p-6 border-l-4 border-yellow-400">
              <div className="flex items-center gap-3 mb-2">
                <div>
                  <h2 className="text-lg font-bold text-slate-800">
                    Biển số chưa đăng ký
                  </h2>
                  <p className="text-sm text-slate-500">
                    Biển số{" "}
                    <span className="font-mono font-bold text-slate-700">
                      {result.license_plate}
                    </span>{" "}
                    chưa được đăng ký thông tin trên hệ thống. Đây có thể là
                    khách vãng lai.
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* IS registered — User info */}
          {result.registered && result.user && (
            <>
              <div className="glass-card rounded-xl p-6 border-l-4 border-green-400">
                <div className="flex items-center gap-3 mb-4">
                  <div>
                    <h2 className="text-lg font-bold text-slate-800">
                      Thông tin chủ xe
                    </h2>
                    <p className="text-sm text-slate-500">{result.message}</p>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  <InfoCard label="Họ tên" value={result.user.full_name} />
                  <InfoCard label="Số điện thoại" value={result.user.phone} />
                  <InfoCard
                    label="Email"
                    value={result.user.email || "Chưa cập nhật"}
                  />
                  <InfoCard
                    label="Số dư ví"
                    value={formatCurrency(result.user.balance)}
                    valueClass={
                      result.user.balance > 0
                        ? "text-green-600"
                        : "text-slate-600"
                    }
                  />
                  <InfoCard
                    label="Thanh toán tự động"
                    value={result.user.auto_pay_enabled ? "Đã bật" : "Chưa bật"}
                  />
                  <InfoCard
                    label="Ngày đăng ký"
                    value={formatDate(result.user.created_at)}
                  />
                </div>
              </div>

              {/* Summary stats */}
              {result.summary && (
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                  <StatCard
                    label="Tổng lượt gửi"
                    value={result.summary.total_sessions}
                    color="blue"
                  />
                  <StatCard
                    label="Đang gửi"
                    value={result.summary.currently_parking}
                    color="cyan"
                  />
                  <StatCard
                    label="Tổng đã TT"
                    value={formatCurrency(result.summary.total_paid)}
                    color="green"
                  />
                  <StatCard
                    label="Tổng nợ"
                    value={formatCurrency(result.summary.total_debt)}
                    color={result.summary.total_debt > 0 ? "red" : "green"}
                  />
                </div>
              )}

              {/* User's vehicles */}
              {result.vehicles?.length > 0 && (
                <div className="glass-card rounded-xl p-6">
                  <h3 className="text-lg font-bold text-slate-800 mb-4">
                    Biển số đã đăng ký ({result.vehicles.length})
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {result.vehicles.map((v) => (
                      <div
                        key={v.id}
                        className={`flex items-center gap-3 p-3 rounded-lg border transition-all hover:shadow-md cursor-pointer ${
                          v.license_plate.replace(/[^A-Z0-9]/g, "") ===
                          query.replace(/[^A-Z0-9]/g, "")
                            ? "border-blue-400 bg-blue-50"
                            : "border-slate-200 bg-white"
                        }`}
                        onClick={() => {
                          setQuery(v.license_plate);
                          // Auto-search
                          setTimeout(() => {
                            document
                              .getElementById("vehicle-lookup-btn")
                              ?.click();
                          }, 100);
                        }}
                      >
                        <div>
                          <div className="font-mono font-bold text-slate-800">
                            {v.license_plate}
                          </div>
                          <div className="text-xs text-slate-500">
                            {vehicleTypeLabel(v.vehicle_type)}
                            {v.is_default && " • Mặc định"}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}

          {/* Session history */}
          {result.session_history?.length > 0 && (
            <div className="glass-card rounded-xl p-6">
              <h3 className="text-lg font-bold text-slate-800 mb-4">
                Lịch sử đỗ xe ({result.session_history.length})
              </h3>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-slate-200">
                      <th className="text-left py-2 px-3 text-slate-600">#</th>
                      <th className="text-left py-2 px-3 text-slate-600">
                        Biển số
                      </th>
                      <th className="text-left py-2 px-3 text-slate-600">
                        Loại xe
                      </th>
                      <th className="text-left py-2 px-3 text-slate-600">
                        Thời gian vào
                      </th>
                      <th className="text-left py-2 px-3 text-slate-600">
                        Thời gian ra
                      </th>
                      <th className="text-left py-2 px-3 text-slate-600">
                        Số tiền
                      </th>
                      <th className="text-left py-2 px-3 text-slate-600">
                        Trạng thái
                      </th>
                      <th className="text-left py-2 px-3 text-slate-600">
                        Nguồn
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.session_history.map((s, idx) => (
                      <tr
                        key={s.id}
                        className="border-b border-slate-100 hover:bg-slate-50 transition-colors"
                      >
                        <td className="py-2 px-3 text-slate-500">{idx + 1}</td>
                        <td className="py-2 px-3 font-mono font-semibold text-slate-800">
                          {s.license_plate}
                        </td>
                        <td className="py-2 px-3">
                          {vehicleTypeLabel(s.vehicle_type)}
                        </td>
                        <td className="py-2 px-3 text-slate-600">
                          {formatDate(s.time_in)}
                        </td>
                        <td className="py-2 px-3 text-slate-600">
                          {formatDate(s.time_out)}
                        </td>
                        <td className="py-2 px-3 font-semibold">
                          {formatCurrency(s.amount)}
                        </td>
                        <td className="py-2 px-3">{statusBadge(s.status)}</td>
                        <td className="py-2 px-3">
                          <span
                            className={`text-xs px-2 py-0.5 rounded ${s.source === "ai_camera" ? "bg-purple-100 text-purple-700" : "bg-slate-100 text-slate-600"}`}
                          >
                            {s.source === "ai_camera" ? " AI" : "Thủ công"}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* No history for unregistered */}
          {!result.registered &&
            (!result.session_history ||
              result.session_history.length === 0) && (
              <div className="glass-card rounded-xl p-8 text-center">
                <p className="text-slate-500">
                  Không tìm thấy lịch sử đỗ xe cho biển số này
                </p>
              </div>
            )}
        </div>
      )}

      {/* Empty state */}
      {!result && !loading && !error && (
        <div className="glass-card rounded-xl p-12 text-center">
          <h2 className="text-xl font-bold text-slate-700 mb-2">
            Tra cứu thông tin biển số xe
          </h2>
          <p className="text-slate-500 max-w-md mx-auto">
            Nhập biển số vào ô tìm kiếm phía trên để xem thông tin chủ xe, danh
            sách biển số đã đăng ký và toàn bộ lịch sử đỗ xe.
          </p>
        </div>
      )}
    </div>
  );
};

/* Mini components */
const InfoCard = ({ label, value, valueClass = "text-slate-800" }) => (
  <div className="p-3 bg-white rounded-lg border border-slate-100">
    <div className="text-xs text-slate-500">{label}</div>
    <div className={`font-semibold truncate ${valueClass}`}>{value}</div>
  </div>
);

const StatCard = ({ label, value, color }) => {
  const colorMap = {
    blue: "from-blue-500 to-blue-600",
    cyan: "from-cyan-500 to-cyan-600",
    green: "from-green-500 to-green-600",
    red: "from-red-500 to-red-600",
  };
  return (
    <div
      className={`bg-gradient-to-br ${colorMap[color] || colorMap.blue} rounded-xl p-4 text-white shadow-md`}
    >
      <div className="text-sm opacity-90">{label}</div>
      <div className="text-2xl font-bold mt-1">{value}</div>
    </div>
  );
};

export default VehicleLookup;
