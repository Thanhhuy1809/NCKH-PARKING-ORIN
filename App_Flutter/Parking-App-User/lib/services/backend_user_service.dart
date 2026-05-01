import '../models/backend/parking_reservation_dto.dart';
import '../models/backend/parking_session_dto.dart';
import '../models/backend/user_profile_dto.dart';
import '../models/backend/user_vehicle_dto.dart';
import 'backend_http_client.dart';

class BackendUserService {
  BackendUserService._();

  static final BackendUserService instance = BackendUserService._();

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

  Future<UserProfileDto> getMyProfile() async {
    final response = await _client.get('/auth/profile');

    final body = response.data;
    if (body is! Map<String, dynamic>) {
      throw const BackendException('Phản hồi hồ sơ không hợp lệ');
    }

    final data = body['data'];
    if (data is! Map<String, dynamic>) {
      throw const BackendException('Phản hồi hồ sơ không hợp lệ');
    }

    return UserProfileDto.fromJson(data);
  }

  Future<List<UserVehicleDto>> listVehicles() async {
    final response = await _client.get('/auth/vehicles');

    final body = response.data;
    if (body is! Map<String, dynamic>) {
      throw const BackendException('Phản hồi danh sách biển số không hợp lệ');
    }

    final data = body['data'];
    if (data is! Map<String, dynamic>) {
      throw const BackendException('Phản hồi danh sách biển số không hợp lệ');
    }

    final rawList = data['vehicles'];
    if (rawList is! List) return const [];

    return rawList
        .whereType<Map<String, dynamic>>()
        .map(UserVehicleDto.fromJson)
        .toList();
  }

  Future<UserVehicleDto> addVehicle({
    required String licensePlate,
    String vehicleType = 'motorbike',
  }) async {
    final response = await _client.post(
      '/auth/vehicles',
      data: {'licensePlate': licensePlate, 'vehicleType': vehicleType},
    );

    final body = response.data;
    if (body is! Map<String, dynamic>) {
      throw const BackendException('Phản hồi thêm biển số không hợp lệ');
    }

    final data = body['data'];
    if (data is! Map<String, dynamic>) {
      throw const BackendException('Phản hồi thêm biển số không hợp lệ');
    }

    final vehicle = data['vehicle'];
    if (vehicle is! Map<String, dynamic>) {
      throw const BackendException('Không tìm thấy biển số vừa tạo');
    }

    return UserVehicleDto.fromJson(vehicle);
  }

  Future<void> deleteVehicle(int id) async {
    await _client.delete('/auth/vehicles/$id');
  }

  Future<UserVehicleDto> setDefaultVehicle(int id) async {
    final response = await _client.post('/auth/vehicles/$id/default');

    final body = response.data;
    if (body is! Map<String, dynamic>) {
      throw const BackendException('Phản hồi cập nhật mặc định không hợp lệ');
    }

    final data = body['data'];
    if (data is! Map<String, dynamic>) {
      throw const BackendException('Phản hồi cập nhật mặc định không hợp lệ');
    }

    final vehicle = data['vehicle'];
    if (vehicle is! Map<String, dynamic>) {
      throw const BackendException('Không tìm thấy biển số đã cập nhật');
    }

    return UserVehicleDto.fromJson(vehicle);
  }

  Future<List<ParkingSessionDto>> listMySessions({
    String? status,
    int limit = 200,
  }) async {
    final response = await _client.get(
      '/auth/sessions',
      queryParameters: {
        if (status != null && status.trim().isNotEmpty) 'status': status.trim(),
        'limit': limit,
      },
    );

    final body = response.data;
    if (body is! Map<String, dynamic>) {
      throw const BackendException('Phản hồi danh sách session không hợp lệ');
    }

    final data = body['data'];
    if (data is! Map<String, dynamic>) {
      throw const BackendException('Phản hồi danh sách session không hợp lệ');
    }

    final rawList = data['sessions'];
    if (rawList is! List) return const [];

    return rawList
        .whereType<Map<String, dynamic>>()
        .map(ParkingSessionDto.fromJson)
        .toList();
  }

  Future<List<ParkingReservationDto>> listMyReservations({
    String? licensePlate,
    String? status,
    int limit = 200,
  }) async {
    final response = await _client.get(
      '/auth/reservations',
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

  /// Lấy thống kê gửi xe cho profile screen.
  /// Trả về Map với keys: total_sessions, total_paid, currently_parking
  Future<Map<String, int>> getMyStats() async {
    final response = await _client.get('/auth/stats');

    final body = response.data;
    if (body is! Map<String, dynamic>) {
      return {'total_sessions': 0, 'total_paid': 0, 'currently_parking': 0};
    }

    final data = body['data'];
    if (data is! Map<String, dynamic>) {
      return {'total_sessions': 0, 'total_paid': 0, 'currently_parking': 0};
    }

    return {
      'total_sessions': (data['total_sessions'] as num?)?.toInt() ?? 0,
      'total_paid': (data['total_paid'] as num?)?.toInt() ?? 0,
      'currently_parking': (data['currently_parking'] as num?)?.toInt() ?? 0,
    };
  }
}
