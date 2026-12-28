import 'package:flutter_riverpod/flutter_riverpod.dart';

class BookingFormState {
  final DateTime start;
  final DateTime end;
  final int guests;
  final int quantity;
  final bool busy;

  const BookingFormState({
    required this.start,
    required this.end,
    this.guests = 1,
    this.quantity = 1,
    this.busy = false,
  });

  int get nights => end.difference(start).inDays.clamp(1, 365);

  BookingFormState copyWith({
    DateTime? start,
    DateTime? end,
    int? guests,
    int? quantity,
    bool? busy,
  }) {
    return BookingFormState(
      start: start ?? this.start,
      end: end ?? this.end,
      guests: guests ?? this.guests,
      quantity: quantity ?? this.quantity,
      busy: busy ?? this.busy,
    );
  }
}

/// Riverpod controller for the booking form; the screen only renders it.
class BookingFormNotifier extends Notifier<BookingFormState> {
  @override
  BookingFormState build() => _initial();

  BookingFormState _initial() {
    final now = DateTime.now();
    return BookingFormState(
      start: now.add(const Duration(days: 1)),
      end: now.add(const Duration(days: 2)),
    );
  }

  void reset() => state = _initial();

  void pickStart(DateTime picked) {
    final end = state.end.isAfter(picked)
        ? state.end
        : picked.add(const Duration(days: 1));
    state = state.copyWith(start: picked, end: end);
  }

  void pickEnd(DateTime picked) {
    final end = picked.isAfter(state.start)
        ? picked
        : state.start.add(const Duration(days: 1));
    state = state.copyWith(end: end);
  }

  void setGuests(int value) => state = state.copyWith(guests: value);
  void setQuantity(int value) => state = state.copyWith(quantity: value);
  void setBusy(bool value) => state = state.copyWith(busy: value);
}

final bookingFormProvider =
    NotifierProvider<BookingFormNotifier, BookingFormState>(
  BookingFormNotifier.new,
);
