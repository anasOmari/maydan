import '../../../core/api.dart';
import '../domain/push_platform.dart';

abstract class PushTokenRepository {
  Future<void> register({
    required String token,
    required PushPlatform platform,
  });
}

class ApiPushTokenRepository implements PushTokenRepository {
  const ApiPushTokenRepository();

  @override
  Future<void> register({
    required String token,
    required PushPlatform platform,
  }) async {
    await Api.registerPushToken(token: token, platform: platform.apiValue);
  }
}
