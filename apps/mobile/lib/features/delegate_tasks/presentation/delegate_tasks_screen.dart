import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import '../../../core/theme/app_theme.dart';
import '../application/delegate_tasks_providers.dart';
import '../domain/delegate_task.dart';

class DelegateTasksScreen extends ConsumerWidget {
  const DelegateTasksScreen({super.key});

  Future<void> _handleAction(
    BuildContext context,
    Future<String?> Function() action,
    String successMessage,
  ) async {
    final err = await action();
    if (!context.mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(err == null ? successMessage : 'تعذر تنفيذ العملية: $err'),
      ),
    );
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final state = ref.watch(delegateTasksProvider);
    final notifier = ref.read(delegateTasksProvider.notifier);

    return Scaffold(
      appBar: AppBar(
        title: const Text('مهام المندوب السياحي'),
        actions: [
          IconButton(
            icon: const Icon(Icons.refresh),
            tooltip: 'تحديث',
            onPressed: notifier.load,
          ),
        ],
      ),
      body: state.tasks.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (err, _) => Center(
          child: Padding(
            padding: const EdgeInsets.all(AppSpacing.lg),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Text('تعذر تحميل مهام المندوب: $err',
                    textAlign: TextAlign.center),
                const SizedBox(height: AppSpacing.md),
                FilledButton(
                  onPressed: notifier.load,
                  child: const Text('إعادة المحاولة'),
                ),
              ],
            ),
          ),
        ),
        data: (items) {
          if (items.isEmpty) {
            return const Center(
              child: Padding(
                padding: EdgeInsets.all(AppSpacing.lg),
                child: Text(
                  'لا توجد مهام سياحية مسندة لك حاليًا',
                  textAlign: TextAlign.center,
                ),
              ),
            );
          }
          return ListView.builder(
            padding: const EdgeInsets.all(AppSpacing.md),
            itemCount: items.length,
            itemBuilder: (context, index) {
              final task = items[index];
              final isBusy = state.busyBookingId == task.id;
              return _DelegateTaskCard(
                task: task,
                isBusy: isBusy,
                onAccept: task.status.canAccept
                    ? () => _handleAction(
                          context,
                          () => notifier.accept(task.id),
                          'تم قبول المهمة بنجاح',
                        )
                    : null,
                onComplete: task.status.canComplete
                    ? () => _handleAction(
                          context,
                          () => notifier.complete(task.id),
                          'تم إكمال المهمة وتسجيل المستحق المالي',
                        )
                    : null,
              );
            },
          );
        },
      ),
    );
  }
}

class _DelegateTaskCard extends StatelessWidget {
  final DelegateTask task;
  final bool isBusy;
  final VoidCallback? onAccept;
  final VoidCallback? onComplete;

  const _DelegateTaskCard({
    required this.task,
    required this.isBusy,
    this.onAccept,
    this.onComplete,
  });

  @override
  Widget build(BuildContext context) {
    return Card(
      margin: const EdgeInsets.only(bottom: AppSpacing.md),
      child: Padding(
        padding: const EdgeInsets.all(AppSpacing.md),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Expanded(
                  child: Text(
                    task.title,
                    style: const TextStyle(
                      fontSize: 16,
                      fontWeight: FontWeight.bold,
                    ),
                  ),
                ),
                Chip(label: Text(task.status.labelAr)),
              ],
            ),
            const SizedBox(height: AppSpacing.sm),
            Text('قيمة الحجز: ${task.totalAmount} ${task.currency}'),
            if (task.guests != null) Text('عدد الأشخاص: ${task.guests}'),
            if (task.delegatePayoutAmount != null)
              Text(
                'المستحق المسجّل للمندوب: ${task.delegatePayoutAmount} ${task.currency}',
                style: const TextStyle(fontWeight: FontWeight.w600),
              ),
            if (onAccept != null || onComplete != null) ...[
              const SizedBox(height: AppSpacing.md),
              Row(
                children: [
                  if (onAccept != null)
                    Expanded(
                      child: SizedBox(
                        height: 48,
                        child: OutlinedButton(
                          onPressed: isBusy ? null : onAccept,
                          child: const Text('قبول المهمة'),
                        ),
                      ),
                    ),
                  if (onAccept != null && onComplete != null)
                    const SizedBox(width: AppSpacing.sm),
                  if (onComplete != null)
                    Expanded(
                      child: SizedBox(
                        height: 48,
                        child: FilledButton(
                          onPressed: isBusy ? null : onComplete,
                          child: isBusy
                              ? const SizedBox(
                                  width: 20,
                                  height: 20,
                                  child: CircularProgressIndicator(
                                    strokeWidth: 2,
                                  ),
                                )
                              : const Text('إكمال المهمة'),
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
  }
}
