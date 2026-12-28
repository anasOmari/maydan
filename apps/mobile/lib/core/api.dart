import 'dart:convert';
import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;
import 'session/session_policy.dart';
import 'storage/token_storage.dart';

/// Single HTTP client (core layer). Access + refresh tokens live in
/// secure storage (Keychain/Keystore), cached in memory only after
/// [init]; never in plain preferences.
///
/// T75 session wiring: an authenticated request that returns 401
/// triggers ONE single-flight POST /auth/refresh (concurrent 401s
/// share it), then the original request is retried exactly once with
/// the rotated tokens. Refresh failure (expired/revoked/banned) or a
/// second 401 clears local storage, notifies [onSessionExpired] so the
/// app returns to login with an Arabic message, and throws
/// [SessionExpiredException]. The refresh call itself never goes
/// through the retry wrapper, so no loop is possible.
class Api {
  static const baseUrl = String.fromEnvironment(
    'API_BASE_URL',
    defaultValue: 'http://localhost:3000',
  );
  static TokenStorage _storage = const SecureTokenStorage();
  static http.Client _client = http.Client();
  static String? _token;
  static String? _refreshToken;
  static String? _phone;
  static Future<bool>? _refreshInFlight;

  /// Set by the auth application layer; called once per dead session
  /// with the Arabic message to show on the login screen.
  static void Function(String messageAr)? onSessionExpired;

  static String? get token => _token;
  static String? get phone => _phone;
  static bool get isLoggedIn => _token != null && _token!.isNotEmpty;
  static bool get hasRefreshToken =>
      _refreshToken != null && _refreshToken!.isNotEmpty;

  @visibleForTesting
  static void configureForTest({
    required http.Client client,
    required TokenStorage storage,
  }) {
    _client = client;
    _storage = storage;
    _token = null;
    _refreshToken = null;
    _phone = null;
    _refreshInFlight = null;
    onSessionExpired = null;
  }

  /// Load the persisted session once, before runApp.
  static Future<void> init() async {
    _token = await _storage.readToken();
    _refreshToken = await _storage.readRefreshToken();
    _phone = await _storage.readPhone();
  }

  static Future<void> _saveTokens(String access, String? refresh) async {
    _token = access;
    await _storage.saveToken(access);
    if (refresh != null && refresh.isNotEmpty) {
      _refreshToken = refresh;
      await _storage.saveRefreshToken(refresh);
    }
  }

  static Future<void> _saveSession(
      String access, String? refresh, String phone) async {
    await _saveTokens(access, refresh);
    _phone = phone;
    await _storage.savePhone(phone);
  }

  static Future<void> _clearLocal() async {
    _token = null;
    _refreshToken = null;
    _phone = null;
    await _storage.clear();
  }

  static Future<Never> _expireSession(String messageAr) async {
    await _clearLocal();
    onSessionExpired?.call(messageAr);
    throw SessionExpiredException(messageAr);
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

  static String? _serverMessage(http.Response res) {
    try {
      final data = jsonDecode(res.body);
      if (data is Map && data['message'] is String) {
        return data['message'] as String;
      }
    } catch (_) {}
    return null;
  }

  /// Single-flight refresh: concurrent callers share one in-flight
  /// POST /auth/refresh. Returns false (after expiring the session
  /// locally) when the server rejects the refresh token.
  static Future<bool> _refreshOnce() {
    final inFlight = _refreshInFlight;
    if (inFlight != null) return inFlight;
    final future = _doRefresh();
    _refreshInFlight = future;
    // Clear the slot when settled without creating an unhandled
    // derived future: errors still reach every awaiter of [future].
    () async {
      try {
        await future;
      } catch (_) {}
      if (identical(_refreshInFlight, future)) _refreshInFlight = null;
    }();
    return future;
  }

  static Future<bool> _doRefresh() async {
    final refresh = _refreshToken;
    if (refresh == null || refresh.isEmpty) return false;
    final http.Response res;
    try {
      res = await _client
          .post(
            Uri.parse('$baseUrl/auth/refresh'),
            headers: const {'Content-Type': 'application/json'},
            body: jsonEncode({'refreshToken': refresh}),
          )
          .timeout(const Duration(seconds: 15));
    } catch (_) {
      // Network failure is not proof the session died: keep tokens so
      // a later request can retry; surface the original 401.
      return false;
    }
    if (res.statusCode < 200 || res.statusCode >= 300) {
      await _expireSession(
          sessionFailureMessageAr(_serverMessage(res)));
    }
    final data = _decode(res, 'Refresh');
    final access = data['accessToken'];
    if (access == null || '$access'.isEmpty) {
      await _expireSession(sessionExpiredMessageAr);
    }
    await _saveTokens('$access', data['refreshToken']?.toString());
    return true;
  }

  /// Run an authenticated request; on 401 refresh once (single-flight)
  /// and retry the original exactly once. [run] must rebuild headers
  /// (and multipart bodies) on each call so the retry carries the new
  /// access token.
  static Future<http.Response> _authed(
      Future<http.Response> Function() run) async {
    var res = await run();
    if (res.statusCode != 401) return res;
    if (!hasRefreshToken) {
      await _expireSession(sessionExpiredMessageAr);
    }
    final refreshed = await _refreshOnce();
    if (!refreshed) return res;
    res = await run();
    if (res.statusCode == 401) {
      await _expireSession(
          sessionFailureMessageAr(_serverMessage(res)));
    }
    return res;
  }

  static Future<void> requestOtp(String phoneNumber) async {
    final res = await _client.post(
      Uri.parse('$baseUrl/auth/otp/request'),
      headers: _headers,
      body: jsonEncode({'phone': phoneNumber}),
    );
    _decode(res, 'Request OTP');
    _phone = phoneNumber;
  }

  static Future<Map<String, dynamic>> verifyOtp(
      String phoneNumber, String code) async {
    final res = await _client.post(
      Uri.parse('$baseUrl/auth/otp/verify'),
      headers: _headers,
      body: jsonEncode({'phone': phoneNumber, 'code': code}),
    );
    final data = _decode(res, 'Verify OTP');
    final access = data['accessToken'] ?? data['token'] ?? data['access_token'];
    if (access == null || '$access'.isEmpty) {
      throw Exception('Verify OTP returned no accessToken: $data');
    }
    await _saveSession(
        '$access', data['refreshToken']?.toString(), phoneNumber);
    return data;
  }

  static Future<Map<String, dynamic>> me() async {
    final res = await _authed(
        () => _client.get(Uri.parse('$baseUrl/users/me'), headers: _headers));
    return _decode(res, 'Me');
  }

  /// Revoke server-side, then always clear local storage — even when
  /// the network call fails, the device must not keep usable tokens.
  static Future<void> logout() async {
    final refresh = _refreshToken;
    try {
      if (refresh != null && refresh.isNotEmpty) {
        await _client
            .post(
              Uri.parse('$baseUrl/auth/logout'),
              headers: const {'Content-Type': 'application/json'},
              body: jsonEncode({'refreshToken': refresh}),
            )
            .timeout(const Duration(seconds: 10));
      }
    } catch (_) {
      // Local clear below still runs; server token expires on its own
      // and reuse after a later successful logout revokes the session.
    } finally {
      await _clearLocal();
    }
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
      'q': ?q,
      if (minPrice != null) 'minPrice': priceText(minPrice),
      if (maxPrice != null) 'maxPrice': priceText(maxPrice),
      // T47: default cheapest-first request stays byte-identical;
      // sort is sent only for an explicit non-default choice.
      'sort': ?sort,
      if (verifiedOnly) 'verifiedOnly': 'true',
    });
    final res = await _client.get(uri);
    return _decode(res, 'Listings');
  }

  static Future<Map<String, dynamic>> listing(String id) async {
    final res = await _client.get(Uri.parse('$baseUrl/listings/$id'));
    if (res.statusCode != 200) {
      throw Exception('API error ${res.statusCode}');
    }
    return jsonDecode(res.body) as Map<String, dynamic>;
  }

  static Future<List<dynamic>> governorates() async {
    final res = await _client.get(Uri.parse('$baseUrl/listings/governorates'));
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
    final res = await _authed(() => _client.post(
          Uri.parse('$baseUrl/listings'),
          headers: _headers,
          body: jsonEncode({
            'section': section,
            'title': title,
            'description': description,
            'price': price,
            'governorateId': governorateId,
          }),
        ));
    return _decode(res, 'Create listing');
  }

  static Future<Map<String, dynamic>> updateListingPrice({
    required String listingId,
    required num price,
  }) async {
    final res = await _authed(() => _client.patch(
          Uri.parse('$baseUrl/listings/$listingId/price'),
          headers: _headers,
          body: jsonEncode({'price': price}),
        ));
    return _decode(res, 'Update listing price');
  }

  static Future<Map<String, dynamic>> uploadListingImage({
    required String listingId,
    required List<int> bytes,
    required String filename,
  }) async {
    // Rebuilt per attempt so the 401 retry carries the new token and
    // a fresh multipart body (streams cannot be replayed).
    final res = await _authed(() async {
      final req = http.MultipartRequest(
        'POST',
        Uri.parse('$baseUrl/listings/$listingId/images'),
      );
      if (_token != null && _token!.isNotEmpty) {
        req.headers['Authorization'] = 'Bearer $_token';
      }
      req.files
          .add(http.MultipartFile.fromBytes('file', bytes, filename: filename));
      final streamed = await _client.send(req);
      return http.Response.fromStream(streamed);
    });
    return _decode(res, 'Upload image');
  }

  static Future<Map<String, dynamic>> createBooking({
    required String listingId,
    required DateTime startDate,
    required DateTime endDate,
    required int guests,
    required int quantity,
  }) async {
    final res = await _authed(() => _client.post(
          Uri.parse('$baseUrl/bookings'),
          headers: _headers,
          body: jsonEncode({
            'listingId': listingId,
            'startDate': startDate.toIso8601String(),
            'endDate': endDate.toIso8601String(),
            'guests': guests,
            'quantity': quantity,
          }),
        ));
    return _decode(res, 'Booking');
  }

  static Future<List<dynamic>> myBookings() async {
    final res = await _authed(() =>
        _client.get(Uri.parse('$baseUrl/bookings/mine'), headers: _headers));
    if (res.statusCode != 200) {
      throw Exception('API error ${res.statusCode}');
    }
    final data = jsonDecode(res.body);
    return data is List ? data : (data['items'] ?? []);
  }

  static Future<Map<String, dynamic>> kycMe() async {
    final res = await _authed(
        () => _client.get(Uri.parse('$baseUrl/kyc/me'), headers: _headers));
    return _decode(res, 'KYC me');
  }

  static Future<Map<String, dynamic>> submitKycDocument({
    required String docType,
    required String fileUrl,
  }) async {
    final res = await _authed(() => _client.post(
          Uri.parse('$baseUrl/kyc/documents'),
          headers: _headers,
          body: jsonEncode({'docType': docType, 'fileUrl': fileUrl}),
        ));
    return _decode(res, 'Submit KYC document');
  }

  static Future<Map<String, dynamic>> cancelPreview(String bookingId) async {
    final res = await _authed(() => _client.get(
          Uri.parse('$baseUrl/bookings/$bookingId/cancel-preview'),
          headers: _headers,
        ));
    return _decode(res, 'Cancel preview');
  }

  static Future<Map<String, dynamic>> cancelBooking(String bookingId) async {
    final res = await _authed(() => _client.post(
          Uri.parse('$baseUrl/bookings/$bookingId/cancel'),
          headers: _headers,
          body: jsonEncode({'reason': 'customer_cancelled'}),
        ));
    return _decode(res, 'Cancel booking');
  }

  static Future<Map<String, dynamic>> openDispute(
    String bookingId,
    String reason,
  ) async {
    final res = await _authed(() => _client.post(
          Uri.parse('$baseUrl/bookings/$bookingId/dispute'),
          headers: _headers,
          body: jsonEncode({'reason': reason}),
        ));
    return _decode(res, 'Open dispute');
  }

  static Future<Map<String, dynamic>> registerPushToken({
    required String token,
    required String platform,
  }) async {
    final res = await _authed(() => _client.post(
          Uri.parse('$baseUrl/notifications/push-token'),
          headers: _headers,
          body: jsonEncode({'token': token, 'platform': platform}),
        ));
    return _decode(res, 'Register push token');
  }

  static Future<List<dynamic>> delegateTasks() async {
    final res = await _authed(() => _client.get(
          Uri.parse('$baseUrl/bookings/delegate/tasks'),
          headers: _headers,
        ));
    if (res.statusCode != 200) {
      throw Exception('Delegate tasks failed ${res.statusCode}');
    }
    final data = jsonDecode(res.body);
    return data is List ? data : (data['items'] ?? []);
  }

  static Future<Map<String, dynamic>> acceptDelegateTask(
      String bookingId) async {
    final res = await _authed(() => _client.post(
          Uri.parse('$baseUrl/bookings/$bookingId/delegate/accept'),
          headers: _headers,
        ));
    return _decode(res, 'Accept delegate task');
  }

  static Future<Map<String, dynamic>> completeDelegateTask(
      String bookingId) async {
    final res = await _authed(() => _client.post(
          Uri.parse('$baseUrl/bookings/$bookingId/delegate/complete'),
          headers: _headers,
        ));
    return _decode(res, 'Complete delegate task');
  }
}
