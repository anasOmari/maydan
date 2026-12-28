import '../../../core/api.dart';

/// Repository interface (DIP): presentation/application depend on this,
/// never on the API directly. Repositories are the only layer calling Api.
abstract interface class BookingsRepository {
  Future<List<dynamic>> mine();
  Future<Map<String, dynamic>> cancel(String bookingId);
}

class ApiBookingsRepository implements BookingsRepository {
  const ApiBookingsRepository();

  @override
  Future<List<dynamic>> mine() => Api.myBookings();

  @override
  Future<Map<String, dynamic>> cancel(String bookingId) =>
      Api.cancelBooking(bookingId);
}
