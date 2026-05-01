import 'package:flutter/material.dart';
import '../constants/app_colors.dart';
import '../models/backend/parking_reservation_dto.dart';
import '../models/backend/user_vehicle_dto.dart';
import '../services/backend_parking_service.dart';
import '../services/backend_user_service.dart';
import 'booking_confirmation_screen.dart';

enum ReservationPlan { hourly, monthly }

class BookingScreen extends StatefulWidget {
  final String? initialPlate;
  final DateTime? initialArrivalTime;
  final int? initialDurationHours;
  final String? initialNote;
  final String? initialReservationType;

  const BookingScreen({
    super.key,
    this.initialPlate,
    this.initialArrivalTime,
    this.initialDurationHours,
    this.initialNote,
    this.initialReservationType,
  });

  @override
  State<BookingScreen> createState() => _BookingScreenState();
}

class _BookingScreenState extends State<BookingScreen> {
  final BackendUserService _userService = BackendUserService.instance;
  final BackendParkingService _parkingService = BackendParkingService();

  bool _isLoadingVehicles = false;
  bool _isLoadingSlotOverview = false;
  bool _isCheckingOverlap = false;
  String? _vehiclesError;
  String? _slotOverviewError;
  List<UserVehicleDto> _vehicles = const [];
  SlotOverviewDto? _slotOverview;
  ParkingPricingDto? _pricing;
  bool _isLoadingPricing = false;
  String? _pricingError;

  String? _selectedPlate;
  DateTime _selectedDate = DateTime.now();
  TimeOfDay _selectedTime = TimeOfDay.now();
  int _selectedDuration = 1;
  final _noteController = TextEditingController();

  ReservationPlan _plan = ReservationPlan.hourly;

  final _durations = [1, 2, 3, 4, -1]; // -1 = cả ngày

  @override
  void initState() {
    super.initState();
    final now = DateTime.now();
    final prefillArrival = widget.initialArrivalTime?.toLocal();
    final defaultArrival =
        (prefillArrival != null &&
            prefillArrival.isAfter(now.subtract(const Duration(minutes: 1))))
        ? prefillArrival
        : now.add(const Duration(minutes: 15));
    _selectedDate = DateTime(
      defaultArrival.year,
      defaultArrival.month,
      defaultArrival.day,
    );
    _selectedTime = TimeOfDay(
      hour: defaultArrival.hour,
      minute: defaultArrival.minute,
    );
    _selectedDuration = _normalizeDuration(widget.initialDurationHours);
    final initialPlan =
        (widget.initialReservationType ?? '').toString().trim().toLowerCase();
    if (initialPlan == 'monthly') {
      _plan = ReservationPlan.monthly;
      _selectedDuration = 30 * 24;
    }
    if (widget.initialNote != null && widget.initialNote!.trim().isNotEmpty) {
      _noteController.text = widget.initialNote!.trim();
    }
    _loadVehicles();
    _loadSlotOverview();
    _loadPricing();
  }

  int _normalizeDuration(int? value) {
    if (value == null) return 1;
    if (_durations.contains(value)) return value;
    if (value <= 0) return 1;
    return value > 4 ? 4 : value;
  }

  Future<void> _loadVehicles() async {
    if (!mounted) return;
    setState(() {
      _isLoadingVehicles = true;
      _vehiclesError = null;
    });

    try {
      final vehicles = await _userService.listVehicles();
      if (!mounted) return;

      final defaultVehicle = vehicles.where((v) => v.isDefault).toList();
      String? nextSelected;
      if (vehicles.isNotEmpty) {
        final initialPlate = widget.initialPlate?.trim().toUpperCase();
        final matchedInitial = vehicles.where((v) {
          return v.licensePlate.trim().toUpperCase() == initialPlate;
        }).toList();

        if (matchedInitial.isNotEmpty) {
          nextSelected = matchedInitial.first.licensePlate;
        } else if (defaultVehicle.isNotEmpty) {
          nextSelected = defaultVehicle.first.licensePlate;
        } else {
          nextSelected = vehicles.first.licensePlate;
        }
      }

      setState(() {
        _vehicles = vehicles;
        _selectedPlate = nextSelected;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _vehiclesError = e.toString();
      });
    } finally {
      if (mounted) {
        setState(() {
          _isLoadingVehicles = false;
        });
      }
    }
  }

  @override
  void dispose() {
    _noteController.dispose();
    super.dispose();
  }

  /// Ước tính phí gửi xe theo thời lượng.
  /// Logic khớp backend feeCalculator.js (bảng giá ô tô mặc định).
  /// TODO: Fetch bảng giá từ GET /api/parking/pricing khi cần hỗ trợ nhiều loại xe.
  int get _estimatedFee {
    if (_isMonthly) {
      final monthlyPrice =
          _pricing?.monthlyPricing[_selectedVehicleType] ?? 0;
      return monthlyPrice;
    }

    final hourlyPrice = _pricing?.hourlyPricing[_selectedVehicleType] ??
        _pricing?.hourlyPricing['car'];

    final firstHour = hourlyPrice?.firstHour ?? 10000;
    final per30min = hourlyPrice?.per30min ?? 5000;
    final minFee = _pricing?.minFee ?? 2000;

    final hours = _selectedDuration == -1 ? 24 : _selectedDuration;
    final minutes = hours * 60;

    if (minutes <= 15) return minFee;
    if (minutes <= 60) return firstHour;
    final extraBlocks = ((minutes - 60) / 30).ceil();
    return firstHour + extraBlocks * per30min;
  }

  DateTime _selectedArrival() {
    return DateTime(
      _selectedDate.year,
      _selectedDate.month,
      _selectedDate.day,
      _selectedTime.hour,
      _selectedTime.minute,
    );
  }

  DateTime _calculateEnd(DateTime start, int durationHours) {
    final normalizedDuration = durationHours == -1 ? 24 : durationHours;
    return start.add(Duration(hours: normalizedDuration));
  }

  bool _isBlockingStatus(String rawStatus) {
    final status = rawStatus.trim().toUpperCase();
    return status == 'ACTIVE';
  }

  ParkingReservationDto? _findOverlappedReservation(
    List<ParkingReservationDto> reservations,
    DateTime newStart,
    DateTime newEnd,
  ) {
    for (final reservation in reservations) {
      if (!_isBlockingStatus(reservation.status)) continue;

      final existingStart = reservation.arrivalTime?.toLocal();
      if (existingStart == null) continue;

      final existingEnd = _calculateEnd(
        existingStart,
        reservation.durationHours <= 0 ? 1 : reservation.durationHours,
      );

      final isOverlap =
          newStart.isBefore(existingEnd) && existingStart.isBefore(newEnd);
      if (isOverlap) return reservation;
    }
    return null;
  }

  String _formatDateTime(DateTime value) {
    final day = value.day.toString().padLeft(2, '0');
    final month = value.month.toString().padLeft(2, '0');
    final year = value.year.toString();
    final hour = value.hour.toString().padLeft(2, '0');
    final minute = value.minute.toString().padLeft(2, '0');
    return '$day/$month/$year $hour:$minute';
  }

  Future<void> _loadSlotOverview({bool silent = false}) async {
    if (!mounted) return;

    if (!silent) {
      setState(() {
        _isLoadingSlotOverview = true;
        _slotOverviewError = null;
      });
    }

    try {
      final overview = await _parkingService.getAppSlotOverview();
      if (!mounted) return;

      setState(() {
        _slotOverview = overview;
        _slotOverviewError = null;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _slotOverviewError = e.toString();
      });
    } finally {
      if (mounted && !silent) {
        setState(() {
          _isLoadingSlotOverview = false;
        });
      }
    }
  }

  Future<void> _loadPricing() async {
    if (!mounted) return;
    setState(() {
      _isLoadingPricing = true;
      _pricingError = null;
    });

    try {
      final pricing = await _parkingService.getPricing();
      if (!mounted) return;
      setState(() {
        _pricing = pricing;
        if (_plan == ReservationPlan.monthly) {
          _selectedDuration = _monthlyDays * 24;
        }
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _pricingError = e.toString();
      });
    } finally {
      if (mounted) {
        setState(() {
          _isLoadingPricing = false;
        });
      }
    }
  }

  UserVehicleDto? _findSelectedVehicle() {
    final plate = _selectedPlate?.trim().toUpperCase();
    if (plate == null || plate.isEmpty) return null;
    for (final v in _vehicles) {
      if (v.licensePlate.trim().toUpperCase() == plate) return v;
    }
    return null;
  }

  String get _selectedVehicleType {
    return _findSelectedVehicle()?.vehicleType ?? 'motorbike';
  }

  bool get _isMonthly => _plan == ReservationPlan.monthly;

  int get _monthlyDays => _pricing?.monthlyDays ?? 30;

  String _slotBadgeText() {
    if (_slotOverview != null) {
      if (_slotOverview!.isFull) {
        return 'Bãi đang đầy';
      }
      return 'Còn ${_slotOverview!.availableSlots}/${_slotOverview!.totalSlots} chỗ trống';
    }

    if (_isLoadingSlotOverview) {
      return 'Đang đồng bộ số chỗ...';
    }

    if (_slotOverviewError != null) {
      return 'Chưa đồng bộ được số chỗ';
    }

    return 'Đang chờ dữ liệu slot';
  }

  Color _slotBadgeColor() {
    if (_slotOverview != null) {
      return _slotOverview!.isFull ? AppColors.error : AppColors.success;
    }
    if (_slotOverviewError != null) {
      return AppColors.warning;
    }
    return AppColors.grey;
  }

  Future<void> _confirmBooking() async {
    final plate = _selectedPlate;
    if (plate == null || plate.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Vui lòng chọn biển số xe trước')),
      );
      return;
    }

    if (_isMonthly && _estimatedFee <= 0) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Chưa cấu hình giá gói tháng cho loại xe này'),
          backgroundColor: AppColors.error,
        ),
      );
      return;
    }

    if (_isCheckingOverlap) return;

    setState(() {
      _isCheckingOverlap = true;
    });

    try {
      await _loadSlotOverview(silent: true);
      if (_slotOverview?.isFull == true) {
        if (!mounted) return;
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text('Bãi đang đầy, không thể đặt chỗ thêm'),
            backgroundColor: AppColors.error,
          ),
        );
        return;
      }

      final arrival = _selectedArrival();
      final now = DateTime.now();
      if (arrival.isBefore(now.subtract(const Duration(minutes: 5)))) {
        if (!mounted) return;
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text(
              'Giờ đến đã qua, vui lòng chọn thời gian hiện tại hoặc tương lai',
            ),
            backgroundColor: AppColors.warning,
          ),
        );
        return;
      }

      final durationHours = _isMonthly ? _monthlyDays * 24 : _selectedDuration;
      final end = _calculateEnd(arrival, durationHours);

      final reservations = await _userService.listMyReservations(
        licensePlate: plate,
        status: 'active',
        limit: 200,
      );

      final overlapped = _findOverlappedReservation(reservations, arrival, end);
      if (overlapped != null) {
        final existedStart = overlapped.arrivalTime?.toLocal();
        final existedEnd = existedStart == null
            ? null
            : _calculateEnd(existedStart, overlapped.durationHours);

        final overlapWindow = existedStart == null || existedEnd == null
            ? ''
            : '\nKhung giờ đã đặt: ${_formatDateTime(existedStart)} - ${_formatDateTime(existedEnd)}';

        if (!mounted) return;
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              'Biển số $plate đã có lượt đặt trùng giờ.'
              '$overlapWindow',
            ),
            backgroundColor: AppColors.warning,
            duration: const Duration(seconds: 4),
          ),
        );
        return;
      }

      if (!mounted) return;
      await Navigator.push(
        context,
        MaterialPageRoute(
          builder: (_) => BookingConfirmationScreen(
            plateNumber: plate,
            date: _selectedDate,
            time: _selectedTime,
            fee: _estimatedFee,
            durationHours: durationHours,
            reservationType: _isMonthly ? 'monthly' : 'hourly',
            vehicleType: _selectedVehicleType,
            note: _noteController.text,
          ),
        ),
      );
      await _loadSlotOverview(silent: true);
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text('Không kiểm tra được trùng giờ: $e'),
          backgroundColor: AppColors.error,
        ),
      );
    } finally {
      if (mounted) {
        setState(() {
          _isCheckingOverlap = false;
        });
      }
    }
  }

  Future<void> _pickDate() async {
    final d = await showDatePicker(
      context: context,
      initialDate: _selectedDate,
      firstDate: DateTime.now(),
      lastDate: DateTime.now().add(const Duration(days: 30)),
    );
    if (d != null) setState(() => _selectedDate = d);
  }

  Future<void> _pickTime() async {
    final t = await showTimePicker(
      context: context,
      initialTime: _selectedTime,
    );
    if (t != null) setState(() => _selectedTime = t);
  }

  @override
  Widget build(BuildContext context) {
    final slotBadgeColor = _slotBadgeColor();
    final slotBadgeText = _slotBadgeText();

    return Scaffold(
      backgroundColor: AppColors.background,
      appBar: AppBar(
        backgroundColor: AppColors.white,
        leading: IconButton(
          icon: const Icon(Icons.arrow_back),
          onPressed: () => Navigator.pop(context),
        ),
        title: const Text(
          'Đặt chỗ trước',
          style: TextStyle(fontSize: 18, fontWeight: FontWeight.w600),
        ),
        centerTitle: false,
      ),
      body: SingleChildScrollView(
        padding: const EdgeInsets.all(20),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            // Info card
            Container(
              padding: const EdgeInsets.all(16),
              decoration: BoxDecoration(
                color: Colors.white,
                borderRadius: BorderRadius.circular(14),
                border: Border.all(color: AppColors.greyLight),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Container(
                        padding: const EdgeInsets.all(10),
                        decoration: BoxDecoration(
                          color: AppColors.primary.withValues(alpha: 0.1),
                          borderRadius: BorderRadius.circular(10),
                        ),
                        child: const Icon(
                          Icons.calendar_today,
                          color: AppColors.primary,
                          size: 20,
                        ),
                      ),
                      const Spacer(),
                      Container(
                        padding: const EdgeInsets.symmetric(
                          horizontal: 10,
                          vertical: 4,
                        ),
                        decoration: BoxDecoration(
                          color: slotBadgeColor.withValues(alpha: 0.1),
                          borderRadius: BorderRadius.circular(12),
                        ),
                        child: Row(
                          children: [
                            Container(
                              width: 6,
                              height: 6,
                              decoration: BoxDecoration(
                                color: slotBadgeColor,
                                shape: BoxShape.circle,
                              ),
                            ),
                            const SizedBox(width: 6),
                            Text(
                              slotBadgeText,
                              style: TextStyle(
                                fontSize: 12,
                                color: slotBadgeColor,
                                fontWeight: FontWeight.w500,
                              ),
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 12),
                  const Text(
                    'Đặt trước chỗ đậu xe của bạn',
                    style: TextStyle(fontSize: 17, fontWeight: FontWeight.w600),
                  ),
                  const SizedBox(height: 4),
                  const Text(
                    'Đảm bảo có chỗ khi bạn đến. Tiết kiệm thời gian và công sức.',
                    style: TextStyle(
                      fontSize: 13,
                      color: AppColors.textSecondary,
                    ),
                  ),
                ],
              ),
            ),
            const SizedBox(height: 20),
            // Select plate
            const Text(
              'Chọn biển số xe',
              style: TextStyle(
                fontSize: 14,
                fontWeight: FontWeight.w600,
                color: AppColors.textPrimary,
              ),
            ),
            const SizedBox(height: 8),
            if (_vehiclesError != null)
              Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: Text(
                  _vehiclesError!,
                  style: const TextStyle(
                    color: AppColors.error,
                    fontSize: 12,
                    fontWeight: FontWeight.w500,
                  ),
                ),
              ),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 16),
              decoration: BoxDecoration(
                color: Colors.white,
                borderRadius: BorderRadius.circular(12),
                border: Border.all(color: AppColors.greyLight),
              ),
              child: DropdownButtonHideUnderline(
                child: DropdownButton<String>(
                  value: _selectedPlate,
                  isExpanded: true,
                  icon: const Icon(Icons.keyboard_arrow_down),
                  items: _vehicles
                      .map(
                        (v) => DropdownMenuItem(
                          value: v.licensePlate,
                          child: Text(
                            v.isDefault
                                ? '${v.licensePlate} (Xe của tôi)'
                                : v.licensePlate,
                          ),
                        ),
                      )
                      .toList(),
                  onChanged: _isLoadingVehicles
                      ? null
                      : (v) => setState(() => _selectedPlate = v),
                ),
              ),
            ),
            const SizedBox(height: 20),
            // Date & Time
            const Text(
              'Ngày & Giờ đến',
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
                    onTap: _pickDate,
                    child: Container(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 14,
                        vertical: 14,
                      ),
                      decoration: BoxDecoration(
                        color: Colors.white,
                        borderRadius: BorderRadius.circular(12),
                        border: Border.all(color: AppColors.greyLight),
                      ),
                      child: Row(
                        children: [
                          const Icon(
                            Icons.calendar_today,
                            size: 18,
                            color: AppColors.grey,
                          ),
                          const SizedBox(width: 10),
                          Text(
                            '${_selectedDate.day.toString().padLeft(2, '0')}/${_selectedDate.month.toString().padLeft(2, '0')}/${_selectedDate.year}',
                            style: const TextStyle(fontSize: 15),
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: GestureDetector(
                    onTap: _pickTime,
                    child: Container(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 14,
                        vertical: 14,
                      ),
                      decoration: BoxDecoration(
                        color: Colors.white,
                        borderRadius: BorderRadius.circular(12),
                        border: Border.all(color: AppColors.greyLight),
                      ),
                      child: Row(
                        children: [
                          const Icon(
                            Icons.access_time,
                            size: 18,
                            color: AppColors.grey,
                          ),
                          const SizedBox(width: 10),
                          Text(
                            '${_selectedTime.hourOfPeriod.toString().padLeft(2, '0')}:${_selectedTime.minute.toString().padLeft(2, '0')} ${_selectedTime.period == DayPeriod.am ? 'AM' : 'PM'}',
                            style: const TextStyle(fontSize: 15),
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 20),
            // Plan selector
            const Text(
              'Gói đặt chỗ',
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
                    onTap: () {
                      setState(() {
                        _plan = ReservationPlan.hourly;
                        if (!_durations.contains(_selectedDuration)) {
                          _selectedDuration = 1;
                        }
                      });
                    },
                    child: Container(
                      padding: const EdgeInsets.symmetric(vertical: 12),
                      decoration: BoxDecoration(
                        color: _plan == ReservationPlan.hourly
                            ? AppColors.primary
                            : Colors.white,
                        borderRadius: BorderRadius.circular(20),
                        border: Border.all(
                          color: _plan == ReservationPlan.hourly
                              ? AppColors.primary
                              : AppColors.greyLight,
                        ),
                      ),
                      alignment: Alignment.center,
                      child: Text(
                        'Theo giờ',
                        style: TextStyle(
                          color: _plan == ReservationPlan.hourly
                              ? Colors.white
                              : AppColors.textPrimary,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    ),
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: GestureDetector(
                    onTap: () {
                      setState(() {
                        _plan = ReservationPlan.monthly;
                        _selectedDuration = _monthlyDays * 24;
                      });
                    },
                    child: Container(
                      padding: const EdgeInsets.symmetric(vertical: 12),
                      decoration: BoxDecoration(
                        color: _plan == ReservationPlan.monthly
                            ? AppColors.primary
                            : Colors.white,
                        borderRadius: BorderRadius.circular(20),
                        border: Border.all(
                          color: _plan == ReservationPlan.monthly
                              ? AppColors.primary
                              : AppColors.greyLight,
                        ),
                      ),
                      alignment: Alignment.center,
                      child: Text(
                        'Gói 1 tháng',
                        style: TextStyle(
                          color: _plan == ReservationPlan.monthly
                              ? Colors.white
                              : AppColors.textPrimary,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    ),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 16),
            if (!_isMonthly) ...[
              const Text(
                'Thời gian dự kiến gửi',
                style: TextStyle(
                  fontSize: 14,
                  fontWeight: FontWeight.w600,
                  color: AppColors.textPrimary,
                ),
              ),
              const SizedBox(height: 8),
              Wrap(
                spacing: 10,
                runSpacing: 10,
                children: _durations.map((d) {
                  final isSelected = _selectedDuration == d;
                  final label = d == -1 ? 'Cả ngày' : '$d giờ';
                  return GestureDetector(
                    onTap: () => setState(() => _selectedDuration = d),
                    child: Container(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 20,
                        vertical: 10,
                      ),
                      decoration: BoxDecoration(
                        color: isSelected ? AppColors.primary : Colors.white,
                        borderRadius: BorderRadius.circular(20),
                        border: Border.all(
                          color: isSelected
                              ? AppColors.primary
                              : AppColors.greyLight,
                        ),
                      ),
                      child: Text(
                        label,
                        style: TextStyle(
                          color: isSelected
                              ? Colors.white
                              : AppColors.textPrimary,
                          fontWeight: FontWeight.w500,
                          fontSize: 14,
                        ),
                      ),
                    ),
                  );
                }).toList(),
              ),
              const SizedBox(height: 20),
            ],
            const SizedBox(height: 20),
            // Notes
            const Text(
              'Ghi chú (tùy chọn)',
              style: TextStyle(
                fontSize: 14,
                fontWeight: FontWeight.w600,
                color: AppColors.textPrimary,
              ),
            ),
            const SizedBox(height: 8),
            TextField(
              controller: _noteController,
              maxLines: 3,
              decoration: InputDecoration(
                hintText: 'Nhập yêu cầu đặc biệt cho nhân viên bãi xe...',
                filled: true,
                fillColor: Colors.white,
                border: OutlineInputBorder(
                  borderRadius: BorderRadius.circular(12),
                  borderSide: BorderSide(color: AppColors.greyLight),
                ),
                enabledBorder: OutlineInputBorder(
                  borderRadius: BorderRadius.circular(12),
                  borderSide: BorderSide(color: AppColors.greyLight),
                ),
              ),
            ),
            const SizedBox(height: 20),
            // Fee
            Container(
              padding: const EdgeInsets.all(16),
              decoration: BoxDecoration(
                color: Colors.white,
                borderRadius: BorderRadius.circular(12),
                border: Border.all(color: AppColors.greyLight),
              ),
              child: Row(
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          _isMonthly
                              ? 'Phí gói 1 tháng (${_monthlyDays} ngày)'
                              : 'Phí dự kiến (${_selectedDuration == -1 ? 'cả ngày' : '$_selectedDuration giờ'})',
                          style: const TextStyle(
                            fontSize: 13,
                            color: AppColors.textSecondary,
                          ),
                        ),
                        const SizedBox(height: 2),
                        const Text(
                          'THANH TOÁN QR ĐỂ XÁC NHẬN ĐẶT CHỖ',
                          style: TextStyle(
                            fontSize: 10,
                            color: AppColors.textSecondary,
                            letterSpacing: 0.3,
                          ),
                        ),
                      ],
                    ),
                  ),
                  Text(
                    '${_formatCurrency(_estimatedFee)}đ',
                    style: const TextStyle(
                      fontSize: 22,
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
              height: 52,
              child: ElevatedButton(
                onPressed: _confirmBooking,
                style: ElevatedButton.styleFrom(
                  backgroundColor: AppColors.primary,
                  foregroundColor: Colors.white,
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(26),
                  ),
                ),
                child: _isCheckingOverlap
                    ? const SizedBox(
                        width: 20,
                        height: 20,
                        child: CircularProgressIndicator(
                          strokeWidth: 2,
                          color: Colors.white,
                        ),
                      )
                    : const Row(
                        mainAxisAlignment: MainAxisAlignment.center,
                        children: [
                          Text(
                            'XÁC NHẬN ĐẶT CHỖ',
                            style: TextStyle(
                              fontSize: 16,
                              fontWeight: FontWeight.w600,
                            ),
                          ),
                          SizedBox(width: 8),
                          Icon(Icons.arrow_forward, size: 20),
                        ],
                      ),
              ),
            ),
            const SizedBox(height: 20),
          ],
        ),
      ),
    );
  }

  String _formatCurrency(int amount) {
    final str = amount.toString();
    final buffer = StringBuffer();
    for (int i = 0; i < str.length; i++) {
      if (i > 0 && (str.length - i) % 3 == 0) buffer.write('.');
      buffer.write(str[i]);
    }
    return buffer.toString();
  }
}
