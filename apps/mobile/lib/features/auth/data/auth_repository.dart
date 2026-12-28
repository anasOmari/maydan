import '../../../core/api.dart';

/// Repository interface (DIP): presentation/application depend on this,
/// never on the API directly. Repositories are the only layer calling Api.
abstract interface class AuthRepository {
  Future<void> requestOtp(String phone);
  Future<Map<String, dynamic>> verifyOtp(String phone, String code);
  Future<Map<String, dynamic>> me();
  Future<void> logout();
  bool get isLoggedIn;
  String? get phone;
}

class ApiAuthRepository implements AuthRepository {
  const ApiAuthRepository();

  @override
  Future<void> requestOtp(String phone) => Api.requestOtp(phone);

  @override
  Future<Map<String, dynamic>> verifyOtp(String phone, String code) =>
      Api.verifyOtp(phone, code);

  @override
  Future<Map<String, dynamic>> me() => Api.me();

  @override
  Future<void> logout() => Api.logout();

  @override
  bool get isLoggedIn => Api.isLoggedIn;

  @override
  String? get phone => Api.phone;
}
