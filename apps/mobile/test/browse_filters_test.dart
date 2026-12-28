import 'package:flutter_test/flutter_test.dart';
import 'package:maydan/features/listings/domain/browse_filters.dart';

void main() {
  group('parseBrowseFilterInput (T45)', () {
    test('empty fields mean no filters', () {
      final result = parseBrowseFilterInput(
        searchText: '  ',
        minPriceText: '',
        maxPriceText: '',
      );
      expect(result.error, isNull);
      expect(result.filters, BrowseFilters.empty);
      expect(result.filters!.isActive, isFalse);
    });

    test('trims search text and parses price bounds', () {
      final result = parseBrowseFilterInput(
        searchText: '  مسبح  ',
        minPriceText: '100',
        maxPriceText: '200.50',
      );
      expect(result.error, isNull);
      expect(result.filters!.q, 'مسبح');
      expect(result.filters!.minPrice, 100);
      expect(result.filters!.maxPrice, 200.50);
      expect(result.filters!.isActive, isTrue);
    });

    test('rejects overlong search, bad prices and reversed range', () {
      expect(
        parseBrowseFilterInput(
          searchText: 'ا' * (browseSearchMaxLength + 1),
          minPriceText: '',
          maxPriceText: '',
        ).error,
        isNotNull,
      );
      for (final bad in ['-1', 'abc', '1e2', '10.999', '100000000']) {
        expect(
          parseBrowseFilterInput(
            searchText: '',
            minPriceText: bad,
            maxPriceText: '',
          ).error,
          isNotNull,
          reason: bad,
        );
      }
      final reversed = parseBrowseFilterInput(
        searchText: '',
        minPriceText: '200',
        maxPriceText: '100',
      );
      expect(reversed.filters, isNull);
      expect(reversed.error, contains('الحد الأدنى أكبر'));
    });

    test('equal bounds are valid and filters compare by value', () {
      final a = parseBrowseFilterInput(
        searchText: 'مسبح',
        minPriceText: '150',
        maxPriceText: '150',
      );
      final b = parseBrowseFilterInput(
        searchText: 'مسبح',
        minPriceText: '150.00',
        maxPriceText: '150',
      );
      expect(a.error, isNull);
      expect(a.filters, b.filters);
    });
  });
}
