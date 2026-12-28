import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../data/push_token_repository.dart';
import '../domain/push_platform.dart';

const String _envDeviceToken = String.fromEnvironment('FCM_DEVICE_TOKEN');

final pushTokenRepositoryProvider = Provider<PushTokenRepository>(
  (ref) => const ApiPushTokenRepository(),
);

class PushTokenState {
  final bool registered;
  final String? lastToken;
  final String? error;

  const PushTokenState({
    this.registered = false,
    this.lastToken,
    this.error,
  });
}

/// Riverpod controller for registering the device's FCM token with the API.
class PushTokenNotifier extends Notifier<PushTokenState> {
  @override
  PushTokenState build() => const PushTokenState();

  Future<bool> register(String token, {PushPlatform? platform}) async {
    final trimmed = token.trim();
    if (trimmed.length < 10) return false;
    try {
      await ref.read(pushTokenRepositoryProvider).register(
            token: trimmed,
            platform: platform ?? detectCurrentPushPlatform(),
          );
      state = PushTokenState(registered: true, lastToken: trimmed);
      return true;
    } catch (e) {
      state = PushTokenState(registered: false, error: '$e');
      return false;
    }
  }

  /// Registers a token supplied at build/runtime via `--dart-define=FCM_DEVICE_TOKEN=...`
  /// when present; silently skips if no token is provided yet.
  Future<void> registerFromEnvironment() async {
    if (_envDeviceToken.trim().isEmpty) return;
    await register(_envDeviceToken);
  }
}

final pushTokenProvider =
    NotifierProvider<PushTokenNotifier, PushTokenState>(
  PushTokenNotifier.new,
);
