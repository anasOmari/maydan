enum BookingStatus {
  pendingPayment('pending_payment', 'بانتظار الدفع', true, false),
  confirmed('confirmed', 'مؤكد', true, true),
  inProgress('in_progress', 'جارٍ', false, true),
  completed('completed', 'مكتمل', false, false),
  cancelled('cancelled', 'ملغي', false, false),
  disputed('disputed', 'نزاع مفتوح', false, false),
  refunded('refunded', 'مسترد بالكامل', false, false);

  const BookingStatus(
    this.apiValue,
    this.labelAr,
    this.isCancellable,
    this.isDisputable,
  );
  final String apiValue;
  final String labelAr;
  final bool isCancellable;
  final bool isDisputable;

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

  static bool disputableFromApi(String? value) =>
      fromApi(value)?.isDisputable ?? false;
}
