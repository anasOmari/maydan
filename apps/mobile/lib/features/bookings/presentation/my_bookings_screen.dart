import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import '../../../core/theme/app_theme.dart';
import '../application/bookings_providers.dart';
import '../domain/booking_status.dart';
import '../domain/cancel_preview.dart';

class MyBookingsScreen extends ConsumerWidget {
  const MyBookingsScreen({super.key});

  Future<void> _confirmCancel(
    BuildContext context,
    WidgetRef ref,
    String bookingId,
  ) async {
    final preview =
        await ref.read(cancelProvider.notifier).previewCancel(bookingId);
    if (!context.mounted) return;
    if (preview == null) {
      final err = ref.read(cancelProvider).error ?? 'تعذر جلب تفاصيل الإلغاء';
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(err)));
      return;
    }

    final dialogBody = preview.paid
        ? 'نسبة الاسترداد المتوقعة: ${preview.refundPercent}%\n'
            'مبلغ الاسترداد المتوقع: ${preview.refundAmount} ${preview.currency}'
        : 'هذا الحجز غير مدفوع وسيتم إلغاؤه بدون مبلغ استرداد.';

    final ok = await showDialog<bool>(
      context: context,
      builder: (_) => AlertDialog(
        title: const Text('تأكيد إلغاء الحجز'),
        content: Text(dialogBody),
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
        content:
            Text(done ? (state.lastResult ?? 'تم الإلغاء') : '${state.error}'),
      ),
    );
  }

  Future<void> _openDispute(
    BuildContext context,
    WidgetRef ref,
    String bookingId,
  ) async {
    final controller = TextEditingController();
    final reason = await showDialog<String>(
      context: context,
      builder: (_) => AlertDialog(
        title: const Text('فتح نزاع على الحجز'),
        content: TextField(
          controller: controller,
          maxLines: 3,
          decoration: const InputDecoration(
            labelText: 'سبب النزاع',
            hintText: 'اشرح المشكلة بإيجاز',
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: const Text('تراجع'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, controller.text),
            child: const Text('إرسال النزاع'),
          ),
        ],
      ),
    );
    controller.dispose();
    if (reason == null || !context.mounted) return;
    final done =
        await ref.read(cancelProvider.notifier).openDispute(bookingId, reason);
    if (!context.mounted) return;
    final state = ref.read(cancelProvider);
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content:
            Text(done ? (state.lastResult ?? 'تم فتح النزاع') : '${state.error}'),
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
          child: Padding(
            padding: const EdgeInsets.all(AppSpacing.lg),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Text('صار خطأ: $e', textAlign: TextAlign.center),
                const SizedBox(height: AppSpacing.md),
                FilledButton(
                  onPressed: () => ref.invalidate(myBookingsProvider),
                  child: const Text('حاول مرة ثانية'),
                ),
              ],
            ),
          ),
        ),
        data: (items) {
          if (items.isEmpty) {
            return const Center(child: Text('لسا ما عندك حجوزات.'));
          }
          return ListView.separated(
            padding: const EdgeInsets.all(AppSpacing.md),
            itemCount: items.length,
            separatorBuilder: (_, _) => const SizedBox(height: AppSpacing.md),
            itemBuilder: (context, i) {
              final b = Map<String, dynamic>.from(items[i] as Map);
              final listing = (b['listing'] as Map?) ?? const {};
              final status = '${b['status'] ?? ''}';
              final currency = '${b['currency'] ?? 'JOD'}';
              final cancellable = BookingStatus.cancellableFromApi(status);
              final disputable = BookingStatus.disputableFromApi(status);
              final refunded = recordedRefundAmount(b);
              final busy = cancelState.busyId == '${b['id']}';
              return Card(
                child: Padding(
                  padding: const EdgeInsets.all(AppSpacing.md),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text('${listing['title'] ?? 'حجز'}',
                          style: const TextStyle(
                              fontSize: 17, fontWeight: FontWeight.bold)),
                      const SizedBox(height: 6),
                      Text('الحالة: ${BookingStatus.labelFromApi(status)}'),
                      Text('المبلغ: ${b['totalAmount']} $currency'),
                      if (b['startDate'] != null)
                        Text('البدء: ${'${b['startDate']}'.split('T').first}'),
                      if (status == BookingStatus.cancelled.apiValue ||
                          refunded > 0)
                        Text(
                          'الاسترداد المسجّل: $refunded $currency',
                          style: const TextStyle(fontWeight: FontWeight.w600),
                        ),
                      if (cancellable || disputable) ...[
                        const SizedBox(height: AppSpacing.md),
                        Row(
                          children: [
                            if (cancellable)
                              Expanded(
                                child: SizedBox(
                                  height: 48,
                                  child: OutlinedButton(
                                    onPressed: busy
                                        ? null
                                        : () => _confirmCancel(
                                            context, ref, '${b['id']}'),
                                    child: Text(
                                        busy ? 'جاري التحميل...' : 'إلغاء الحجز'),
                                  ),
                                ),
                              ),
                            if (cancellable && disputable)
                              const SizedBox(width: AppSpacing.sm),
                            if (disputable)
                              Expanded(
                                child: SizedBox(
                                  height: 48,
                                  child: OutlinedButton(
                                    onPressed: busy
                                        ? null
                                        : () => _openDispute(
                                            context, ref, '${b['id']}'),
                                    child: const Text('فتح نزاع'),
                                  ),
                                ),
                              ),
                          ],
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
