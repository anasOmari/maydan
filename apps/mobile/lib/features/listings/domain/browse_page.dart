/// T44 browse pagination domain model. The server owns ordering
/// (cheapest first) and page math; the app only accumulates pages.
const int browsePageSize = 20;

class BrowsePage {
  final List<dynamic> items;
  final int page;
  final int limit;
  final int total;
  final int totalPages;
  final bool hasMore;

  const BrowsePage({
    required this.items,
    required this.page,
    required this.limit,
    required this.total,
    required this.totalPages,
    required this.hasMore,
  });

  factory BrowsePage.fromJson(Map<String, dynamic> json) {
    int asInt(dynamic v, int fallback) =>
        v is num ? v.toInt() : int.tryParse('$v') ?? fallback;
    final items = json['items'];
    return BrowsePage(
      items: items is List ? items : const [],
      page: asInt(json['page'], 1),
      limit: asInt(json['limit'], browsePageSize),
      total: asInt(json['total'], items is List ? items.length : 0),
      totalPages: asInt(json['totalPages'], 0),
      hasMore: json['hasMore'] == true,
    );
  }
}

/// Accumulated browse state across loaded pages (application state,
/// mutated only by the Riverpod notifier).
class BrowseListingsState {
  final List<dynamic> items;
  final int page;
  final int total;
  final bool hasMore;
  final bool loadingMore;
  final String? loadMoreError;

  const BrowseListingsState({
    required this.items,
    required this.page,
    required this.total,
    required this.hasMore,
    this.loadingMore = false,
    this.loadMoreError,
  });

  factory BrowseListingsState.fromPage(BrowsePage first) =>
      BrowseListingsState(
        items: first.items,
        page: first.page,
        total: first.total,
        hasMore: first.hasMore,
      );

  BrowseListingsState copyWith({
    List<dynamic>? items,
    int? page,
    int? total,
    bool? hasMore,
    bool? loadingMore,
    String? loadMoreError,
    bool clearLoadMoreError = false,
  }) {
    return BrowseListingsState(
      items: items ?? this.items,
      page: page ?? this.page,
      total: total ?? this.total,
      hasMore: hasMore ?? this.hasMore,
      loadingMore: loadingMore ?? this.loadingMore,
      loadMoreError:
          clearLoadMoreError ? null : (loadMoreError ?? this.loadMoreError),
    );
  }
}
