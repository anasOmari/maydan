import '../../../core/api.dart';
import '../domain/delegate_task.dart';

abstract class DelegateTasksRepository {
  Future<List<DelegateTask>> fetchTasks();
  Future<void> acceptTask(String bookingId);
  Future<Map<String, dynamic>> completeTask(String bookingId);
}

class ApiDelegateTasksRepository implements DelegateTasksRepository {
  const ApiDelegateTasksRepository();

  @override
  Future<List<DelegateTask>> fetchTasks() async {
    final raw = await Api.delegateTasks();
    return raw
        .whereType<Map>()
        .map((e) => DelegateTask.fromJson(Map<String, dynamic>.from(e)))
        .toList();
  }

  @override
  Future<void> acceptTask(String bookingId) async {
    await Api.acceptDelegateTask(bookingId);
  }

  @override
  Future<Map<String, dynamic>> completeTask(String bookingId) {
    return Api.completeDelegateTask(bookingId);
  }
}
