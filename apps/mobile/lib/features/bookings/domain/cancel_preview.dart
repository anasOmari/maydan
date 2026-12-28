/// Backend-computed cancellation refund preview (no policy math in presentation).
class CancelPreview {
  final String bookingId;
  final bool paid;
  final num escrowAmount;
  final int refundPercent;
  final num refundAmount;
  final num providerReleasedAmount;
  final String currency;

  const CancelPreview({
    required this.bookingId,
    required this.paid,
    required this.escrowAmount,
    required this.refundPercent,
    required this.refundAmount,
    required this.providerReleasedAmount,
    required this.currency,
  });

  factory CancelPreview.fromJson(Map<String, dynamic> json) {
    return CancelPreview(
      bookingId: '${json['bookingId'] ?? ''}',
      paid: json['paid'] == true,
      escrowAmount: num.tryParse('${json['escrowAmount'] ?? 0}') ?? 0,
      refundPercent: int.tryParse('${json['refundPercent'] ?? 0}') ?? 0,
      refundAmount: num.tryParse('${json['refundAmount'] ?? 0}') ?? 0,
      providerReleasedAmount:
          num.tryParse('${json['providerReleasedAmount'] ?? 0}') ?? 0,
      currency: '${json['currency'] ?? 'JOD'}',
    );
  }
}

/// Sums recorded Refund ledger entries returned with a booking from GET /bookings/mine.
num recordedRefundAmount(Map<String, dynamic> booking) {
  final raw = booking['refunds'];
  if (raw is! List) return 0;
  num sum = 0;
  for (final item in raw) {
    if (item is Map) {
      sum += num.tryParse('${item['amount'] ?? 0}') ?? 0;
    }
  }
  return sum;
}
