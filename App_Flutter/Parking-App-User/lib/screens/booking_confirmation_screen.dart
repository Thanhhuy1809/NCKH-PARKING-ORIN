import 'dart:async';

import 'package:flutter/material.dart';
import '../constants/app_colors.dart';
import '../models/backend/parking_reservation_dto.dart';
import '../models/backend/reservation_payment_dto.dart';
import '../services/backend_parking_service.dart';
import '../services/backend_user_service.dart';
import 'main_navigation.dart';

enum _BookingView { confirm, payment, success }

class BookingConfirmationScreen extends StatefulWidget {
  final String plateNumber;
  final DateTime date;
  final TimeOfDay time;
  final int fee;
  final int durationHours;
  final String reservationType;
  final String vehicleType;
  final String? note;

  const BookingConfirmationScreen({
    super.key,
    required this.plateNumber,
    required this.date,
    required this.time,
    required this.fee,
    required this.durationHours,
    required this.reservationType,
    required this.vehicleType,
    this.note,
  });

  @override
  State<BookingConfirmationScreen> createState() =>
      _BookingConfirmationScreenState();
}

class _BookingConfirmationScreenState extends State<BookingConfirmationScreen> {
  _BookingView _view = _BookingView.confirm;

  final BackendParkingService _parkingService = BackendParkingService();
  final BackendUserService _userService = BackendUserService.instance;
  bool _isSubmitting = false;
  String? _submitError;
  ParkingReservationDto? _createdReservation;

  ReservationPaymentDto? _payment;
  String _paymentStatus = 'pending';
  String? _paymentError;
  bool _isFetchingPaymentStatus = false;
  bool _isManualCheckingPayment = false;
  bool _isRegeneratingQr = false;
  Timer? _pollTimer;
  Timer? _countdownTimer;
  int _remainingSeconds = 0;

  // Payment method: 'qr' or 'wallet'
  String _selectedPaymentMethod = 'qr';
  double _walletBalance = 0;
  bool _isLoadingWallet = true;

  @override
  void initState() {
    super.initState();
    _loadWalletBalance();
  }

  Future<void> _loadWalletBalance() async {
    try {
      final wallet = await _userService.getWallet();
      if (mounted) {
        setState(() {
          _walletBalance = _safeDouble(wallet['balance']);
          _isLoadingWallet = false;
          // Auto-select wallet if sufficient balance
          if (_walletBalance >= widget.fee) {
            _selectedPaymentMethod = 'wallet';
          }
        });
      }
    } catch (_) {
      if (mounted) {
        setState(() => _isLoadingWallet = false);
      }
    }
  }

  String _normalizePaymentStatus(String status) {
    return status.trim().toLowerCase();
  }

  bool _isPaidStatus(String status) {
    final normalized = _normalizePaymentStatus(status);
    return normalized == 'paid' ||
        normalized == 'success' ||
        normalized == 'completed' ||
        normalized == 'done';
  }

  bool _isFailedStatus(String status) {
    final normalized = _normalizePaymentStatus(status);
    return normalized == 'failed' ||
        normalized == 'error' ||
        normalized == 'cancelled';
  }

  bool _isExpiredStatus(String status) {
    final normalized = _normalizePaymentStatus(status);
    return normalized == 'expired';
  }

  @override
  void dispose() {
    _stopPaymentTimers();
    super.dispose();
  }

  void _stopPaymentTimers() {
    _pollTimer?.cancel();
    _pollTimer = null;
    _countdownTimer?.cancel();
    _countdownTimer = null;
  }

  void _syncRemainingTime() {
    final expiredAt = _payment?.expiredAt;
    if (expiredAt == null) {
      if (_remainingSeconds != 0) {
        setState(() => _remainingSeconds = 0);
      }
      return;
    }

    final diff = expiredAt.difference(DateTime.now()).inSeconds;
    final next = diff > 0 ? diff : 0;
    if (next != _remainingSeconds) {
      setState(() => _remainingSeconds = next);
    }
  }

  void _startPaymentFlow() {
    _stopPaymentTimers();
    _syncRemainingTime();

    _countdownTimer = Timer.periodic(const Duration(seconds: 1), (_) {
      if (!mounted) return;
      _syncRemainingTime();
    });

    _pollTimer = Timer.periodic(const Duration(seconds: 3), (_) {
      if (!mounted) return;
      _checkPaymentStatus(background: true);
    });

    _checkPaymentStatus(background: true);
  }

  String get _formattedTimeLeft {
    final minutes = _remainingSeconds ~/ 60;
    final seconds = _remainingSeconds % 60;
    return '${minutes.toString().padLeft(2, '0')}:${seconds.toString().padLeft(2, '0')}';
  }

  Future<void> _confirm() async {
    if (_isSubmitting) return;

    setState(() {
      _isSubmitting = true;
      _submitError = null;
    });

    try {
      final arrival = DateTime(
        widget.date.year,
        widget.date.month,
        widget.date.day,
        widget.time.hour,
        widget.time.minute,
      );

      final result = await _parkingService.createReservation(
        licensePlate: widget.plateNumber,
        arrivalTime: arrival,
        durationHours: widget.durationHours,
        estimatedFee: widget.fee,
        reservationType: widget.reservationType,
        vehicleType: widget.vehicleType,
        note: widget.note,
        paymentMethod: _selectedPaymentMethod,
      );

      final reservation = result.reservation;
      final payment = result.payment;

      if (!mounted) return;

      final needsPayment =
          payment != null &&
          !_isPaidStatus(payment.status) &&
          (payment.amount > 0 || widget.fee > 0);

      if (needsPayment) {
        setState(() {
          _createdReservation = reservation;
          _payment = payment;
          _paymentStatus = _normalizePaymentStatus(payment.status);
          _paymentError = null;
          _view = _BookingView.payment;
        });

        _startPaymentFlow();
      } else {
        setState(() {
          _createdReservation = reservation;
          _view = _BookingView.success;
        });
      }
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _submitError = e.toString();
      });
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(e.toString()), backgroundColor: AppColors.error),
      );
    } finally {
      if (mounted) {
        setState(() {
          _isSubmitting = false;
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    switch (_view) {
      case _BookingView.success:
        return _buildSuccessView();
      case _BookingView.payment:
        return _buildPaymentView();
      case _BookingView.confirm:
        return _buildConfirmView();
    }
  }

  Future<void> _checkPaymentStatus({
    required bool background,
    bool showSnackOnError = false,
  }) async {
    final paymentCode = _payment?.paymentCode;
    if (paymentCode == null || paymentCode.isEmpty) return;
    if (_isFetchingPaymentStatus) return;

    setState(() {
      _isFetchingPaymentStatus = true;
      if (!background) {
        _isManualCheckingPayment = true;
        _paymentError = null;
      }
    });

    try {
      final result = await _parkingService.checkReservationPaymentStatus(
        paymentCode: paymentCode,
      );

      if (!mounted) return;

      var status = result.status.isEmpty
          ? _paymentStatus
          : _normalizePaymentStatus(result.status);
      var paymentFromBackend = result.payment;

      // If status is still pending, trigger a server-side verify to check SePay
      // in case webhook delivery is delayed.
      if (!_isPaidStatus(status) &&
          !_isFailedStatus(status) &&
          !_isExpiredStatus(status)) {
        try {
          final verify = await _parkingService.verifyReservationPaymentStatus(
            paymentCode: paymentCode,
          );

          final verifiedStatus = verify.status.isEmpty
              ? status
              : _normalizePaymentStatus(verify.status);
          status = verifiedStatus;
          paymentFromBackend = verify.payment ?? paymentFromBackend;
        } catch (_) {
          // Keep polling status endpoint; verify endpoint may be disabled in some envs.
        }
      }

      if (_isPaidStatus(status)) {
        _stopPaymentTimers();
        setState(() {
          _paymentStatus = 'paid';
          _payment = paymentFromBackend ?? _payment;
          _view = _BookingView.success;
        });
        return;
      }

      setState(() {
        _paymentStatus = status;
        _payment = paymentFromBackend ?? _payment;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _paymentError = e.toString();
      });
      if (showSnackOnError) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(e.toString()),
            backgroundColor: AppColors.error,
          ),
        );
      }
    } finally {
      if (mounted) {
        setState(() {
          _isFetchingPaymentStatus = false;
          _isManualCheckingPayment = false;
        });
      }
    }
  }

  Future<void> _regenerateQr() async {
    final reservationId = _createdReservation?.id;
    if (reservationId == null || reservationId <= 0) return;
    if (_isRegeneratingQr) return;

    setState(() {
      _isRegeneratingQr = true;
      _paymentError = null;
    });

    try {
      final payment = await _parkingService.createReservationPayment(
        reservationId: reservationId,
      );

      if (!mounted) return;

      setState(() {
        _payment = payment;
        _paymentStatus = _normalizePaymentStatus(payment.status);
        _remainingSeconds = 0;
      });

      _startPaymentFlow();
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _paymentError = e.toString();
      });
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(e.toString()), backgroundColor: AppColors.error),
      );
    } finally {
      if (mounted) {
        setState(() {
          _isRegeneratingQr = false;
        });
      }
    }
  }

  Widget _buildPaymentView() {
    final payment = _payment;
    final reservation = _createdReservation;
    final isFailed = _isFailedStatus(_paymentStatus);
    final isExpired = _isExpiredStatus(_paymentStatus) || isFailed;

    return Scaffold(
      backgroundColor: AppColors.background,
      appBar: AppBar(
        backgroundColor: Colors.white,
        elevation: 0.5,
        leading: IconButton(
          icon: const Icon(Icons.arrow_back, color: AppColors.textPrimary),
          onPressed: () => Navigator.pop(context),
        ),
        title: const Text(
          'Thanh toán đặt chỗ',
          style: TextStyle(
            color: AppColors.textPrimary,
            fontSize: 18,
            fontWeight: FontWeight.w600,
          ),
        ),
        centerTitle: false,
      ),
      body: SingleChildScrollView(
        padding: const EdgeInsets.all(20),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            if (_paymentError != null)
              Container(
                width: double.infinity,
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(
                  color: AppColors.errorLight,
                  borderRadius: BorderRadius.circular(12),
                ),
                child: Text(
                  _paymentError!,
                  style: const TextStyle(
                    color: AppColors.error,
                    fontSize: 12,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ),
            if (_paymentError != null) const SizedBox(height: 14),

            Center(
              child: Column(
                children: [
                  const Text(
                    'Số tiền cần thanh toán',
                    style: TextStyle(
                      fontSize: 14,
                      color: AppColors.textSecondary,
                    ),
                  ),
                  const SizedBox(height: 4),
                  Text(
                    '${_formatCurrency(payment?.amount ?? widget.fee)}đ',
                    style: const TextStyle(
                      fontSize: 32,
                      fontWeight: FontWeight.bold,
                      color: AppColors.textPrimary,
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(height: 16),

            Container(
              width: double.infinity,
              padding: const EdgeInsets.all(16),
              decoration: BoxDecoration(
                color: Colors.white,
                borderRadius: BorderRadius.circular(20),
                border: Border.all(
                  color: AppColors.primary.withValues(alpha: 0.2),
                  width: 2,
                ),
                boxShadow: [
                  BoxShadow(
                    color: AppColors.primary.withValues(alpha: 0.08),
                    blurRadius: 20,
                    offset: const Offset(0, 4),
                  ),
                ],
              ),
              child: Column(
                children: [
                  if (payment?.qrCodeUrl != null &&
                      (payment!.qrCodeUrl ?? '').isNotEmpty)
                    ClipRRect(
                      borderRadius: BorderRadius.circular(12),
                      child: Image.network(
                        payment.qrCodeUrl!,
                        width: 260,
                        height: 260,
                        fit: BoxFit.contain,
                        errorBuilder: (_, __, ___) => Container(
                          width: 260,
                          height: 260,
                          color: AppColors.greyBackground,
                          alignment: Alignment.center,
                          child: const Text(
                            'Không tải được QR',
                            style: TextStyle(color: AppColors.textSecondary),
                          ),
                        ),
                        loadingBuilder: (context, child, loadingProgress) {
                          if (loadingProgress == null) return child;
                          return SizedBox(
                            width: 260,
                            height: 260,
                            child: Center(
                              child: CircularProgressIndicator(
                                valueColor: AlwaysStoppedAnimation<Color>(
                                  AppColors.primary,
                                ),
                              ),
                            ),
                          );
                        },
                      ),
                    )
                  else
                    Container(
                      width: 260,
                      height: 260,
                      decoration: BoxDecoration(
                        color: AppColors.greyBackground,
                        borderRadius: BorderRadius.circular(12),
                      ),
                      alignment: Alignment.center,
                      child: const Icon(
                        Icons.qr_code_2,
                        size: 80,
                        color: AppColors.textSecondary,
                      ),
                    ),
                  const SizedBox(height: 14),
                  Container(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 18,
                      vertical: 10,
                    ),
                    decoration: BoxDecoration(
                      color: AppColors.primary.withValues(alpha: 0.08),
                      borderRadius: BorderRadius.circular(24),
                    ),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Icon(
                          Icons.timer_outlined,
                          size: 18,
                          color: AppColors.primary,
                        ),
                        const SizedBox(width: 6),
                        Text(
                          _formattedTimeLeft,
                          style: const TextStyle(
                            fontSize: 18,
                            fontWeight: FontWeight.bold,
                            color: AppColors.primary,
                          ),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 10),
                  Text(
                    isExpired
                        ? (isFailed
                              ? 'Thanh toán thất bại (có thể tạo lại)'
                              : 'Mã QR đã hết hạn (có thể tạo lại)')
                        : 'Đang chờ thanh toán... (tự động kiểm tra)',
                    style: TextStyle(
                      fontSize: 13,
                      color: isExpired
                          ? AppColors.warning
                          : AppColors.textSecondary,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                ],
              ),
            ),

            const SizedBox(height: 16),

            Container(
              width: double.infinity,
              padding: const EdgeInsets.all(14),
              decoration: BoxDecoration(
                color: Colors.white,
                borderRadius: BorderRadius.circular(14),
                border: Border.all(color: AppColors.greyLight),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Text(
                    'Thông tin thanh toán',
                    style: TextStyle(
                      fontSize: 14,
                      fontWeight: FontWeight.w700,
                      color: AppColors.textPrimary,
                    ),
                  ),
                  const SizedBox(height: 10),
                  _buildInfoRow('Mã thanh toán', payment?.paymentCode ?? '--'),
                  const SizedBox(height: 8),
                  _buildInfoRow(
                    'Trạng thái backend',
                    _paymentStatus.isEmpty ? '--' : _paymentStatus,
                  ),
                  const SizedBox(height: 8),
                  _buildInfoRow('Biển số', reservation?.licensePlate ?? '--'),
                  if ((payment?.bankCode ?? '').isNotEmpty)
                    Padding(
                      padding: const EdgeInsets.only(top: 8),
                      child: _buildInfoRow(
                        'Ngân hàng',
                        payment?.bankCode ?? '--',
                      ),
                    ),
                  if ((payment?.accountNumber ?? '').isNotEmpty)
                    Padding(
                      padding: const EdgeInsets.only(top: 8),
                      child: _buildInfoRow(
                        'STK',
                        payment?.accountNumber ?? '--',
                      ),
                    ),
                  if ((payment?.accountName ?? '').isNotEmpty)
                    Padding(
                      padding: const EdgeInsets.only(top: 8),
                      child: _buildInfoRow(
                        'Chủ TK',
                        payment?.accountName ?? '--',
                      ),
                    ),
                ],
              ),
            ),

            const SizedBox(height: 16),

            Row(
              children: [
                Expanded(
                  child: OutlinedButton(
                    onPressed: _isManualCheckingPayment
                        ? null
                        : () => _checkPaymentStatus(
                            background: false,
                            showSnackOnError: true,
                          ),
                    style: OutlinedButton.styleFrom(
                      foregroundColor: AppColors.primary,
                      side: const BorderSide(color: AppColors.primary),
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(26),
                      ),
                      padding: const EdgeInsets.symmetric(vertical: 14),
                    ),
                    child: _isManualCheckingPayment
                        ? const SizedBox(
                            width: 18,
                            height: 18,
                            child: CircularProgressIndicator(strokeWidth: 2),
                          )
                        : const Text(
                            'KIỂM TRA LẠI',
                            style: TextStyle(
                              fontSize: 14,
                              fontWeight: FontWeight.w700,
                            ),
                          ),
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: ElevatedButton(
                    onPressed: (!isExpired || _isRegeneratingQr)
                        ? null
                        : _regenerateQr,
                    style: ElevatedButton.styleFrom(
                      backgroundColor: AppColors.primary,
                      foregroundColor: Colors.white,
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(26),
                      ),
                      padding: const EdgeInsets.symmetric(vertical: 14),
                      elevation: 0,
                    ),
                    child: _isRegeneratingQr
                        ? const SizedBox(
                            width: 18,
                            height: 18,
                            child: CircularProgressIndicator(
                              strokeWidth: 2,
                              valueColor: AlwaysStoppedAnimation<Color>(
                                Colors.white,
                              ),
                            ),
                          )
                        : const Text(
                            'TẠO LẠI QR',
                            style: TextStyle(
                              fontSize: 14,
                              fontWeight: FontWeight.w700,
                            ),
                          ),
                  ),
                ),
              ],
            ),

            const SizedBox(height: 12),
            const Text(
              'Sau khi thanh toán thành công, xe đặt chỗ sẽ tự động hiển thị trên web admin.',
              style: TextStyle(fontSize: 12, color: AppColors.textSecondary),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildConfirmView() {
    return Scaffold(
      backgroundColor: AppColors.background,
      appBar: AppBar(
        backgroundColor: AppColors.white,
        leading: IconButton(
          icon: const Icon(Icons.arrow_back),
          onPressed: () => Navigator.pop(context),
        ),
        title: const Text(
          'Xác nhận đặt chỗ',
          style: TextStyle(fontSize: 18, fontWeight: FontWeight.w600),
        ),
        centerTitle: true,
      ),
      body: SingleChildScrollView(
        padding: const EdgeInsets.all(20),
        child: Column(
          children: [
            // Step indicator
            Row(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                _buildStep(1, 'Thông tin', true),
                Container(width: 40, height: 2, color: AppColors.primary),
                _buildStep(2, 'Xác nhận', true),
                Container(width: 40, height: 2, color: AppColors.greyLight),
                _buildStep(3, 'Hoàn tất', false),
              ],
            ),
            const SizedBox(height: 24),
            if (_submitError != null)
              Container(
                width: double.infinity,
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(
                  color: AppColors.errorLight,
                  borderRadius: BorderRadius.circular(12),
                ),
                child: Text(
                  _submitError!,
                  style: const TextStyle(
                    color: AppColors.error,
                    fontSize: 12,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ),
            if (_submitError != null) const SizedBox(height: 14),
            // Info card
            Container(
              padding: const EdgeInsets.all(16),
              decoration: BoxDecoration(
                color: Colors.white,
                borderRadius: BorderRadius.circular(14),
                boxShadow: [
                  BoxShadow(
                    color: Colors.black.withValues(alpha: 0.05),
                    blurRadius: 8,
                    offset: const Offset(0, 2),
                  ),
                ],
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      const Text(
                        'BIỂN SỐ XE',
                        style: TextStyle(
                          fontSize: 11,
                          color: AppColors.textSecondary,
                          letterSpacing: 0.5,
                        ),
                      ),
                      const Spacer(),
                      Icon(
                        Icons.directions_car,
                        size: 20,
                        color: AppColors.primary,
                      ),
                    ],
                  ),
                  const SizedBox(height: 4),
                  Text(
                    widget.plateNumber,
                    style: const TextStyle(
                      fontSize: 22,
                      fontWeight: FontWeight.bold,
                    ),
                  ),
                  const SizedBox(height: 12),
                  Row(
                    children: [
                      Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          const Text(
                            'Ngày đặt',
                            style: TextStyle(
                              fontSize: 12,
                              color: AppColors.textSecondary,
                            ),
                          ),
                          Text(
                            '${widget.date.day.toString().padLeft(2, '0')}/${widget.date.month.toString().padLeft(2, '0')}/${widget.date.year}',
                            style: const TextStyle(
                              fontSize: 15,
                              fontWeight: FontWeight.w600,
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(width: 40),
                      Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          const Text(
                            'Giờ đến',
                            style: TextStyle(
                              fontSize: 12,
                              color: AppColors.textSecondary,
                            ),
                          ),
                          Text(
                            '${widget.time.hourOfPeriod.toString().padLeft(2, '0')}:${widget.time.minute.toString().padLeft(2, '0')} ${widget.time.period == DayPeriod.am ? 'AM' : 'PM'}',
                            style: const TextStyle(
                              fontSize: 15,
                              fontWeight: FontWeight.w600,
                            ),
                          ),
                        ],
                      ),
                      const Spacer(),
                      Column(
                        crossAxisAlignment: CrossAxisAlignment.end,
                        children: [
                          const Text(
                            'Phí đặt chỗ',
                            style: TextStyle(
                              fontSize: 12,
                              color: AppColors.textSecondary,
                            ),
                          ),
                          Text(
                            '~${_formatCurrency(widget.fee)}đ',
                            style: const TextStyle(
                              fontSize: 18,
                              fontWeight: FontWeight.bold,
                              color: AppColors.primary,
                            ),
                          ),
                        ],
                      ),
                    ],
                  ),
                  const SizedBox(height: 12),
                  Row(
                    children: [
                      Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          const Text(
                            'Gói',
                            style: TextStyle(
                              fontSize: 12,
                              color: AppColors.textSecondary,
                            ),
                          ),
                          Text(
                            _planLabel(),
                            style: const TextStyle(
                              fontSize: 14,
                              fontWeight: FontWeight.w600,
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(width: 28),
                      Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          const Text(
                            'Loại xe',
                            style: TextStyle(
                              fontSize: 12,
                              color: AppColors.textSecondary,
                            ),
                          ),
                          Text(
                            _vehicleTypeLabel(),
                            style: const TextStyle(
                              fontSize: 14,
                              fontWeight: FontWeight.w600,
                            ),
                          ),
                        ],
                      ),
                      const Spacer(),
                      Column(
                        crossAxisAlignment: CrossAxisAlignment.end,
                        children: [
                          const Text(
                            'Thời lượng',
                            style: TextStyle(
                              fontSize: 12,
                              color: AppColors.textSecondary,
                            ),
                          ),
                          Text(
                            _durationLabel(),
                            style: const TextStyle(
                              fontSize: 14,
                              fontWeight: FontWeight.w600,
                            ),
                          ),
                        ],
                      ),
                    ],
                  ),
                ],
              ),
            ),
            const SizedBox(height: 16),
            // Policy
            Container(
              padding: const EdgeInsets.all(14),
              decoration: BoxDecoration(
                color: AppColors.primary.withValues(alpha: 0.05),
                borderRadius: BorderRadius.circular(12),
              ),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Icon(Icons.info_outline, color: AppColors.primary, size: 20),
                  const SizedBox(width: 10),
                  Expanded(
                    child: RichText(
                      text: TextSpan(
                        style: const TextStyle(
                          fontSize: 13,
                          color: AppColors.textPrimary,
                          height: 1.4,
                        ),
                        children: [
                          const TextSpan(
                            text: 'Chính sách đặt chỗ\n',
                            style: TextStyle(fontWeight: FontWeight.w600),
                          ),
                          const TextSpan(
                            text: 'Vui lòng đến đúng giờ đã hẹn. Sau ',
                          ),
                          const TextSpan(
                            text: '15 phút',
                            style: TextStyle(
                              fontWeight: FontWeight.bold,
                              color: AppColors.primary,
                            ),
                          ),
                          const TextSpan(
                            text:
                                ' trễ hẹn, lượt đặt chỗ của bạn sẽ tự động bị hủy và không hoàn lại phí.',
                          ),
                        ],
                      ),
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(height: 20),
            // Payment method selection
            const Align(
              alignment: Alignment.centerLeft,
              child: Text(
                'Phương thức thanh toán',
                style: TextStyle(
                  fontSize: 14,
                  fontWeight: FontWeight.w600,
                  color: AppColors.textPrimary,
                ),
              ),
            ),
            const SizedBox(height: 8),

            // Wallet option
            GestureDetector(
              onTap: _walletBalance >= widget.fee
                  ? () => setState(() => _selectedPaymentMethod = 'wallet')
                  : null,
              child: Container(
                padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
                decoration: BoxDecoration(
                  color: Colors.white,
                  borderRadius: BorderRadius.circular(12),
                  border: Border.all(
                    color: _selectedPaymentMethod == 'wallet'
                        ? AppColors.primary
                        : AppColors.greyLight,
                    width: _selectedPaymentMethod == 'wallet' ? 2 : 1,
                  ),
                ),
                child: Row(
                  children: [
                    Icon(
                      _selectedPaymentMethod == 'wallet'
                          ? Icons.radio_button_checked
                          : Icons.radio_button_off,
                      size: 22,
                      color: _selectedPaymentMethod == 'wallet'
                          ? AppColors.primary
                          : (_walletBalance >= widget.fee
                              ? AppColors.textSecondary
                              : AppColors.greyLight),
                    ),
                    const SizedBox(width: 12),
                    const Icon(
                      Icons.account_balance_wallet,
                      size: 22,
                      color: AppColors.primary,
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          const Text(
                            'Ví của tôi',
                            style: TextStyle(
                              fontSize: 15,
                              fontWeight: FontWeight.w600,
                            ),
                          ),
                          Text(
                            _isLoadingWallet
                                ? 'Đang tải...'
                                : 'Số dư: ${_formatCurrency(_walletBalance.round())}đ',
                            style: TextStyle(
                              fontSize: 12,
                              color: _walletBalance >= widget.fee
                                  ? AppColors.success
                                  : AppColors.error,
                            ),
                          ),
                        ],
                      ),
                    ),
                    if (_walletBalance < widget.fee)
                      Container(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 8,
                          vertical: 3,
                        ),
                        decoration: BoxDecoration(
                          color: AppColors.errorLight,
                          borderRadius: BorderRadius.circular(8),
                        ),
                        child: const Text(
                          'Không đủ',
                          style: TextStyle(
                            fontSize: 11,
                            fontWeight: FontWeight.w600,
                            color: AppColors.error,
                          ),
                        ),
                      ),
                  ],
                ),
              ),
            ),
            const SizedBox(height: 8),

            // QR option
            GestureDetector(
              onTap: () => setState(() => _selectedPaymentMethod = 'qr'),
              child: Container(
                padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
                decoration: BoxDecoration(
                  color: Colors.white,
                  borderRadius: BorderRadius.circular(12),
                  border: Border.all(
                    color: _selectedPaymentMethod == 'qr'
                        ? AppColors.primary
                        : AppColors.greyLight,
                    width: _selectedPaymentMethod == 'qr' ? 2 : 1,
                  ),
                ),
                child: Row(
                  children: [
                    Icon(
                      _selectedPaymentMethod == 'qr'
                          ? Icons.radio_button_checked
                          : Icons.radio_button_off,
                      size: 22,
                      color: _selectedPaymentMethod == 'qr'
                          ? AppColors.primary
                          : AppColors.textSecondary,
                    ),
                    const SizedBox(width: 12),
                    Icon(Icons.qr_code_2, size: 22, color: AppColors.primary),
                    const SizedBox(width: 10),
                    const Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            'SePay QR (chuyển khoản nhanh)',
                            style: TextStyle(
                              fontSize: 15,
                              fontWeight: FontWeight.w600,
                            ),
                          ),
                          Text(
                            'Quét mã QR để chuyển khoản',
                            style: TextStyle(
                              fontSize: 12,
                              color: AppColors.textSecondary,
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
            ),
            const SizedBox(height: 28),
            SizedBox(
              width: double.infinity,
              height: 52,
              child: ElevatedButton(
                onPressed: _isSubmitting ? null : _confirm,
                style: ElevatedButton.styleFrom(
                  backgroundColor: AppColors.primary,
                  foregroundColor: Colors.white,
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(26),
                  ),
                ),
                child: Row(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    if (_isSubmitting)
                      const SizedBox(
                        width: 18,
                        height: 18,
                        child: CircularProgressIndicator(
                          strokeWidth: 2,
                          valueColor: AlwaysStoppedAnimation<Color>(
                            Colors.white,
                          ),
                        ),
                      )
                    else
                      const Text(
                        'Xác nhận & Thanh toán',
                        style: TextStyle(
                          fontSize: 16,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    const SizedBox(width: 8),
                    const Icon(Icons.arrow_forward, size: 20),
                  ],
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildSuccessView() {
    return Scaffold(
      backgroundColor: AppColors.background,
      body: SafeArea(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(20),
          child: Column(
            children: [
              const SizedBox(height: 40),
              // Success icon
              Container(
                width: 80,
                height: 80,
                decoration: const BoxDecoration(
                  color: AppColors.success,
                  shape: BoxShape.circle,
                ),
                child: const Icon(Icons.check, color: Colors.white, size: 40),
              ),
              const SizedBox(height: 20),
              const Text(
                'Đặt chỗ thành công!',
                style: TextStyle(fontSize: 24, fontWeight: FontWeight.bold),
              ),
              const SizedBox(height: 8),
              const Text(
                'Chỗ của bạn đã được giữ thành công',
                style: TextStyle(fontSize: 14, color: AppColors.textSecondary),
              ),
              const SizedBox(height: 28),
              // Booking code card
              Container(
                padding: const EdgeInsets.all(20),
                decoration: BoxDecoration(
                  color: Colors.white,
                  borderRadius: BorderRadius.circular(16),
                  border: Border.all(
                    color: AppColors.success.withValues(alpha: 0.3),
                  ),
                ),
                child: Column(
                  children: [
                    const Text(
                      'MÃ ĐẶT CHỖ',
                      style: TextStyle(
                        fontSize: 12,
                        color: AppColors.textSecondary,
                        letterSpacing: 1,
                      ),
                    ),
                    const SizedBox(height: 8),
                    Text(
                      _createdReservation?.bookingCode ?? '--',
                      style: const TextStyle(
                        fontSize: 20,
                        fontWeight: FontWeight.bold,
                        color: AppColors.success,
                        letterSpacing: 1,
                      ),
                    ),
                    const SizedBox(height: 12),
                    Container(
                      width: 80,
                      height: 80,
                      decoration: BoxDecoration(
                        color: AppColors.greyBackground,
                        borderRadius: BorderRadius.circular(8),
                      ),
                      child: const Icon(
                        Icons.qr_code,
                        size: 50,
                        color: AppColors.textPrimary,
                      ),
                    ),
                    const SizedBox(height: 16),
                    const Divider(),
                    const SizedBox(height: 12),
                    if (_createdReservation?.spotNumber != null)
                      Column(
                        children: [
                          _buildInfoRow(
                            'Chỗ đặt',
                            _createdReservation?.zone != null
                                ? 'Ô ${_createdReservation?.spotNumber} - Khu ${_createdReservation?.zone}'
                                : (_createdReservation?.spotNumber ?? '-'),
                          ),
                          const SizedBox(height: 8),
                        ],
                      ),
                    _buildInfoRow('Xe đăng ký', widget.plateNumber),
                    const SizedBox(height: 8),
                    _buildInfoRow('Loại xe', _vehicleTypeLabel()),
                    const SizedBox(height: 8),
                    _buildInfoRow('Gói đặt chỗ', _planLabel()),
                    const SizedBox(height: 8),
                    _buildInfoRow('Thời lượng', _durationLabel()),
                    const SizedBox(height: 8),
                    _buildInfoRow(
                      'Thời gian đến',
                      '${widget.time.hourOfPeriod.toString().padLeft(2, '0')}:${widget.time.minute.toString().padLeft(2, '0')} - ${widget.date.day.toString().padLeft(2, '0')}/${widget.date.month.toString().padLeft(2, '0')}/${widget.date.year}',
                    ),
                    const SizedBox(height: 8),
                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        const Text(
                          'Trạng thái',
                          style: TextStyle(
                            fontSize: 14,
                            color: AppColors.textSecondary,
                          ),
                        ),
                        Row(
                          children: [
                            Container(
                              width: 8,
                              height: 8,
                              decoration: const BoxDecoration(
                                color: AppColors.success,
                                shape: BoxShape.circle,
                              ),
                            ),
                            const SizedBox(width: 6),
                            const Text(
                              'Đã xác nhận',
                              style: TextStyle(
                                fontSize: 14,
                                fontWeight: FontWeight.w600,
                                color: AppColors.success,
                              ),
                            ),
                          ],
                        ),
                      ],
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 20),
              // Timer
              Container(
                padding: const EdgeInsets.all(16),
                decoration: BoxDecoration(
                  color: AppColors.warning.withValues(alpha: 0.1),
                  borderRadius: BorderRadius.circular(12),
                ),
                child: Column(
                  children: [
                    const Text(
                      'Vui lòng có mặt trong',
                      style: TextStyle(
                        fontSize: 13,
                        color: AppColors.textSecondary,
                      ),
                    ),
                    const SizedBox(height: 4),
                    const Text(
                      '14:59',
                      style: TextStyle(
                        fontSize: 36,
                        fontWeight: FontWeight.bold,
                        color: AppColors.warning,
                      ),
                    ),
                    const SizedBox(height: 4),
                    const Text(
                      'Nếu quá thời gian trên, đặt chỗ sẽ hết hiệu lực',
                      style: TextStyle(
                        fontSize: 12,
                        color: AppColors.textSecondary,
                        fontStyle: FontStyle.italic,
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 20),
              TextButton(
                onPressed: () {},
                child: const Text(
                  'Xem chi tiết bãi đỗ',
                  style: TextStyle(
                    color: AppColors.primary,
                    fontWeight: FontWeight.w600,
                    fontSize: 15,
                  ),
                ),
              ),
              const SizedBox(height: 8),
              SizedBox(
                width: double.infinity,
                height: 52,
                child: ElevatedButton(
                  onPressed: () {
                    Navigator.of(context).pushAndRemoveUntil(
                      MaterialPageRoute(
                        builder: (_) => const MainNavigation(initialIndex: 1),
                      ),
                      (route) => false,
                    );
                  },
                  style: ElevatedButton.styleFrom(
                    backgroundColor: AppColors.primary,
                    foregroundColor: Colors.white,
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(26),
                    ),
                  ),
                  child: const Text(
                    'Xem lượt đặt chỗ',
                    style: TextStyle(fontSize: 16, fontWeight: FontWeight.w600),
                  ),
                ),
              ),
              const SizedBox(height: 20),
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildStep(int num, String label, bool active) {
    return Column(
      children: [
        Container(
          width: 28,
          height: 28,
          decoration: BoxDecoration(
            shape: BoxShape.circle,
            color: active ? AppColors.primary : AppColors.greyLight,
          ),
          child: Center(
            child: Text(
              '$num',
              style: TextStyle(
                color: active ? Colors.white : AppColors.grey,
                fontSize: 13,
                fontWeight: FontWeight.w600,
              ),
            ),
          ),
        ),
        const SizedBox(height: 4),
        Text(
          label,
          style: TextStyle(
            fontSize: 11,
            color: active ? AppColors.primary : AppColors.grey,
          ),
        ),
      ],
    );
  }

  Widget _buildInfoRow(String label, String value) {
    return Row(
      mainAxisAlignment: MainAxisAlignment.spaceBetween,
      children: [
        Text(
          label,
          style: const TextStyle(fontSize: 14, color: AppColors.textSecondary),
        ),
        Text(
          value,
          style: const TextStyle(fontSize: 14, fontWeight: FontWeight.w600),
        ),
      ],
    );
  }

  String _planLabel() {
    return widget.reservationType.trim().toLowerCase() == 'monthly'
        ? 'Gói 1 tháng'
        : 'Theo giờ';
  }

  String _durationLabel() {
    if (widget.reservationType.trim().toLowerCase() == 'monthly') {
      return '1 tháng';
    }
    if (widget.durationHours == -1) return 'Cả ngày';
    if (widget.durationHours <= 1) return '1 giờ';
    return '${widget.durationHours} giờ';
  }

  String _vehicleTypeLabel() {
    switch (widget.vehicleType.trim().toLowerCase()) {
      case 'motorbike':
      case 'motorcycle':
        return 'Xe máy';
      case 'car':
        return 'Ô tô';
      case 'truck':
        return 'Xe tải';
      case 'bus':
        return 'Xe bus';
      default:
        return widget.vehicleType;
    }
  }

  String _formatCurrency(int amount) {
    final str = amount.toString();
    final buffer = StringBuffer();
    for (int i = 0; i < str.length; i++) {
      if (i > 0 && (str.length - i) % 3 == 0) buffer.write(',');
      buffer.write(str[i]);
    }
    return buffer.toString();
  }

  double _safeDouble(dynamic value) {
    if (value == null) return 0.0;
    if (value is num) return value.toDouble();
    return double.tryParse(value.toString()) ?? 0.0;
  }
}
