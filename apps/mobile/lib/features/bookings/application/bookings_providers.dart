import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../data/bookings_repository.dart';

final bookingsRepositoryProvider = Provider<BookingsRepository>(
  (ref) => const ApiBookingsRepository(),
);

final myBookingsProvider = FutureProvider<List<dynamic>>((ref) {
  return ref.watch(bookingsRepositoryProvider).mine();
});

class CancelState {
  final String? busyId;
  final String? error;
  final String? lastResult;

  const CancelState({this.busyId, this.error, this.lastResult});

  CancelState copyWith({
    String? busyId,
    String? error,
    String? lastResult,
    bool clearBusy = false,
    bool clearError = false,
  }) {
    return CancelState(
      busyId: clearBusy ? null : (busyId ?? this.busyId),
      error: clearError ? null : (error ?? this.error),
      lastResult: lastResult ?? this.lastResult,
    );
  }
}

class CancelNotifier extends Notifier<CancelState> {
  @override
  CancelState build() => const CancelState();

  Future<bool> cancel(String bookingId) async {
    state = state.copyWith(busyId: bookingId, clearError: true);
    try {
      final res = await ref.read(bookingsRepositoryProvider).cancel(bookingId);
      state = state.copyWith(
        clearBusy: true,
        lastResult:
            'الحالة: ${res['status']} — الاسترداد ${res['refundPercent']}% '
            '(${res['refundAmount']} ${res['currency'] ?? 'JOD'})',
      );
      ref.invalidate(myBookingsProvider);
      return true;
    } catch (e) {
      state = state.copyWith(clearBusy: true, error: '$e');
      return false;
    }
  }
}

final cancelProvider = NotifierProvider<CancelNotifier, CancelState>(
  CancelNotifier.new,
);
