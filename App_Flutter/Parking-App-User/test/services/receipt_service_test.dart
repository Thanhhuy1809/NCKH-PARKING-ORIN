import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:parking_app/models/backend/parking_session_dto.dart';
import 'package:parking_app/models/backend/reservation_payment_dto.dart';
import 'package:parking_app/services/receipt_service.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('ReceiptDocumentData.fromSession', () {
    test('maps payment priority fields correctly', () {
      final session = ParkingSessionDto(
        id: 88,
        reservationId: null,
        licensePlate: '30A-123.45',
        vehicleType: 'car',
        status: 'PAID',
        amount: 15000,
        timeIn: DateTime(2026, 4, 25, 8, 0),
        timeOut: DateTime(2026, 4, 25, 10, 30),
        paymentCode: 'SESSION-PAY-01',
        qrCodeUrl: null,
        bankCode: 'VCB',
        accountNumber: null,
        accountName: null,
        paymentExpiredAt: null,
        paymentStatus: 'paid',
        imageUrl: null,
        imageUrlOut: null,
      );

      final payment = ReservationPaymentDto(
        paymentId: 1,
        reservationId: 0,
        paymentCode: 'PAY-CODE-123',
        amount: 20000,
        qrCodeUrl: null,
        accountNumber: null,
        bankCode: 'MB',
        accountName: null,
        expiredAt: null,
        status: 'paid',
        paidAt: DateTime(2026, 4, 25, 10, 31),
        transactionId: 'TX-999',
      );

      final data = ReceiptDocumentData.fromSession(
        session: session,
        payment: payment,
      );

      expect(data.receiptNumber, 'RCPT-S88');
      expect(data.amount, 20000);
      expect(data.transactionCode, 'TX-999');
      expect(data.paymentMethod, 'MB QR');
      expect(data.issuedAt, DateTime(2026, 4, 25, 10, 31));
    });

    test('falls back to session fields when payment is absent', () {
      final session = ParkingSessionDto(
        id: 7,
        reservationId: null,
        licensePlate: '59H-67890',
        vehicleType: 'motorbike',
        status: 'PAID',
        amount: 12000,
        timeIn: DateTime(2026, 4, 25, 9, 0),
        timeOut: DateTime(2026, 4, 25, 10, 0),
        paymentCode: 'S-PAY-77',
        qrCodeUrl: null,
        bankCode: null,
        accountNumber: null,
        accountName: null,
        paymentExpiredAt: null,
        paymentStatus: 'paid',
        imageUrl: null,
        imageUrlOut: null,
      );

      final data = ReceiptDocumentData.fromSession(session: session);

      expect(data.amount, 12000);
      expect(data.transactionCode, 'S-PAY-77');
      expect(data.paymentMethod, 'SePay QR');
    });
  });

  group('ReceiptService', () {
    final service = ReceiptService();

    test('buildFileName sanitizes plate and formats timestamp', () {
      final data = ReceiptDocumentData(
        receiptNumber: 'RCPT-S1',
        licensePlate: '30A-123.45',
        issuedAt: DateTime(2026, 4, 25, 16, 30, 15),
        timeIn: null,
        timeOut: null,
        amount: 10000,
        transactionCode: 'TX1',
        paymentMethod: 'SePay QR',
        title: 'Bien lai gui xe',
      );

      final fileName = service.buildFileName(data);
      expect(fileName, 'receipt_30A_123_45_20260425_163015.pdf');
    });

    test('buildPdfBytes returns a valid pdf payload', () async {
      final data = ReceiptDocumentData(
        receiptNumber: 'RCPT-S2',
        licensePlate: '51G-12345',
        issuedAt: DateTime(2026, 4, 25, 16, 30, 15),
        timeIn: DateTime(2026, 4, 25, 14, 0, 0),
        timeOut: DateTime(2026, 4, 25, 16, 0, 0),
        amount: 18000,
        transactionCode: 'TX-ABC',
        paymentMethod: 'SePay QR',
        title: 'Bien lai gui xe',
      );

      final bytes = await service.buildPdfBytes(data);

      expect(bytes.length, greaterThan(500));
      final header = ascii.decode(bytes.take(4).toList(), allowInvalid: true);
      expect(header, '%PDF');
    });
  });
}
