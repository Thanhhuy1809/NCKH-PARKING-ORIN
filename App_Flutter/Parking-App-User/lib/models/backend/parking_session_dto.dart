class ParkingSessionDto {
  final int id;
  final int? reservationId;
  final String licensePlate;
  final String vehicleType;
  final String status;
  final double amount;
  final DateTime? timeIn;
  final DateTime? timeOut;
  final String? paymentCode;
  final String? qrCodeUrl;
  final String? bankCode;
  final String? accountNumber;
  final String? accountName;
  final DateTime? paymentExpiredAt;
  final String? paymentStatus;
  final String? imageUrl;
  final String? imageUrlOut;

  const ParkingSessionDto({
    required this.id,
    required this.reservationId,
    required this.licensePlate,
    required this.vehicleType,
    required this.status,
    required this.amount,
    required this.timeIn,
    required this.timeOut,
    required this.paymentCode,
    required this.qrCodeUrl,
    required this.bankCode,
    required this.accountNumber,
    required this.accountName,
    required this.paymentExpiredAt,
    required this.paymentStatus,
    required this.imageUrl,
    required this.imageUrlOut,
  });

  factory ParkingSessionDto.fromJson(Map<String, dynamic> json) {
    int? parseNullableInt(dynamic value) {
      if (value == null) return null;
      if (value is num) return value.toInt();
      return int.tryParse(value.toString());
    }

    double parseAmount(dynamic value) {
      if (value == null) return 0;
      if (value is num) return value.toDouble();
      return double.tryParse(value.toString()) ?? 0;
    }

    DateTime? parseDate(dynamic value) {
      if (value == null) return null;
      return DateTime.tryParse(value.toString());
    }

    String? parseNullableString(dynamic value) {
      if (value == null) return null;
      final text = value.toString().trim();
      return text.isEmpty ? null : text;
    }

    final paymentRaw = json['payment'];
    final payment = paymentRaw is Map<String, dynamic> ? paymentRaw : null;
    final reservationRaw = json['reservation'];
    final reservation = reservationRaw is Map<String, dynamic>
        ? reservationRaw
        : null;
    final reservationPaymentRaw = reservation?['payment'];
    final reservationPayment = reservationPaymentRaw is Map<String, dynamic>
        ? reservationPaymentRaw
        : null;

    dynamic pick(dynamic direct, dynamic nested, dynamic nested2) {
      return nested2 ?? nested ?? direct;
    }

    return ParkingSessionDto(
      id: (json['id'] as num?)?.toInt() ?? 0,
      reservationId: parseNullableInt(
        pick(
          json['reservation_id'],
          payment?['reservation_id'],
          reservation?['id'],
        ),
      ),
      licensePlate: (json['license_plate'] ?? '').toString(),
      vehicleType: (json['vehicle_type'] ?? 'car').toString(),
      status: (json['status'] ?? '').toString(),
      amount: parseAmount(json['amount']),
      timeIn: parseDate(json['time_in']),
      timeOut: parseDate(json['time_out']),
      paymentCode: parseNullableString(
        pick(
          json['payment_code'],
          payment?['payment_code'],
          reservationPayment?['payment_code'],
        ),
      ),
      qrCodeUrl: parseNullableString(
        pick(
          json['qr_code_url'],
          payment?['qr_code_url'],
          reservationPayment?['qr_code_url'],
        ),
      ),
      bankCode: parseNullableString(
        pick(
          json['bank_code'],
          payment?['bank_code'],
          reservationPayment?['bank_code'],
        ),
      ),
      accountNumber: parseNullableString(
        pick(
          json['account_number'],
          payment?['account_number'],
          reservationPayment?['account_number'],
        ),
      ),
      accountName: parseNullableString(
        pick(
          json['account_name'],
          payment?['account_name'],
          reservationPayment?['account_name'],
        ),
      ),
      paymentExpiredAt: parseDate(
        pick(
          json['expired_at'],
          payment?['expired_at'],
          reservationPayment?['expired_at'],
        ),
      ),
      paymentStatus: parseNullableString(
        pick(
          json['payment_status'],
          payment?['status'],
          reservationPayment?['status'],
        ),
      ),
      imageUrl: parseNullableString(json['image_url']),
      imageUrlOut: parseNullableString(json['image_url_out']),
    );
  }
}
