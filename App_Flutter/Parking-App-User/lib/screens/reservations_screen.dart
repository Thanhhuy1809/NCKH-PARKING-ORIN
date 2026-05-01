import 'package:flutter/material.dart';
import '../constants/app_colors.dart';
import '../models/backend/parking_reservation_dto.dart';
import '../models/backend/parking_session_dto.dart';
import '../services/backend_user_service.dart';
import 'booking_screen.dart';
import 'reservation_history_detail_screen.dart';

class ReservationsScreen extends StatefulWidget {
  const ReservationsScreen({super.key});

  @override
  State<ReservationsScreen> createState() => _ReservationsScreenState();
}

class _ReservationsScreenState extends State<ReservationsScreen>
    with SingleTickerProviderStateMixin {
  late TabController _tabController;
  final BackendUserService _userService = BackendUserService.instance;

  bool _isSyncLoading = false;
  bool _isReservationLoading = false;
  String? _syncError;
  String? _reservationError;
  List<ParkingSessionDto> _syncedSessions = [];
  List<ParkingReservationDto> _syncedReservations = [];

  Future<void> _loadSessionsFromBackend() async {
    if (!mounted) return;
    setState(() {
      _isSyncLoading = true;
      _isReservationLoading = true;
      _syncError = null;
      _reservationError = null;
    });

    try {
      final sessions = await _userService.listMySessions(limit: 200);
      if (!mounted) return;

      setState(() {
        _syncedSessions = sessions;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _syncError = e.toString();
      });
    } finally {
      if (mounted) {
        setState(() {
          _isSyncLoading = false;
        });
      }
    }

    try {
      final reservations = await _userService.listMyReservations(limit: 200);
      if (!mounted) return;

      reservations.sort((a, b) {
        final aTime = a.arrivalTime ?? DateTime.fromMillisecondsSinceEpoch(0);
        final bTime = b.arrivalTime ?? DateTime.fromMillisecondsSinceEpoch(0);
        return bTime.compareTo(aTime);
      });

      setState(() {
        _syncedReservations = reservations;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _reservationError = e.toString();
      });
    } finally {
      if (mounted) {
        setState(() {
          _isReservationLoading = false;
        });
      }
    }
  }

  bool get _isAnySyncLoading => _isSyncLoading || _isReservationLoading;

  List<ParkingReservationDto> get _upcomingReservations {
    return _syncedReservations.where((reservation) {
      return _isReservationUpcomingLike(reservation.status);
    }).toList();
  }

  List<ParkingReservationDto> get _cancelledReservations {
    return _syncedReservations.where((reservation) {
      return _isReservationCancelledLike(reservation.status);
    }).toList();
  }

  List<ParkingReservationDto> get _completedReservations {
    return _syncedReservations.where((reservation) {
      return _isReservationCompletedLike(reservation.status);
    }).toList();
  }

  List<ParkingSessionDto> get _activeSyncedSessions {
    return _syncedSessions
        .where((s) => s.status == 'IN_PARKING' || s.status == 'WAIT_PAYMENT')
        .toList();
  }

  List<ParkingSessionDto> get _cancelledSyncedSessions {
    return _syncedSessions.where((s) => s.status == 'CANCELLED').toList();
  }

  List<ParkingSessionDto> get _historySyncedSessions {
    return _syncedSessions.where((s) => s.status == 'PAID').toList();
  }

  String _normalizedReservationStatus(String status) {
    return status.trim().toUpperCase();
  }

  bool _isReservationUpcomingLike(String status) {
    final normalized = _normalizedReservationStatus(status);
    return normalized == 'ACTIVE';
  }

  bool _isReservationCancelledLike(String status) {
    final normalized = _normalizedReservationStatus(status);
    return normalized == 'CANCELLED' ||
        normalized == 'EXPIRED' ||
        normalized == 'FAILED' ||
        normalized == 'REJECTED';
  }

  bool _isReservationCompletedLike(String status) {
    final normalized = _normalizedReservationStatus(status);
    return normalized == 'ACTIVE' ||
        normalized == 'PAID' ||
        normalized == 'COMPLETED' ||
        normalized == 'DONE';
  }

  @override
  void initState() {
    super.initState();
    _tabController = TabController(length: 3, vsync: this);
    _loadSessionsFromBackend();
  }

  @override
  void dispose() {
    _tabController.dispose();
    super.dispose();
  }

  Future<void> _openReservationDetail(ParkingReservationDto reservation) async {
    await Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) =>
            ReservationHistoryDetailScreen(reservation: reservation),
      ),
    );

    if (!mounted) return;
    _loadSessionsFromBackend();
  }

  Future<void> _openSessionDetail(ParkingSessionDto session) async {
    await Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => ReservationHistoryDetailScreen(session: session),
      ),
    );

    if (!mounted) return;
    _loadSessionsFromBackend();
  }

  @override
  Widget build(BuildContext context) {
    return SizedBox.expand(
      child: ColoredBox(
        color: AppColors.background,
        child: SafeArea(
          child: Column(
            children: [
              // Header
              Padding(
                padding: const EdgeInsets.fromLTRB(20, 16, 20, 0),
                child: Row(
                  children: [
                    const Text(
                      'Đặt chỗ của tôi',
                      style: TextStyle(
                        fontSize: 22,
                        fontWeight: FontWeight.bold,
                      ),
                    ),
                    const Spacer(),
                    IconButton(
                      onPressed: _isAnySyncLoading
                          ? null
                          : _loadSessionsFromBackend,
                      icon: _isAnySyncLoading
                          ? const SizedBox(
                              width: 18,
                              height: 18,
                              child: CircularProgressIndicator(strokeWidth: 2),
                            )
                          : const Icon(Icons.refresh, color: AppColors.primary),
                      tooltip: 'Làm mới dữ liệu',
                    ),
                    OutlinedButton.icon(
                      onPressed: () async {
                        await Navigator.push(
                          context,
                          MaterialPageRoute(
                            builder: (_) => const BookingScreen(),
                          ),
                        );
                        if (!mounted) return;
                        _loadSessionsFromBackend();
                      },
                      icon: const Icon(Icons.add, size: 18),
                      label: const Text('Đặt mới'),
                      style: OutlinedButton.styleFrom(
                        foregroundColor: AppColors.primary,
                        side: const BorderSide(color: AppColors.primary),
                        shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(20),
                        ),
                        padding: const EdgeInsets.symmetric(
                          horizontal: 14,
                          vertical: 8,
                        ),
                      ),
                    ),
                  ],
                ),
              ),
              if (_syncError != null)
                Padding(
                  padding: const EdgeInsets.fromLTRB(20, 10, 20, 0),
                  child: Container(
                    width: double.infinity,
                    padding: const EdgeInsets.all(10),
                    decoration: BoxDecoration(
                      color: AppColors.errorLight,
                      borderRadius: BorderRadius.circular(10),
                    ),
                    child: Text(
                      _syncError!,
                      style: const TextStyle(
                        color: AppColors.error,
                        fontSize: 12,
                        fontWeight: FontWeight.w500,
                      ),
                    ),
                  ),
                ),
              if (_reservationError != null && _reservationError != _syncError)
                Padding(
                  padding: const EdgeInsets.fromLTRB(20, 10, 20, 0),
                  child: Container(
                    width: double.infinity,
                    padding: const EdgeInsets.all(10),
                    decoration: BoxDecoration(
                      color: AppColors.errorLight,
                      borderRadius: BorderRadius.circular(10),
                    ),
                    child: Text(
                      _reservationError!,
                      style: const TextStyle(
                        color: AppColors.error,
                        fontSize: 12,
                        fontWeight: FontWeight.w500,
                      ),
                    ),
                  ),
                ),
              const SizedBox(height: 12),
              // Tabs
              TabBar(
                controller: _tabController,
                labelColor: AppColors.primary,
                unselectedLabelColor: AppColors.textSecondary,
                indicatorColor: AppColors.primary,
                indicatorWeight: 3,
                labelStyle: const TextStyle(
                  fontSize: 14,
                  fontWeight: FontWeight.w600,
                ),
                unselectedLabelStyle: const TextStyle(fontSize: 14),
                tabs: const [
                  Tab(text: 'Sắp tới'),
                  Tab(text: 'Đang giữ'),
                  Tab(text: 'Lịch sử'),
                ],
              ),
              Expanded(
                child: TabBarView(
                  controller: _tabController,
                  children: [
                    _buildUpcomingTab(),
                    _buildActiveTab(),
                    _buildHistoryTab(),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildUpcomingTab() {
    if (_isAnySyncLoading && _syncedReservations.isEmpty) {
      return const Center(child: CircularProgressIndicator());
    }

    if (_upcomingReservations.isEmpty) {
      return Center(
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Icon(Icons.event_available, size: 60, color: AppColors.greyLight),
            const SizedBox(height: 12),
            const Text(
              'Chưa có lượt đặt chỗ đã thanh toán',
              style: TextStyle(color: AppColors.textSecondary),
            ),
          ],
        ),
      );
    }

    return ListView.separated(
      padding: const EdgeInsets.all(16),
      itemCount: _upcomingReservations.length,
      separatorBuilder: (_, __) => const SizedBox(height: 10),
      itemBuilder: (_, index) =>
          _buildReservationItem(_upcomingReservations[index]),
    );
  }

  Widget _buildActiveTab() {
    if (_isSyncLoading && _syncedSessions.isEmpty) {
      return const Center(child: CircularProgressIndicator());
    }

    if (_activeSyncedSessions.isNotEmpty) {
      return ListView.separated(
        padding: const EdgeInsets.all(16),
        itemCount: _activeSyncedSessions.length,
        separatorBuilder: (_, __) => const SizedBox(height: 10),
        itemBuilder: (_, index) => _buildSyncedSessionItem(
          _activeSyncedSessions[index],
          fallbackStatus: 'Đang giữ',
        ),
      );
    }

    return Center(
      child: Column(
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          Icon(Icons.local_parking, size: 60, color: AppColors.greyLight),
          const SizedBox(height: 12),
          const Text(
            'Không có xe đang giữ',
            style: TextStyle(color: AppColors.textSecondary),
          ),
        ],
      ),
    );
  }

  Widget _buildHistoryTab() {
    if (_isAnySyncLoading &&
        _syncedSessions.isEmpty &&
        _syncedReservations.isEmpty) {
      return const Center(child: CircularProgressIndicator());
    }

    final entries = <_HistoryCardEntry>[];

    for (final reservation in [
      ..._completedReservations,
      ..._cancelledReservations,
    ]) {
      entries.add(
        _HistoryCardEntry(
          sortAt:
              reservation.updatedAt ??
              reservation.arrivalTime ??
              reservation.createdAt ??
              DateTime.fromMillisecondsSinceEpoch(0),
          child: _buildReservationItem(reservation),
        ),
      );
    }

    for (final session in [
      ..._historySyncedSessions,
      ..._cancelledSyncedSessions,
    ]) {
      entries.add(
        _HistoryCardEntry(
          sortAt:
              session.timeOut ??
              session.timeIn ??
              DateTime.fromMillisecondsSinceEpoch(0),
          child: _buildSyncedSessionItem(session, fallbackStatus: 'Lịch sử'),
        ),
      );
    }

    entries.sort((a, b) => b.sortAt.compareTo(a.sortAt));
    final cards = entries.map((entry) => entry.child).toList();

    if (cards.isNotEmpty) {
      return ListView.separated(
        padding: const EdgeInsets.all(16),
        itemCount: cards.length,
        separatorBuilder: (_, __) => const SizedBox(height: 10),
        itemBuilder: (_, index) => cards[index],
      );
    }
    return Center(
      child: Column(
        mainAxisAlignment: MainAxisAlignment.center,
        children: [
          Icon(Icons.history, size: 60, color: AppColors.greyLight),
          const SizedBox(height: 12),
          const Text(
            'Chưa có giao dịch hoàn tất hoặc hủy',
            style: TextStyle(color: AppColors.textSecondary),
          ),
        ],
      ),
    );
  }

  Widget _buildSyncedSessionItem(
    ParkingSessionDto session, {
    required String fallbackStatus,
  }) {
    final status = _statusLabel(session.status, fallbackStatus);
    final statusColor = _statusColor(session.status);
    final detail = _sessionDetail(session);

    return _buildHistoryItem(
      session.licensePlate.isEmpty ? 'Phiên gửi xe' : session.licensePlate,
      detail,
      _formatMoney(session.amount),
      status,
      statusColor,
      onTap: () => _openSessionDetail(session),
    );
  }

  Widget _buildReservationItem(ParkingReservationDto reservation) {
    final status = _reservationStatusLabel(reservation.status);
    final color = _reservationStatusColor(reservation.status);
    final arrival = reservation.arrivalTime?.toLocal();
    final end = _reservationEndTime(arrival, reservation.durationHours);
    final durationText = _reservationDurationText(reservation.durationHours);
    final spotText =
        reservation.spotNumber == null || reservation.spotNumber!.isEmpty
        ? null
        : (reservation.zone == null || reservation.zone!.isEmpty
              ? 'Ô ${reservation.spotNumber}'
              : 'Ô ${reservation.spotNumber} - Khu ${reservation.zone}');

    final detail = arrival == null
        ? 'Biển số: ${reservation.licensePlate.isEmpty ? '--' : reservation.licensePlate}\nKhông có thời gian đến'
        : [
            'Biển số: ${reservation.licensePlate.isEmpty ? '--' : reservation.licensePlate}',
            'Đến: ${_formatDateTime(arrival)}',
            'Giữ chỗ: $durationText',
            'Kết thúc: ${_formatDateTime(end)}',
            if (spotText != null) 'Vị trí: $spotText',
          ].join('\n');

    final title = reservation.bookingCode.trim().isNotEmpty
        ? '${reservation.bookingCode} • ${reservation.licensePlate}'
        : (reservation.licensePlate.isEmpty
              ? 'Lượt đặt chỗ'
              : reservation.licensePlate);

    return _buildHistoryItem(
      title,
      detail,
      _formatMoney(reservation.estimatedFee.toDouble()),
      status,
      color,
      onTap: () => _openReservationDetail(reservation),
    );
  }

  String _sessionDetail(ParkingSessionDto session) {
    final inTime = _formatDateTime(session.timeIn);
    final vehicle = _vehicleLabel(session.vehicleType);
    return '$vehicle • $inTime';
  }

  String _vehicleLabel(String vehicleType) {
    switch (vehicleType) {
      case 'motorcycle':
        return 'Xe máy';
      case 'truck':
        return 'Xe tải';
      case 'bus':
        return 'Xe bus';
      default:
        return 'Ô tô';
    }
  }

  String _statusLabel(String status, String fallback) {
    switch (status) {
      case 'IN_PARKING':
        return 'Đang giữ';
      case 'WAIT_PAYMENT':
        return 'Chờ thanh toán';
      case 'PAID':
        return 'Hoàn tất';
      case 'CANCELLED':
        return 'Đã hủy';
      case 'DEBT':
      case 'UNPAID':
        return 'Chưa TT';
      default:
        return fallback;
    }
  }

  String _reservationStatusLabel(String status) {
    switch (status.trim().toUpperCase()) {
      case 'UPCOMING':
        return 'Sắp tới';
      case 'ACTIVE':
        return 'Đang giữ chỗ';
      case 'PENDING':
        return 'Đang chờ';
      case 'CONFIRMED':
        return 'Đã xác nhận';
      case 'WAIT_PAYMENT':
        return 'Chờ thanh toán';
      case 'IN_PARKING':
        return 'Đang giữ';
      case 'CANCELLED':
        return 'Đã hủy';
      case 'PAID':
      case 'COMPLETED':
      case 'DONE':
        return 'Hoàn tất';
      case 'EXPIRED':
        return 'Hết hạn';
      default:
        return status.isEmpty ? 'Không rõ' : status;
    }
  }

  Color _reservationStatusColor(String status) {
    switch (status.trim().toUpperCase()) {
      case 'UPCOMING':
      case 'ACTIVE':
      case 'PENDING':
      case 'WAIT_PAYMENT':
        return AppColors.warning;
      case 'CONFIRMED':
      case 'IN_PARKING':
      case 'PAID':
      case 'COMPLETED':
      case 'DONE':
        return AppColors.success;
      case 'CANCELLED':
      case 'EXPIRED':
        return AppColors.error;
      default:
        return AppColors.textSecondary;
    }
  }

  Color _statusColor(String status) {
    switch (status) {
      case 'IN_PARKING':
      case 'WAIT_PAYMENT':
        return AppColors.warning;
      case 'PAID':
        return AppColors.success;
      case 'CANCELLED':
        return AppColors.error;
      case 'DEBT':
      case 'UNPAID':
        return AppColors.error;
      default:
        return AppColors.textSecondary;
    }
  }

  String _formatDateTime(DateTime? dateTime) {
    if (dateTime == null) return '-';
    final d = dateTime.toLocal();
    final day = d.day.toString().padLeft(2, '0');
    final month = d.month.toString().padLeft(2, '0');
    final year = d.year.toString();
    final hour = d.hour.toString().padLeft(2, '0');
    final minute = d.minute.toString().padLeft(2, '0');
    return '$day/$month/$year • $hour:$minute';
  }

  DateTime? _reservationEndTime(DateTime? arrival, int durationHours) {
    if (arrival == null) return null;

    if (durationHours == -1) {
      return DateTime(arrival.year, arrival.month, arrival.day, 23, 59);
    }

    final safeDuration = durationHours <= 0 ? 1 : durationHours;
    return arrival.add(Duration(hours: safeDuration));
  }

  String _reservationDurationText(int durationHours) {
    if (durationHours == -1) return 'Cả ngày';
    if (durationHours <= 0) return '1 giờ';
    if (durationHours == 1) return '1 giờ';
    return '$durationHours giờ';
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

  Widget _buildHistoryItem(
    String name,
    String detail,
    String price,
    String status,
    Color color, {
    VoidCallback? onTap,
  }) {
    return GestureDetector(
      onTap: onTap,
      child: Container(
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
                child: Text(
                  'P',
                  style: TextStyle(
                    fontSize: 18,
                    fontWeight: FontWeight.bold,
                    color: AppColors.grey,
                  ),
                ),
              ),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    name,
                    style: const TextStyle(
                      fontSize: 14,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                  const SizedBox(height: 2),
                  Text(
                    detail,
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
                  price,
                  style: const TextStyle(
                    fontSize: 15,
                    fontWeight: FontWeight.w600,
                  ),
                ),
                const SizedBox(height: 2),
                Text(
                  status,
                  style: TextStyle(
                    fontSize: 12,
                    fontWeight: FontWeight.w500,
                    color: color,
                  ),
                ),
              ],
            ),
            if (onTap != null) ...[
              const SizedBox(width: 8),
              const Icon(Icons.chevron_right, color: AppColors.grey, size: 20),
            ],
          ],
        ),
      ),
    );
  }
}

class _HistoryCardEntry {
  final DateTime sortAt;
  final Widget child;

  const _HistoryCardEntry({required this.sortAt, required this.child});
}
