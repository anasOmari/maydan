import '../../../core/api.dart';

/// Repository interface (DIP): presentation/application depend on this,
/// never on the API directly. Repositories are the only layer calling Api.
abstract interface class ListingsRepository {
  Future<List<dynamic>> bySection(String section);
}

class ApiListingsRepository implements ListingsRepository {
  const ApiListingsRepository();

  @override
  Future<List<dynamic>> bySection(String section) => Api.listings(section);
}
