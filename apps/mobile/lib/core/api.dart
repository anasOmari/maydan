import 'dart:convert';
import 'package:http/http.dart' as http;

class Api {
  static const baseUrl = 'http://localhost:3000';
  static String? token;
  static String? phone;

  static Map<String, String> get _headers => {
        'Content-Type': 'application/json',
        if (token != null && token!.isNotEmpty)
          'Authorization': 'Bearer $token',
      };

  static Map<String, dynamic> _decode(http.Response res, String what) {
    dynamic data;
    try {
      data = jsonDecode(res.body);
    } catch (_) {
      data = res.body;
    }
    if (res.statusCode < 200 || res.statusCode >= 300) {
      throw Exception('$what failed ${res.statusCode}: $data');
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
    phone = phoneNumber;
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
    token = '$access';
    phone = phoneNumber;
    return data;
  }

  static Future<Map<String, dynamic>> me() async {
    final res = await http.get(Uri.parse('$baseUrl/users/me'), headers: _headers);
    return _decode(res, 'Me');
  }

  static void logout() {
    token = null;
    phone = null;
  }

  static Future<List<dynamic>> listings(String section) async {
    final res =
        await http.get(Uri.parse('$baseUrl/listings?section=$section'));
    if (res.statusCode != 200) {
      throw Exception('API error ${res.statusCode}');
    }
    final data = jsonDecode(res.body);
    return data is List ? data : (data['items'] ?? []);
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

  static Future<Map<String, dynamic>> cancelBooking(String bookingId) async {
    final res = await http.post(
      Uri.parse('$baseUrl/bookings/$bookingId/cancel'),
      headers: _headers,
      body: jsonEncode({'reason': 'customer_cancelled'}),
    );
    return _decode(res, 'Cancel booking');
  }
}
