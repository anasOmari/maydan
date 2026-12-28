import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../data/listings_repository.dart';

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

/// Listings of the selected section, cheapest first (server order).
/// Loading/empty/error are handled by the watching screen.
final listingsProvider = FutureProvider<List<dynamic>>((ref) {
  final section = ref.watch(selectedSectionProvider);
  return ref.watch(listingsRepositoryProvider).bySection(section);
});
