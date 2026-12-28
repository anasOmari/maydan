import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:maydan/core/theme/app_theme.dart';
import 'package:maydan/features/delegate_tasks/application/delegate_tasks_providers.dart';
import 'package:maydan/features/delegate_tasks/data/delegate_tasks_repository.dart';
import 'package:maydan/features/delegate_tasks/domain/delegate_task.dart';
import 'package:maydan/features/delegate_tasks/presentation/delegate_tasks_screen.dart';

class _FakeDelegateTasksRepository implements DelegateTasksRepository {
  final List<DelegateTask> items;
  _FakeDelegateTasksRepository(this.items);

  @override
  Future<List<DelegateTask>> fetchTasks() async => items;

  @override
  Future<void> acceptTask(String bookingId) async {}

  @override
  Future<Map<String, dynamic>> completeTask(String bookingId) async => {
        'status': 'completed',
      };
}

void main() {
  testWidgets('DelegateTasksScreen renders empty state in Arabic RTL',
      (tester) async {
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          delegateTasksRepositoryProvider.overrideWithValue(
            _FakeDelegateTasksRepository(const []),
          ),
        ],
        child: MaterialApp(
          theme: AppTheme.light(),
          home: const Directionality(
            textDirection: TextDirection.rtl,
            child: DelegateTasksScreen(),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('لا توجد مهام سياحية مسندة لك حاليًا'), findsOneWidget);
  });

  testWidgets('DelegateTasksScreen renders assigned task and action buttons',
      (tester) async {
    await tester.pumpWidget(
      ProviderScope(
        overrides: [
          delegateTasksRepositoryProvider.overrideWithValue(
            _FakeDelegateTasksRepository([
              const DelegateTask(
                id: 'b-1',
                title: 'رحلة وادي رم',
                status: DelegateTaskStatus.confirmed,
                totalAmount: 200,
                currency: 'JOD',
                guests: 4,
              ),
            ]),
          ),
        ],
        child: MaterialApp(
          theme: AppTheme.light(),
          home: const Directionality(
            textDirection: TextDirection.rtl,
            child: DelegateTasksScreen(),
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('رحلة وادي رم'), findsOneWidget);
    expect(find.text('قبول المهمة'), findsOneWidget);
    expect(find.text('إكمال المهمة'), findsOneWidget);
  });
}
