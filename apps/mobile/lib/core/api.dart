import 'dart:convert';
import 'package:http/http.dart' as http;

class Api {
  static const baseUrl = 'http://localhost:3000';
  static String? token;

  static Map<String, String> get _headers => {
        'Content-Type': 'application/json',
        if (token != null && token!.isNotEmpty)
          'Authorization': 'Bearer $token',
      };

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
    final data = jsonDecode(res.body);
    if (res.statusCode < 200 || res.statusCode >= 300) {
      throw Exception('Booking failed ${res.statusCode}: $data');
    }
    return data is Map<String, dynamic> ? data : {'result': data};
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
}
