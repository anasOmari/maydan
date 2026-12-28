/// Domain status and Arabic labels for tourism delegate tasks.
/// Presentation reads labels/capabilities from here instead of duplicating maps.
enum DelegateTaskStatus {
  confirmed('مُسندة — بانتظار القبول', canAccept: true, canComplete: true),
  inProgress('قيد التنفيذ', canAccept: false, canComplete: true),
  completed('مكتملة', canAccept: false, canComplete: false),
  other('أخرى', canAccept: false, canComplete: false);

  final String labelAr;
  final bool canAccept;
  final bool canComplete;

  const DelegateTaskStatus(
    this.labelAr, {
    required this.canAccept,
    required this.canComplete,
  });

  static DelegateTaskStatus fromApi(String? raw) {
    switch (raw) {
      case 'confirmed':
        return DelegateTaskStatus.confirmed;
      case 'in_progress':
        return DelegateTaskStatus.inProgress;
      case 'completed':
        return DelegateTaskStatus.completed;
      default:
        return DelegateTaskStatus.other;
    }
  }
}

class DelegateTask {
  final String id;
  final String title;
  final DelegateTaskStatus status;
  final num totalAmount;
  final String currency;
  final String? startDate;
  final int? guests;
  final num? delegatePayoutAmount;

  const DelegateTask({
    required this.id,
    required this.title,
    required this.status,
    required this.totalAmount,
    required this.currency,
    this.startDate,
    this.guests,
    this.delegatePayoutAmount,
  });

  factory DelegateTask.fromJson(Map<String, dynamic> json) {
    final listing = json['listing'] is Map
        ? Map<String, dynamic>.from(json['listing'] as Map)
        : const <String, dynamic>{};
    final total = num.tryParse('${json['totalAmount'] ?? 0}') ?? 0;
    final payoutRaw = json['delegatePayoutAmount'];
    final payout = payoutRaw == null ? null : num.tryParse('$payoutRaw');
    return DelegateTask(
      id: '${json['id'] ?? ''}',
      title: '${listing['title'] ?? 'رحلة سياحية'}',
      status: DelegateTaskStatus.fromApi(json['status']?.toString()),
      totalAmount: total,
      currency: '${json['currency'] ?? 'JOD'}',
      startDate: json['startDate']?.toString(),
      guests: json['guests'] is int
          ? json['guests'] as int
          : int.tryParse('${json['guests'] ?? ''}'),
      delegatePayoutAmount: payout,
    );
  }
}
