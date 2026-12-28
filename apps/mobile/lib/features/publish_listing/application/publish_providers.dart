import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../data/publish_repository.dart';

final publishRepositoryProvider = Provider<PublishRepository>(
  (ref) => const ApiPublishRepository(),
);

final governoratesProvider =
    FutureProvider<List<Map<String, dynamic>>>((ref) {
  return ref.watch(publishRepositoryProvider).governorates();
});

class PublishFormState {
  final String section;
  final String? governorateId;
  final bool submitting;
  final String? error;
  final String? createdId;
  final String? createdStatus;

  const PublishFormState({
    this.section = 'farm',
    this.governorateId,
    this.submitting = false,
    this.error,
    this.createdId,
    this.createdStatus,
  });

  PublishFormState copyWith({
    String? section,
    String? governorateId,
    bool? submitting,
    String? error,
    String? createdId,
    String? createdStatus,
    bool clearError = false,
  }) {
    return PublishFormState(
      section: section ?? this.section,
      governorateId: governorateId ?? this.governorateId,
      submitting: submitting ?? this.submitting,
      error: clearError ? null : (error ?? this.error),
      createdId: createdId ?? this.createdId,
      createdStatus: createdStatus ?? this.createdStatus,
    );
  }
}

class PublishFormNotifier extends Notifier<PublishFormState> {
  @override
  PublishFormState build() => const PublishFormState();

  void pickSection(String section) =>
      state = state.copyWith(section: section, clearError: true);

  void pickGovernorate(String? id) =>
      state = state.copyWith(governorateId: id, clearError: true);

  Future<bool> submit({
    required String title,
    required String description,
    required String priceText,
  }) async {
    final price = num.tryParse(priceText.trim());
    if (title.trim().length < 3) {
      state = state.copyWith(error: 'اكتب عنوان واضح للإعلان');
      return false;
    }
    if (description.trim().length < 10) {
      state = state.copyWith(error: 'الوصف قصير، اكتب تفاصيل أكثر');
      return false;
    }
    if (price == null || price <= 0) {
      state = state.copyWith(error: 'السعر لازم يكون رقم أكبر من صفر');
      return false;
    }
    if (state.governorateId == null) {
      state = state.copyWith(error: 'اختر المحافظة');
      return false;
    }
    state = state.copyWith(submitting: true, clearError: true);
    try {
      final created = await ref.read(publishRepositoryProvider).publish(
            section: state.section,
            title: title.trim(),
            description: description.trim(),
            price: price,
            governorateId: state.governorateId!,
          );
      state = state.copyWith(
        submitting: false,
        createdId: '${created['id'] ?? ''}',
        createdStatus: '${created['status'] ?? 'pending_review'}',
      );
      return true;
    } catch (e) {
      state = state.copyWith(submitting: false, error: '$e');
      return false;
    }
  }
}

final publishFormProvider =
    NotifierProvider<PublishFormNotifier, PublishFormState>(
  PublishFormNotifier.new,
);
