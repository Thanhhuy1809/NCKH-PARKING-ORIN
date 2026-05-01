class ReservationPaymentDto {
  final int paymentId;
  final int reservationId;
  final String paymentCode;
  final int amount;
  final String? qrCodeUrl;
  final String? accountNumber;
  final String? bankCode;
  final String? accountName;
  final DateTime? expiredAt;
  final String status;
  final DateTime? paidAt;
  final String? transactionId;

  const ReservationPaymentDto({
    required this.paymentId,
    required this.reservationId,
    required this.paymentCode,
    required this.amount,
    required this.qrCodeUrl,
    required this.accountNumber,
    required this.bankCode,
    required this.accountName,
    required this.expiredAt,
    required this.status,
    required this.paidAt,
    required this.transactionId,
  });

  static int _parseInt(dynamic value, {int fallback = 0}) {
    if (value == null) return fallback;
    if (value is int) return value;
    if (value is num) return value.round();
    return int.tryParse(value.toString()) ?? fallback;
  }

  static int _parseVndAmount(dynamic value, {int fallback = 0}) {
    if (value == null) return fallback;
    if (value is num) return value.round();
    final s = value.toString().trim();
    if (s.isEmpty) return fallback;

    final normalized = s.replaceAll(',', '');
    final asDouble = double.tryParse(normalized);
    if (asDouble != null) return asDouble.round();

    final dot = normalized.indexOf('.');
    if (dot > 0) {
      return int.tryParse(normalized.substring(0, dot)) ?? fallback;
    }

    return int.tryParse(normalized) ?? fallback;
  }

  static DateTime? _parseDate(dynamic value) {
    if (value == null) return null;
    return DateTime.tryParse(value.toString());
  }

  factory ReservationPaymentDto.fromJson(Map<String, dynamic> json) {
    return ReservationPaymentDto(
      paymentId: _parseInt(json['payment_id'] ?? json['id']),
      reservationId: _parseInt(json['reservation_id']),
      paymentCode: (json['payment_code'] ?? '').toString(),
      amount: _parseVndAmount(json['amount']),
      qrCodeUrl: json['qr_code_url']?.toString(),
      accountNumber: json['account_number']?.toString(),
      bankCode: json['bank_code']?.toString(),
      accountName: json['account_name']?.toString(),
      expiredAt: _parseDate(json['expired_at']),
      status: (json['status'] ?? '').toString(),
      paidAt: _parseDate(json['paid_at']),
      transactionId: json['transaction_id']?.toString(),
    );
  }
}
