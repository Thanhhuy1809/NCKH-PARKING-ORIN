import 'package:flutter/material.dart';

import '../constants/app_colors.dart';
import '../models/backend/parking_session_dto.dart';
import '../models/backend/reservation_payment_dto.dart';
import '../services/receipt_service.dart';
import 'main_navigation.dart';

class PaymentSuccessScreen extends StatefulWidget {
  final ParkingSessionDto session;
  final ReservationPaymentDto? payment;

  const PaymentSuccessScreen({
    super.key,
    required this.session,
    this.payment,
  });

  @override
  State<PaymentSuccessScreen> createState() => _PaymentSuccessScreenState();
}

class _PaymentSuccessScreenState extends State<PaymentSuccessScreen> {
  final ReceiptService _receiptService = ReceiptService();
  bool _isDownloadingReceipt = false;

  String _formatTime(DateTime? value) {
    if (value == null) return '--:--';
    final local = value.toLocal();
    final hour = local.hour.toString().padLeft(2, '0');
    final minute = local.minute.toString().padLeft(2, '0');
    return '$hour:$minute';
  }

  String _formatDate(DateTime? value) {
    if (value == null) return '--/--/----';
    final local = value.toLocal();
    final day = local.day.toString().padLeft(2, '0');
    final month = local.month.toString().padLeft(2, '0');
    return '$day/$month/${local.year}';
  }

  String _formatDuration(DateTime? from, DateTime? to) {
    if (from == null) return '--';
    final end = (to ?? DateTime.now()).toLocal();
    final start = from.toLocal();
    var diff = end.difference(start);
    if (diff.isNegative) diff = Duration.zero;
    final h = diff.inHours;
    final m = diff.inMinutes % 60;
    if (h > 0) return '$h giờ ${m.toString().padLeft(2, '0')} phút';
    return '$m phút';
  }

  String _formatCurrency(num value) {
    final digits = value.round().toString();
    final formatted = digits.replaceAllMapped(
      RegExp(r'\B(?=(\d{3})+(?!\d))'),
      (match) => ',',
    );
    return '$formatted đ';
  }

  void _goHome(BuildContext context) {
    if (Navigator.of(context).canPop()) {
      Navigator.of(context).pop(true);
      return;
    }
    Navigator.of(context).pushAndRemoveUntil(
      MaterialPageRoute(builder: (_) => const MainNavigation()),
      (route) => false,
    );
  }

  Future<void> _downloadReceipt() async {
    if (_isDownloadingReceipt) return;

    setState(() => _isDownloadingReceipt = true);
    try {
      final data = ReceiptDocumentData.fromSession(
        session: widget.session,
        payment: widget.payment,
      );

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

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: AppColors.background,
      appBar: AppBar(
        backgroundColor: Colors.white,
        elevation: 0,
        leading: IconButton(
          icon: const Icon(Icons.close, color: AppColors.textPrimary),
          onPressed: () => _goHome(context),
        ),
      ),
      body: SingleChildScrollView(
        padding: const EdgeInsets.symmetric(horizontal: 24),
        child: Column(
          children: [
            const SizedBox(height: 24),
            Container(
              width: 100,
              height: 100,
              decoration: const BoxDecoration(
                color: AppColors.success,
                shape: BoxShape.circle,
              ),
              child: const Icon(Icons.check, color: Colors.white, size: 52),
            ),
            const SizedBox(height: 24),
            const Text(
              'Thanh toán thành công!',
              style: TextStyle(
                fontSize: 24,
                fontWeight: FontWeight.bold,
                color: AppColors.textPrimary,
              ),
            ),
            const SizedBox(height: 4),
            const Text('🎉', style: TextStyle(fontSize: 28)),
            const SizedBox(height: 8),
            const Text(
              'Cảm ơn bạn đã sử dụng ParkSmart',
              style: TextStyle(fontSize: 14, color: AppColors.textSecondary),
            ),
            const SizedBox(height: 28),

            Container(
              width: double.infinity,
              padding: const EdgeInsets.all(20),
              decoration: BoxDecoration(
                color: Colors.white,
                borderRadius: BorderRadius.circular(16),
                border: Border.all(color: AppColors.divider),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Icon(
                        Icons.receipt_long,
                        size: 22,
                        color: AppColors.primary,
                      ),
                      const SizedBox(width: 8),
                      const Text(
                        'Hóa đơn điện tử',
                        style: TextStyle(
                          fontSize: 16,
                          fontWeight: FontWeight.bold,
                          color: AppColors.primary,
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 20),
                  _buildInvoiceRow('Biển số', widget.session.licensePlate),
                  const SizedBox(height: 14),
                  _buildInvoiceRow(
                    'Thời gian',
                    '${_formatTime(widget.session.timeIn)} → ${_formatTime(widget.session.timeOut ?? DateTime.now())}',
                    subtitle: '(${_formatDate(widget.session.timeIn)})',
                  ),
                  const SizedBox(height: 14),
                  _buildInvoiceRow(
                    'Thời gian gửi',
                    _formatDuration(widget.session.timeIn, widget.session.timeOut),
                  ),
                  const SizedBox(height: 14),
                  _buildInvoiceRow(
                    'Mã GD',
                    widget.payment?.transactionId ?? widget.payment?.paymentCode ?? '--',
                  ),
                  const SizedBox(height: 14),
                  _buildInvoiceRow(
                    'Thanh toán qua',
                    (widget.payment?.bankCode ?? '').isNotEmpty
                        ? '${widget.payment!.bankCode} QR'
                        : 'SePay QR',
                  ),
                  const SizedBox(height: 14),
                  _buildInvoiceRow(
                    'Số tiền',
                    _formatCurrency(widget.payment?.amount ?? widget.session.amount),
                  ),
                ],
              ),
            ),
            const SizedBox(height: 24),

            SizedBox(
              width: double.infinity,
              height: 52,
              child: OutlinedButton.icon(
                onPressed: _isDownloadingReceipt ? null : _downloadReceipt,
                icon: _isDownloadingReceipt
                    ? const SizedBox(
                        width: 18,
                        height: 18,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      )
                    : const Icon(Icons.download, size: 20),
                label: Text(
                  _isDownloadingReceipt ? 'Đang tạo PDF...' : 'Tải hóa đơn',
                  style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600),
                ),
                style: OutlinedButton.styleFrom(
                  foregroundColor: AppColors.primary,
                  side: const BorderSide(color: AppColors.primary, width: 1.5),
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(26),
                  ),
                ),
              ),
            ),
            const SizedBox(height: 12),

            SizedBox(
              width: double.infinity,
              height: 52,
              child: ElevatedButton(
                onPressed: () => _goHome(context),
                style: ElevatedButton.styleFrom(
                  backgroundColor: AppColors.primary,
                  foregroundColor: Colors.white,
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(26),
                  ),
                  elevation: 0,
                ),
                child: const Text(
                  'VỀ TRANG CHỦ',
                  style: TextStyle(
                    fontSize: 16,
                    fontWeight: FontWeight.bold,
                    letterSpacing: 0.5,
                  ),
                ),
              ),
            ),
            const SizedBox(height: 32),
          ],
        ),
      ),
    );
  }

  Widget _buildInvoiceRow(String label, String value, {String? subtitle}) {
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          label,
          style: const TextStyle(fontSize: 14, color: AppColors.textSecondary),
        ),
        const Spacer(),
        Column(
          crossAxisAlignment: CrossAxisAlignment.end,
          children: [
            Text(
              value,
              style: const TextStyle(
                fontSize: 14,
                fontWeight: FontWeight.w600,
                color: AppColors.textPrimary,
              ),
            ),
            if (subtitle != null)
              Text(
                subtitle,
                style: const TextStyle(
                  fontSize: 12,
                  color: AppColors.textSecondary,
                ),
              ),
          ],
        ),
      ],
    );
  }
}
