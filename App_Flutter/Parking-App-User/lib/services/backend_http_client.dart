import 'package:dio/dio.dart';
import '../config/app_config.dart';
import 'auth_token_storage.dart';

class BackendException implements Exception {
  final String message;
  final int? statusCode;

  const BackendException(this.message, {this.statusCode});

  @override
  String toString() => message;
}

class BackendHttpClient {
  BackendHttpClient._()
    : _dio = Dio(
        BaseOptions(
          baseUrl: AppConfig.apiBaseUrl,
          connectTimeout: const Duration(seconds: 15),
          receiveTimeout: const Duration(seconds: 20),
          sendTimeout: const Duration(seconds: 20),
          headers: {'Content-Type': 'application/json'},
        ),
      ) {
    _dio.interceptors.add(
      InterceptorsWrapper(
        onRequest: (options, handler) async {
          final token = await AuthTokenStorage.instance.readAccessToken();
          if (token != null && token.isNotEmpty) {
            options.headers['Authorization'] = 'Bearer $token';
          }
          handler.next(options);
        },
      ),
    );
  }

  static final BackendHttpClient instance = BackendHttpClient._();

  final Dio _dio;

  Future<Response<dynamic>> get(
    String path, {
    Map<String, dynamic>? queryParameters,
  }) async {
    try {
      return await _dio.get(path, queryParameters: queryParameters);
    } on DioException catch (e) {
      throw _mapException(e);
    }
  }

  Future<Response<dynamic>> post(
    String path, {
    Map<String, dynamic>? data,
  }) async {
    try {
      return await _dio.post(path, data: data);
    } on DioException catch (e) {
      throw _mapException(e);
    }
  }

  Future<Response<dynamic>> put(
    String path, {
    Map<String, dynamic>? data,
  }) async {
    try {
      return await _dio.put(path, data: data);
    } on DioException catch (e) {
      throw _mapException(e);
    }
  }

  Future<Response<dynamic>> delete(
    String path, {
    Map<String, dynamic>? data,
  }) async {
    try {
      return await _dio.delete(path, data: data);
    } on DioException catch (e) {
      throw _mapException(e);
    }
  }

  BackendException _mapException(DioException error) {
    final responseData = error.response?.data;
    String message = 'Không kết nối được backend';

    if (responseData is Map<String, dynamic>) {
      final nestedData = responseData['data'];
      if (responseData['message'] != null) {
        message = responseData['message'].toString();
      } else if (nestedData is Map<String, dynamic> &&
          nestedData['message'] != null) {
        message = nestedData['message'].toString();
      }
    } else if (error.message != null && error.message!.isNotEmpty) {
      message = error.message!;
    }

    return BackendException(message, statusCode: error.response?.statusCode);
  }
}
