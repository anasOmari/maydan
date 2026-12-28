import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../data/listings_repository.dart';
import '../domain/browse_filters.dart';
import '../domain/browse_page.dart';

final listingsRepositoryProvider = Provider<ListingsRepository>(
  (ref) => const ApiListingsRepository(),
);

class SelectedSectionNotifier extends Notifier<String> {
  @override
  String build() => 'farm';

  void pick(String section) => state = section;
}

final selectedSectionProvider =
    NotifierProvider<SelectedSectionNotifier, String>(
  SelectedSectionNotifier.new,
);


/// Applied browse filters + last validation error. Draft field text
/// stays in presentation controllers; only a valid apply commits new
/// filters here, which rebuilds browse from page 1.
class BrowseFiltersState {
  final BrowseFilters filters;
  final String? error;

  const BrowseFiltersState({this.filters = BrowseFilters.empty, this.error});
}

class BrowseFiltersNotifier extends Notifier<BrowseFiltersState> {
  @override
  BrowseFiltersState build() => const BrowseFiltersState();

  void applyInput({
    required String searchText,
    required String minPriceText,
    required String maxPriceText,
  }) {
    final result = parseBrowseFilterInput(
      searchText: searchText,
      minPriceText: minPriceText,
      maxPriceText: maxPriceText,
      // Applying search/price never resets the chosen sort/trust filter.
      sort: state.filters.sort,
      verifiedOnly: state.filters.verifiedOnly,
    );
    if (result.error != null) {
      // Invalid input never commits; current results stay untouched.
      state = BrowseFiltersState(filters: state.filters, error: result.error);
      return;
    }
    state = BrowseFiltersState(filters: result.filters!);
  }

  /// T47: explicit sort choice commits immediately (page 1 rebuild via
  /// the listings watch); default remains cheapest-first.
  void setSort(BrowseSort sort) {
    state = BrowseFiltersState(filters: state.filters.copyWith(sort: sort));
  }

  void setVerifiedOnly(bool verifiedOnly) {
    state = BrowseFiltersState(
      filters: state.filters.copyWith(verifiedOnly: verifiedOnly),
    );
  }

  void clear() => state = const BrowseFiltersState();
}

final browseFiltersProvider =
    NotifierProvider<BrowseFiltersNotifier, BrowseFiltersState>(
  BrowseFiltersNotifier.new,
);

/// Paginated listings of the selected section, cheapest first by
/// default (server order; explicit T47 sort may reorder). Switching
/// section or applying search/price/sort/trust filters rebuilds
/// from page 1; [loadMore] appends the next page under the same filters
/// without duplicates. A generation counter discards responses that
/// arrive after a section/filter switch or refresh.
class BrowseListingsNotifier extends AsyncNotifier<BrowseListingsState> {
  int _generation = 0;

  @override
  Future<BrowseListingsState> build() async {
    final section = ref.watch(selectedSectionProvider);
    // Only the committed filters refetch; a validation error must not.
    final filters =
        ref.watch(browseFiltersProvider.select((s) => s.filters));
    ++_generation; // invalidate any in-flight loadMore/refresh
    final first = await ref
        .watch(listingsRepositoryProvider)
        .browsePage(section, 1, filters);
    return BrowseListingsState.fromPage(first);
  }

  Future<void> refresh() async {
    final section = ref.read(selectedSectionProvider);
    final filters = ref.read(browseFiltersProvider).filters;
    final generation = ++_generation;
    state = const AsyncLoading();
    try {
      final first =
          await ref.read(listingsRepositoryProvider).browsePage(section, 1, filters);
      if (generation != _generation) return;
      state = AsyncData(BrowseListingsState.fromPage(first));
    } catch (error, stack) {
      if (generation != _generation) return;
      state = AsyncError(error, stack);
    }
  }

  Future<void> loadMore() async {
    final current = state.value;
    if (current == null || current.loadingMore || !current.hasMore) return;
    final section = ref.read(selectedSectionProvider);
    final filters = ref.read(browseFiltersProvider).filters;
    final generation = _generation;
    state = AsyncData(
      current.copyWith(loadingMore: true, clearLoadMoreError: true),
    );
    try {
      final next = await ref
          .read(listingsRepositoryProvider)
          .browsePage(section, current.page + 1, filters);
      if (generation != _generation) return; // section switched mid-flight
      final seen = <String>{
        for (final item in current.items)
          if (item is Map && item['id'] != null) '${item['id']}',
      };
      final merged = [...current.items];
      for (final item in next.items) {
        final id = item is Map ? item['id'] : null;
        if (id != null && !seen.add('$id')) continue; // no duplicates
        merged.add(item);
      }
      state = AsyncData(
        current.copyWith(
          items: merged,
          page: next.page,
          total: next.total,
          hasMore: next.hasMore,
          loadingMore: false,
          clearLoadMoreError: true,
        ),
      );
    } catch (_) {
      if (generation != _generation) return;
      // Keep loaded items; surface a retryable Arabic error.
      state = AsyncData(
        current.copyWith(
          loadingMore: false,
          loadMoreError: 'ما قدرنا نحمّل المزيد، حاول مرة ثانية',
        ),
      );
    }
  }
}

final listingsProvider =
    AsyncNotifierProvider<BrowseListingsNotifier, BrowseListingsState>(
  BrowseListingsNotifier.new,
);
