/// T45 browse search + price-range filters (domain).
/// The server is authoritative (browse-filters.policy.ts); these bounds
/// mirror it so invalid input is caught before a request, and the
/// presentation layer only renders fields and the Arabic error.
const int browseSearchMaxLength = 100;
const double browseMaxPrice = 99999999.99;

/// T47 sort options. Default is cheapest-first (comparison hub rule);
/// only an explicit user choice reorders. Query values + Arabic labels
/// live in domain so presentation only renders them.
enum BrowseSort {
  cheapest('cheapest', 'الأرخص أولًا'),
  newest('newest', 'الأحدث'),
  priceDesc('price_desc', 'الأعلى سعرًا');

  const BrowseSort(this.queryValue, this.label);
  final String queryValue;
  final String label;
}

/// T47 trust filter label (domain, not presentation).
const String browseVerifiedOnlyLabel = 'بائع موثّق فقط';

class BrowseFilters {
  final String? q;
  final double? minPrice;
  final double? maxPrice;
  final BrowseSort sort;
  final bool verifiedOnly;

  const BrowseFilters({
    this.q,
    this.minPrice,
    this.maxPrice,
    this.sort = BrowseSort.cheapest,
    this.verifiedOnly = false,
  });

  static const BrowseFilters empty = BrowseFilters();

  bool get isActive =>
      q != null ||
      minPrice != null ||
      maxPrice != null ||
      sort != BrowseSort.cheapest ||
      verifiedOnly;

  BrowseFilters copyWith({BrowseSort? sort, bool? verifiedOnly}) {
    return BrowseFilters(
      q: q,
      minPrice: minPrice,
      maxPrice: maxPrice,
      sort: sort ?? this.sort,
      verifiedOnly: verifiedOnly ?? this.verifiedOnly,
    );
  }

  String get searchText => q ?? '';
  String get minPriceText => _priceText(minPrice);
  String get maxPriceText => _priceText(maxPrice);

  static String _priceText(double? value) {
    if (value == null) return '';
    return value == value.roundToDouble() ? '${value.toInt()}' : '$value';
  }

  @override
  bool operator ==(Object other) =>
      other is BrowseFilters &&
      other.q == q &&
      other.minPrice == minPrice &&
      other.maxPrice == maxPrice &&
      other.sort == sort &&
      other.verifiedOnly == verifiedOnly;

  @override
  int get hashCode => Object.hash(q, minPrice, maxPrice, sort, verifiedOnly);
}

/// Result of parsing raw filter field text: either [filters] to apply or
/// an Arabic [error] to show. Parsing/validation lives here, never in
/// presentation.
class BrowseFilterInput {
  final BrowseFilters? filters;
  final String? error;

  const BrowseFilterInput.ok(this.filters) : error = null;
  const BrowseFilterInput.invalid(this.error) : filters = null;
}

final RegExp _pricePattern = RegExp(r'^[0-9]+(\.[0-9]{1,2})?$');

double? _parsePrice(String text) {
  if (!_pricePattern.hasMatch(text)) return null;
  final value = double.tryParse(text);
  if (value == null || value < 0 || value > browseMaxPrice) return null;
  return value;
}

BrowseFilterInput parseBrowseFilterInput({
  required String searchText,
  required String minPriceText,
  required String maxPriceText,
  BrowseSort sort = BrowseSort.cheapest,
  bool verifiedOnly = false,
}) {
  final q = searchText.trim();
  if (q.length > browseSearchMaxLength) {
    return const BrowseFilterInput.invalid(
      'نص البحث طويل: الحد الأقصى 100 حرف',
    );
  }
  final minText = minPriceText.trim();
  final maxText = maxPriceText.trim();
  final minPrice = minText.isEmpty ? null : _parsePrice(minText);
  if (minText.isNotEmpty && minPrice == null) {
    return const BrowseFilterInput.invalid(
      'الحد الأدنى للسعر غير صالح: اكتب رقمًا غير سالب',
    );
  }
  final maxPrice = maxText.isEmpty ? null : _parsePrice(maxText);
  if (maxText.isNotEmpty && maxPrice == null) {
    return const BrowseFilterInput.invalid(
      'الحد الأقصى للسعر غير صالح: اكتب رقمًا غير سالب',
    );
  }
  if (minPrice != null && maxPrice != null && minPrice > maxPrice) {
    return const BrowseFilterInput.invalid(
      'نطاق السعر غير صالح: الحد الأدنى أكبر من الحد الأقصى',
    );
  }
  return BrowseFilterInput.ok(
    BrowseFilters(
      q: q.isEmpty ? null : q,
      minPrice: minPrice,
      maxPrice: maxPrice,
      sort: sort,
      verifiedOnly: verifiedOnly,
    ),
  );
}
