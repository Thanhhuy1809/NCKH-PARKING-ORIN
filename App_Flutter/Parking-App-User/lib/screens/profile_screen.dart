import 'package:flutter/material.dart';
import '../constants/app_colors.dart';
import '../models/backend/user_profile_dto.dart';
import '../models/backend/user_vehicle_dto.dart';
import '../services/backend_auth_service.dart';
import '../services/backend_http_client.dart';
import '../services/backend_user_service.dart';
import 'license_plates_screen.dart';
import 'login_screen.dart';
import 'notifications_screen.dart';
import 'transaction_history_screen.dart';
import 'wallet_screen.dart';

class ProfileScreen extends StatefulWidget {
  const ProfileScreen({super.key});

  @override
  State<ProfileScreen> createState() => _ProfileScreenState();
}

class _ProfileScreenState extends State<ProfileScreen> {
  late Future<UserProfileDto> _profileFuture;
  bool _handledAuthError = false;
  bool _isLoggingOut = false;

  // Thống kê gửi xe thật từ API
  Map<String, int> _stats = {
    'total_sessions': 0,
    'total_paid': 0,
    'currently_parking': 0,
  };

  @override
  void initState() {
    super.initState();
    _profileFuture = BackendUserService.instance.getMyProfile();
    _loadStats();
  }

  Future<void> _loadStats() async {
    try {
      final stats = await BackendUserService.instance.getMyStats();
      if (mounted) setState(() => _stats = stats);
    } catch (_) {
      // Stats fail silently — profile screen vẫn hiển thị bình thường
    }
  }

  void _reload() {
    setState(() {
      _profileFuture = BackendUserService.instance.getMyProfile();
    });
  }

  Future<void> _openLicensePlates() async {
    await Navigator.push(
      context,
      MaterialPageRoute(builder: (_) => const LicensePlatesScreen()),
    );
    if (!mounted) return;
    _reload();
  }

  Future<void> _logout() async {
    if (_isLoggingOut) return;

    setState(() {
      _isLoggingOut = true;
    });

    try {
      await BackendAuthService.instance.logout();
      if (!mounted) return;

      Navigator.of(context).pushAndRemoveUntil(
        MaterialPageRoute(builder: (_) => const LoginScreen()),
        (_) => false,
      );
    } catch (_) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Đăng xuất thất bại, vui lòng thử lại')),
      );
      setState(() {
        _isLoggingOut = false;
      });
    }
  }

  Future<void> _confirmLogout() async {
    if (_isLoggingOut) return;

    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) {
        return AlertDialog(
          title: const Text('Đăng xuất'),
          content: const Text('Bạn có chắc muốn đăng xuất tài khoản này?'),
          actions: [
            TextButton(
              onPressed: () => Navigator.of(ctx).pop(false),
              child: const Text('Hủy'),
            ),
            FilledButton(
              onPressed: () => Navigator.of(ctx).pop(true),
              child: const Text('Đăng xuất'),
            ),
          ],
        );
      },
    );

    if (confirmed == true) {
      await _logout();
    }
  }

  String _formatVietnamPhoneForDisplay(String raw) {
    final digits = raw.replaceAll(RegExp(r'\D'), '');
    if (digits.isEmpty) return '';

    var local = digits;
    if (digits.startsWith('84') && digits.length >= 9) {
      local = '0${digits.substring(2)}';
    }

    if (local.length == 10) {
      return '${local.substring(0, 4)} ${local.substring(4, 7)} ${local.substring(7)}';
    }

    if (local.length == 11) {
      return '${local.substring(0, 5)} ${local.substring(5, 8)} ${local.substring(8)}';
    }

    return local;
  }

  String _formatPlateForDisplay(String plate) {
    final trimmed = plate.trim();
    final parts = trimmed.split('-');
    if (parts.length == 2) {
      return '${parts[0].trim()} - ${parts[1].trim()}';
    }
    return trimmed;
  }

  String _initialFromName(String fullName) {
    final trimmed = fullName.trim();
    if (trimmed.isEmpty) return 'U';
    return trimmed.substring(0, 1).toUpperCase();
  }

  @override
  Widget build(BuildContext context) {
    return FutureBuilder<UserProfileDto>(
      future: _profileFuture,
      builder: (context, snapshot) {
        if (snapshot.hasError) {
          final error = snapshot.error;
          if (!_handledAuthError &&
              error is BackendException &&
              error.statusCode == 401) {
            _handledAuthError = true;
            WidgetsBinding.instance.addPostFrameCallback((_) async {
              await BackendAuthService.instance.logout();
              if (!context.mounted) return;
              Navigator.of(context).pushAndRemoveUntil(
                MaterialPageRoute(builder: (_) => const LoginScreen()),
                (_) => false,
              );
            });
          }
        }

        final profile = snapshot.data;
        final fullName = profile?.fullName ?? '';
        final phone = profile?.phone ?? '';
        final vehicles = profile?.vehicles ?? <UserVehicleDto>[];

        final displayName = fullName.trim().isNotEmpty
            ? fullName.trim()
            : (snapshot.connectionState == ConnectionState.waiting
                  ? 'Đang tải...'
                  : 'Tài khoản');
        final displayPhone = phone.trim().isNotEmpty
            ? _formatVietnamPhoneForDisplay(phone)
            : '';
        final avatarLetter = fullName.trim().isNotEmpty
            ? _initialFromName(fullName)
            : 'U';

        Widget platesBody;
        if (snapshot.connectionState == ConnectionState.waiting &&
            profile == null) {
          platesBody = const Padding(
            padding: EdgeInsets.symmetric(horizontal: 20),
            child: Center(
              child: Padding(
                padding: EdgeInsets.symmetric(vertical: 12),
                child: CircularProgressIndicator(),
              ),
            ),
          );
        } else if (snapshot.hasError) {
          final message = (snapshot.error is BackendException)
              ? (snapshot.error as BackendException).message
              : 'Không tải được dữ liệu';
          platesBody = Padding(
            padding: const EdgeInsets.symmetric(horizontal: 20),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  message,
                  style: const TextStyle(
                    fontSize: 13,
                    color: AppColors.textSecondary,
                  ),
                ),
                const SizedBox(height: 8),
                GestureDetector(
                  onTap: _reload,
                  child: const Text(
                    'Tải lại',
                    style: TextStyle(
                      fontSize: 13,
                      fontWeight: FontWeight.w600,
                      color: AppColors.primary,
                    ),
                  ),
                ),
              ],
            ),
          );
        } else if (vehicles.isEmpty) {
          platesBody = const Padding(
            padding: EdgeInsets.symmetric(horizontal: 20),
            child: Text(
              'Chưa có biển số xe',
              style: TextStyle(fontSize: 13, color: AppColors.textSecondary),
            ),
          );
        } else {
          platesBody = Column(
            children: [
              for (int i = 0; i < vehicles.length; i++) ...[
                if (i > 0) const SizedBox(height: 10),
                _buildPlateItem(
                  _formatPlateForDisplay(vehicles[i].licensePlate),
                ),
              ],
            ],
          );
        }

        return SizedBox.expand(
          child: ColoredBox(
            color: AppColors.background,
            child: SingleChildScrollView(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  // Blue gradient header
                  Container(
                    width: double.infinity,
                    decoration: const BoxDecoration(
                      gradient: LinearGradient(
                        colors: [Color(0xFF3A8FE2), Color(0xFF1A6BC4)],
                        begin: Alignment.topCenter,
                        end: Alignment.bottomCenter,
                      ),
                      borderRadius: BorderRadius.only(
                        bottomLeft: Radius.circular(28),
                        bottomRight: Radius.circular(28),
                      ),
                    ),
                    child: SafeArea(
                      bottom: false,
                      child: Padding(
                        padding: const EdgeInsets.fromLTRB(20, 16, 20, 32),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            // Top bar
                            Row(
                              children: [
                                const Text(
                                  'Tài khoản',
                                  style: TextStyle(
                                    color: Colors.white,
                                    fontSize: 20,
                                    fontWeight: FontWeight.bold,
                                  ),
                                ),
                                const Spacer(),
                                GestureDetector(
                                  onTap: () {
                                    Navigator.push(
                                      context,
                                      MaterialPageRoute(
                                        builder: (_) =>
                                            const NotificationsScreen(),
                                      ),
                                    );
                                  },
                                  child: const Icon(
                                    Icons.notifications_outlined,
                                    color: Colors.white,
                                    size: 24,
                                  ),
                                ),
                              ],
                            ),
                            const SizedBox(height: 24),
                            // Avatar + name row
                            Row(
                              children: [
                                Container(
                                  width: 70,
                                  height: 70,
                                  decoration: BoxDecoration(
                                    color: Colors.white,
                                    shape: BoxShape.circle,
                                    border: Border.all(
                                      color: Colors.white.withValues(
                                        alpha: 0.5,
                                      ),
                                      width: 3,
                                    ),
                                  ),
                                  child: Center(
                                    child: Text(
                                      avatarLetter,
                                      style: const TextStyle(
                                        fontSize: 28,
                                        fontWeight: FontWeight.bold,
                                        color: AppColors.primary,
                                      ),
                                    ),
                                  ),
                                ),
                                const SizedBox(width: 16),
                                Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Text(
                                      displayName,
                                      style: const TextStyle(
                                        color: Colors.white,
                                        fontSize: 20,
                                        fontWeight: FontWeight.bold,
                                      ),
                                    ),
                                    const SizedBox(height: 4),
                                    if (displayPhone.isNotEmpty)
                                      Text(
                                        displayPhone,
                                        style: TextStyle(
                                          color: Colors.white.withValues(
                                            alpha: 0.8,
                                          ),
                                          fontSize: 14,
                                        ),
                                      ),
                                  ],
                                ),
                              ],
                            ),
                          ],
                        ),
                      ),
                    ),
                  ),

                  // Stats card - overlapping the header
                  Transform.translate(
                    offset: const Offset(0, -20),
                    child: Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 28),
                      child: Container(
                        width: double.infinity,
                        padding: const EdgeInsets.symmetric(
                          vertical: 16,
                          horizontal: 8,
                        ),
                        decoration: BoxDecoration(
                          color: Colors.white,
                          borderRadius: BorderRadius.circular(16),
                          boxShadow: [
                            BoxShadow(
                              color: Colors.black.withValues(alpha: 0.08),
                              blurRadius: 12,
                              offset: const Offset(0, 4),
                            ),
                          ],
                        ),
                        child: Row(
                          children: [
                            _buildStatItem('${_stats['total_sessions']}', 'Lần gửi'),
                            _buildDivider(),
                            _buildStatItem('${_stats['total_paid']}', 'Đã TT'),
                            _buildDivider(),
                            _buildStatItem('${_stats['currently_parking']}', 'Đang gửi'),
                          ],
                        ),
                      ),
                    ),
                  ),
                  const SizedBox(height: 4),

                  // Biển số của tôi section
                  Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 20),
                    child: Row(
                      children: [
                        const Text(
                          'Biển số của tôi',
                          style: TextStyle(
                            fontSize: 16,
                            fontWeight: FontWeight.bold,
                            color: AppColors.textPrimary,
                          ),
                        ),
                        const Spacer(),
                        GestureDetector(
                          onTap: _openLicensePlates,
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
                  platesBody,
                  const SizedBox(height: 24),

                  // Cài đặt section
                  Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 20),
                    child: const Text(
                      'Cài đặt',
                      style: TextStyle(
                        fontSize: 16,
                        fontWeight: FontWeight.bold,
                        color: AppColors.textPrimary,
                      ),
                    ),
                  ),
                  const SizedBox(height: 12),
                  _buildSettingItem(
                    context,
                    Icons.account_balance_wallet_outlined,
                    'Ví của tôi',
                    () => Navigator.push(
                      context,
                      MaterialPageRoute(
                        builder: (_) => const WalletScreen(),
                      ),
                    ),
                    iconColor: AppColors.primary,
                  ),
                  const SizedBox(height: 10),
                  _buildSettingItem(
                    context,
                    Icons.notifications_outlined,
                    'Thông báo',
                    () => Navigator.push(
                      context,
                      MaterialPageRoute(
                        builder: (_) => const NotificationsScreen(),
                      ),
                    ),
                  ),
                  const SizedBox(height: 10),
                  _buildSettingItem(
                    context,
                    Icons.history,
                    'Lịch sử giao dịch',
                    () => Navigator.push(
                      context,
                      MaterialPageRoute(
                        builder: (_) => const TransactionHistoryScreen(),
                      ),
                    ),
                  ),
                  const SizedBox(height: 10),
                  _buildSettingItem(
                    context,
                    Icons.logout,
                    _isLoggingOut ? 'Đang đăng xuất...' : 'Đăng xuất',
                    _isLoggingOut ? null : _confirmLogout,
                    iconColor: AppColors.error,
                    textColor: AppColors.error,
                  ),
                  const SizedBox(height: 32),
                ],
              ),
            ),
          ),
        );
      },
    );
  }
}

Widget _buildStatItem(String value, String label) {
  return Expanded(
    child: Column(
      children: [
        Text(
          value,
          style: const TextStyle(
            fontSize: 22,
            fontWeight: FontWeight.bold,
            color: AppColors.primary,
          ),
        ),
        const SizedBox(height: 2),
        Text(
          label,
          style: const TextStyle(fontSize: 12, color: AppColors.textSecondary),
        ),
      ],
    ),
  );
}

Widget _buildDivider() {
  return Container(width: 1, height: 36, color: AppColors.divider);
}

Widget _buildPlateItem(String plate) {
  return Padding(
    padding: const EdgeInsets.symmetric(horizontal: 20),
    child: Container(
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 16),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(14),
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
            width: 40,
            height: 40,
            decoration: BoxDecoration(
              color: AppColors.primary.withValues(alpha: 0.1),
              borderRadius: BorderRadius.circular(10),
            ),
            child: const Icon(
              Icons.directions_car,
              color: AppColors.primary,
              size: 20,
            ),
          ),
          const SizedBox(width: 14),
          Text(
            plate,
            style: const TextStyle(
              fontSize: 17,
              fontWeight: FontWeight.bold,
              color: AppColors.textPrimary,
            ),
          ),
          const Spacer(),
          const Icon(Icons.chevron_right, color: AppColors.grey, size: 22),
        ],
      ),
    ),
  );
}

Widget _buildSettingItem(
  BuildContext context,
  IconData icon,
  String title,
  VoidCallback? onTap, {
  Color iconColor = AppColors.textSecondary,
  Color textColor = AppColors.textPrimary,
}) {
  return Padding(
    padding: const EdgeInsets.symmetric(horizontal: 20),
    child: GestureDetector(
      onTap: onTap,
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 16),
        decoration: BoxDecoration(
          color: Colors.white,
          borderRadius: BorderRadius.circular(14),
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
              width: 40,
              height: 40,
              decoration: BoxDecoration(
                color: AppColors.greyBackground,
                borderRadius: BorderRadius.circular(10),
              ),
              child: Icon(icon, color: iconColor, size: 20),
            ),
            const SizedBox(width: 14),
            Text(
              title,
              style: TextStyle(
                fontSize: 15,
                fontWeight: FontWeight.w500,
                color: textColor,
              ),
            ),
            const Spacer(),
            Icon(
              Icons.chevron_right,
              color: onTap == null ? AppColors.divider : AppColors.grey,
              size: 22,
            ),
          ],
        ),
      ),
    ),
  );
}
