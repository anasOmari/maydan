import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../data/listings_repository.dart';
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

/// Paginated listings of the selected section, cheapest first (server
/// order). Switching section rebuilds from page 1; [loadMore] appends
/// the next page without duplicates. A generation counter discards
/// responses that arrive after a section switch or refresh.
class BrowseListingsNotifier extends AsyncNotifier<BrowseListingsState> {
  int _generation = 0;

  @override
  Future<BrowseListingsState> build() async {
    final section = ref.watch(selectedSectionProvider);
    ++_generation; // invalidate any in-flight loadMore/refresh
    final first =
        await ref.watch(listingsRepositoryProvider).browsePage(section, 1);
    return BrowseListingsState.fromPage(first);
  }

  Future<void> refresh() async {
    final section = ref.read(selectedSectionProvider);
    final generation = ++_generation;
    state = const AsyncLoading();
    try {
      final first =
          await ref.read(listingsRepositoryProvider).browsePage(section, 1);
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
    final generation = _generation;
    state = AsyncData(
      current.copyWith(loadingMore: true, clearLoadMoreError: true),
    );
    try {
      final next = await ref
          .read(listingsRepositoryProvider)
          .browsePage(section, current.page + 1);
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
