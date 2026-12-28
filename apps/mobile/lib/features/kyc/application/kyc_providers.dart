import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../data/kyc_repository.dart';

final kycRepositoryProvider = Provider<KycRepository>(
  (ref) => const ApiKycRepository(),
);

final kycMeProvider = FutureProvider<Map<String, dynamic>>((ref) {
  return ref.watch(kycRepositoryProvider).me();
});

class KycFormState {
  final String docType;
  final bool submitting;
  final String? error;
  final String? submittedId;
  final String? submittedStatus;

  const KycFormState({
    this.docType = 'commercial_register',
    this.submitting = false,
    this.error,
    this.submittedId,
    this.submittedStatus,
  });

  KycFormState copyWith({
    String? docType,
    bool? submitting,
    String? error,
    String? submittedId,
    String? submittedStatus,
    bool clearError = false,
  }) {
    return KycFormState(
      docType: docType ?? this.docType,
      submitting: submitting ?? this.submitting,
      error: clearError ? null : (error ?? this.error),
      submittedId: submittedId ?? this.submittedId,
      submittedStatus: submittedStatus ?? this.submittedStatus,
    );
  }
}

class KycFormNotifier extends Notifier<KycFormState> {
  @override
  KycFormState build() => const KycFormState();

  void pickDocType(String docType) =>
      state = state.copyWith(docType: docType, clearError: true);

  Future<bool> submit(String fileUrl) async {
    final url = fileUrl.trim();
    if (!url.startsWith('http://') && !url.startsWith('https://')) {
      state = state.copyWith(error: 'حط رابط صحيح للمستند');
      return false;
    }
    state = state.copyWith(submitting: true, clearError: true);
    try {
      final created = await ref.read(kycRepositoryProvider).submit(
            docType: state.docType,
            fileUrl: url,
          );
      state = state.copyWith(
        submitting: false,
        submittedId: '${created['id'] ?? ''}',
        submittedStatus: '${created['status'] ?? 'pending'}',
      );
      ref.invalidate(kycMeProvider);
      return true;
    } catch (e) {
      state = state.copyWith(submitting: false, error: '$e');
      return false;
    }
  }
}

final kycFormProvider = NotifierProvider<KycFormNotifier, KycFormState>(
  KycFormNotifier.new,
);
