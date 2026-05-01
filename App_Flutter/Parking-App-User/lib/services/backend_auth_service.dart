import 'backend_http_client.dart';
import 'auth_token_storage.dart';

class LoginResult {
  final String token;
  final Map<String, dynamic>? user;

  const LoginResult({required this.token, this.user});
}

class BackendAuthService {
  BackendAuthService._();

  static final BackendAuthService instance = BackendAuthService._();

  static const String _loginPath = '/auth/login';
  static const String _registerPath = '/auth/register';
  static const String _sendOtpPath = '/auth/send-otp';
  static const String _verifyOtpPath = '/auth/verify-otp';

  final BackendHttpClient _client = BackendHttpClient.instance;

  static String normalizeVietnamPhone(String input) {
    final digits = input.replaceAll(RegExp(r'\D'), '');
    if (digits.isEmpty) return '';

    if (digits.startsWith('84')) {
      return digits;
    }

    if (digits.startsWith('0')) {
      return '84${digits.substring(1)}';
    }

    // Common case on VN apps: user types without leading 0 because UI shows +84.
    return '84$digits';
  }

  static String normalizeUsername(String input) {
    final trimmed = input.trim();
    if (trimmed.isEmpty) return '';

    // If it contains letters, treat it as a real username.
    if (RegExp(r'[A-Za-z]').hasMatch(trimmed)) {
      return trimmed;
    }

    // Otherwise, if it looks like a phone number, normalize it.
    final digits = trimmed.replaceAll(RegExp(r'\D'), '');
    if (digits.length >= 9 && digits.length <= 12) {
      return normalizeVietnamPhone(digits);
    }

    return trimmed;
  }

  /// Gửi OTP đến email. Trả về thông tin masked target + thời gian hết hạn.
  Future<Map<String, dynamic>> sendOtp({
    required String phone,
    required String email,
    String purpose = 'register',
  }) async {
    final normalizedPhone = normalizeVietnamPhone(phone);
    if (normalizedPhone.isEmpty) {
      throw const BackendException('Số điện thoại không hợp lệ');
    }

    final response = await _client.post(_sendOtpPath, data: {
      'phone': normalizedPhone,
      'email': email.trim(),
      'purpose': purpose,
    });

    final body = response.data;
    if (body is Map<String, dynamic>) {
      final data = body['data'] is Map<String, dynamic>
          ? body['data'] as Map<String, dynamic>
          : body;
      return data;
    }
    return {};
  }

  /// Xác minh mã OTP. Trả về true nếu thành công.
  Future<bool> verifyOtp({
    required String email,
    required String code,
    String purpose = 'register',
  }) async {
    final response = await _client.post(_verifyOtpPath, data: {
      'email': email.trim(),
      'code': code,
      'purpose': purpose,
    });

    final body = response.data;
    if (body is Map<String, dynamic>) {
      final data = body['data'] is Map<String, dynamic>
          ? body['data'] as Map<String, dynamic>
          : body;
      return data['verified'] == true;
    }
    return false;
  }

  Future<void> register({
    required String username,
    required String password,
    String? fullName,
    String? phone,
    String? email,
    String? gender,
    List<String>? licensePlates,
  }) async {
    final normalizedUsername = normalizeUsername(username);
    if (normalizedUsername.isEmpty) {
      throw const BackendException('Thông tin tài khoản không hợp lệ');
    }

    final normalizedPhone = (phone == null || phone.trim().isEmpty)
        ? ''
        : normalizeVietnamPhone(phone);

    final payload = <String, dynamic>{
      'username': normalizedUsername,
      'password': password,
      if (fullName != null && fullName.trim().isNotEmpty)
        'full_name': fullName.trim(),
      if (normalizedPhone.isNotEmpty) 'phone': normalizedPhone,
      if (email != null && email.trim().isNotEmpty) 'email': email.trim(),
      if (gender != null && gender.trim().isNotEmpty) 'gender': gender.trim(),
      if (licensePlates != null && licensePlates.isNotEmpty)
        'license_plates': licensePlates,
    };

    await _client.post(_registerPath, data: payload);
  }

  Future<LoginResult> login({
    required String username,
    required String password,
  }) async {
    final normalizedUsername = normalizeUsername(username);

    final response = await _client.post(
      _loginPath,
      data: {'username': normalizedUsername, 'password': password},
    );

    final body = response.data;
    if (body is! Map<String, dynamic>) {
      throw const BackendException('Phản hồi đăng nhập không hợp lệ');
    }

    final data = (body['data'] is Map<String, dynamic>)
        ? body['data'] as Map<String, dynamic>
        : body;

    final token =
        data['token']?.toString() ??
        data['access_token']?.toString() ??
        data['accessToken']?.toString();
    if (token == null || token.isEmpty) {
      throw const BackendException('Không nhận được token đăng nhập');
    }

    await AuthTokenStorage.instance.saveAccessToken(token);

    final user = data['user'] is Map<String, dynamic>
        ? data['user'] as Map<String, dynamic>
        : null;

    return LoginResult(token: token, user: user);
  }

  Future<bool> hasSession() async {
    final token = await AuthTokenStorage.instance.readAccessToken();
    return token != null && token.isNotEmpty;
  }

  Future<void> logout() {
    return AuthTokenStorage.instance.clear();
  }
}
