import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:maydan/core/theme/app_theme.dart';
import 'package:maydan/features/bookings/application/bookings_providers.dart';
import 'package:maydan/features/bookings/data/bookings_repository.dart';
import 'package:maydan/features/bookings/domain/cancel_preview.dart';
import 'package:maydan/features/bookings/presentation/my_bookings_screen.dart';

class _FakeBookingsRepository implements BookingsRepository {
  bool cancelled = false;
  bool disputed = false;

  @override
  Future<List<dynamic>> mine() async => [
        {
          'id': 'b-1',
          'status': disputed
              ? 'disputed'
              : cancelled
                  ? 'cancelled'
                  : 'confirmed',
          'totalAmount': '200',
          'currency': 'JOD',
          'startDate': '2026-12-30T12:00:00.000Z',
          'listing': {'title': 'رحلة وادي رم'},
          'refunds': cancelled
              ? [
                  {'amount': '90'}
                ]
              : [],
        },
      ];

  @override
  Future<CancelPreview> cancelPreview(String bookingId) async =>
      const CancelPreview(
        bookingId: 'b-1',
        paid: true,
        escrowAmount: 180,
        refundPercent: 50,
        refundAmount: 90,
        providerReleasedAmount: 90,
        currency: 'JOD',
      );

  @override
  Future<Map<String, dynamic>> cancel(String bookingId) async {
    cancelled = true;
    return {
      'bookingId': bookingId,
      'status': 'cancelled',
      'refundPercent': 50,
      'refundAmount': 90,
      'providerReleasedAmount': 90,
      'currency': 'JOD',
    };
  }

  @override
  Future<Map<String, dynamic>> openDispute(
    String bookingId,
    String reason,
  ) async {
    disputed = true;
    return {
      'bookingId': bookingId,
      'status': 'disputed',
      'reason': reason,
    };
  }

  @override
  Future<Map<String, dynamic>> create({
    required String listingId,
    required DateTime startDate,
    required DateTime endDate,
    required int guests,
    required int quantity,
  }) async =>
      {};
}

void main() {
  testWidgets(
      'MyBookingsScreen shows backend refund preview before confirming and recorded refund after cancelling',
      (tester) async {
    final repo = _FakeBookingsRepository();
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          bookingsRepositoryProvider.overrideWithValue(repo),
        ],
        child: MaterialApp(
          theme: AppTheme.light(),
          home: const Directionality(
            textDirection: TextDirection.rtl,
            child: MyBookingsScreen(),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('رحلة وادي رم'), findsOneWidget);
    await tester.tap(find.text('إلغاء الحجز'));
    await tester.pumpAndSettle();

    // Backend preview shown in confirmation dialog
    expect(find.textContaining('50%'), findsOneWidget);
    expect(find.textContaining('90 JOD'), findsOneWidget);

    // Confirm cancellation
    await tester.tap(find.text('أكد الإلغاء'));
    await tester.pumpAndSettle();

    expect(find.text('الحالة: ملغي'), findsOneWidget);
    expect(find.text('الاسترداد المسجّل: 90 JOD'), findsOneWidget);
  });
}
