import 'dart:async';
import 'package:flutter/material.dart';
import '../constants/app_colors.dart';
import '../models/backend/parking_session_dto.dart';
import '../models/backend/reservation_payment_dto.dart';
import '../services/backend_parking_service.dart';
import 'payment_success_screen.dart';

class QrPaymentScreen extends StatefulWidget {
  final ParkingSessionDto session;

  const QrPaymentScreen({super.key, required this.session});

  @override
  State<QrPaymentScreen> createState() => _QrPaymentScreenState();
}

class _QrPaymentScreenState extends State<QrPaymentScreen> {
  final BackendParkingService _parkingService = BackendParkingService();

  ReservationPaymentDto? _payment;
  String _paymentStatus = 'pending';
  String? _error;

  bool _isLoading = false;
  bool _isChecking = false;
  bool _isRegenerating = false;

  Timer? _pollTimer;
  Timer? _countdownTimer;
  int _remainingSeconds = 0;

  @override
  void initState() {
    super.initState();
    _bootstrapPayment();
  }

  @override
  void dispose() {
    _stopTimers();
    super.dispose();
  }

  String _normalizeStatus(String value) => value.trim().toLowerCase();

  bool _isPaidStatus(String status) {
    final normalized = _normalizeStatus(status);
    return normalized == 'paid' ||
        normalized == 'success' ||
        normalized == 'completed' ||
        normalized == 'done';
  }

  bool _isExpiredStatus(String status) {
    return _normalizeStatus(status) == 'expired';
  }

  void _stopTimers() {
    _pollTimer?.cancel();
    _pollTimer = null;
    _countdownTimer?.cancel();
    _countdownTimer = null;
  }

  String get _activePaymentCode {
    final fromPayment = _payment?.paymentCode ?? '';
    if (fromPayment.trim().isNotEmpty) return fromPayment.trim();
    return (widget.session.paymentCode ?? '').trim();
  }

  int get _displayAmount {
    final paymentAmount = _payment?.amount ?? 0;
    if (paymentAmount > 0) return paymentAmount;
    final sessionAmount = widget.session.amount.round();
    return sessionAmount > 0 ? sessionAmount : 0;
  }

  String _formatCurrency(int amount) {
    final digits = amount.toString();
    final formatted = digits.replaceAllMapped(
      RegExp(r'\B(?=(\d{3})+(?!\d))'),
      (match) => ',',
    );
    return '$formattedđ';
  }

  void _syncRemainingTime() {
    final expiredAt = _payment?.expiredAt ?? widget.session.paymentExpiredAt;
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

  void _startPollingIfPossible() {
    final paymentCode = _activePaymentCode;
    if (paymentCode.isEmpty) return;

    _stopTimers();
    _syncRemainingTime();

    _countdownTimer = Timer.periodic(const Duration(seconds: 1), (_) {
      if (!mounted) return;
      _syncRemainingTime();
    });

    _pollTimer = Timer.periodic(const Duration(seconds: 3), (_) {
      if (!mounted) return;
      _checkPaymentStatus(background: true);
    });
  }

  ReservationPaymentDto _fallbackPaymentFromSession() {
    return ReservationPaymentDto(
      paymentId: 0,
      reservationId: widget.session.reservationId ?? 0,
      paymentCode: widget.session.paymentCode ?? '',
      amount: _displayAmount,
      qrCodeUrl: widget.session.qrCodeUrl,
      accountNumber: widget.session.accountNumber,
      bankCode: widget.session.bankCode,
      accountName: widget.session.accountName,
      expiredAt: widget.session.paymentExpiredAt,
      status: widget.session.paymentStatus ?? 'pending',
      paidAt: null,
      transactionId: null,
    );
  }

  Future<void> _bootstrapPayment() async {
    if (!mounted) return;

    setState(() {
      _isLoading = true;
      _error = null;
    });

    try {
      if ((widget.session.paymentCode ?? '').trim().isNotEmpty) {
        _payment = _fallbackPaymentFromSession();
        _paymentStatus = _normalizeStatus(_payment!.status);

        await _checkPaymentStatus(background: true, showLoading: false);
      } else if (widget.session.reservationId != null) {
        final payment = await _parkingService.createReservationPayment(
          reservationId: widget.session.reservationId!,
        );

        if (!mounted) return;

        setState(() {
          _payment = payment;
          _paymentStatus = _normalizeStatus(payment.status);
        });
      } else if (widget.session.id > 0) {
        final payment = await _parkingService.createSessionPayment(
          sessionId: widget.session.id,
        );

        if (!mounted) return;

        setState(() {
          _payment = payment;
          _paymentStatus = _normalizeStatus(payment.status);
        });
      } else {
        setState(() {
          _error =
              'Phiên hiện tại chưa có thông tin thanh toán từ backend. Vui lòng thử lại sau.';
        });
      }

      if (!mounted) return;

      if (_isPaidStatus(_paymentStatus)) {
        _stopTimers();
      } else {
        _startPollingIfPossible();
      }
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _error = e.toString();
      });
    } finally {
      if (mounted) {
        setState(() {
          _isLoading = false;
        });
      }
    }
  }

  Future<void> _checkPaymentStatus({
    required bool background,
    bool showLoading = true,
  }) async {
    final paymentCode = _activePaymentCode;
    if (paymentCode.isEmpty || _isChecking) return;

    if (!background && showLoading) {
      setState(() {
        _isChecking = true;
        _error = null;
      });
    } else {
      _isChecking = true;
    }

    try {
      final isReservationFlow =
          (_payment?.reservationId ?? 0) > 0 ||
          (widget.session.reservationId ?? 0) > 0;

      final result = isReservationFlow
          ? await _parkingService.checkReservationPaymentStatus(
              paymentCode: paymentCode,
            )
          : await _parkingService.checkSessionPaymentStatus(
              paymentCode: paymentCode,
            );

      if (!mounted) return;

      var status = result.status.isEmpty
          ? _paymentStatus
          : _normalizeStatus(result.status);
      var nextPayment = result.payment ?? _payment;

      if (!_isPaidStatus(status) && !_isExpiredStatus(status)) {
        try {
          final verify = isReservationFlow
              ? await _parkingService.verifyReservationPaymentStatus(
                  paymentCode: paymentCode,
                )
              : await _parkingService.verifySessionPaymentStatus(
                  paymentCode: paymentCode,
                );

          status = verify.status.isEmpty
              ? status
              : _normalizeStatus(verify.status);
          nextPayment = verify.payment ?? nextPayment;
        } catch (_) {
          // Keep using polling endpoint response when verify API is unavailable.
        }
      }

      if (!mounted) return;

      setState(() {
        _paymentStatus = status;
        _payment = nextPayment;
      });

      if (_isPaidStatus(status)) {
        _stopTimers();
        if (!mounted) return;
        await Navigator.of(context).push(
          MaterialPageRoute(
            builder: (_) => PaymentSuccessScreen(
              session: widget.session,
              payment: nextPayment,
            ),
          ),
        );
        if (!mounted) return;
        Navigator.of(context).pop(true);
      }
    } catch (e) {
      if (!mounted) return;
      if (!background) {
        setState(() {
          _error = e.toString();
        });
      }
    } finally {
      if (mounted) {
        setState(() {
          _isChecking = false;
        });
      } else {
        _isChecking = false;
      }
    }
  }

  Future<void> _regenerateQr() async {
    final reservationId = (_payment?.reservationId ?? 0) > 0
        ? _payment!.reservationId
        : null;
    final fallbackReservationId = widget.session.reservationId;
    final targetReservationId = reservationId ?? fallbackReservationId;

    if (_isRegenerating) return;

    setState(() {
      _isRegenerating = true;
      _error = null;
    });

    try {
      final payment = targetReservationId != null
          ? await _parkingService.createReservationPayment(
              reservationId: targetReservationId,
            )
          : await _parkingService.createSessionPayment(
              sessionId: widget.session.id,
            );

      if (!mounted) return;

      setState(() {
        _payment = payment;
        _paymentStatus = _normalizeStatus(payment.status);
      });

      _startPollingIfPossible();
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _error = e.toString();
      });
    } finally {
      if (mounted) {
        setState(() {
          _isRegenerating = false;
        });
      }
    }
  }

  String get _formattedTime {
    final minutes = _remainingSeconds ~/ 60;
    final seconds = _remainingSeconds % 60;
    return '${minutes.toString().padLeft(2, '0')}:${seconds.toString().padLeft(2, '0')}';
  }

  @override
  Widget build(BuildContext context) {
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
          'Quét mã thanh toán',
          style: TextStyle(
            color: AppColors.textPrimary,
            fontSize: 18,
            fontWeight: FontWeight.w600,
          ),
        ),
        centerTitle: false,
      ),
      body: SingleChildScrollView(
        padding: const EdgeInsets.symmetric(horizontal: 24),
        child: Column(
          children: [
            const SizedBox(height: 24),
            // Amount
            const Text(
              'Số tiền cần thanh toán',
              style: TextStyle(fontSize: 14, color: AppColors.textSecondary),
            ),
            const SizedBox(height: 4),
            Text(
              _formatCurrency(_displayAmount),
              style: TextStyle(
                fontSize: 36,
                fontWeight: FontWeight.bold,
                color: AppColors.textPrimary,
              ),
            ),
            if (_activePaymentCode.isNotEmpty) ...[
              const SizedBox(height: 6),
              Text(
                'Mã thanh toán: $_activePaymentCode',
                style: const TextStyle(
                  fontSize: 12,
                  color: AppColors.textSecondary,
                  fontWeight: FontWeight.w500,
                ),
              ),
            ],
            const SizedBox(height: 24),

            // QR Code card
            Container(
              width: double.infinity,
              padding: const EdgeInsets.all(20),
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
                  if (_isLoading && _payment == null)
                    const Padding(
                      padding: EdgeInsets.symmetric(vertical: 80),
                      child: CircularProgressIndicator(),
                    )
                  else if ((_payment?.qrCodeUrl ?? '').trim().isNotEmpty)
                    ClipRRect(
                      borderRadius: BorderRadius.circular(12),
                      child: Image.network(
                        _payment!.qrCodeUrl!,
                        width: 240,
                        height: 240,
                        fit: BoxFit.cover,
                        errorBuilder: (_, __, ___) {
                          return Container(
                            width: 240,
                            height: 240,
                            decoration: BoxDecoration(
                              color: AppColors.greyBackground,
                              borderRadius: BorderRadius.circular(12),
                            ),
                            child: const Center(
                              child: Text(
                                'Không tải được mã QR',
                                style: TextStyle(
                                  color: AppColors.textSecondary,
                                  fontWeight: FontWeight.w600,
                                ),
                              ),
                            ),
                          );
                        },
                      ),
                    )
                  else
                    Container(
                      width: 240,
                      height: 240,
                      decoration: BoxDecoration(
                        color: AppColors.greyBackground,
                        borderRadius: BorderRadius.circular(12),
                      ),
                      child: const Center(
                        child: Text(
                          'Chưa có mã QR từ backend',
                          textAlign: TextAlign.center,
                          style: TextStyle(
                            color: AppColors.textSecondary,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                      ),
                    ),
                  if (_error != null) ...[
                    const SizedBox(height: 12),
                    Container(
                      width: double.infinity,
                      padding: const EdgeInsets.all(10),
                      decoration: BoxDecoration(
                        color: AppColors.errorLight,
                        borderRadius: BorderRadius.circular(10),
                      ),
                      child: Text(
                        _error!,
                        style: const TextStyle(
                          color: AppColors.error,
                          fontSize: 12,
                          fontWeight: FontWeight.w500,
                        ),
                      ),
                    ),
                  ],
                  if ((_payment?.bankCode ?? '').isNotEmpty ||
                      (_payment?.accountNumber ?? '').isNotEmpty) ...[
                    const SizedBox(height: 12),
                    Text(
                      '${_payment?.bankCode ?? ''} ${_payment?.accountNumber ?? ''}'
                          .trim(),
                      style: const TextStyle(
                        fontSize: 12,
                        color: AppColors.textSecondary,
                      ),
                    ),
                  ],
                ],
              ),
            ),
            const SizedBox(height: 20),

            // Countdown timer
            if ((_payment?.expiredAt ?? widget.session.paymentExpiredAt) !=
                null)
              Container(
                padding: const EdgeInsets.symmetric(
                  horizontal: 20,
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
                      _formattedTime,
                      style: TextStyle(
                        fontSize: 18,
                        fontWeight: FontWeight.bold,
                        color: AppColors.primary,
                      ),
                    ),
                  ],
                ),
              ),
            const SizedBox(height: 24),

            SizedBox(
              width: double.infinity,
              child: ElevatedButton(
                onPressed: _isChecking
                    ? null
                    : () => _checkPaymentStatus(background: false),
                style: ElevatedButton.styleFrom(
                  backgroundColor: AppColors.primary,
                  foregroundColor: Colors.white,
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(24),
                  ),
                ),
                child: _isChecking
                    ? const SizedBox(
                        width: 18,
                        height: 18,
                        child: CircularProgressIndicator(
                          color: Colors.white,
                          strokeWidth: 2,
                        ),
                      )
                    : const Text('KIỂM TRA THANH TOÁN'),
              ),
            ),
            const SizedBox(height: 10),
            SizedBox(
              width: double.infinity,
              child: OutlinedButton(
                onPressed: _isRegenerating ? null : _regenerateQr,
                style: OutlinedButton.styleFrom(
                  foregroundColor: AppColors.primary,
                  side: const BorderSide(color: AppColors.primary),
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(24),
                  ),
                ),
                child: _isRegenerating
                    ? const SizedBox(
                        width: 18,
                        height: 18,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      )
                    : const Text('TẠO LẠI QR'),
              ),
            ),
            if (_isExpiredStatus(_paymentStatus)) ...[
              const SizedBox(height: 10),
              const Text(
                'Mã QR hiện tại đã hết hạn, vui lòng tạo lại.',
                style: TextStyle(
                  fontSize: 12,
                  color: AppColors.warning,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ],
            const SizedBox(height: 24),

            // Supported banks
            const Text(
              'HỖ TRỢ TẤT CẢ NGÂN HÀNG & VÍ ĐIỆN TỬ',
              style: TextStyle(
                fontSize: 12,
                fontWeight: FontWeight.w600,
                color: AppColors.textSecondary,
                letterSpacing: 0.5,
              ),
            ),
            const SizedBox(height: 12),
            Row(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                _buildBankChip('VCB'),
                const SizedBox(width: 8),
                _buildBankChip('TCB'),
                const SizedBox(width: 8),
                _buildBankChip('BIDV'),
                const SizedBox(width: 8),
                _buildBankChip('MB'),
                const SizedBox(width: 8),
                _buildBankChip('Momo'),
              ],
            ),
            const SizedBox(height: 32),
          ],
        ),
      ),
    );
  }

  Widget _buildBankChip(String name) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: AppColors.divider),
      ),
      child: Text(
        name,
        style: const TextStyle(
          fontSize: 13,
          fontWeight: FontWeight.w500,
          color: AppColors.textPrimary,
        ),
      ),
    );
  }
}
