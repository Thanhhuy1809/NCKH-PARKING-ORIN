import 'package:flutter/material.dart';
import '../constants/app_colors.dart';
import '../models/backend/user_vehicle_dto.dart';
import '../models/models.dart';
import '../services/backend_user_service.dart';

class LicensePlatesScreen extends StatefulWidget {
  const LicensePlatesScreen({super.key});

  @override
  State<LicensePlatesScreen> createState() => _LicensePlatesScreenState();
}

class _LicensePlatesScreenState extends State<LicensePlatesScreen> {
  final BackendUserService _userService = BackendUserService.instance;

  bool _isLoading = false;
  String? _error;
  List<UserVehicleDto> _vehicles = const [];

  @override
  void initState() {
    super.initState();
    _loadVehicles();
  }

  Future<void> _loadVehicles() async {
    if (!mounted) return;
    setState(() {
      _isLoading = true;
      _error = null;
    });

    try {
      final vehicles = await _userService.listVehicles();
      if (!mounted) return;
      setState(() {
        _vehicles = vehicles;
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

  void _showAddPlateSheet() {
    final plateController = TextEditingController();
    VehicleType selectedType = VehicleType.xeMay;

    showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      backgroundColor: Colors.transparent,
      builder: (ctx) {
        return StatefulBuilder(
          builder: (context, setSheetState) {
            final text = plateController.text
                .replaceAll(RegExp(r'[^a-zA-Z0-9]'), '')
                .toUpperCase();
            String prefix = '';
            String suffix = '';
            if (text.length > 3) {
              prefix = text.substring(0, 3);
              suffix = text.substring(3);
            } else {
              prefix = text;
            }

            return Container(
              padding: EdgeInsets.only(
                bottom: MediaQuery.of(context).viewInsets.bottom,
              ),
              decoration: const BoxDecoration(
                color: Colors.white,
                borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
              ),
              child: Padding(
                padding: const EdgeInsets.fromLTRB(24, 12, 24, 24),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Center(
                      child: Container(
                        width: 40,
                        height: 4,
                        decoration: BoxDecoration(
                          color: AppColors.greyLight,
                          borderRadius: BorderRadius.circular(2),
                        ),
                      ),
                    ),
                    const SizedBox(height: 16),
                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        const Text(
                          'Thêm biển số mới',
                          style: TextStyle(
                            fontSize: 20,
                            fontWeight: FontWeight.bold,
                          ),
                        ),
                        GestureDetector(
                          onTap: () => Navigator.pop(ctx),
                          child: const Icon(Icons.close, color: AppColors.grey),
                        ),
                      ],
                    ),
                    const SizedBox(height: 20),
                    const Text(
                      'XEM TRƯỚC BIỂN SỐ',
                      style: TextStyle(
                        fontSize: 11,
                        fontWeight: FontWeight.w600,
                        color: AppColors.textSecondary,
                        letterSpacing: 1,
                      ),
                    ),
                    const SizedBox(height: 12),
                    Center(
                      child: Container(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 40,
                          vertical: 20,
                        ),
                        decoration: BoxDecoration(
                          color: Colors.white,
                          borderRadius: BorderRadius.circular(16),
                          border: Border.all(
                            color: AppColors.textPrimary,
                            width: 2,
                          ),
                        ),
                        child: Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Text(
                              prefix.isEmpty ? '51G' : prefix,
                              style: const TextStyle(
                                fontSize: 40,
                                fontWeight: FontWeight.bold,
                                color: AppColors.textPrimary,
                              ),
                            ),
                            const Padding(
                              padding: EdgeInsets.symmetric(horizontal: 8),
                              child: Text(
                                '·',
                                style: TextStyle(
                                  fontSize: 40,
                                  fontWeight: FontWeight.bold,
                                ),
                              ),
                            ),
                            Text(
                              suffix.isEmpty ? '456.78' : suffix,
                              style: const TextStyle(
                                fontSize: 40,
                                fontWeight: FontWeight.bold,
                                color: AppColors.textPrimary,
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                    const SizedBox(height: 6),
                    const Center(
                      child: Text(
                        'VIETNAM',
                        style: TextStyle(
                          fontSize: 11,
                          color: AppColors.textSecondary,
                          letterSpacing: 2,
                        ),
                      ),
                    ),
                    const SizedBox(height: 20),
                    const Text(
                      'Số biển số',
                      style: TextStyle(
                        fontSize: 14,
                        fontWeight: FontWeight.w600,
                        color: AppColors.textPrimary,
                      ),
                    ),
                    const SizedBox(height: 8),
                    TextField(
                      controller: plateController,
                      textCapitalization: TextCapitalization.characters,
                      onChanged: (_) => setSheetState(() {}),
                      decoration: InputDecoration(
                        hintText: 'VÍ DỤ: 51G45678',
                        filled: true,
                        fillColor: AppColors.greyBackground,
                        border: OutlineInputBorder(
                          borderRadius: BorderRadius.circular(12),
                          borderSide: BorderSide.none,
                        ),
                      ),
                    ),
                    const SizedBox(height: 16),
                    const Text(
                      'Loại phương tiện',
                      style: TextStyle(
                        fontSize: 14,
                        fontWeight: FontWeight.w600,
                        color: AppColors.textPrimary,
                      ),
                    ),
                    const SizedBox(height: 8),
                    Row(
                      children: [
                        Expanded(
                          child: GestureDetector(
                            onTap: () => setSheetState(
                              () => selectedType = VehicleType.xeMay,
                            ),
                            child: Container(
                              padding: const EdgeInsets.symmetric(vertical: 14),
                              decoration: BoxDecoration(
                                color: selectedType == VehicleType.xeMay
                                    ? AppColors.primary
                                    : AppColors.greyBackground,
                                borderRadius: BorderRadius.circular(12),
                                border: Border.all(
                                  color: selectedType == VehicleType.xeMay
                                      ? AppColors.primary
                                      : AppColors.greyLight,
                                ),
                              ),
                              child: Center(
                                child: Text(
                                  'Xe máy',
                                  style: TextStyle(
                                    color: selectedType == VehicleType.xeMay
                                        ? Colors.white
                                        : AppColors.textPrimary,
                                    fontWeight: FontWeight.w600,
                                  ),
                                ),
                              ),
                            ),
                          ),
                        ),
                        const SizedBox(width: 12),
                        Expanded(
                          child: GestureDetector(
                            onTap: () => setSheetState(
                              () => selectedType = VehicleType.oTo,
                            ),
                            child: Container(
                              padding: const EdgeInsets.symmetric(vertical: 14),
                              decoration: BoxDecoration(
                                color: selectedType == VehicleType.oTo
                                    ? AppColors.primary
                                    : AppColors.greyBackground,
                                borderRadius: BorderRadius.circular(12),
                                border: Border.all(
                                  color: selectedType == VehicleType.oTo
                                      ? AppColors.primary
                                      : AppColors.greyLight,
                                ),
                              ),
                              child: Center(
                                child: Text(
                                  'Ô tô',
                                  style: TextStyle(
                                    color: selectedType == VehicleType.oTo
                                        ? Colors.white
                                        : AppColors.textPrimary,
                                    fontWeight: FontWeight.w600,
                                  ),
                                ),
                              ),
                            ),
                          ),
                        ),
                        const SizedBox(width: 12),
                        Expanded(
                          child: GestureDetector(
                            onTap: () => setSheetState(
                              () => selectedType = VehicleType.xeBus,
                            ),
                            child: Container(
                              padding: const EdgeInsets.symmetric(vertical: 14),
                              decoration: BoxDecoration(
                                color: selectedType == VehicleType.xeBus
                                    ? AppColors.primary
                                    : AppColors.greyBackground,
                                borderRadius: BorderRadius.circular(12),
                                border: Border.all(
                                  color: selectedType == VehicleType.xeBus
                                      ? AppColors.primary
                                      : AppColors.greyLight,
                                ),
                              ),
                              child: Center(
                                child: Text(
                                  'Xe bus',
                                  style: TextStyle(
                                    color: selectedType == VehicleType.xeBus
                                        ? Colors.white
                                        : AppColors.textPrimary,
                                    fontWeight: FontWeight.w600,
                                  ),
                                ),
                              ),
                            ),
                          ),
                        ),
                        const SizedBox(width: 12),
                        Expanded(
                          child: GestureDetector(
                            onTap: () => setSheetState(
                              () => selectedType = VehicleType.xeTai,
                            ),
                            child: Container(
                              padding: const EdgeInsets.symmetric(vertical: 14),
                              decoration: BoxDecoration(
                                color: selectedType == VehicleType.xeTai
                                    ? AppColors.primary
                                    : AppColors.greyBackground,
                                borderRadius: BorderRadius.circular(12),
                                border: Border.all(
                                  color: selectedType == VehicleType.xeTai
                                      ? AppColors.primary
                                      : AppColors.greyLight,
                                ),
                              ),
                              child: Center(
                                child: Text(
                                  'Xe tải',
                                  style: TextStyle(
                                    color: selectedType == VehicleType.xeTai
                                        ? Colors.white
                                        : AppColors.textPrimary,
                                    fontWeight: FontWeight.w600,
                                  ),
                                ),
                              ),
                            ),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 24),
                    SizedBox(
                      width: double.infinity,
                      height: 52,
                      child: ElevatedButton(
                        onPressed: () {
                          if (plateController.text.isEmpty) return;

                          final formatted = text.length > 3
                              ? '${text.substring(0, 3)}-${text.substring(3)}'
                              : text;

                          Navigator.pop(ctx);
                          _addVehicle(formatted, selectedType);
                        },
                        style: ElevatedButton.styleFrom(
                          backgroundColor: AppColors.primary,
                          foregroundColor: Colors.white,
                          shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(26),
                          ),
                        ),
                        child: const Text(
                          'THÊM BIỂN SỐ',
                          style: TextStyle(
                            fontSize: 16,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            );
          },
        );
      },
    );
  }

  Future<void> _addVehicle(String plate, VehicleType type) async {
    final backendType = type == VehicleType.xeBus
        ? 'bus'
        : type == VehicleType.xeTai
            ? 'truck'
            : type == VehicleType.oTo
                ? 'car'
                : 'motorbike';

    try {
      await _userService.addVehicle(
        licensePlate: plate,
        vehicleType: backendType,
      );
      await _loadVehicles();

      if (!mounted) return;
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(const SnackBar(content: Text('Thêm biển số thành công')));
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(SnackBar(content: Text(e.toString())));
    }
  }

  Future<void> _setDefaultVehicle(UserVehicleDto vehicle) async {
    try {
      await _userService.setDefaultVehicle(vehicle.id);
      await _loadVehicles();

      if (!mounted) return;
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(const SnackBar(content: Text('Đã đặt làm mặc định')));
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(SnackBar(content: Text(e.toString())));
    }
  }

  Future<void> _deleteVehicle(UserVehicleDto vehicle) async {
    try {
      await _userService.deleteVehicle(vehicle.id);
      await _loadVehicles();

      if (!mounted) return;
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(const SnackBar(content: Text('Đã xóa biển số')));
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(SnackBar(content: Text(e.toString())));
    }
  }

  void _showVehicleActions(UserVehicleDto vehicle) {
    showModalBottomSheet(
      context: context,
      backgroundColor: Colors.white,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(16)),
      ),
      builder: (ctx) {
        return SafeArea(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              ListTile(
                leading: const Icon(Icons.star_outline),
                title: const Text('Đặt làm mặc định'),
                enabled: !vehicle.isDefault,
                onTap: vehicle.isDefault
                    ? null
                    : () {
                        Navigator.pop(ctx);
                        _setDefaultVehicle(vehicle);
                      },
              ),
              ListTile(
                leading: const Icon(
                  Icons.delete_outline,
                  color: AppColors.error,
                ),
                title: const Text('Xóa biển số'),
                textColor: AppColors.error,
                iconColor: AppColors.error,
                onTap: () {
                  Navigator.pop(ctx);
                  _deleteVehicle(vehicle);
                },
              ),
              const SizedBox(height: 6),
            ],
          ),
        );
      },
    );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: AppColors.background,
      appBar: AppBar(
        backgroundColor: AppColors.white,
        leading: IconButton(
          icon: const Icon(Icons.arrow_back),
          onPressed: () => Navigator.pop(context),
        ),
        title: const Text(
          'Biển số của tôi',
          style: TextStyle(fontSize: 18, fontWeight: FontWeight.w600),
        ),
        centerTitle: false,
        actions: [
          TextButton.icon(
            onPressed: _showAddPlateSheet,
            icon: const Icon(Icons.add, color: AppColors.primary, size: 18),
            label: const Text(
              'Thêm',
              style: TextStyle(
                color: AppColors.primary,
                fontWeight: FontWeight.w600,
              ),
            ),
          ),
        ],
      ),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          if (_error != null)
            Container(
              width: double.infinity,
              padding: const EdgeInsets.all(10),
              margin: const EdgeInsets.only(bottom: 12),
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
          // Active parking banner
          Container(
            padding: const EdgeInsets.all(16),
            decoration: BoxDecoration(
              color: const Color(0xFFFFF3E0),
              borderRadius: BorderRadius.circular(14),
            ),
            child: Row(
              children: [
                Container(
                  width: 10,
                  height: 10,
                  decoration: const BoxDecoration(
                    color: AppColors.success,
                    shape: BoxShape.circle,
                  ),
                ),
                const SizedBox(width: 12),
                const Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        'Đang gửi xe',
                        style: TextStyle(
                          fontSize: 15,
                          fontWeight: FontWeight.w600,
                          color: AppColors.warning,
                        ),
                      ),
                      SizedBox(height: 2),
                      Text(
                        'Chạm để xem chi tiết vị trí đỗ',
                        style: TextStyle(
                          fontSize: 13,
                          color: AppColors.warning,
                        ),
                      ),
                    ],
                  ),
                ),
                const Icon(
                  Icons.arrow_forward_ios,
                  size: 16,
                  color: AppColors.warning,
                ),
              ],
            ),
          ),
          const SizedBox(height: 16),
          if (_isLoading && _vehicles.isEmpty)
            const Padding(
              padding: EdgeInsets.symmetric(vertical: 30),
              child: Center(child: CircularProgressIndicator()),
            )
          else if (_vehicles.isEmpty)
            const Padding(
              padding: EdgeInsets.symmetric(vertical: 20),
              child: Center(
                child: Text(
                  'Bạn chưa có biển số nào',
                  style: TextStyle(color: AppColors.textSecondary),
                ),
              ),
            )
          else
            ..._vehicles.map(_buildPlateCard),
        ],
      ),
    );
  }

  Widget _buildPlateCard(UserVehicleDto vehicle) {
    final plateNumber = vehicle.licensePlate;
    final parts = plateNumber.split('-');
    final prefix = parts.isNotEmpty ? parts[0] : '';
    final suffix = parts.length > 1 ? parts[1] : '';
    final addedDate = _formatDate(vehicle.createdAt);

    return Container(
      margin: const EdgeInsets.only(bottom: 12),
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
      child: Row(
        children: [
          // Plate preview mini
          Container(
            width: 80,
            height: 50,
            decoration: BoxDecoration(
              color: AppColors.greyBackground,
              borderRadius: BorderRadius.circular(8),
              border: Border.all(color: AppColors.greyLight),
            ),
            child: Center(
              child: Column(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  Text(
                    prefix,
                    style: const TextStyle(
                      fontSize: 12,
                      fontWeight: FontWeight.bold,
                      color: AppColors.textPrimary,
                    ),
                  ),
                  Text(
                    suffix,
                    style: const TextStyle(
                      fontSize: 12,
                      fontWeight: FontWeight.bold,
                      color: AppColors.textPrimary,
                    ),
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(width: 14),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  plateNumber,
                  style: const TextStyle(
                    fontSize: 17,
                    fontWeight: FontWeight.w600,
                  ),
                ),
                const SizedBox(height: 4),
                Row(
                  children: [
                    if (vehicle.isDefault)
                      Container(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 8,
                          vertical: 2,
                        ),
                        decoration: BoxDecoration(
                          color: AppColors.primary.withValues(alpha: 0.1),
                          borderRadius: BorderRadius.circular(4),
                        ),
                        child: Text(
                          vehicle.vehicleType == 'bus'
                              ? 'XE BUS CHÍNH'
                              : vehicle.vehicleType == 'truck'
                                  ? 'XE TẢI CHÍNH'
                                  : vehicle.vehicleType == 'motorbike'
                                      ? 'XE MÁY CHÍNH'
                                      : 'Ô TÔ CHÍNH',
                          style: const TextStyle(
                            fontSize: 10,
                            fontWeight: FontWeight.w600,
                            color: AppColors.primary,
                          ),
                        ),
                      ),
                    if (addedDate != null) ...[
                      const SizedBox(width: 8),
                      Text(
                        '• $addedDate',
                        style: const TextStyle(
                          fontSize: 12,
                          color: AppColors.textSecondary,
                        ),
                      ),
                    ],
                  ],
                ),
              ],
            ),
          ),
          IconButton(
            icon: const Icon(Icons.more_vert, color: AppColors.grey),
            onPressed: () => _showVehicleActions(vehicle),
          ),
        ],
      ),
    );
  }

  String? _formatDate(DateTime? dateTime) {
    if (dateTime == null) return null;
    final d = dateTime.toLocal();
    final day = d.day.toString().padLeft(2, '0');
    final month = d.month.toString().padLeft(2, '0');
    final year = d.year.toString();
    return '$day/$month/$year';
  }
}
