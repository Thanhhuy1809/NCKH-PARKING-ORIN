import 'dart:typed_data';

import 'package:intl/intl.dart';
import 'package:pdf/pdf.dart';
import 'package:pdf/widgets.dart' as pw;
import 'package:printing/printing.dart';

import '../models/backend/parking_session_dto.dart';
import '../models/backend/reservation_payment_dto.dart';

class ReceiptDocumentData {
  final String receiptNumber;
  final String licensePlate;
  final DateTime issuedAt;
  final DateTime? timeIn;
  final DateTime? timeOut;
  final int amount;
  final String transactionCode;
  final String paymentMethod;
  final String title;

  const ReceiptDocumentData({
    required this.receiptNumber,
    required this.licensePlate,
    required this.issuedAt,
    required this.timeIn,
    required this.timeOut,
    required this.amount,
    required this.transactionCode,
    required this.paymentMethod,
    required this.title,
  });

  String get qrPayload {
    final issued = DateFormat('yyyy-MM-dd HH:mm:ss').format(issuedAt.toLocal());
    return 'receipt=$receiptNumber;plate=$licensePlate;tx=$transactionCode;amount=$amount;issued=$issued';
  }

  factory ReceiptDocumentData.fromSession({
    required ParkingSessionDto session,
    ReservationPaymentDto? payment,
  }) {
    final paidAt = payment?.paidAt;
    final issuedAt = paidAt ?? session.timeOut ?? DateTime.now();
    final amount = payment?.amount ?? session.amount.round();

    final txCode = (payment?.transactionId != null && payment!.transactionId!.trim().isNotEmpty)
        ? payment.transactionId!.trim()
        : (payment?.paymentCode.isNotEmpty == true)
            ? payment!.paymentCode
            : (session.paymentCode?.trim().isNotEmpty == true)
                ? session.paymentCode!.trim()
                : 'N/A';

    final bank = (payment?.bankCode ?? session.bankCode ?? '').trim();
    final paymentMethod = bank.isEmpty ? 'SePay QR' : '$bank QR';

    return ReceiptDocumentData(
      receiptNumber: 'RCPT-S${session.id}',
      licensePlate: session.licensePlate,
      issuedAt: issuedAt,
      timeIn: session.timeIn,
      timeOut: session.timeOut,
      amount: amount,
      transactionCode: txCode,
      paymentMethod: paymentMethod,
      title: 'Bien lai gui xe',
    );
  }
}

class ReceiptService {
  String buildFileName(ReceiptDocumentData data, {DateTime? now}) {
    final stamp = DateFormat('yyyyMMdd_HHmmss').format((now ?? data.issuedAt).toLocal());
    final plate = data.licensePlate
        .toUpperCase()
        .replaceAll(RegExp(r'[^A-Z0-9]'), '_')
        .replaceAll(RegExp(r'_+'), '_')
        .replaceAll(RegExp(r'^_|_$'), '');

    final safePlate = plate.isEmpty ? 'UNKNOWN_PLATE' : plate;
    return 'receipt_${safePlate}_$stamp.pdf';
  }

  Future<Uint8List> buildPdfBytes(ReceiptDocumentData data) async {
    final doc = pw.Document();

    final formatter = NumberFormat('#,###', 'vi');
    final localIssued = data.issuedAt.toLocal();

    String formatDate(DateTime? value) {
      if (value == null) return '--';
      return DateFormat('dd/MM/yyyy HH:mm').format(value.toLocal());
    }

    String formatDuration(DateTime? from, DateTime? to) {
      if (from == null) return '--';
      final end = (to ?? DateTime.now()).toLocal();
      final start = from.toLocal();
      var diff = end.difference(start);
      if (diff.isNegative) diff = Duration.zero;
      final h = diff.inHours;
      final m = diff.inMinutes % 60;
      if (h > 0) return '$h gio ${m.toString().padLeft(2, '0')} phut';
      return '$m phut';
    }

    pw.Widget detailRow(String label, String value, {bool emphasized = false}) {
      return pw.Padding(
        padding: const pw.EdgeInsets.symmetric(vertical: 4),
        child: pw.Row(
          crossAxisAlignment: pw.CrossAxisAlignment.start,
          children: [
            pw.SizedBox(
              width: 135,
              child: pw.Text(
                label,
                style: pw.TextStyle(fontSize: 10, color: PdfColors.blueGrey700),
              ),
            ),
            pw.Expanded(
              child: pw.Text(
                value,
                style: pw.TextStyle(
                  fontSize: emphasized ? 12 : 11,
                  fontWeight: emphasized ? pw.FontWeight.bold : pw.FontWeight.normal,
                ),
              ),
            ),
          ],
        ),
      );
    }

    doc.addPage(
      pw.Page(
        pageFormat: PdfPageFormat.a4,
        margin: const pw.EdgeInsets.all(24),
        build: (context) {
          return pw.Column(
            crossAxisAlignment: pw.CrossAxisAlignment.start,
            children: [
              pw.Container(
                width: double.infinity,
                padding: const pw.EdgeInsets.all(14),
                decoration: pw.BoxDecoration(
                  color: PdfColors.indigo700,
                  borderRadius: pw.BorderRadius.circular(10),
                ),
                child: pw.Row(
                  mainAxisAlignment: pw.MainAxisAlignment.spaceBetween,
                  crossAxisAlignment: pw.CrossAxisAlignment.start,
                  children: [
                    pw.Column(
                      crossAxisAlignment: pw.CrossAxisAlignment.start,
                      children: [
                        pw.Text(
                          'SMART PARKING',
                          style: pw.TextStyle(
                            fontSize: 18,
                            fontWeight: pw.FontWeight.bold,
                            color: PdfColors.white,
                            letterSpacing: 0.8,
                          ),
                        ),
                        pw.SizedBox(height: 3),
                        pw.Text(
                          data.title,
                          style: const pw.TextStyle(
                            fontSize: 10,
                            color: PdfColors.white,
                          ),
                        ),
                      ],
                    ),
                    pw.Text(
                      '#${data.receiptNumber}',
                      style: pw.TextStyle(
                        fontSize: 10,
                        color: PdfColors.white,
                        fontWeight: pw.FontWeight.bold,
                      ),
                    ),
                  ],
                ),
              ),
              pw.SizedBox(height: 18),
              pw.Container(
                width: double.infinity,
                padding: const pw.EdgeInsets.all(12),
                decoration: pw.BoxDecoration(
                  border: pw.Border.all(color: PdfColors.grey300),
                  borderRadius: pw.BorderRadius.circular(8),
                ),
                child: pw.Column(
                  children: [
                    detailRow('Bien so xe', data.licensePlate, emphasized: true),
                    detailRow('Ma giao dich', data.transactionCode),
                    detailRow('Thanh toan qua', data.paymentMethod),
                    detailRow('Vao bai', formatDate(data.timeIn)),
                    detailRow('Ra bai', formatDate(data.timeOut)),
                    detailRow('Thoi gian gui', formatDuration(data.timeIn, data.timeOut)),
                    detailRow('Xuat bien lai', DateFormat('dd/MM/yyyy HH:mm:ss').format(localIssued)),
                    pw.Divider(color: PdfColors.grey300),
                    detailRow('Tong tien', '${formatter.format(data.amount)}d', emphasized: true),
                  ],
                ),
              ),
              pw.SizedBox(height: 16),
              pw.Container(
                width: double.infinity,
                padding: const pw.EdgeInsets.all(12),
                decoration: pw.BoxDecoration(
                  color: PdfColors.grey100,
                  borderRadius: pw.BorderRadius.circular(8),
                ),
                child: pw.Row(
                  children: [
                    pw.BarcodeWidget(
                      barcode: pw.Barcode.qrCode(),
                      data: data.qrPayload,
                      width: 84,
                      height: 84,
                    ),
                    pw.SizedBox(width: 12),
                    pw.Expanded(
                      child: pw.Text(
                        'Quet QR de doi chieu bien lai nhanh.\nGiu bien lai de ho tro khi can tra soat.',
                        style: pw.TextStyle(fontSize: 10, color: PdfColors.blueGrey700),
                      ),
                    ),
                  ],
                ),
              ),
              pw.Spacer(),
              pw.Align(
                alignment: pw.Alignment.center,
                child: pw.Text(
                  'Smart Parking System - Cam on ban da su dung dich vu',
                  style: pw.TextStyle(fontSize: 9, color: PdfColors.grey600),
                ),
              ),
            ],
          );
        },
      ),
    );

    return doc.save();
  }

  Future<void> shareReceipt(ReceiptDocumentData data) async {
    final bytes = await buildPdfBytes(data);
    final fileName = buildFileName(data);
    await Printing.sharePdf(bytes: bytes, filename: fileName);
  }
}