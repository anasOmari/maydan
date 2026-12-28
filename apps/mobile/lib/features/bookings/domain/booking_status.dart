enum BookingStatus {
  pendingPayment('pending_payment', 'بانتظار الدفع', true),
  confirmed('confirmed', 'مؤكد', true),
  inProgress('in_progress', 'جارٍ', false),
  completed('completed', 'مكتمل', false),
  cancelled('cancelled', 'ملغي', false),
  disputed('disputed', 'نزاع', false),
  refunded('refunded', 'مسترد بالكامل', false);

  const BookingStatus(this.apiValue, this.labelAr, this.isCancellable);
  final String apiValue;
  final String labelAr;
  final bool isCancellable;

  static BookingStatus? fromApi(String? value) {
    for (final s in values) {
      if (s.apiValue == value) return s;
    }
    return null;
  }

  static String labelFromApi(String? value) =>
      fromApi(value)?.labelAr ?? (value ?? '');

  static bool cancellableFromApi(String? value) =>
      fromApi(value)?.isCancellable ?? false;
}
