import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../../core/api.dart';
import '../../notifications/application/push_token_providers.dart';
import '../data/auth_repository.dart';
import '../domain/auth_errors.dart';

final authRepositoryProvider = Provider<AuthRepository>(
  (ref) => const ApiAuthRepository(),
);

class AuthState {
  final bool busy;
  final bool codeSent;
  final bool loggedIn;
  final String? phone;

  /// Arabic reason the session ended (expired/banned), shown on the
  /// login screen; null during a normal session.
  final String? sessionMessage;

  const AuthState({
    this.busy = false,
    this.codeSent = false,
    this.loggedIn = false,
    this.phone,
    this.sessionMessage,
  });

  AuthState copyWith({
    bool? busy,
    bool? codeSent,
    bool? loggedIn,
    String? phone,
    String? sessionMessage,
    bool clearSessionMessage = false,
  }) {
    return AuthState(
      busy: busy ?? this.busy,
      codeSent: codeSent ?? this.codeSent,
      loggedIn: loggedIn ?? this.loggedIn,
      phone: phone ?? this.phone,
      sessionMessage:
          clearSessionMessage ? null : (sessionMessage ?? this.sessionMessage),
    );
  }
}

/// Riverpod controller for the whole auth flow; screens only render state.
class AuthNotifier extends Notifier<AuthState> {
  @override
  AuthState build() {
    final repo = ref.read(authRepositoryProvider);
    // T75: dead session (refresh rejected / second 401) flips the app
    // back to logged-out with the Arabic reason for the login screen.
    Api.onSessionExpired = (messageAr) {
      state = AuthState(sessionMessage: messageAr);
    };
    return AuthState(loggedIn: repo.isLoggedIn, phone: repo.phone);
  }

  void resetForm() =>
      state = state.copyWith(busy: false, codeSent: false);

  /// Returns an error message, or null on success.
  Future<String?> requestOtp(String phone) async {
    if (!phone.startsWith('+962') || phone.length < 12) {
      return 'اكتب رقم أردني كامل بصيغة +9627xxxxxxxx';
    }
    state = state.copyWith(busy: true);
    try {
      await ref.read(authRepositoryProvider).requestOtp(phone);
      state = state.copyWith(busy: false, codeSent: true);
      return null;
    } catch (e) {
      state = state.copyWith(busy: false);
      return authErrorMessageAr(e);
    }
  }

  /// Returns an error message, or null on success.
  Future<String?> verifyOtp(String phone, String code) async {
    if (code.isEmpty) return 'اكتب رمز التحقق أولًا';
    state = state.copyWith(busy: true);
    try {
      final repo = ref.read(authRepositoryProvider);
      await repo.verifyOtp(phone, code);
      final me = await repo.me();
      state = state.copyWith(
        busy: false,
        loggedIn: true,
        phone: '${me['phone'] ?? phone}',
        clearSessionMessage: true,
      );
      await ref.read(pushTokenProvider.notifier).registerFromEnvironment();
      return null;
    } catch (e) {
      state = state.copyWith(busy: false);
      return authErrorMessageAr(e);
    }
  }

  Future<Map<String, dynamic>> me() =>
      ref.read(authRepositoryProvider).me();

  Future<void> logout() async {
    await ref.read(authRepositoryProvider).logout();
    state = const AuthState();
  }
}

final authProvider = NotifierProvider<AuthNotifier, AuthState>(
  AuthNotifier.new,
);
