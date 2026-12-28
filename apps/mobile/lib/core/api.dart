import 'dart:convert';
import 'package:http/http.dart' as http;
import 'storage/token_storage.dart';

/// Single HTTP client (core layer). The access token lives in secure
/// storage (Keychain/Keystore) and is cached in memory only after
/// [init] loads it at startup; it is never kept in plain preferences.
class Api {
  static const baseUrl = String.fromEnvironment(
    'API_BASE_URL',
    defaultValue: 'http://localhost:3000',
  );
  static final TokenStorage _storage = SecureTokenStorage();
  static String? _token;
  static String? _phone;

  static String? get token => _token;
  static String? get phone => _phone;
  static bool get isLoggedIn => _token != null && _token!.isNotEmpty;

  /// Load the persisted token/phone once, before runApp.
  static Future<void> init() async {
    _token = await _storage.readToken();
    _phone = await _storage.readPhone();
  }

  static Future<void> _saveSession(String token, String phone) async {
    _token = token;
    _phone = phone;
    await _storage.saveToken(token);
    await _storage.savePhone(phone);
  }

  static Map<String, String> get _headers => {
        'Content-Type': 'application/json',
        if (isLoggedIn) 'Authorization': 'Bearer $_token',
      };

  static Map<String, dynamic> _decode(http.Response res, String what) {
    dynamic data;
    try {
      data = jsonDecode(res.body);
    } catch (_) {
      data = res.body;
    }
    if (res.statusCode < 200 || res.statusCode >= 300) {
      if (data is Map && data['message'] is String) {
        throw Exception(data['message'] as String);
      }
      throw Exception('$what failed ${res.statusCode}');
    }
    return data is Map<String, dynamic> ? data : {'result': data};
  }

  static Future<void> requestOtp(String phoneNumber) async {
    final res = await http.post(
      Uri.parse('$baseUrl/auth/otp/request'),
      headers: _headers,
      body: jsonEncode({'phone': phoneNumber}),
    );
    _decode(res, 'Request OTP');
    _phone = phoneNumber;
  }

  static Future<Map<String, dynamic>> verifyOtp(
      String phoneNumber, String code) async {
    final res = await http.post(
      Uri.parse('$baseUrl/auth/otp/verify'),
      headers: _headers,
      body: jsonEncode({'phone': phoneNumber, 'code': code}),
    );
    final data = _decode(res, 'Verify OTP');
    final access = data['accessToken'] ?? data['token'] ?? data['access_token'];
    if (access == null || '$access'.isEmpty) {
      throw Exception('Verify OTP returned no accessToken: $data');
    }
    await _saveSession('$access', phoneNumber);
    return data;
  }

  static Future<Map<String, dynamic>> me() async {
    final res = await http.get(Uri.parse('$baseUrl/users/me'), headers: _headers);
    return _decode(res, 'Me');
  }

  static Future<void> logout() async {
    _token = null;
    _phone = null;
    await _storage.clear();
  }

  /// One page of browse results: {items, page, limit, total,
  /// totalPages, hasMore}, cheapest first (server order). Optional
  /// T45 search text + price range and T47 sort/verified-only narrow
  /// the same paginated browse; default order is cheapest-first.
  static Future<Map<String, dynamic>> listingsPage(
    String section, {
    required int page,
    required int limit,
    String? q,
    double? minPrice,
    double? maxPrice,
    String? sort,
    bool verifiedOnly = false,
  }) async {
    String priceText(double value) =>
        value == value.roundToDouble() ? '${value.toInt()}' : '$value';
    final uri = Uri.parse('$baseUrl/listings').replace(queryParameters: {
      'section': section,
      'page': '$page',
      'limit': '$limit',
      if (q != null) 'q': q,
      if (minPrice != null) 'minPrice': priceText(minPrice),
      if (maxPrice != null) 'maxPrice': priceText(maxPrice),
      // T47: default cheapest-first request stays byte-identical;
      // sort is sent only for an explicit non-default choice.
      if (sort != null) 'sort': sort,
      if (verifiedOnly) 'verifiedOnly': 'true',
    });
    final res = await http.get(uri);
    return _decode(res, 'Listings');
  }

  static Future<Map<String, dynamic>> listing(String id) async {
    final res = await http.get(Uri.parse('$baseUrl/listings/$id'));
    if (res.statusCode != 200) {
      throw Exception('API error ${res.statusCode}');
    }
    return jsonDecode(res.body) as Map<String, dynamic>;
  }

  static Future<List<dynamic>> governorates() async {
    final res = await http.get(Uri.parse('$baseUrl/listings/governorates'));
    if (res.statusCode != 200) {
      throw Exception('Governorates failed ${res.statusCode}: ${res.body}');
    }
    final data = jsonDecode(res.body);
    return data is List ? data : (data['items'] ?? []);
  }

  static Future<Map<String, dynamic>> createListing({
    required String section,
    required String title,
    required String description,
    required num price,
    required String governorateId,
  }) async {
    final res = await http.post(
      Uri.parse('$baseUrl/listings'),
      headers: _headers,
      body: jsonEncode({
        'section': section,
        'title': title,
        'description': description,
        'price': price,
        'governorateId': governorateId,
      }),
    );
    return _decode(res, 'Create listing');
  }

  static Future<Map<String, dynamic>> updateListingPrice({
    required String listingId,
    required num price,
  }) async {
    final res = await http.patch(
      Uri.parse('$baseUrl/listings/$listingId/price'),
      headers: _headers,
      body: jsonEncode({'price': price}),
    );
    return _decode(res, 'Update listing price');
  }

  static Future<Map<String, dynamic>> uploadListingImage({
    required String listingId,
    required List<int> bytes,
    required String filename,
  }) async {
    final req = http.MultipartRequest(
      'POST',
      Uri.parse('$baseUrl/listings/$listingId/images'),
    );
    if (_token != null && _token!.isNotEmpty) {
      req.headers['Authorization'] = 'Bearer $_token';
    }
    req.files.add(http.MultipartFile.fromBytes('file', bytes, filename: filename));
    final streamed = await req.send();
    final res = await http.Response.fromStream(streamed);
    return _decode(res, 'Upload image');
  }

  static Future<Map<String, dynamic>> createBooking({
    required String listingId,
    required DateTime startDate,
    required DateTime endDate,
    required int guests,
    required int quantity,
  }) async {
    final res = await http.post(
      Uri.parse('$baseUrl/bookings'),
      headers: _headers,
      body: jsonEncode({
        'listingId': listingId,
        'startDate': startDate.toIso8601String(),
        'endDate': endDate.toIso8601String(),
        'guests': guests,
        'quantity': quantity,
      }),
    );
    return _decode(res, 'Booking');
  }

  static Future<List<dynamic>> myBookings() async {
    final res =
        await http.get(Uri.parse('$baseUrl/bookings/mine'), headers: _headers);
    if (res.statusCode != 200) {
      throw Exception('API error ${res.statusCode}');
    }
    final data = jsonDecode(res.body);
    return data is List ? data : (data['items'] ?? []);
  }

  static Future<Map<String, dynamic>> kycMe() async {
    final res = await http.get(Uri.parse('$baseUrl/kyc/me'), headers: _headers);
    return _decode(res, 'KYC me');
  }

  static Future<Map<String, dynamic>> submitKycDocument({
    required String docType,
    required String fileUrl,
  }) async {
    final res = await http.post(
      Uri.parse('$baseUrl/kyc/documents'),
      headers: _headers,
      body: jsonEncode({'docType': docType, 'fileUrl': fileUrl}),
    );
    return _decode(res, 'Submit KYC document');
  }

  static Future<Map<String, dynamic>> cancelPreview(String bookingId) async {
    final res = await http.get(
      Uri.parse('$baseUrl/bookings/$bookingId/cancel-preview'),
      headers: _headers,
    );
    return _decode(res, 'Cancel preview');
  }

  static Future<Map<String, dynamic>> cancelBooking(String bookingId) async {
    final res = await http.post(
      Uri.parse('$baseUrl/bookings/$bookingId/cancel'),
      headers: _headers,
      body: jsonEncode({'reason': 'customer_cancelled'}),
    );
    return _decode(res, 'Cancel booking');
  }

  static Future<Map<String, dynamic>> openDispute(
    String bookingId,
    String reason,
  ) async {
    final res = await http.post(
      Uri.parse('$baseUrl/bookings/$bookingId/dispute'),
      headers: _headers,
      body: jsonEncode({'reason': reason}),
    );
    return _decode(res, 'Open dispute');
  }

  static Future<Map<String, dynamic>> registerPushToken({
    required String token,
    required String platform,
  }) async {
    final res = await http.post(
      Uri.parse('$baseUrl/notifications/push-token'),
      headers: _headers,
      body: jsonEncode({'token': token, 'platform': platform}),
    );
    return _decode(res, 'Register push token');
  }

  static Future<List<dynamic>> delegateTasks() async {
    final res = await http.get(
      Uri.parse('$baseUrl/bookings/delegate/tasks'),
      headers: _headers,
    );
    if (res.statusCode != 200) {
      throw Exception('Delegate tasks failed ${res.statusCode}');
    }
    final data = jsonDecode(res.body);
    return data is List ? data : (data['items'] ?? []);
  }

  static Future<Map<String, dynamic>> acceptDelegateTask(
      String bookingId) async {
    final res = await http.post(
      Uri.parse('$baseUrl/bookings/$bookingId/delegate/accept'),
      headers: _headers,
    );
    return _decode(res, 'Accept delegate task');
  }

  static Future<Map<String, dynamic>> completeDelegateTask(
      String bookingId) async {
    final res = await http.post(
      Uri.parse('$baseUrl/bookings/$bookingId/delegate/complete'),
      headers: _headers,
    );
    return _decode(res, 'Complete delegate task');
  }
}
