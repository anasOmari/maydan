import '../../../core/api.dart';

/// Repository interface (DIP): presentation/application depend on this,
/// never on the API directly. Repositories are the only layer calling Api.
abstract interface class PublishRepository {
  Future<List<Map<String, dynamic>>> governorates();
  Future<Map<String, dynamic>> publish({
    required String section,
    required String title,
    required String description,
    required num price,
    required String governorateId,
  });
  Future<Map<String, dynamic>> updatePrice({
    required String listingId,
    required num price,
  });
  Future<Map<String, dynamic>> uploadImage({
    required String listingId,
    required List<int> bytes,
    required String filename,
  });
}

class ApiPublishRepository implements PublishRepository {
  const ApiPublishRepository();

  @override
  Future<List<Map<String, dynamic>>> governorates() async {
    final items = await Api.governorates();
    return items
        .whereType<Map>()
        .map((e) => Map<String, dynamic>.from(e))
        .toList();
  }

  @override
  Future<Map<String, dynamic>> publish({
    required String section,
    required String title,
    required String description,
    required num price,
    required String governorateId,
  }) {
    return Api.createListing(
      section: section,
      title: title,
      description: description,
      price: price,
      governorateId: governorateId,
    );
  }

  @override
  Future<Map<String, dynamic>> updatePrice({
    required String listingId,
    required num price,
  }) {
    return Api.updateListingPrice(listingId: listingId, price: price);
  }

  @override
  Future<Map<String, dynamic>> uploadImage({
    required String listingId,
    required List<int> bytes,
    required String filename,
  }) {
    return Api.uploadListingImage(
      listingId: listingId,
      bytes: bytes,
      filename: filename,
    );
  }
}
