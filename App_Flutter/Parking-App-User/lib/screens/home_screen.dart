import 'dart:async';

import 'package:flutter/material.dart';
import '../constants/app_colors.dart';
import '../models/backend/parking_session_dto.dart';
import '../models/backend/user_vehicle_dto.dart';
import '../services/backend_user_service.dart';
import 'license_plates_screen.dart';
import 'notifications_screen.dart';
import 'qr_payment_screen.dart';
import 'vehicle_detail_screen.dart';

class HomeScreen extends StatefulWidget {
  const HomeScreen({super.key});

  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> {
  final BackendUserService _userService = BackendUserService.instance;

  int _selectedPlateIndex = 0;
  bool _isLoadingProfile = false;
  bool _isLoadingSessions = false;
  String? _profileError;
  String? _sessionsError;
  String _displayName = 'Bạn';
  List<UserVehicleDto> _vehicles = const [];
  List<ParkingSessionDto> _sessions = const [];
  Timer? _sessionRefreshTimer;

  int get _safeSelectedPlateIndex {
    if (_vehicles.isEmpty) return 0;
    if (_selectedPlateIndex < 0 || _selectedPlateIndex >= _vehicles.length) {
      return 0;
    }
    return _selectedPlateIndex;
  }

  String get _selectedPlateLabel {
    if (_vehicles.isEmpty) return '--';
    return _vehicles[_safeSelectedPlateIndex].licensePlate;
  }

  String _normalizeStatus(String value) => value.trim().toUpperCase();

  String _compactPlate(String value) {
    return value.trim().toUpperCase().replaceAll(RegExp(r'[^A-Z0-9]'), '');
  }

  bool _isActiveSessionStatus(String value) {
    final normalized = _normalizeStatus(value);
    return normalized == 'IN_PARKING' ||
        normalized == 'WAIT_PAYMENT' ||
        normalized == 'UNPAID' ||
        normalized == 'DEBT';
  }

  bool _isDebtStatus(String value) {
    final normalized = _normalizeStatus(value);
    return normalized == 'WAIT_PAYMENT' ||
        normalized == 'UNPAID' ||
        normalized == 'DEBT';
  }

  bool _isPaidStatus(String value) {
    return _normalizeStatus(value) == 'PAID';
  }

  List<ParkingSessionDto> get _selectedPlateSessions {
    final selectedPlate = _selectedPlateLabel.trim().toUpperCase();
    final selectedCompact = _compactPlate(selectedPlate);

    final matched = _sessions.where((session) {
      if (selectedPlate == '--' || selectedCompact.isEmpty) return true;
      return _compactPlate(session.licensePlate) == selectedCompact;
    }).toList();

    matched.sort((a, b) {
      final aTime = a.timeIn ?? DateTime.fromMillisecondsSinceEpoch(0);
      final bTime = b.timeIn ?? DateTime.fromMillisecondsSinceEpoch(0);
      return bTime.compareTo(aTime);
    });

    return matched;
  }

  List<ParkingSessionDto> get _selectedDebtSessions {
    return _selectedPlateSessions.where((session) {
      return _isDebtStatus(session.status);
    }).toList();
  }

  List<ParkingSessionDto> get _selectedPaidSessions {
    return _selectedPlateSessions.where((session) {
      return _isPaidStatus(session.status);
    }).toList();
  }

  List<ParkingSessionDto> get _selectedHistorySessions {
    return _selectedPlateSessions.where((session) {
      return _isDebtStatus(session.status) || _isPaidStatus(session.status);
    }).toList();
  }

  double get _selectedTotalDebt {
    return _selectedDebtSessions.fold<double>(0, (sum, session) {
      final amount = session.amount;
      if (amount <= 0) return sum;
      return sum + amount;
    });
  }

  ParkingSessionDto? get _latestActiveSession {
    final active = _sessions.where((session) {
      return _isActiveSessionStatus(session.status);
    }).toList();

    if (active.isEmpty) return null;

    active.sort((a, b) {
      final aPriority = _normalizeStatus(a.status) == 'WAIT_PAYMENT' ? 1 : 0;
      final bPriority = _normalizeStatus(b.status) == 'WAIT_PAYMENT' ? 1 : 0;
      if (aPriority != bPriority) return bPriority.compareTo(aPriority);

      final aTime = a.timeIn ?? DateTime.fromMillisecondsSinceEpoch(0);
      final bTime = b.timeIn ?? DateTime.fromMillisecondsSinceEpoch(0);
      return bTime.compareTo(aTime);
    });

    return active.first;
  }

  ParkingSessionDto? get _selectedActiveSession {
    final selectedPlate = _selectedPlateLabel.trim().toUpperCase();
    if (selectedPlate == '--') return _latestActiveSession;
    final selectedCompact = _compactPlate(selectedPlate);

    final matched = _sessions.where((session) {
      return _compactPlate(session.licensePlate) == selectedCompact &&
          _isActiveSessionStatus(session.status);
    }).toList();

    if (matched.isEmpty) return null;

    matched.sort((a, b) {
      final aPriority = _normalizeStatus(a.status) == 'WAIT_PAYMENT' ? 1 : 0;
      final bPriority = _normalizeStatus(b.status) == 'WAIT_PAYMENT' ? 1 : 0;
      if (aPriority != bPriority) return bPriority.compareTo(aPriority);

      final aTime = a.timeIn ?? DateTime.fromMillisecondsSinceEpoch(0);
      final bTime = b.timeIn ?? DateTime.fromMillisecondsSinceEpoch(0);
      return bTime.compareTo(aTime);
    });

    return matched.first;
  }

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
    final end = to?.toLocal() ?? DateTime.now();
    final start = from.toLocal();
    var diff = end.difference(start);
    if (diff.isNegative) diff = Duration.zero;

    final hours = diff.inHours;
    final minutes = diff.inMinutes % 60;
    if (hours > 0) {
      return '$hours'
          'h ${minutes.toString().padLeft(2, '0')}m';
    }
    return '${minutes}m';
  }

  String _formatCurrency(num value) {
    final amount = value.round();
    final digits = amount.toString();
    final formatted = digits.replaceAllMapped(
      RegExp(r'\B(?=(\d{3})+(?!\d))'),
      (match) => ',',
    );
    return '$formattedđ';
  }

  String _activeStatusLabel(String rawStatus) {
    switch (_normalizeStatus(rawStatus)) {
      case 'WAIT_PAYMENT':
        return 'CHỜ THANH TOÁN';
      case 'IN_PARKING':
        return 'XE ĐANG TRONG BÃI';
      case 'DEBT':
        return 'CÒN CÔNG NỢ';
      case 'UNPAID':
        return 'CHƯA THANH TOÁN';
      default:
        return 'ĐANG XỬ LÝ';
    }
  }

  String _historyStatusLabel(String rawStatus) {
    switch (_normalizeStatus(rawStatus)) {
      case 'WAIT_PAYMENT':
      case 'UNPAID':
        return 'CHƯA TRẢ';
      case 'DEBT':
        return 'CÔNG NỢ';
      case 'PAID':
        return 'ĐÃ TRẢ';
      default:
        return 'KHÁC';
    }
  }

  Color _historyStatusColor(String rawStatus) {
    if (_isDebtStatus(rawStatus)) return AppColors.warning;
    if (_isPaidStatus(rawStatus)) return AppColors.success;
    return AppColors.textSecondary;
  }

  String _historyAmountLabel(ParkingSessionDto session) {
    final amount = _formatCurrency(session.amount);
    if (_isDebtStatus(session.status)) return 'Nợ $amount';
    if (_isPaidStatus(session.status)) return '-$amount';
    return amount;
  }

  String _historyDetails(ParkingSessionDto session) {
    final date = _formatDate(session.timeIn);
    final start = _formatTime(session.timeIn);
    final end = _formatTime(session.timeOut);
    final duration = _formatDuration(session.timeIn, session.timeOut);
    return '$date • $start → $end • $duration';
  }

  Color _activeStatusColor(String rawStatus) {
    switch (_normalizeStatus(rawStatus)) {
      case 'WAIT_PAYMENT':
      case 'UNPAID':
      case 'DEBT':
        return AppColors.warning;
      case 'IN_PARKING':
        return AppColors.success;
      default:
        return AppColors.textSecondary;
    }
  }

  @override
  void initState() {
    super.initState();
    _loadProfile();
    _loadSessions();
    _sessionRefreshTimer = Timer.periodic(const Duration(seconds: 10), (_) {
      _loadSessions(silent: true);
      if (mounted) {
        setState(() {});
      }
    });
  }

  @override
  void dispose() {
    _sessionRefreshTimer?.cancel();
    super.dispose();
  }

  Future<void> _loadProfile() async {
    if (!mounted) return;

    setState(() {
      _isLoadingProfile = true;
      _profileError = null;
    });

    try {
      final profile = await _userService.getMyProfile();
      if (!mounted) return;

      final fullName = profile.fullName.trim();
      final vehicles = profile.vehicles;

      setState(() {
        _displayName = fullName.isEmpty ? 'Bạn' : fullName;
        _vehicles = vehicles;
        if (_selectedPlateIndex >= vehicles.length) {
          _selectedPlateIndex = 0;
        }
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _profileError = e.toString();
      });
    } finally {
      if (mounted) {
        setState(() {
          _isLoadingProfile = false;
        });
      }
    }
  }

  Future<void> _loadSessions({bool silent = false}) async {
    if (!mounted) return;

    if (!silent) {
      setState(() {
        _isLoadingSessions = true;
        _sessionsError = null;
      });
    }

    try {
      final sessions = await _userService.listMySessions(limit: 500);
      if (!mounted) return;

      setState(() {
        _sessions = sessions;
        _sessionsError = null;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _sessionsError = e.toString();
      });
    } finally {
      if (mounted && !silent) {
        setState(() {
          _isLoadingSessions = false;
        });
      }
    }
  }

  Future<void> _openPaymentForSession(ParkingSessionDto session) async {
    final status = _normalizeStatus(session.status);
    final canPay = _isDebtStatus(status);

    if (!canPay) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text(
            'Xe chưa ở trạng thái thanh toán, vui lòng quét xe ra trước',
          ),
        ),
      );
      return;
    }

    final paid = await Navigator.push<bool>(
      context,
      MaterialPageRoute(builder: (_) => QrPaymentScreen(session: session)),
    );

    if (!mounted) return;
    await _loadSessions(silent: false);

    if (paid == true && mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Đã thanh toán, dữ liệu đã được cập nhật'),
        ),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    final activeSession = _selectedActiveSession;
    final activeStatus = activeSession?.status ?? 'INACTIVE';
    final activeStatusColor = _activeStatusColor(activeStatus);
    final activeStatusLabel = _activeStatusLabel(activeStatus);
    final selectedHistorySessions = _selectedHistorySessions;
    final selectedDebtSessions = _selectedDebtSessions;
    final selectedPaidSessions = _selectedPaidSessions;
    final totalDebt = _selectedTotalDebt;
    final currentPlate = activeSession == null
        ? _selectedPlateLabel
        : (_selectedPlateLabel == '--'
              ? activeSession.licensePlate
              : _selectedPlateLabel);
    final timeIn = _formatTime(activeSession?.timeIn);
    final duration = _formatDuration(
      activeSession?.timeIn,
      activeSession?.timeOut,
    );
    final totalDebtText = _formatCurrency(totalDebt);

    return SizedBox.expand(
      child: ColoredBox(
        color: AppColors.background,
        child: SingleChildScrollView(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              // Blue gradient header section
              Container(
                width: double.infinity,
                decoration: const BoxDecoration(
                  gradient: LinearGradient(
                    colors: [Color(0xFF3A8FE2), Color(0xFF1A6BC4)],
                    begin: Alignment.topCenter,
                    end: Alignment.bottomCenter,
                  ),
                ),
                child: SafeArea(
                  bottom: false,
                  child: Padding(
                    padding: const EdgeInsets.fromLTRB(20, 16, 20, 20),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        // User row
                        Row(
                          children: [
                            // Avatar
                            Container(
                              width: 50,
                              height: 50,
                              decoration: BoxDecoration(
                                color: Colors.white.withValues(alpha: 0.25),
                                shape: BoxShape.circle,
                                border: Border.all(
                                  color: Colors.white.withValues(alpha: 0.4),
                                  width: 2,
                                ),
                              ),
                              child: ClipOval(
                                child: Center(
                                  child: Icon(
                                    Icons.person,
                                    size: 28,
                                    color: Colors.white.withValues(alpha: 0.8),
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
                                    'Chào buổi sáng',
                                    style: TextStyle(
                                      color: Colors.white.withValues(
                                        alpha: 0.8,
                                      ),
                                      fontSize: 13,
                                    ),
                                  ),
                                  Row(
                                    children: [
                                      Flexible(
                                        child: Text(
                                          '$_displayName ',
                                          maxLines: 1,
                                          overflow: TextOverflow.ellipsis,
                                          style: const TextStyle(
                                            color: Colors.white,
                                            fontSize: 18,
                                            fontWeight: FontWeight.bold,
                                          ),
                                        ),
                                      ),
                                      const Text(
                                        '👋',
                                        style: TextStyle(fontSize: 18),
                                      ),
                                    ],
                                  ),
                                ],
                              ),
                            ),
                            const SizedBox(width: 12),
                            // Notification bell
                            GestureDetector(
                              onTap: () => Navigator.push(
                                context,
                                MaterialPageRoute(
                                  builder: (_) => const NotificationsScreen(),
                                ),
                              ),
                              child: Container(
                                width: 44,
                                height: 44,
                                decoration: BoxDecoration(
                                  color: Colors.white.withValues(alpha: 0.2),
                                  shape: BoxShape.circle,
                                ),
                                child: const Icon(
                                  Icons.notifications_outlined,
                                  color: Colors.white,
                                  size: 24,
                                ),
                              ),
                            ),
                          ],
                        ),
                        const SizedBox(height: 20),

                        // Active parking card
                        GestureDetector(
                          onTap: () {
                            if (activeSession != null) {
                              Navigator.push(
                                context,
                                MaterialPageRoute(
                                  builder: (context) => VehicleDetailScreen(session: activeSession),
                                ),
                              );
                            }
                          },
                          child: Container(
                            width: double.infinity,
                            padding: const EdgeInsets.all(16),
                            decoration: BoxDecoration(
                              color: Colors.white,
                              borderRadius: BorderRadius.circular(16),
                              boxShadow: [
                                BoxShadow(
                                  color: Colors.black.withValues(alpha: 0.1),
                                  blurRadius: 12,
                                  offset: const Offset(0, 4),
                                ),
                              ],
                            ),
                            child: Column(
                            children: [
                              Row(
                                children: [
                                  // Status badge
                                  Container(
                                    padding: const EdgeInsets.symmetric(
                                      horizontal: 10,
                                      vertical: 4,
                                    ),
                                    decoration: BoxDecoration(
                                      color: const Color(0xFFE8F5E9),
                                      borderRadius: BorderRadius.circular(12),
                                    ),
                                    child: Row(
                                      mainAxisSize: MainAxisSize.min,
                                      children: [
                                        Container(
                                          width: 6,
                                          height: 6,
                                          decoration: BoxDecoration(
                                            color: activeStatusColor,
                                            shape: BoxShape.circle,
                                          ),
                                        ),
                                        const SizedBox(width: 4),
                                        Text(
                                          activeStatusLabel,
                                          style: TextStyle(
                                            fontSize: 10,
                                            fontWeight: FontWeight.bold,
                                            color: activeStatusColor,
                                            letterSpacing: 0.3,
                                          ),
                                        ),
                                      ],
                                    ),
                                  ),
                                  const Spacer(),
                                  Text(
                                    'Session #${activeSession?.id ?? '-'}',
                                    style: TextStyle(
                                      fontSize: 13,
                                      color: AppColors.textSecondary,
                                    ),
                                  ),
                                ],
                              ),
                              const SizedBox(height: 12),
                              Row(
                                children: [
                                  Column(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.start,
                                    children: [
                                      Text(
                                        currentPlate,
                                        style: const TextStyle(
                                          fontSize: 28,
                                          fontWeight: FontWeight.bold,
                                          color: AppColors.primary,
                                          letterSpacing: 1,
                                        ),
                                      ),
                                      const SizedBox(height: 2),
                                      Text(
                                        'Vào lúc: $timeIn',
                                        style: TextStyle(
                                          fontSize: 13,
                                          color: AppColors.textSecondary,
                                        ),
                                      ),
                                    ],
                                  ),
                                  const Spacer(),
                                  Column(
                                    crossAxisAlignment: CrossAxisAlignment.end,
                                    children: [
                                      Text(
                                        duration,
                                        style: TextStyle(
                                          fontSize: 24,
                                          fontWeight: FontWeight.bold,
                                          color: AppColors.textPrimary,
                                        ),
                                      ),
                                      Text(
                                        'Thời gian đỗ',
                                        style: TextStyle(
                                          fontSize: 12,
                                          color: AppColors.textSecondary,
                                        ),
                                      ),
                                    ],
                                  ),
                                ],
                              ),
                              const SizedBox(height: 14),
                              const Divider(height: 1),
                              const SizedBox(height: 14),
                              Row(
                                children: [
                                  Column(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.start,
                                    children: [
                                      Text(
                                        'TỔNG CẦN THANH TOÁN',
                                        style: TextStyle(
                                          fontSize: 11,
                                          fontWeight: FontWeight.w600,
                                          color: AppColors.textSecondary,
                                          letterSpacing: 0.3,
                                        ),
                                      ),
                                      const SizedBox(height: 2),
                                      Text(
                                        totalDebtText,
                                        style: TextStyle(
                                          fontSize: 24,
                                          fontWeight: FontWeight.bold,
                                          color: totalDebt > 0
                                              ? AppColors.warning
                                              : AppColors.textPrimary,
                                        ),
                                      ),
                                    ],
                                  ),
                                  const Spacer(),
                                  Container(
                                    padding: const EdgeInsets.symmetric(
                                      horizontal: 12,
                                      vertical: 8,
                                    ),
                                    decoration: BoxDecoration(
                                      color: AppColors.primary.withValues(
                                        alpha: 0.08,
                                      ),
                                      borderRadius: BorderRadius.circular(12),
                                    ),
                                    child: const Text(
                                      'Chọn phiên bên dưới để thanh toán',
                                      style: TextStyle(
                                        fontSize: 12,
                                        color: AppColors.primary,
                                        fontWeight: FontWeight.w600,
                                      ),
                                    ),
                                  ),
                                ],
                              ),
                              if (totalDebt > 0) ...[
                                const SizedBox(height: 12),
                                Container(
                                  width: double.infinity,
                                  padding: const EdgeInsets.symmetric(
                                    horizontal: 12,
                                    vertical: 10,
                                  ),
                                  decoration: BoxDecoration(
                                    color: AppColors.warning.withValues(
                                      alpha: 0.12,
                                    ),
                                    borderRadius: BorderRadius.circular(10),
                                  ),
                                  child: Row(
                                    children: [
                                      const Icon(
                                        Icons.warning_amber_rounded,
                                        size: 18,
                                        color: AppColors.warning,
                                      ),
                                      const SizedBox(width: 8),
                                      Expanded(
                                        child: Text(
                                          'Tổng công nợ: $totalDebtText (${selectedDebtSessions.length} phiên chưa trả)',
                                          style: const TextStyle(
                                            fontSize: 12,
                                            color: AppColors.warning,
                                            fontWeight: FontWeight.w700,
                                          ),
                                        ),
                                      ),
                                    ],
                                  ),
                                ),
                              ],
                            ],
                          ),
                        ),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
              if (_sessionsError != null)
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
                      _sessionsError!,
                      style: const TextStyle(
                        color: AppColors.error,
                        fontSize: 12,
                        fontWeight: FontWeight.w500,
                      ),
                    ),
                  ),
                ),
              if (_isLoadingSessions)
                const Padding(
                  padding: EdgeInsets.only(top: 10),
                  child: Center(
                    child: SizedBox(
                      width: 18,
                      height: 18,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    ),
                  ),
                ),
              const SizedBox(height: 24),

              // MY PLATES section
              Padding(
                padding: const EdgeInsets.symmetric(horizontal: 20),
                child: Row(
                  children: [
                    const Text(
                      'MY PLATES',
                      style: TextStyle(
                        fontSize: 14,
                        fontWeight: FontWeight.bold,
                        color: AppColors.textPrimary,
                        letterSpacing: 0.5,
                      ),
                    ),
                    const Spacer(),
                    GestureDetector(
                      onTap: () async {
                        await Navigator.push(
                          context,
                          MaterialPageRoute(
                            builder: (_) => const LicensePlatesScreen(),
                          ),
                        );
                        if (!mounted) return;
                        _loadProfile();
                      },
                      child: const Text(
                        'Thêm mới',
                        style: TextStyle(
                          fontSize: 13,
                          fontWeight: FontWeight.w600,
                          color: AppColors.primary,
                        ),
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 12),
              if (_profileError != null && _vehicles.isEmpty)
                Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 20),
                  child: GestureDetector(
                    onTap: _loadProfile,
                    child: Container(
                      width: double.infinity,
                      padding: const EdgeInsets.all(10),
                      decoration: BoxDecoration(
                        color: AppColors.errorLight,
                        borderRadius: BorderRadius.circular(10),
                      ),
                      child: Text(
                        '$_profileError. Chạm để thử lại',
                        style: const TextStyle(
                          color: AppColors.error,
                          fontSize: 12,
                          fontWeight: FontWeight.w500,
                        ),
                      ),
                    ),
                  ),
                ),
              if (_profileError != null && _vehicles.isEmpty)
                const SizedBox(height: 12),
              if (_isLoadingProfile && _vehicles.isEmpty)
                const Padding(
                  padding: EdgeInsets.symmetric(vertical: 24),
                  child: Center(child: CircularProgressIndicator()),
                )
              else if (_vehicles.isEmpty)
                const Padding(
                  padding: EdgeInsets.symmetric(horizontal: 20, vertical: 10),
                  child: Text(
                    'Bạn chưa có biển số nào',
                    style: TextStyle(
                      color: AppColors.textSecondary,
                      fontSize: 13,
                    ),
                  ),
                )
              else
                SizedBox(
                  height: 42,
                  child: ListView.separated(
                    scrollDirection: Axis.horizontal,
                    padding: const EdgeInsets.symmetric(horizontal: 20),
                    itemCount: _vehicles.length,
                    separatorBuilder: (_, __) => const SizedBox(width: 10),
                    itemBuilder: (context, index) {
                      final vehicle = _vehicles[index];
                      final selected = _selectedPlateIndex == index;

                      final isMotorbike = vehicle.vehicleType == 'motorbike' || vehicle.vehicleType == 'motorcycle';
                      final isBus = vehicle.vehicleType == 'bus';
                      final isTruck = vehicle.vehicleType == 'truck';
                      final iconData = isMotorbike
                          ? Icons.two_wheeler
                          : isBus
                              ? Icons.directions_bus
                              : isTruck
                                  ? Icons.local_shipping
                                  : Icons.directions_car;

                      return GestureDetector(
                        onTap: () =>
                            setState(() => _selectedPlateIndex = index),
                        child: Container(
                          padding: const EdgeInsets.symmetric(horizontal: 16),
                          decoration: BoxDecoration(
                            color: selected
                                ? AppColors.primary.withValues(alpha: 0.1)
                                : Colors.white,
                            borderRadius: BorderRadius.circular(21),
                            border: Border.all(
                              color: selected
                                  ? AppColors.primary
                                  : AppColors.divider,
                            ),
                          ),
                          child: Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              Icon(
                                iconData,
                                size: isMotorbike ? 18 : 16,
                                color: selected
                                    ? AppColors.primary
                                    : AppColors.textSecondary,
                              ),
                              const SizedBox(width: 6),
                              Text(
                                vehicle.licensePlate,
                                style: TextStyle(
                                  fontSize: 14,
                                  fontWeight: FontWeight.w600,
                                  color: selected
                                      ? AppColors.primary
                                      : AppColors.textPrimary,
                                ),
                              ),
                            ],
                          ),
                        ),
                      );
                    },
                  ),
                ),
              const SizedBox(height: 28),

              // LỊCH SỬ GẦN ĐÂY
              Padding(
                padding: const EdgeInsets.symmetric(horizontal: 20),
                child: Row(
                  children: [
                    Text(
                      _selectedPlateLabel == '--'
                          ? 'LỊCH SỬ PHIÊN ĐỖ'
                          : 'LỊCH SỬ ${_selectedPlateLabel.toUpperCase()}',
                      style: TextStyle(
                        fontSize: 14,
                        fontWeight: FontWeight.bold,
                        color: AppColors.textPrimary,
                        letterSpacing: 0.3,
                      ),
                    ),
                    const Spacer(),
                    Text(
                      '${selectedHistorySessions.length} phiên',
                      style: const TextStyle(
                        fontSize: 13,
                        fontWeight: FontWeight.w600,
                        color: AppColors.primary,
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 12),
              Padding(
                padding: const EdgeInsets.symmetric(horizontal: 20),
                child: Row(
                  children: [
                    Expanded(
                      child: Container(
                        padding: const EdgeInsets.all(12),
                        decoration: BoxDecoration(
                          color: AppColors.warning.withValues(alpha: 0.1),
                          borderRadius: BorderRadius.circular(12),
                        ),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            const Text(
                              'Chưa trả',
                              style: TextStyle(
                                color: AppColors.warning,
                                fontSize: 12,
                                fontWeight: FontWeight.w700,
                              ),
                            ),
                            const SizedBox(height: 4),
                            Text(
                              '${selectedDebtSessions.length} phiên',
                              style: const TextStyle(
                                fontSize: 13,
                                fontWeight: FontWeight.w700,
                                color: AppColors.textPrimary,
                              ),
                            ),
                            Text(
                              totalDebtText,
                              style: const TextStyle(
                                fontSize: 13,
                                fontWeight: FontWeight.w700,
                                color: AppColors.warning,
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Container(
                        padding: const EdgeInsets.all(12),
                        decoration: BoxDecoration(
                          color: AppColors.success.withValues(alpha: 0.1),
                          borderRadius: BorderRadius.circular(12),
                        ),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            const Text(
                              'Đã trả',
                              style: TextStyle(
                                color: AppColors.success,
                                fontSize: 12,
                                fontWeight: FontWeight.w700,
                              ),
                            ),
                            const SizedBox(height: 4),
                            Text(
                              '${selectedPaidSessions.length} phiên',
                              style: const TextStyle(
                                fontSize: 13,
                                fontWeight: FontWeight.w700,
                                color: AppColors.textPrimary,
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 10),
              if (selectedHistorySessions.isEmpty)
                const Padding(
                  padding: EdgeInsets.symmetric(horizontal: 20, vertical: 6),
                  child: Text(
                    'Biển số này chưa có lịch sử thanh toán',
                    style: TextStyle(
                      color: AppColors.textSecondary,
                      fontSize: 13,
                    ),
                  ),
                )
              else
                ...selectedHistorySessions.map((session) {
                  return Padding(
                    padding: const EdgeInsets.only(bottom: 10),
                    child: _buildHistoryItem(session),
                  );
                }),
              const SizedBox(height: 20),
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildHistoryItem(ParkingSessionDto session) {
    final status = _historyStatusLabel(session.status);
    final statusColor = _historyStatusColor(session.status);
    final canPay = _isDebtStatus(session.status);

    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 20),
      child: GestureDetector(
        onTap: () {
          Navigator.push(
            context,
            MaterialPageRoute(
              builder: (context) => VehicleDetailScreen(session: session),
            ),
          );
        },
        child: Container(
          padding: const EdgeInsets.all(16),
          decoration: BoxDecoration(
            color: Colors.white,
            borderRadius: BorderRadius.circular(16),
            boxShadow: [
              BoxShadow(
                color: Colors.black.withValues(alpha: 0.04),
                blurRadius: 8,
                offset: const Offset(0, 2),
              ),
            ],
          ),
          child: Row(
            children: [
              Container(
                width: 48,
                height: 48,
                decoration: BoxDecoration(
                  color: AppColors.greyBackground,
                  borderRadius: BorderRadius.circular(14),
                ),
                child: const Center(
                  child: Text(
                    'P',
                    style: TextStyle(
                      fontSize: 22,
                      fontWeight: FontWeight.bold,
                      color: AppColors.primary,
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
                      'Phiên #${session.id}',
                      style: const TextStyle(
                        fontSize: 15,
                        fontWeight: FontWeight.bold,
                      ),
                    ),
                    const SizedBox(height: 3),
                    Text(
                      _historyDetails(session),
                      style: const TextStyle(
                        fontSize: 12,
                        color: AppColors.textSecondary,
                      ),
                    ),
                    if (canPay) ...[
                      const SizedBox(height: 6),
                      const Text(
                        'Chạm để thanh toán phiên này',
                        style: TextStyle(
                          fontSize: 11,
                          color: AppColors.primary,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    ],
                  ],
                ),
              ),
              Column(
                crossAxisAlignment: CrossAxisAlignment.end,
                children: [
                  Text(
                    _historyAmountLabel(session),
                    style: TextStyle(
                      fontSize: 15,
                      fontWeight: FontWeight.bold,
                      color: canPay ? AppColors.warning : AppColors.textPrimary,
                    ),
                  ),
                  const SizedBox(height: 3),
                  Text(
                    status,
                    style: TextStyle(
                      fontSize: 12,
                      fontWeight: FontWeight.w500,
                      color: statusColor,
                    ),
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}
