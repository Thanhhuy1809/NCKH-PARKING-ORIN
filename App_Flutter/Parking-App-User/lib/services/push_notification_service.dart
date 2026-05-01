import 'package:flutter/material.dart';
import 'package:socket_io_client/socket_io_client.dart' as io;
import '../config/app_config.dart';
import '../screens/overtime_fee_screen.dart';

import 'dart:io' show Platform;
import 'package:flutter/foundation.dart' show kIsWeb;

class PushNotificationService {
  static final PushNotificationService _instance = PushNotificationService._internal();

  factory PushNotificationService() => _instance;

  PushNotificationService._internal();

  io.Socket? _socket;
  GlobalKey<NavigatorState>? _navigatorKey;

  void initialize(GlobalKey<NavigatorState> navigatorKey) {
    _navigatorKey = navigatorKey;
    
    // Do not connect socket during widget tests
    if (!kIsWeb) {
      if (Platform.environment.containsKey('FLUTTER_TEST')) {
        return;
      }
    }
    
    _connectSocket();
  }

  void _connectSocket() {
    final String backendUrl = AppConfig.apiBaseUrl.replaceAll('/api', '');

    _socket = io.io(backendUrl, io.OptionBuilder()
      .setTransports(['websocket'])
      .disableAutoConnect()
      .build()
    );

    _socket?.connect();

    _socket?.onConnect((_) {
      debugPrint('Socket connected for notifications');
    });

    // Lắng nghe sự kiện phạt quá giờ
    _socket?.on('debt:added', (data) {
      debugPrint('Nhận thông báo phạt quá giờ: $data');
      _showOvertimeNotification();
    });

    _socket?.onDisconnect((_) => debugPrint('Socket disconnected'));
  }

  void _showOvertimeNotification() {
    if (_navigatorKey?.currentContext == null) return;
    
    const String title = 'Thông báo phạt quá giờ';
    const String body = 'Hệ thống ghi nhận xe bạn đỗ quá giờ. Vui lòng kiểm tra và thanh toán!';

    ScaffoldMessenger.of(_navigatorKey!.currentContext!).showSnackBar(
      SnackBar(
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(title, style: const TextStyle(fontWeight: FontWeight.bold)),
            Text(body),
          ],
        ),
        action: SnackBarAction(
          label: 'XEM',
          textColor: Colors.white,
          onPressed: () {
            Navigator.push(
              _navigatorKey!.currentContext!,
              MaterialPageRoute(builder: (_) => const OvertimeFeeScreen()),
            );
          },
        ),
        backgroundColor: Colors.redAccent,
        duration: const Duration(seconds: 8),
        behavior: SnackBarBehavior.floating,
      ),
    );
  }

  // Phương thức giả lập để test
  void simulateOvertimeNotification(int type) {
    _showOvertimeNotification();
  }

  void dispose() {
    _socket?.disconnect();
    _socket?.dispose();
  }
}
