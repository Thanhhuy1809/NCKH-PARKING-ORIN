class UserVehicleDto {
  final int id;
  final String licensePlate;
  final String vehicleType;
  final bool isDefault;
  final DateTime? createdAt;

  const UserVehicleDto({
    required this.id,
    required this.licensePlate,
    required this.vehicleType,
    required this.isDefault,
    required this.createdAt,
  });

  factory UserVehicleDto.fromJson(Map<String, dynamic> json) {
    bool parseBool(dynamic value) {
      if (value is bool) return value;
      if (value is num) return value != 0;
      final text = value?.toString().toLowerCase();
      return text == 'true' || text == '1' || text == 'yes';
    }

    DateTime? parseDate(dynamic value) {
      if (value == null) return null;
      return DateTime.tryParse(value.toString());
    }

    return UserVehicleDto(
      id: (json['id'] is num) ? (json['id'] as num).toInt() : (int.tryParse(json['id']?.toString() ?? '') ?? 0),
      licensePlate: (json['licensePlate'] ?? json['license_plate'] ?? '')
          .toString(),
      vehicleType: (json['vehicleType'] ?? json['vehicle_type'] ?? 'motorbike')
          .toString(),
      isDefault: parseBool(json['isDefault'] ?? json['is_default']),
      createdAt: parseDate(json['createdAt'] ?? json['created_at']),
    );
  }
}
