import '../models/backend/parking_session_dto.dart';
import '../models/backend/parking_reservation_dto.dart';
import '../models/backend/reservation_payment_dto.dart';
import 'backend_http_client.dart';

class CreateReservationResult {
  final ParkingReservationDto reservation;
  final ReservationPaymentDto? payment;
  final SlotOverviewDto? slotOverview;

  const CreateReservationResult({
    required this.reservation,
    this.payment,
    this.slotOverview,
  });
}

class ReservationPaymentStatusResult {
  final String status;
  final ReservationPaymentDto? payment;

  const ReservationPaymentStatusResult({required this.status, this.payment});
}

class SlotOverviewDto {
  final int totalSlots;
  final int availableSlots;
  final int inParkingCount;
  final int reservedCount;
  final int occupiedTotal;
  final int occupancyRate;
  final bool isFull;

  const SlotOverviewDto({
    required this.totalSlots,
    required this.availableSlots,
    required this.inParkingCount,
    required this.reservedCount,
    required this.occupiedTotal,
    required this.occupancyRate,
    required this.isFull,
  });

  static int _parseInt(dynamic value, {int fallback = 0}) {
    if (value == null) return fallback;
    if (value is num) return value.toInt();
    return int.tryParse(value.toString()) ?? fallback;
  }

  factory SlotOverviewDto.fromJson(Map<String, dynamic> json) {
    return SlotOverviewDto(
      totalSlots: _parseInt(json['total_slots']),
      availableSlots: _parseInt(json['available_slots']),
      inParkingCount: _parseInt(json['in_parking_count']),
      reservedCount: _parseInt(json['reserved_count']),
      occupiedTotal: _parseInt(json['occupied_total']),
      occupancyRate: _parseInt(json['occupancy_rate']),
      isFull:
          (json['is_full'] == true) || _parseInt(json['available_slots']) <= 0,
    );
  }
}

class HourlyPricingDto {
  final int firstHour;
  final int per30min;

  const HourlyPricingDto({required this.firstHour, required this.per30min});

  factory HourlyPricingDto.fromJson(Map<String, dynamic> json) {
    int parseInt(dynamic value, {int fallback = 0}) {
      if (value == null) return fallback;
      if (value is num) return value.toInt();
      return int.tryParse(value.toString()) ?? fallback;
    }

    return HourlyPricingDto(
      firstHour: parseInt(json['first_hour']),
      per30min: parseInt(json['per_30min']),
    );
  }
}

class ParkingPricingDto {
  final Map<String, HourlyPricingDto> hourlyPricing;
  final Map<String, int> monthlyPricing;
  final int monthlyDays;
  final int minFee;
  final int blockMinutes;
  final int firstHourMinutes;
  final String currency;

  const ParkingPricingDto({
    required this.hourlyPricing,
    required this.monthlyPricing,
    required this.monthlyDays,
    required this.minFee,
    required this.blockMinutes,
    required this.firstHourMinutes,
    required this.currency,
  });

  static int _parseInt(dynamic value, {int fallback = 0}) {
    if (value == null) return fallback;
    if (value is num) return value.toInt();
    return int.tryParse(value.toString()) ?? fallback;
  }

  factory ParkingPricingDto.fromJson(Map<String, dynamic> json) {
    final pricing = <String, HourlyPricingDto>{};
    final rawPricing = json['pricing'];
    if (rawPricing is Map<String, dynamic>) {
      rawPricing.forEach((key, value) {
        if (value is Map<String, dynamic>) {
          pricing[key.toString()] = HourlyPricingDto.fromJson(value);
        }
      });
    }

    final monthly = <String, int>{};
    final rawMonthly = json['monthly_pricing'];
    if (rawMonthly is Map<String, dynamic>) {
      rawMonthly.forEach((key, value) {
        monthly[key.toString()] = _parseInt(value);
      });
    }

    return ParkingPricingDto(
      hourlyPricing: pricing,
      monthlyPricing: monthly,
      monthlyDays: _parseInt(json['monthly_days'], fallback: 30),
      minFee: _parseInt(json['min_fee']),
      blockMinutes: _parseInt(json['block_minutes'], fallback: 30),
      firstHourMinutes: _parseInt(json['first_hour_minutes'], fallback: 60),
      currency: (json['currency'] ?? 'VND').toString(),
    );
  }
}

class BackendParkingService {
  final BackendHttpClient _client = BackendHttpClient.instance;

  List<Map<String, dynamic>> _extractJsonList(dynamic body) {
    if (body is! Map<String, dynamic>) return const [];

    final data = body['data'];
    if (data is List) {
      return data.whereType<Map<String, dynamic>>().toList();
    }

    if (data is Map<String, dynamic>) {
      final candidates = [
        data['reservations'],
        data['items'],
        data['list'],
        data['sessions'],
      ];

      for (final candidate in candidates) {
        if (candidate is List) {
          return candidate.whereType<Map<String, dynamic>>().toList();
        }
      }
    }

    return const [];
  }

  String _toIso8601WithOffset(DateTime value) {
    final local = value.toLocal();
    final base = local.toIso8601String();
    final offset = local.timeZoneOffset;
    final sign = offset.isNegative ? '-' : '+';
    final abs = offset.abs();
    final hours = abs.inHours.toString().padLeft(2, '0');
    final minutes = (abs.inMinutes % 60).toString().padLeft(2, '0');
    return '$base$sign$hours:$minutes';
  }

  String _normalizeStatus(dynamic rawStatus) {
    return (rawStatus ?? '').toString().trim().toLowerCase();
  }

  Future<List<ParkingSessionDto>> getSessions({
    String? licensePlate,
    String? status,
    int limit = 100,
  }) async {
    final response = await _client.get(
      '/parking/sessions',
      queryParameters: {
        if (licensePlate != null && licensePlate.isNotEmpty)
          'license_plate': licensePlate,
        if (status != null && status.isNotEmpty) 'status': status,
        'limit': limit,
      },
    );

    final body = response.data;
    if (body is! Map<String, dynamic>) {
      throw const BackendException('Phản hồi danh sách session không hợp lệ');
    }

    final rawList = body['data'];
    if (rawList is! List) {
      return const [];
    }

    return rawList
        .whereType<Map<String, dynamic>>()
        .map(ParkingSessionDto.fromJson)
        .toList();
  }

  Future<List<ParkingReservationDto>> listReservations({
    String? licensePlate,
    String? status,
    int limit = 200,
  }) async {
    final response = await _client.get(
      '/parking/reservations',
      queryParameters: {
        if (licensePlate != null && licensePlate.trim().isNotEmpty)
          'license_plate': licensePlate.trim(),
        if (status != null && status.trim().isNotEmpty) 'status': status.trim(),
        'limit': limit,
      },
    );

    final rawList = _extractJsonList(response.data);
    return rawList.map(ParkingReservationDto.fromJson).toList();
  }

  Future<SlotOverviewDto> getAppSlotOverview() async {
    final response = await _client.get(
      '/parking/reservations/slots/overview/app',
    );

    final body = response.data;
    if (body is! Map<String, dynamic>) {
      throw const BackendException('Phản hồi tổng quan slot không hợp lệ');
    }

    final data = body['data'];
    if (data is! Map<String, dynamic>) {
      throw const BackendException('Phản hồi tổng quan slot không hợp lệ');
    }

    final slotOverview = data['slot_overview'];
    if (slotOverview is! Map<String, dynamic>) {
      throw const BackendException('Không tìm thấy thông tin slot overview');
    }

    return SlotOverviewDto.fromJson(slotOverview);
  }

  Future<ParkingPricingDto> getPricing() async {
    final response = await _client.get('/parking/pricing');

    final body = response.data;
    if (body is! Map<String, dynamic>) {
      throw const BackendException('Phản hồi bảng giá không hợp lệ');
    }

    final data = body['data'];
    if (data is! Map<String, dynamic>) {
      throw const BackendException('Phản hồi bảng giá không hợp lệ');
    }

    return ParkingPricingDto.fromJson(data);
  }

  Future<CreateReservationResult> createReservation({
    required String licensePlate,
    required DateTime arrivalTime,
    required int durationHours,
    required int estimatedFee,
    String reservationType = 'hourly',
    String vehicleType = 'motorbike',
    String? note,
    String? paymentMethod,
  }) async {
    final response = await _client.post(
      '/parking/reservations',
      data: {
        'license_plate': licensePlate,
        // Send local datetime with explicit offset to avoid timezone drift
        // between mobile app and backend/web dashboards.
        'arrival_time': _toIso8601WithOffset(arrivalTime),
        'duration_hours': durationHours,
        'estimated_fee': estimatedFee,
        'reservation_type': reservationType,
        'vehicle_type': vehicleType,
        if (paymentMethod != null) 'payment_method': paymentMethod,
        if (note != null && note.trim().isNotEmpty) 'note': note.trim(),
      },
    );

    final body = response.data;
    if (body is! Map<String, dynamic>) {
      throw const BackendException('Phản hồi đặt chỗ không hợp lệ');
    }

    final data = body['data'];
    if (data is! Map<String, dynamic>) {
      throw const BackendException('Phản hồi đặt chỗ không hợp lệ');
    }

    final reservation = data['reservation'];
    if (reservation is! Map<String, dynamic>) {
      throw const BackendException('Không tìm thấy thông tin đặt chỗ');
    }

    final paymentRaw = data['payment'];
    ReservationPaymentDto? payment;
    if (paymentRaw is Map<String, dynamic>) {
      payment = ReservationPaymentDto.fromJson(paymentRaw);
    }

    final slotOverviewRaw = data['slot_overview'];
    SlotOverviewDto? slotOverview;
    if (slotOverviewRaw is Map<String, dynamic>) {
      slotOverview = SlotOverviewDto.fromJson(slotOverviewRaw);
    }

    return CreateReservationResult(
      reservation: ParkingReservationDto.fromJson(reservation),
      payment: payment,
      slotOverview: slotOverview,
    );
  }

  Future<ReservationPaymentDto> createReservationPayment({
    required int reservationId,
  }) async {
    final response = await _client.post(
      '/parking/reservations/$reservationId/payment',
    );

    final body = response.data;
    if (body is! Map<String, dynamic>) {
      throw const BackendException('Phản hồi tạo thanh toán không hợp lệ');
    }

    final data = body['data'];
    if (data is! Map<String, dynamic>) {
      throw const BackendException('Phản hồi tạo thanh toán không hợp lệ');
    }

    final payment = data['payment'];
    if (payment is! Map<String, dynamic>) {
      throw const BackendException('Không tìm thấy thông tin thanh toán');
    }

    return ReservationPaymentDto.fromJson(payment);
  }

  Future<ReservationPaymentDto> createSessionPayment({
    required int sessionId,
  }) async {
    final response = await _client.post(
      '/payment/create',
      data: {'session_id': sessionId},
    );

    final body = response.data;
    if (body is! Map<String, dynamic>) {
      throw const BackendException('Phản hồi tạo thanh toán không hợp lệ');
    }

    final data = body['data'];
    if (data is! Map<String, dynamic>) {
      throw const BackendException('Phản hồi tạo thanh toán không hợp lệ');
    }

    return ReservationPaymentDto.fromJson(data);
  }

  Future<ReservationPaymentStatusResult> checkReservationPaymentStatus({
    required String paymentCode,
  }) async {
    final response = await _client.get(
      '/parking/reservations/payment/status/$paymentCode',
    );

    final body = response.data;
    if (body is! Map<String, dynamic>) {
      throw const BackendException('Phản hồi kiểm tra thanh toán không hợp lệ');
    }

    final data = body['data'];
    if (data is! Map<String, dynamic>) {
      throw const BackendException('Phản hồi kiểm tra thanh toán không hợp lệ');
    }

    final status = _normalizeStatus(data['status']);

    final paymentRaw = data['payment'];
    final payment = (paymentRaw is Map<String, dynamic>)
        ? ReservationPaymentDto.fromJson(paymentRaw)
        : null;

    return ReservationPaymentStatusResult(status: status, payment: payment);
  }

  Future<ReservationPaymentStatusResult> verifyReservationPaymentStatus({
    required String paymentCode,
  }) async {
    final response = await _client.post(
      '/parking/reservations/payment/verify',
      data: {'payment_code': paymentCode},
    );

    final body = response.data;
    if (body is! Map<String, dynamic>) {
      throw const BackendException('Phản hồi xác minh thanh toán không hợp lệ');
    }

    final data = body['data'];
    if (data is! Map<String, dynamic>) {
      throw const BackendException('Phản hồi xác minh thanh toán không hợp lệ');
    }

    final status = _normalizeStatus(data['status']);
    final paymentRaw = data['payment'];
    final payment = (paymentRaw is Map<String, dynamic>)
        ? ReservationPaymentDto.fromJson(paymentRaw)
        : null;

    return ReservationPaymentStatusResult(status: status, payment: payment);
  }

  Future<ReservationPaymentStatusResult> checkSessionPaymentStatus({
    required String paymentCode,
  }) async {
    final response = await _client.get('/payment/status/$paymentCode');

    final body = response.data;
    if (body is! Map<String, dynamic>) {
      throw const BackendException('Phản hồi kiểm tra thanh toán không hợp lệ');
    }

    final status = _normalizeStatus(body['status']);

    final paymentRaw = body['payment'];
    final payment = (paymentRaw is Map<String, dynamic>)
        ? ReservationPaymentDto.fromJson(paymentRaw)
        : null;

    return ReservationPaymentStatusResult(status: status, payment: payment);
  }

  Future<ReservationPaymentStatusResult> verifySessionPaymentStatus({
    required String paymentCode,
  }) async {
    final response = await _client.post(
      '/payment/verify',
      data: {'payment_code': paymentCode},
    );

    final body = response.data;
    if (body is! Map<String, dynamic>) {
      throw const BackendException('Phản hồi xác minh thanh toán không hợp lệ');
    }

    final status = _normalizeStatus(body['status']);

    final data = body['data'];
    final payment = (data is Map<String, dynamic>)
        ? ReservationPaymentDto.fromJson(data)
        : null;

    return ReservationPaymentStatusResult(status: status, payment: payment);
  }

  Future<List<ParkingReservationDto>> listOvertime() async {
    final response = await _client.get('/parking/overtime');

    final body = response.data;
    if (body is! Map<String, dynamic>) {
      throw const BackendException('Phản hồi danh sách quá giờ không hợp lệ');
    }

    final data = body['data'];
    if (data is! Map<String, dynamic>) {
      throw const BackendException('Phản hồi danh sách quá giờ không hợp lệ');
    }

    final rawList = data['overtime_reservations'];
    if (rawList is! List) {
      return const [];
    }

    return rawList
        .whereType<Map<String, dynamic>>()
        .map(ParkingReservationDto.fromJson)
        .toList();
  }

  Future<Map<String, dynamic>> extendReservation({
    required int reservationId,
    required int extraHours,
  }) async {
    final response = await _client.post(
      '/parking/reservations/$reservationId/extend',
      data: {'extra_hours': extraHours},
    );

    final body = response.data;
    if (body is! Map<String, dynamic>) {
      throw const BackendException('Phản hồi gia hạn không hợp lệ');
    }

    final data = body['data'];
    if (data is! Map<String, dynamic>) {
      throw const BackendException('Phản hồi gia hạn không hợp lệ');
    }

    return data;
  }

  Future<Map<String, dynamic>> payAllDebts({String? licensePlate}) async {
    try {
      final response = await _client.post(
        '/auth/wallet/pay-debts',
        data: licensePlate != null ? {'license_plate': licensePlate} : null,
      );
      final body = response.data;
      if (body == null || body['success'] != true) {
        throw BackendException(body?['message'] ?? 'Thanh toán nợ thất bại');
      }
      return body;
    } catch (e) {
      if (e is BackendException) rethrow;
      throw BackendException('Lỗi thanh toán: ${e.toString()}');
    }
  }
}
