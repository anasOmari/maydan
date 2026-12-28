import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../data/delegate_tasks_repository.dart';
import '../domain/delegate_task.dart';

final delegateTasksRepositoryProvider = Provider<DelegateTasksRepository>(
  (ref) => const ApiDelegateTasksRepository(),
);

class DelegateTasksState {
  final AsyncValue<List<DelegateTask>> tasks;
  final String? busyBookingId;
  final String? feedbackMessage;

  const DelegateTasksState({
    this.tasks = const AsyncLoading(),
    this.busyBookingId,
    this.feedbackMessage,
  });

  DelegateTasksState copyWith({
    AsyncValue<List<DelegateTask>>? tasks,
    String? busyBookingId,
    bool clearBusy = false,
    String? feedbackMessage,
    bool clearFeedback = false,
  }) {
    return DelegateTasksState(
      tasks: tasks ?? this.tasks,
      busyBookingId: clearBusy ? null : (busyBookingId ?? this.busyBookingId),
      feedbackMessage:
          clearFeedback ? null : (feedbackMessage ?? this.feedbackMessage),
    );
  }
}

class DelegateTasksNotifier extends Notifier<DelegateTasksState> {
  @override
  DelegateTasksState build() {
    Future.microtask(load);
    return const DelegateTasksState();
  }

  Future<void> load() async {
    state = state.copyWith(tasks: const AsyncLoading(), clearFeedback: true);
    try {
      final items =
          await ref.read(delegateTasksRepositoryProvider).fetchTasks();
      state = state.copyWith(tasks: AsyncData(items));
    } catch (e, st) {
      state = state.copyWith(tasks: AsyncError(e, st));
    }
  }

  Future<String?> accept(String bookingId) async {
    state = state.copyWith(busyBookingId: bookingId, clearFeedback: true);
    try {
      await ref.read(delegateTasksRepositoryProvider).acceptTask(bookingId);
      await load();
      state = state.copyWith(clearBusy: true, feedbackMessage: 'تم قبول المهمة');
      return null;
    } catch (e) {
      state = state.copyWith(clearBusy: true);
      return '$e';
    }
  }

  Future<String?> complete(String bookingId) async {
    state = state.copyWith(busyBookingId: bookingId, clearFeedback: true);
    try {
      await ref.read(delegateTasksRepositoryProvider).completeTask(bookingId);
      await load();
      state = state.copyWith(
        clearBusy: true,
        feedbackMessage: 'تم إكمال المهمة وتسجيل المستحق المالي',
      );
      return null;
    } catch (e) {
      state = state.copyWith(clearBusy: true);
      return '$e';
    }
  }
}

final delegateTasksProvider =
    NotifierProvider<DelegateTasksNotifier, DelegateTasksState>(
  DelegateTasksNotifier.new,
);
