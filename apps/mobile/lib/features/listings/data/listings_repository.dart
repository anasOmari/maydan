import '../../../core/api.dart';
import '../domain/browse_filters.dart';
import '../domain/browse_page.dart';

/// Repository interface (DIP): presentation/application depend on this,
/// never on the API directly. Repositories are the only layer calling Api.
abstract interface class ListingsRepository {
  Future<BrowsePage> browsePage(String section, int page, BrowseFilters filters);
}

class ApiListingsRepository implements ListingsRepository {
  const ApiListingsRepository();

  @override
  Future<BrowsePage> browsePage(
    String section,
    int page,
    BrowseFilters filters,
  ) async {
    final json = await Api.listingsPage(
      section,
      page: page,
      limit: browsePageSize,
      q: filters.q,
      minPrice: filters.minPrice,
      maxPrice: filters.maxPrice,
      sort: filters.sort == BrowseSort.cheapest
          ? null
          : filters.sort.queryValue,
      verifiedOnly: filters.verifiedOnly,
    );
    return BrowsePage.fromJson(json);
  }
}
