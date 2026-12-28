import '../../../core/api.dart';
import '../domain/cancel_preview.dart';

/// Repository interface (DIP): presentation/application depend on this,
/// never on the API directly. Repositories are the only layer calling Api.
abstract interface class BookingsRepository {
  Future<List<dynamic>> mine();
  Future<CancelPreview> cancelPreview(String bookingId);
  Future<Map<String, dynamic>> cancel(String bookingId);
  Future<Map<String, dynamic>> openDispute(String bookingId, String reason);
  Future<Map<String, dynamic>> create({
    required String listingId,
    required DateTime startDate,
    required DateTime endDate,
    required int guests,
    required int quantity,
  });
}

class ApiBookingsRepository implements BookingsRepository {
  const ApiBookingsRepository();

  @override
  Future<List<dynamic>> mine() => Api.myBookings();

  @override
  Future<CancelPreview> cancelPreview(String bookingId) async {
    final json = await Api.cancelPreview(bookingId);
    return CancelPreview.fromJson(json);
  }

  @override
  Future<Map<String, dynamic>> cancel(String bookingId) =>
      Api.cancelBooking(bookingId);

  @override
  Future<Map<String, dynamic>> openDispute(String bookingId, String reason) =>
      Api.openDispute(bookingId, reason);

  @override
  Future<Map<String, dynamic>> create({
    required String listingId,
    required DateTime startDate,
    required DateTime endDate,
    required int guests,
    required int quantity,
  }) =>
      Api.createBooking(
        listingId: listingId,
        startDate: startDate,
        endDate: endDate,
        guests: guests,
        quantity: quantity,
      );
}
