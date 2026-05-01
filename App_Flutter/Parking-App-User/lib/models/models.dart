enum VehicleType { xeMay, oTo, xeBus, xeTai }

class LicensePlate {
  final String id;
  final String plateNumber;
  final VehicleType vehicleType;
  final bool isPrimary;
  final String? addedDate;
  final bool isParking;

  LicensePlate({
    required this.id,
    required this.plateNumber,
    this.vehicleType = VehicleType.xeMay,
    this.isPrimary = false,
    this.addedDate,
    this.isParking = false,
  });
}

class UserProfile {
  String fullName;
  String phone;
  String gender;
  String? birthday;
  String? email;
  String? avatarUrl;

  UserProfile({
    required this.fullName,
    required this.phone,
    this.gender = 'Nam',
    this.birthday,
    this.email,
    this.avatarUrl,
  });
}

enum ReservationStatus { upcoming, active, cancelled, completed }

class Reservation {
  final String id;
  final String bookingCode;
  final String plateNumber;
  final String parkingName;
  final String? spotNumber;
  final String? zone;
  final String? location;
  final DateTime arrivalTime;
  final int durationHours;
  final int estimatedFee;
  final ReservationStatus status;
  final String? imageUrl;

  Reservation({
    required this.id,
    required this.bookingCode,
    required this.plateNumber,
    required this.parkingName,
    this.spotNumber,
    this.zone,
    this.location,
    required this.arrivalTime,
    required this.durationHours,
    required this.estimatedFee,
    required this.status,
    this.imageUrl,
  });
}

enum NotificationType { info, warning, urgent, booking }

class ParkingNotification {
  final String id;
  final String title;
  final String body;
  final NotificationType type;
  final DateTime time;
  final bool isRead;

  ParkingNotification({
    required this.id,
    required this.title,
    required this.body,
    required this.type,
    required this.time,
    this.isRead = false,
  });
}
