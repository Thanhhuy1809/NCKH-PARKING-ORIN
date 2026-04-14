import React, { useEffect, useState } from "react";
import Loading from "@/components/common/Loading";
import accountService from "@/services/accountService";
import { formatDateTime } from "@/utils/formatters";

const Accounts = () => {
  const [accounts, setAccounts] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState(null);
  const [selectedUserId, setSelectedUserId] = useState(null);
  const [isDetailLoading, setIsDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState(null);
  const [selectedDetail, setSelectedDetail] = useState(null);

  const loadAccounts = async ({ keepSelection = true } = {}) => {
    setIsLoading(true);
    setError(null);

    const result = await accountService.getAccounts();

    if (result.success) {
      const nextAccounts = Array.isArray(result.data) ? result.data : [];
      setAccounts(nextAccounts);

      if (
        keepSelection &&
        selectedUserId &&
        !nextAccounts.some((u) => Number(u.id) === Number(selectedUserId))
      ) {
        setSelectedUserId(null);
        setSelectedDetail(null);
      }
    } else {
      setError(result.message || "Không thể tải danh sách tài khoản");
    }

    setIsLoading(false);
  };

  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      if (cancelled) return;
      await loadAccounts({ keepSelection: false });
    };

    load();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadDetail = async (userId) => {
    setSelectedUserId(userId);
    setIsDetailLoading(true);
    setDetailError(null);

    const result = await accountService.getAccountDetail(userId);
    if (result.success) {
      const nextDetail = result.data || null;
      setSelectedDetail(nextDetail);

      const vehicles = Array.isArray(nextDetail?.vehicles)
        ? nextDetail.vehicles
        : [];
      const nextPlateList = vehicles
        .map((v) => v?.license_plate)
        .filter(Boolean);

      setAccounts((prev) =>
        prev.map((item) =>
          Number(item.id) === Number(userId)
            ? {
                ...item,
                vehicle_count: nextPlateList.length,
                license_plates: nextPlateList,
              }
            : item,
        ),
      );
    } else {
      setDetailError(result.message || "Không thể tải chi tiết tài khoản");
      setSelectedDetail(null);
    }

    setIsDetailLoading(false);
  };

  const renderPaymentStatus = (status) => {
    const normalized = (status || "").toString().toLowerCase();
    const className =
      normalized === "paid"
        ? "status-badge status-badge-success"
        : normalized === "pending"
          ? "status-badge status-badge-pending"
          : normalized === "expired" || normalized === "failed"
            ? "status-badge status-badge-debt"
            : "status-badge status-badge-parking";

    return <span className={className}>{status || "--"}</span>;
  };

  if (isLoading) {
    return <Loading fullScreen message="Đang tải tài khoản..." />;
  }

  return (
    <div className="space-y-6">
      <div className="glass-card rounded-2xl p-6">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 className="text-xl md:text-2xl font-bold text-slate-900">
              Tài khoản đã đăng ký
            </h1>
            <p className="text-sm text-slate-600 mt-1">
              Danh sách tài khoản được tạo từ mobile app.
            </p>
          </div>
          <button
            type="button"
            onClick={() => loadAccounts()}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Làm mới
          </button>
          <div className="text-sm text-slate-600">
            Tổng: <span className="font-semibold">{accounts.length}</span>
          </div>
        </div>

        {error ? (
          <div className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-red-700">
            {error}
          </div>
        ) : null}
      </div>

      <div className="glass-card rounded-2xl overflow-hidden">
        {accounts.length === 0 ? (
          <div className="empty-state">
            <div className="text-6xl mb-4 text-slate-300">—</div>
            <p className="text-lg font-medium text-slate-600">
              Chưa có tài khoản nào
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-slate-100 border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3 text-left text-xs font-medium text-slate-700 uppercase">
                    ID
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-slate-700 uppercase">
                    Số điện thoại
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-slate-700 uppercase">
                    Họ tên
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-slate-700 uppercase">
                    Email
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-slate-700 uppercase">
                    Xe
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-slate-700 uppercase">
                    Biển số
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-slate-700 uppercase">
                    Lượt đặt
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-slate-700 uppercase">
                    Ngày tạo
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {accounts.map((acc) => (
                  <tr
                    key={acc.id}
                    className={`table-row-hover cursor-pointer ${
                      selectedUserId === acc.id ? "bg-blue-50" : ""
                    }`}
                    onClick={() => loadDetail(acc.id)}
                  >
                    <td className="px-4 py-3 font-semibold text-slate-900">
                      {acc.id}
                    </td>
                    <td className="px-4 py-3 text-slate-700">
                      {acc.phone || "--"}
                    </td>
                    <td className="px-4 py-3 text-slate-700">
                      {acc.full_name || acc.fullName || "--"}
                    </td>
                    <td className="px-4 py-3 text-slate-700">
                      {acc.email || "--"}
                    </td>
                    <td className="px-4 py-3">
                      <span className="font-semibold text-slate-700">
                        {acc.vehicle_count ?? 0}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-slate-700">
                      {Array.isArray(acc.license_plates) &&
                      acc.license_plates.length > 0
                        ? acc.license_plates.join(", ")
                        : "--"}
                    </td>
                    <td className="px-4 py-3">
                      <span className="font-semibold text-slate-700">
                        {acc.reservation_count ?? 0}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-slate-700">
                      {formatDateTime(acc.created_at)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="glass-card rounded-2xl p-6">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold text-slate-900">
              Chi tiết tài khoản
            </h2>
            <p className="text-sm text-slate-600 mt-1">
              Bấm vào một user ở bảng trên để xem xe đã đăng ký, lịch sử đặt chỗ
              và trạng thái thanh toán.
            </p>
          </div>
          {selectedUserId ? (
            <button
              type="button"
              onClick={() => loadDetail(selectedUserId)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Làm mới chi tiết
            </button>
          ) : null}
        </div>

        {isDetailLoading ? (
          <div className="py-10 text-center text-slate-600">
            Đang tải chi tiết...
          </div>
        ) : detailError ? (
          <div className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-red-700">
            {detailError}
          </div>
        ) : !selectedDetail ? (
          <div className="py-10 text-center text-slate-500">
            Chưa chọn tài khoản.
          </div>
        ) : (
          <div className="space-y-5 mt-4">
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
                <div className="text-xs text-slate-500 uppercase">Họ tên</div>
                <div className="font-semibold text-slate-900 mt-1">
                  {selectedDetail.user?.full_name || "--"}
                </div>
              </div>
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
                <div className="text-xs text-slate-500 uppercase">
                  Số điện thoại
                </div>
                <div className="font-semibold text-slate-900 mt-1">
                  {selectedDetail.user?.phone || "--"}
                </div>
              </div>
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
                <div className="text-xs text-slate-500 uppercase">Email</div>
                <div className="font-semibold text-slate-900 mt-1">
                  {selectedDetail.user?.email || "--"}
                </div>
              </div>
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
                <div className="text-xs text-slate-500 uppercase">Ngày tạo</div>
                <div className="font-semibold text-slate-900 mt-1">
                  {formatDateTime(selectedDetail.user?.created_at)}
                </div>
              </div>
            </div>

            <div>
              <h3 className="text-sm font-semibold text-slate-900 mb-2">
                Biển số đã đăng ký
              </h3>
              {Array.isArray(selectedDetail.vehicles) &&
              selectedDetail.vehicles.length > 0 ? (
                <div className="flex flex-wrap gap-2">
                  {selectedDetail.vehicles.map((v) => (
                    <span
                      key={v.id}
                      className="status-badge status-badge-parking"
                    >
                      {v.license_plate}
                      {v.is_default ? " (mặc định)" : ""}
                    </span>
                  ))}
                </div>
              ) : (
                <div className="text-sm text-slate-500">Chưa có biển số</div>
              )}
            </div>

            <div className="overflow-x-auto">
              <h3 className="text-sm font-semibold text-slate-900 mb-2">
                Lịch sử đặt chỗ
              </h3>
              <table className="w-full">
                <thead className="bg-slate-100 border-b border-slate-200">
                  <tr>
                    <th className="px-3 py-2 text-left text-xs uppercase text-slate-600">
                      Mã đặt
                    </th>
                    <th className="px-3 py-2 text-left text-xs uppercase text-slate-600">
                      Biển số
                    </th>
                    <th className="px-3 py-2 text-left text-xs uppercase text-slate-600">
                      Trạng thái đặt
                    </th>
                    <th className="px-3 py-2 text-left text-xs uppercase text-slate-600">
                      Trạng thái thanh toán
                    </th>
                    <th className="px-3 py-2 text-left text-xs uppercase text-slate-600">
                      Số tiền
                    </th>
                    <th className="px-3 py-2 text-left text-xs uppercase text-slate-600">
                      Tạo lúc
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {(selectedDetail.reservation_history || []).map((r) => (
                    <tr key={r.id}>
                      <td className="px-3 py-2 text-sm font-semibold text-slate-800">
                        {r.booking_code || "--"}
                      </td>
                      <td className="px-3 py-2 text-sm text-slate-700">
                        {r.license_plate || "--"}
                      </td>
                      <td className="px-3 py-2 text-sm">
                        {renderPaymentStatus(r.reservation_status)}
                      </td>
                      <td className="px-3 py-2 text-sm">
                        {renderPaymentStatus(r.payment?.status || "pending")}
                      </td>
                      <td className="px-3 py-2 text-sm text-slate-700">
                        {Number(
                          r.estimated_fee || r.payment?.amount || 0,
                        ).toLocaleString("vi-VN")}
                        đ
                      </td>
                      <td className="px-3 py-2 text-sm text-slate-700">
                        {formatDateTime(r.created_at)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {(!selectedDetail.reservation_history ||
                selectedDetail.reservation_history.length === 0) && (
                <div className="text-sm text-slate-500 py-3">
                  Chưa có lịch sử đặt chỗ
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default Accounts;
