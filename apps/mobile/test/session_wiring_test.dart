import 'dart:convert';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:maydan/core/api.dart';
import 'package:maydan/core/session/session_policy.dart';
import 'package:maydan/core/storage/token_storage.dart';

class MemoryStorage implements TokenStorage {
  String? token;
  String? refresh;
  String? phone;
  @override
  Future<String?> readToken() async => token;
  @override
  Future<void> saveToken(String t) async => token = t;
  @override
  Future<String?> readRefreshToken() async => refresh;
  @override
  Future<void> saveRefreshToken(String t) async => refresh = t;
  @override
  Future<String?> readPhone() async => phone;
  @override
  Future<void> savePhone(String p) async => phone = p;
  @override
  Future<void> clear() async {
    token = null;
    refresh = null;
    phone = null;
  }
}

http.Response jsonRes(Object body, int status) =>
    http.Response(jsonEncode(body), status,
        headers: {'content-type': 'application/json'});

Future<MemoryStorage> seeded(http.Client client) async {
  final storage = MemoryStorage()
    ..token = 'old-access'
    ..refresh = 'old-refresh'
    ..phone = '+962790000000';
  Api.configureForTest(client: client, storage: storage);
  await Api.init();
  return storage;
}

void main() {
  test('T75 401 refreshes once, retries with rotated tokens stored', () async {
    var refreshCalls = 0;
    var meCalls = 0;
    final storage = await seeded(MockClient((req) async {
      if (req.url.path == '/auth/refresh') {
        refreshCalls++;
        expect(jsonDecode(req.body)['refreshToken'], 'old-refresh');
        return jsonRes(
            {'accessToken': 'new-access', 'refreshToken': 'new-refresh'}, 200);
      }
      meCalls++;
      if (req.headers['Authorization'] == 'Bearer new-access') {
        return jsonRes({'phone': '+962790000000'}, 200);
      }
      return jsonRes({'message': 'Unauthorized'}, 401);
    }));
    final me = await Api.me();
    expect(me['phone'], '+962790000000');
    expect(refreshCalls, 1);
    expect(meCalls, 2);
    expect(storage.token, 'new-access');
    expect(storage.refresh, 'new-refresh');
  });

  test('T75 concurrent 401s share a single-flight refresh', () async {
    var refreshCalls = 0;
    await seeded(MockClient((req) async {
      if (req.url.path == '/auth/refresh') {
        refreshCalls++;
        await Future<void>.delayed(const Duration(milliseconds: 30));
        return jsonRes(
            {'accessToken': 'new-access', 'refreshToken': 'new-refresh'}, 200);
      }
      if (req.headers['Authorization'] == 'Bearer new-access') {
        return jsonRes({'ok': true}, 200);
      }
      return jsonRes({'message': 'Unauthorized'}, 401);
    }));
    await Future.wait([Api.me(), Api.kycMe(), Api.myBookings().then((_) => <String, dynamic>{}).catchError((_) => <String, dynamic>{})]);
    expect(refreshCalls, 1);
  });

  test('T75 banned refresh clears storage, notifies Arabic, no retry', () async {
    var meCalls = 0;
    String? notified;
    final storage = await seeded(MockClient((req) async {
      if (req.url.path == '/auth/refresh') {
        return jsonRes(
            {'message': 'تم حظر هذا الحساب لمخالفة سياسات المنصة.'}, 401);
      }
      meCalls++;
      return jsonRes({'message': 'Unauthorized'}, 401);
    }));
    Api.onSessionExpired = (m) => notified = m;
    await expectLater(Api.me(), throwsA(isA<SessionExpiredException>()));
    expect(meCalls, 1);
    expect(notified, sessionBannedMessageAr);
    expect(storage.token, isNull);
    expect(storage.refresh, isNull);
    expect(Api.isLoggedIn, isFalse);
  });

  test('T75 second 401 after refresh expires session, no loop', () async {
    var refreshCalls = 0;
    var meCalls = 0;
    final storage = await seeded(MockClient((req) async {
      if (req.url.path == '/auth/refresh') {
        refreshCalls++;
        return jsonRes(
            {'accessToken': 'new-access', 'refreshToken': 'new-refresh'}, 200);
      }
      meCalls++;
      return jsonRes({'message': sessionExpiredMessageAr}, 401);
    }));
    await expectLater(Api.me(), throwsA(isA<SessionExpiredException>()));
    expect(refreshCalls, 1);
    expect(meCalls, 2);
    expect(storage.token, isNull);
  });

  test('T75 logout posts refresh token and clears even on network fail',
      () async {
    var logoutCalls = 0;
    final storage = await seeded(MockClient((req) async {
      if (req.url.path == '/auth/logout') {
        logoutCalls++;
        expect(jsonDecode(req.body)['refreshToken'], 'old-refresh');
        throw http.ClientException('offline');
      }
      return jsonRes({}, 200);
    }));
    await Api.logout();
    expect(logoutCalls, 1);
    expect(storage.token, isNull);
    expect(storage.refresh, isNull);
    expect(Api.isLoggedIn, isFalse);
  });

  test('T75 verifyOtp stores the refresh token in secure storage', () async {
    final storage = MemoryStorage();
    Api.configureForTest(
      client: MockClient((req) async => jsonRes(
          {'accessToken': 'a1', 'refreshToken': 'r1'}, 200)),
      storage: storage,
    );
    await Api.verifyOtp('+962790000000', '123456');
    expect(storage.token, 'a1');
    expect(storage.refresh, 'r1');
  });
}
