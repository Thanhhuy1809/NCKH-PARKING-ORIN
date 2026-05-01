import 'package:flutter/foundation.dart';

class AppConfig {
  static const String _rawApiBaseUrl = String.fromEnvironment(
    'API_BASE_URL',
    defaultValue: 'http://localhost:5000/api',
  );

  static String get apiBaseUrl {
    if (kIsWeb) {
      return _rawApiBaseUrl;
    }

    if (defaultTargetPlatform == TargetPlatform.android) {
      return _rawApiBaseUrl
          .replaceFirst('localhost', '10.0.2.2')
          .replaceFirst('127.0.0.1', '10.0.2.2');
    }

    return _rawApiBaseUrl;
  }
}
