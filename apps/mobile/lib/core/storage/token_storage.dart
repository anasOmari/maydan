import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

/// Secure session storage (core layer). Interface first (DIP): the app
/// depends on this abstraction, the implementation keeps the token in
/// the platform Keychain/Keystore, never in plain preferences.
abstract interface class TokenStorage {
  Future<String?> readToken();
  Future<void> saveToken(String token);
  Future<String?> readRefreshToken();
  Future<void> saveRefreshToken(String token);
  Future<String?> readPhone();
  Future<void> savePhone(String phone);
  Future<void> clear();
}

class SecureTokenStorage implements TokenStorage {
  final FlutterSecureStorage _storage;

  const SecureTokenStorage([this._storage = const FlutterSecureStorage()]);

  static const _tokenKey = 'maydan_access_token';
  static const _refreshKey = 'maydan_refresh_token';
  static const _phoneKey = 'maydan_phone';

  @override
  Future<String?> readToken() => _storage.read(key: _tokenKey);

  @override
  Future<void> saveToken(String token) =>
      _storage.write(key: _tokenKey, value: token);

  @override
  Future<String?> readRefreshToken() => _storage.read(key: _refreshKey);

  @override
  Future<void> saveRefreshToken(String token) =>
      _storage.write(key: _refreshKey, value: token);

  @override
  Future<String?> readPhone() => _storage.read(key: _phoneKey);

  @override
  Future<void> savePhone(String phone) =>
      _storage.write(key: _phoneKey, value: phone);

  @override
  Future<void> clear() async {
    await _storage.delete(key: _tokenKey);
    await _storage.delete(key: _refreshKey);
    await _storage.delete(key: _phoneKey);
  }
}

final tokenStorageProvider = Provider<TokenStorage>(
  (ref) => const SecureTokenStorage(),
);
