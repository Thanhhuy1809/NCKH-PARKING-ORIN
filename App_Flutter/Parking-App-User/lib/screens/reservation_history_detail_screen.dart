import 'package:flutter/material.dart';

import '../constants/app_colors.dart';
import '../models/backend/parking_reservation_dto.dart';
import '../models/backend/parking_session_dto.dart';
import '../services/backend_parking_service.dart';
import '../services/receipt_service.dart';
import 'booking_screen.dart';

class ReservationHistoryDetailScreen extends StatefulWidget {
  final ParkingReservationDto? reservation;
  final ParkingSessionDto? session;

  const ReservationHistoryDetailScreen({
    super.key,
    this.reservation,
    this.session,
  }) : assert(
         reservation != null || session != null,
         'reservation or session is required',
       );

  @override
  State<ReservationHistoryDetailScreen> createState() =>
      _ReservationHistoryDetailScreenState();
}

class _ReservationHistoryDetailScreenState
    extends State<ReservationHistoryDetailScreen> {
  final BackendParkingService _parkingService = BackendParkingService();
  final ReceiptService _receiptService = ReceiptService();

  bool _isCheckingSlot = false;
  bool _isDownloadingReceipt = false;
  SlotOverviewDto? _slotOverview;
  String? _slotError;

  ParkingReservationDto? get _reservation => widget.reservation;
  ParkingSessionDto? get _session => widget.session;

  bool get _isReservation => _reservation != null;

  String get _normalizedStatus {
    if (_reservation != null) {
      return _reservation!.status.trim().toUpperCase();
    }
    if (_session != null) {
      return _session!.status.trim().toUpperCase();
    }
    return 'UNKNOWN';
  }

  bool get _isCancelled {
    const reservationCancelled = {'CANCELLED', 'EXPIRED', 'FAILED', 'REJECTED'};
    const sessionCancelled = {'CANCELLED'};

    if (_reservation != null) {
      return reservationCancelled.contains(_normalizedStatus);
    }
    if (_session != null) return sessionCancelled.contains(_normalizedStatus);
    return false;
  }

  bool get _isSuccess {
    const reservationSuccess = {'ACTIVE', 'COMPLETED', 'PAID', 'DONE'};
    const sessionSuccess = {'PAID'};

    if (_reservation != null) {
      return reservationSuccess.contains(_normalizedStatus);
    }
    if (_session != null) return sessionSuccess.contains(_normalizedStatus);
    return false;
  }

  bool get _canRebook => _isReservation && _isCancelled;

  @override
  void initState() {
    super.initState();
    _loadSlotOverviewIfNeeded();
  }

  Future<void> _loadSlotOverviewIfNeeded() async {
    if (!_canRebook || !mounted) return;

    setState(() {
      _isCheckingSlot = true;
      _slotError = null;
    });

    try {
      final overview = await _parkingService.getAppSlotOverview();
      if (!mounted) return;

      setState(() {
        _slotOverview = overview;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _slotError = e.toString();
      });
    } finally {
      if (mounted) {
        setState(() {
          _isCheckingSlot = false;
        });
      }
    }
  }

  String _statusLabel() {
    switch (_normalizedStatus) {
      case 'ACTIVE':
        return 'Đặt chỗ thành công';
      case 'COMPLETED':
      case 'PAID':
      case 'DONE':
        return 'Hoàn tất';
      case 'CANCELLED':
        return 'Đã hủy';
      case 'EXPIRED':
        return 'Hết hạn';
      case 'WAIT_PAYMENT':
        return 'Chờ thanh toán';
      case 'IN_PARKING':
        return 'Đang giữ';
      default:
        return _normalizedStatus;
    }
  }

  Color _statusColor() {
    if (_isSuccess) return AppColors.success;
    if (_isCancelled) return AppColors.error;
    return AppColors.warning;
  }

  String _statusDescription() {
    if (_isSuccess && _reservation != null) {
      return 'Lượt đặt đã thanh toán thành công và đang có hiệu lực giữ chỗ.';
    }
    if (_isSuccess && _session != null) {
      return 'Phiên gửi xe đã hoàn tất thanh toán.';
    }
    if (_isCancelled && _reservation != null) {
      return 'Lượt đặt đã bị hủy hoặc hết hạn. Bạn có thể đặt lại nhanh nếu bãi còn chỗ.';
    }
    if (_isCancelled && _session != null) {
      return 'Phiên gửi xe đã bị hủy.';
    }
    return 'Giao dịch đang ở trạng thái trung gian.';
  }

  String _formatDateTime(DateTime? value) {
    if (value == null) return '--';
    final d = value.toLocal();
    final day = d.day.toString().padLeft(2, '0');
    final month = d.month.toString().padLeft(2, '0');
    final year = d.year.toString();
    final hour = d.hour.toString().padLeft(2, '0');
    final minute = d.minute.toString().padLeft(2, '0');
    return '$day/$month/$year • $hour:$minute';
  }

  String _formatMoney(double amount) {
    final intValue = amount.round();
    final raw = intValue.toString();
    final buffer = StringBuffer();

    for (int i = 0; i < raw.length; i++) {
      if (i > 0 && (raw.length - i) % 3 == 0) {
        buffer.write('.');
      }
      buffer.write(raw[i]);
    }

    return '${buffer.toString()}đ';
  }

  String _durationText(int hours) {
    if (_reservation?.reservationType.trim().toLowerCase() == 'monthly') {
      return '1 tháng';
    }
    if (hours == -1) return 'Cả ngày';
    if (hours <= 1) return '1 giờ';
    return '$hours giờ';
  }

  DateTime? _reservationEndTime() {
    final reservation = _reservation;
    if (reservation == null) return null;

    final arrival = reservation.arrivalTime?.toLocal();
    if (arrival == null) return null;

    if (reservation.durationHours == -1) {
      return DateTime(arrival.year, arrival.month, arrival.day, 23, 59);
    }

    if (reservation.reservationType.trim().toLowerCase() == 'monthly') {
      return arrival.add(const Duration(days: 30));
    }

    final safeDuration = reservation.durationHours <= 0
        ? 1
        : reservation.durationHours;
    return arrival.add(Duration(hours: safeDuration));
  }

  Future<void> _rebook() async {
    final reservation = _reservation;
    if (reservation == null) return;

    if (_slotOverview?.isFull == true) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Bãi đang đầy, chưa thể đặt lại'),
          backgroundColor: AppColors.error,
        ),
      );
      return;
    }

    final now = DateTime.now();
    final baseArrival = reservation.arrivalTime?.toLocal();
    final suggestedArrival = (baseArrival != null && baseArrival.isAfter(now))
        ? baseArrival
        : now.add(const Duration(minutes: 15));

    if (!mounted) return;
    await Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => BookingScreen(
          initialPlate: reservation.licensePlate,
          initialArrivalTime: suggestedArrival,
          initialDurationHours: reservation.durationHours,
          initialReservationType: reservation.reservationType,
          initialNote: reservation.note,
        ),
      ),
    );

    await _loadSlotOverviewIfNeeded();
  }

  Future<void> _downloadReceipt() async {
    if (_isDownloadingReceipt) return;
    final session = _session;
    if (session == null) return;

    setState(() => _isDownloadingReceipt = true);
    try {
      final data = ReceiptDocumentData.fromSession(session: session);
      await _receiptService.shareReceipt(data);

      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Biên lai PDF đã sẵn sàng. Bạn có thể lưu hoặc chia sẻ.'),
          backgroundColor: AppColors.success,
        ),
      );
    } catch (_) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Không thể tạo biên lai lúc này. Vui lòng thử lại.'),
          backgroundColor: AppColors.error,
        ),
      );
    } finally {
      if (mounted) {
        setState(() => _isDownloadingReceipt = false);
      }
    }
  }

  Widget _buildDetailRow(String label, String value) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 6),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SizedBox(
            width: 130,
            child: Text(
              label,
              style: const TextStyle(
                fontSize: 13,
                color: AppColors.textSecondary,
              ),
            ),
          ),
          Expanded(
            child: Text(
              value,
              style: const TextStyle(
                fontSize: 14,
                fontWeight: FontWeight.w600,
                color: AppColors.textPrimary,
              ),
            ),
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final reservation = _reservation;
    final session = _session;

    final statusColor = _statusColor();

    return Scaffold(
      backgroundColor: AppColors.background,
      appBar: AppBar(
        backgroundColor: Colors.white,
        foregroundColor: AppColors.textPrimary,
        elevation: 0,
        surfaceTintColor: Colors.transparent,
        title: const Text(
          'Chi tiết giao dịch',
          style: TextStyle(fontWeight: FontWeight.w700),
        ),
      ),
      body: SingleChildScrollView(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Container(
              width: double.infinity,
              padding: const EdgeInsets.all(14),
              decoration: BoxDecoration(
                color: statusColor.withValues(alpha: 0.1),
                borderRadius: BorderRadius.circular(12),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Icon(Icons.circle, size: 10, color: statusColor),
                      const SizedBox(width: 8),
                      Text(
                        _statusLabel(),
                        style: TextStyle(
                          color: statusColor,
                          fontSize: 14,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 6),
                  Text(
                    _statusDescription(),
                    style: const TextStyle(
                      fontSize: 12,
                      color: AppColors.textSecondary,
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(height: 14),
            Container(
              width: double.infinity,
              padding: const EdgeInsets.all(14),
              decoration: BoxDecoration(
                color: Colors.white,
                borderRadius: BorderRadius.circular(14),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Text(
                    'Thông tin chính',
                    style: TextStyle(fontSize: 15, fontWeight: FontWeight.w700),
                  ),
                  const SizedBox(height: 8),
                  if (reservation != null) ...[
                    _buildDetailRow('Mã đặt chỗ', reservation.bookingCode),
                    _buildDetailRow('Biển số xe', reservation.licensePlate),
                    _buildDetailRow(
                      'Thời gian đến',
                      _formatDateTime(reservation.arrivalTime),
                    ),
                    _buildDetailRow(
                      'Giữ chỗ',
                      _durationText(reservation.durationHours),
                    ),
                    _buildDetailRow(
                      'Kết thúc',
                      _formatDateTime(_reservationEndTime()),
                    ),
                    _buildDetailRow(
                      'Vị trí',
                      (reservation.spotNumber == null ||
                              reservation.spotNumber!.isEmpty)
                          ? '--'
                          : (reservation.zone == null ||
                                reservation.zone!.isEmpty)
                          ? 'Ô ${reservation.spotNumber}'
                          : 'Ô ${reservation.spotNumber} - Khu ${reservation.zone}',
                    ),
                    _buildDetailRow(
                      'Địa điểm',
                      (reservation.location == null ||
                              reservation.location!.trim().isEmpty)
                          ? '--'
                          : reservation.location!.trim(),
                    ),
                    _buildDetailRow(
                      'Ghi chú',
                      (reservation.note == null ||
                              reservation.note!.trim().isEmpty)
                          ? '--'
                          : reservation.note!.trim(),
                    ),
                    _buildDetailRow(
                      'Tạo lúc',
                      _formatDateTime(reservation.createdAt),
                    ),
                    _buildDetailRow(
                      _isCancelled ? 'Hủy lúc' : 'Cập nhật lúc',
                      _formatDateTime(reservation.updatedAt),
                    ),
                    _buildDetailRow(
                      'Phí đặt chỗ',
                      _formatMoney(reservation.estimatedFee.toDouble()),
                    ),
                  ],
                  if (session != null) ...[
                    _buildDetailRow('Mã phiên', '#${session.id}'),
                    _buildDetailRow('Biển số xe', session.licensePlate),
                    _buildDetailRow('Loại xe', session.vehicleType),
                    _buildDetailRow('Vào bãi', _formatDateTime(session.timeIn)),
                    _buildDetailRow('Ra bãi', _formatDateTime(session.timeOut)),
                    _buildDetailRow('Trạng thái', _statusLabel()),
                    _buildDetailRow('Tổng tiền', _formatMoney(session.amount)),
                  ],
                ],
              ),
            ),
            if (_session != null && _isSuccess) ...[
              const SizedBox(height: 12),
              SizedBox(
                width: double.infinity,
                height: 46,
                child: OutlinedButton.icon(
                  onPressed: _isDownloadingReceipt ? null : _downloadReceipt,
                  icon: _isDownloadingReceipt
                      ? const SizedBox(
                          width: 16,
                          height: 16,
                          child: CircularProgressIndicator(strokeWidth: 2),
                        )
                      : const Icon(Icons.download_outlined),
                  label: Text(
                    _isDownloadingReceipt ? 'Đang tạo biên lai...' : 'Tải lại biên lai',
                  ),
                  style: OutlinedButton.styleFrom(
                    foregroundColor: AppColors.primary,
                    side: const BorderSide(color: AppColors.primary),
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(12),
                    ),
                  ),
                ),
              ),
            ],
            if (_canRebook) ...[
              const SizedBox(height: 14),
              if (_slotError != null)
                Container(
                  width: double.infinity,
                  padding: const EdgeInsets.all(10),
                  decoration: BoxDecoration(
                    color: AppColors.warning.withValues(alpha: 0.1),
                    borderRadius: BorderRadius.circular(10),
                  ),
                  child: Text(
                    _slotError!,
                    style: const TextStyle(
                      color: AppColors.warning,
                      fontSize: 12,
                      fontWeight: FontWeight.w500,
                    ),
                  ),
                ),
              const SizedBox(height: 10),
              SizedBox(
                width: double.infinity,
                height: 46,
                child: ElevatedButton.icon(
                  onPressed: (_isCheckingSlot || _slotOverview?.isFull == true)
                      ? null
                      : _rebook,
                  icon: _isCheckingSlot
                      ? const SizedBox(
                          width: 16,
                          height: 16,
                          child: CircularProgressIndicator(strokeWidth: 2),
                        )
                      : const Icon(Icons.replay),
                  label: Text(
                    _isCheckingSlot
                        ? 'Đang kiểm tra chỗ trống...'
                        : (_slotOverview?.isFull == true)
                        ? 'Bãi đang đầy'
                        : 'Đặt lại',
                  ),
                  style: ElevatedButton.styleFrom(
                    backgroundColor: AppColors.primary,
                    foregroundColor: Colors.white,
                    disabledBackgroundColor: AppColors.greyLight,
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(12),
                    ),
                  ),
                ),
              ),
            ],
          ],
        ),
      ),
    );
  }
}
