import 'dart:typed_data';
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
  final Uint8List? imageBytes;
  final String? imageName;
  final bool submitting;
  final String? error;
  final String? createdId;
  final String? createdStatus;
  final String? createdMessage;

  const PublishFormState({
    this.section = 'farm',
    this.governorateId,
    this.imageBytes,
    this.imageName,
    this.submitting = false,
    this.error,
    this.createdId,
    this.createdStatus,
    this.createdMessage,
  });

  PublishFormState copyWith({
    String? section,
    String? governorateId,
    Uint8List? imageBytes,
    String? imageName,
    bool? submitting,
    String? error,
    String? createdId,
    String? createdStatus,
    String? createdMessage,
    bool clearError = false,
    bool clearImage = false,
  }) {
    return PublishFormState(
      section: section ?? this.section,
      governorateId: governorateId ?? this.governorateId,
      imageBytes: clearImage ? null : (imageBytes ?? this.imageBytes),
      imageName: clearImage ? null : (imageName ?? this.imageName),
      submitting: submitting ?? this.submitting,
      error: clearError ? null : (error ?? this.error),
      createdId: createdId ?? this.createdId,
      createdStatus: createdStatus ?? this.createdStatus,
      createdMessage: createdMessage ?? this.createdMessage,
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

  void setImage(Uint8List bytes, String name) => state =
      state.copyWith(imageBytes: bytes, imageName: name, clearError: true);

  void clearImage() => state = state.copyWith(clearImage: true);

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
      final repo = ref.read(publishRepositoryProvider);
      final created = await repo.publish(
        section: state.section,
        title: title.trim(),
        description: description.trim(),
        price: price,
        governorateId: state.governorateId!,
      );
      final createdId = '${created['id'] ?? ''}';
      // T43: the image upload can hold the listing (e.g. photo matched
      // to another seller); the backend Arabic message/status from the
      // upload wins over the create response. No fingerprint logic here.
      Map<String, dynamic>? uploaded;
      if (createdId.isNotEmpty && state.imageBytes != null) {
        uploaded = await repo.uploadImage(
          listingId: createdId,
          bytes: state.imageBytes!,
          filename: state.imageName ?? 'photo.jpg',
        );
      }
      state = state.copyWith(
        submitting: false,
        createdId: createdId,
        createdStatus:
            '${uploaded?['listingStatus'] ?? created['status'] ?? 'pending_review'}',
        createdMessage: uploaded?['reviewMessage']?.toString() ??
            created['reviewMessage']?.toString(),
        clearImage: true,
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

/// T40 price-edit state: application layer only. The backend decides hold vs
/// active and returns the Arabic review message; presentation shows it as-is.
class PriceEditState {
  final bool submitting;
  final String? error;
  final String? message;
  const PriceEditState({this.submitting = false, this.error, this.message});
}

class PriceEditNotifier extends Notifier<PriceEditState> {
  @override
  PriceEditState build() => const PriceEditState();

  Future<bool> submit({
    required String listingId,
    required String priceText,
  }) async {
    final price = num.tryParse(priceText.trim());
    if (price == null || price <= 0) {
      state = const PriceEditState(error: 'السعر لازم يكون رقم أكبر من صفر');
      return false;
    }
    state = const PriceEditState(submitting: true);
    try {
      final result = await ref
          .read(publishRepositoryProvider)
          .updatePrice(listingId: listingId, price: price);
      state = PriceEditState(
        message: result['reviewMessage']?.toString() ?? 'تم تحديث السعر بنجاح.',
      );
      return true;
    } catch (e) {
      state = PriceEditState(error: '$e');
      return false;
    }
  }
}

final priceEditProvider =
    NotifierProvider<PriceEditNotifier, PriceEditState>(PriceEditNotifier.new);
