import '../../../core/api.dart';
import '../domain/browse_page.dart';

/// Repository interface (DIP): presentation/application depend on this,
/// never on the API directly. Repositories are the only layer calling Api.
abstract interface class ListingsRepository {
  Future<BrowsePage> browsePage(String section, int page);
}

class ApiListingsRepository implements ListingsRepository {
  const ApiListingsRepository();

  @override
  Future<BrowsePage> browsePage(String section, int page) async {
    final json = await Api.listingsPage(
      section,
      page: page,
      limit: browsePageSize,
    );
    return BrowsePage.fromJson(json);
  }
}
