import 'package:flutter/material.dart';

import '../constants/app_colors.dart';
import '../models/backend/parking_reservation_dto.dart';
import '../models/backend/parking_session_dto.dart';
import '../services/backend_user_service.dart';
import 'reservation_history_detail_screen.dart';

class TransactionHistoryScreen extends StatefulWidget {
  const TransactionHistoryScreen({super.key});

  @override
  State<TransactionHistoryScreen> createState() =>
      _TransactionHistoryScreenState();
}

class _TransactionHistoryScreenState extends State<TransactionHistoryScreen> {
  final BackendUserService _userService = BackendUserService.instance;

  int _selectedFilter = 0;
  final List<String> _filters = const ['Tất cả', 'Thành công', 'Đã hủy'];

  bool _isLoading = false;
  String? _error;
  List<ParkingReservationDto> _reservations = const [];
  List<ParkingSessionDto> _sessions = const [];

  @override
  void initState() {
    super.initState();
    _loadHistory();
  }

  Future<void> _loadHistory() async {
    if (!mounted) return;

    setState(() {
      _isLoading = true;
      _error = null;
    });

    try {
      final results = await Future.wait([
        _userService.listMyReservations(limit: 300),
        _userService.listMySessions(limit: 300),
      ]);

      if (!mounted) return;
      setState(() {
        _reservations = (results[0] as List<ParkingReservationDto>);
        _sessions = (results[1] as List<ParkingSessionDto>);
      });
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

  bool _isReservationSuccess(ParkingReservationDto reservation) {
    final status = reservation.status.trim().toUpperCase();
    return status == 'ACTIVE' ||
        status == 'COMPLETED' ||
        status == 'PAID' ||
        status == 'DONE';
  }

  bool _isReservationCancelled(ParkingReservationDto reservation) {
    final status = reservation.status.trim().toUpperCase();
    return status == 'CANCELLED' ||
        status == 'EXPIRED' ||
        status == 'FAILED' ||
        status == 'REJECTED';
  }

  bool _isSessionSuccess(ParkingSessionDto session) {
    return session.status == 'PAID';
  }

  bool _isSessionCancelled(ParkingSessionDto session) {
    return session.status == 'CANCELLED';
  }

  String _formatDateTime(DateTime? dateTime) {
    if (dateTime == null) return '--';
    final d = dateTime.toLocal();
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

  String _reservationStatusLabel(String status) {
    switch (status.trim().toUpperCase()) {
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
      default:
        return status;
    }
  }

  String _sessionStatusLabel(String status) {
    switch (status) {
      case 'PAID':
        return 'Hoàn tất';
      case 'CANCELLED':
        return 'Đã hủy';
      default:
        return status;
    }
  }

  List<_HistoryEntry> _buildEntries() {
    final entries = <_HistoryEntry>[];

    for (final reservation in _reservations) {
      final isSuccess = _isReservationSuccess(reservation);
      final isCancelled = _isReservationCancelled(reservation);
      if (!isSuccess && !isCancelled) continue;

      final arrival = reservation.arrivalTime?.toLocal();
      final sortAt =
          reservation.updatedAt ??
          reservation.arrivalTime ??
          reservation.createdAt ??
          DateTime.fromMillisecondsSinceEpoch(0);

      final detail = [
        'Biển số: ${reservation.licensePlate.isEmpty ? '--' : reservation.licensePlate}',
        'Thời gian: ${_formatDateTime(arrival)}',
      ].join('\n');

      entries.add(
        _HistoryEntry(
          sortAt: sortAt,
          isCancelled: isCancelled,
          statusLabel: _reservationStatusLabel(reservation.status),
          statusColor: isCancelled ? AppColors.error : AppColors.success,
          title: reservation.bookingCode.trim().isNotEmpty
              ? reservation.bookingCode
              : 'Lượt đặt chỗ',
          detail: detail,
          amountText: _formatMoney(reservation.estimatedFee.toDouble()),
          reservation: reservation,
        ),
      );
    }

    for (final session in _sessions) {
      final isSuccess = _isSessionSuccess(session);
      final isCancelled = _isSessionCancelled(session);
      if (!isSuccess && !isCancelled) continue;

      final sortAt =
          session.timeOut ??
          session.timeIn ??
          DateTime.fromMillisecondsSinceEpoch(0);

      final detail = [
        'Biển số: ${session.licensePlate.isEmpty ? '--' : session.licensePlate}',
        'Vào bãi: ${_formatDateTime(session.timeIn)}',
        'Ra bãi: ${_formatDateTime(session.timeOut)}',
      ].join('\n');

      entries.add(
        _HistoryEntry(
          sortAt: sortAt,
          isCancelled: isCancelled,
          statusLabel: _sessionStatusLabel(session.status),
          statusColor: isCancelled ? AppColors.error : AppColors.success,
          title: 'Phiên #${session.id}',
          detail: detail,
          amountText: _formatMoney(session.amount),
          session: session,
        ),
      );
    }

    entries.sort((a, b) => b.sortAt.compareTo(a.sortAt));
    return entries;
  }

  List<_HistoryEntry> _filteredEntries(List<_HistoryEntry> all) {
    switch (_selectedFilter) {
      case 1:
        return all.where((entry) => !entry.isCancelled).toList();
      case 2:
        return all.where((entry) => entry.isCancelled).toList();
      default:
        return all;
    }
  }

  Future<void> _openDetail(_HistoryEntry entry) async {
    await Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => ReservationHistoryDetailScreen(
          reservation: entry.reservation,
          session: entry.session,
        ),
      ),
    );

    if (!mounted) return;
    _loadHistory();
  }

  Widget _buildFilterChip(int i) {
    final selected = _selectedFilter == i;
    return Padding(
      padding: const EdgeInsets.only(right: 8),
      child: GestureDetector(
        onTap: () => setState(() => _selectedFilter = i),
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
          decoration: BoxDecoration(
            color: selected ? AppColors.primary : AppColors.greyLight,
            borderRadius: BorderRadius.circular(20),
          ),
          child: Text(
            _filters[i],
            style: TextStyle(
              fontSize: 13,
              fontWeight: FontWeight.w600,
              color: selected ? Colors.white : AppColors.textSecondary,
            ),
          ),
        ),
      ),
    );
  }

  Widget _buildHistoryCard(_HistoryEntry entry) {
    return GestureDetector(
      onTap: () => _openDetail(entry),
      child: Container(
        margin: const EdgeInsets.only(bottom: 10),
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(
          color: Colors.white,
          borderRadius: BorderRadius.circular(14),
          boxShadow: [
            BoxShadow(
              color: Colors.black.withValues(alpha: 0.04),
              blurRadius: 6,
              offset: const Offset(0, 2),
            ),
          ],
        ),
        child: Row(
          children: [
            Container(
              width: 44,
              height: 44,
              decoration: BoxDecoration(
                color: AppColors.greyBackground,
                borderRadius: BorderRadius.circular(12),
              ),
              child: const Center(
                child: Icon(
                  Icons.receipt_long,
                  color: AppColors.grey,
                  size: 20,
                ),
              ),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    entry.title,
                    style: const TextStyle(
                      fontSize: 14,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                  const SizedBox(height: 4),
                  Text(
                    entry.detail,
                    style: const TextStyle(
                      fontSize: 12,
                      color: AppColors.textSecondary,
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(width: 8),
            Column(
              crossAxisAlignment: CrossAxisAlignment.end,
              children: [
                Text(
                  entry.amountText,
                  style: const TextStyle(
                    fontSize: 14,
                    fontWeight: FontWeight.w700,
                  ),
                ),
                const SizedBox(height: 2),
                Text(
                  entry.statusLabel,
                  style: TextStyle(
                    fontSize: 12,
                    color: entry.statusColor,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ],
            ),
            const SizedBox(width: 8),
            const Icon(Icons.chevron_right, color: AppColors.grey, size: 20),
          ],
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final allEntries = _buildEntries();
    final entries = _filteredEntries(allEntries);

    return Scaffold(
      backgroundColor: AppColors.background,
      appBar: AppBar(
        backgroundColor: Colors.white,
        foregroundColor: AppColors.textPrimary,
        elevation: 0,
        surfaceTintColor: Colors.transparent,
        title: const Text(
          'Lịch sử giao dịch',
          style: TextStyle(fontWeight: FontWeight.w700),
        ),
        actions: [
          IconButton(
            onPressed: _isLoading ? null : _loadHistory,
            icon: _isLoading
                ? const SizedBox(
                    width: 18,
                    height: 18,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  )
                : const Icon(Icons.refresh),
          ),
        ],
      ),
      body: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 12, 16, 0),
            child: Row(
              children: List.generate(_filters.length, _buildFilterChip),
            ),
          ),
          const SizedBox(height: 12),
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 16),
            child: Text(
              '${entries.length} giao dịch',
              style: const TextStyle(
                color: AppColors.textSecondary,
                fontSize: 13,
                fontWeight: FontWeight.w500,
              ),
            ),
          ),
          const SizedBox(height: 8),
          if (_error != null)
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 16),
              child: Container(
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
            ),
          Expanded(
            child: _isLoading && entries.isEmpty
                ? const Center(child: CircularProgressIndicator())
                : entries.isEmpty
                ? Center(
                    child: Column(
                      mainAxisAlignment: MainAxisAlignment.center,
                      children: [
                        Icon(
                          Icons.receipt_long_outlined,
                          size: 60,
                          color: AppColors.greyLight,
                        ),
                        const SizedBox(height: 10),
                        const Text(
                          'Không có giao dịch phù hợp',
                          style: TextStyle(color: AppColors.textSecondary),
                        ),
                      ],
                    ),
                  )
                : ListView.builder(
                    padding: const EdgeInsets.fromLTRB(16, 0, 16, 12),
                    itemCount: entries.length,
                    itemBuilder: (_, index) =>
                        _buildHistoryCard(entries[index]),
                  ),
          ),
        ],
      ),
    );
  }
}

class _HistoryEntry {
  final DateTime sortAt;
  final bool isCancelled;
  final String title;
  final String detail;
  final String amountText;
  final String statusLabel;
  final Color statusColor;
  final ParkingReservationDto? reservation;
  final ParkingSessionDto? session;

  const _HistoryEntry({
    required this.sortAt,
    required this.isCancelled,
    required this.title,
    required this.detail,
    required this.amountText,
    required this.statusLabel,
    required this.statusColor,
    this.reservation,
    this.session,
  });
}
