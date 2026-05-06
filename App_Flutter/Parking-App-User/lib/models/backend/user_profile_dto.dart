import 'user_vehicle_dto.dart';

class UserProfileDto {
  final int id;
  final String phone;
  final String fullName;
  final String? email;
  final DateTime? createdAt;
  final List<UserVehicleDto> vehicles;

  const UserProfileDto({
    required this.id,
    required this.phone,
    required this.fullName,
    required this.email,
    required this.createdAt,
    required this.vehicles,
  });

  factory UserProfileDto.fromJson(Map<String, dynamic> json) {
    DateTime? parseDate(dynamic value) {
      if (value == null) return null;
      return DateTime.tryParse(value.toString());
    }

    final user = (json['user'] is Map<String, dynamic>)
        ? (json['user'] as Map<String, dynamic>)
        : <String, dynamic>{};

    final rawVehicles = json['vehicles'];
    final vehicles = (rawVehicles is List)
        ? rawVehicles
              .whereType<Map<String, dynamic>>()
              .map(UserVehicleDto.fromJson)
              .toList()
        : <UserVehicleDto>[];

    return UserProfileDto(
      id: (user['id'] is num) ? (user['id'] as num).toInt() : (int.tryParse(user['id']?.toString() ?? '') ?? 0),
      phone: (user['phone'] ?? '').toString(),
      fullName: (user['fullName'] ?? user['full_name'] ?? '').toString(),
      email: user['email']?.toString(),
      createdAt: parseDate(user['createdAt'] ?? user['created_at']),
      vehicles: vehicles,
    );
  }
}
