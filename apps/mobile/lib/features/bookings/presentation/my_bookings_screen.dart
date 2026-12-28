import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import '../application/bookings_providers.dart';

const _statusLabels = {
  'pending_payment': 'بانتظار الدفع',
  'confirmed': 'مؤكد',
  'in_progress': 'جارٍ',
  'completed': 'مكتمل',
  'cancelled': 'ملغي',
  'disputed': 'نزاع',
  'refunded': 'مسترد بالكامل',
};

class MyBookingsScreen extends ConsumerWidget {
  const MyBookingsScreen({super.key});

  Future<void> _confirmCancel(
    BuildContext context,
    WidgetRef ref,
    String bookingId,
  ) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (_) => AlertDialog(
        title: const Text('إلغاء الحجز؟'),
        content: const Text(
          'سياسة الإلغاء: استرداد 100% قبل 72 ساعة من البدء، '
          '50% بين 24 و72 ساعة، وبدون استرداد قبل أقل من 24 ساعة. '
          'الحجز غير المدفوع يُلغى بدون أي مبلغ.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('تراجع'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: const Text('أكد الإلغاء'),
          ),
        ],
      ),
    );
    if (ok != true || !context.mounted) return;
    final done = await ref.read(cancelProvider.notifier).cancel(bookingId);
    if (!context.mounted) return;
    final state = ref.read(cancelProvider);
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(done ? (state.lastResult ?? 'تم الإلغاء') : '${state.error}'),
      ),
    );
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final bookings = ref.watch(myBookingsProvider);
    final cancelState = ref.watch(cancelProvider);
    return Scaffold(
      appBar: AppBar(title: const Text('حجوزاتي')),
      body: bookings.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (e, _) => Center(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Text('صار خطأ: $e'),
              const SizedBox(height: 12),
              FilledButton(
                onPressed: () => ref.invalidate(myBookingsProvider),
                child: const Text('حاول مرة ثانية'),
              ),
            ],
          ),
        ),
        data: (items) {
          if (items.isEmpty) {
            return const Center(child: Text('لسا ما عندك حجوزات.'));
          }
          return ListView.separated(
            padding: const EdgeInsets.all(16),
            itemCount: items.length,
            separatorBuilder: (_, _) => const SizedBox(height: 12),
            itemBuilder: (context, i) {
              final b = items[i] as Map<String, dynamic>;
              final listing = (b['listing'] as Map?) ?? const {};
              final status = '${b['status'] ?? ''}';
              final cancellable =
                  status == 'pending_payment' || status == 'confirmed';
              final busy = cancelState.busyId == '${b['id']}';
              return Card(
                child: Padding(
                  padding: const EdgeInsets.all(16),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text('${listing['title'] ?? 'حجز'}',
                          style: const TextStyle(
                              fontSize: 17, fontWeight: FontWeight.bold)),
                      const SizedBox(height: 6),
                      Text('الحالة: ${_statusLabels[status] ?? status}'),
                      Text('المبلغ: ${b['totalAmount']} ${b['currency'] ?? 'JOD'}'),
                      if (b['startDate'] != null)
                        Text('البدء: ${'${b['startDate']}'.split('T').first}'),
                      if (cancellable) ...[
                        const SizedBox(height: 12),
                        OutlinedButton(
                          onPressed: busy
                              ? null
                              : () => _confirmCancel(context, ref, '${b['id']}'),
                          child: Text(busy ? 'جاري الإلغاء...' : 'إلغاء الحجز'),
                        ),
                      ],
                    ],
                  ),
                ),
              );
            },
          );
        },
      ),
    );
  }
}
