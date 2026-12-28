import 'package:flutter_riverpod/flutter_riverpod.dart';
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

  const AuthState({
    this.busy = false,
    this.codeSent = false,
    this.loggedIn = false,
    this.phone,
  });

  AuthState copyWith({
    bool? busy,
    bool? codeSent,
    bool? loggedIn,
    String? phone,
  }) {
    return AuthState(
      busy: busy ?? this.busy,
      codeSent: codeSent ?? this.codeSent,
      loggedIn: loggedIn ?? this.loggedIn,
      phone: phone ?? this.phone,
    );
  }
}

/// Riverpod controller for the whole auth flow; screens only render state.
class AuthNotifier extends Notifier<AuthState> {
  @override
  AuthState build() {
    final repo = ref.read(authRepositoryProvider);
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
