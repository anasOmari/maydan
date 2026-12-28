import 'package:material_ui/material_ui.dart';
import '../core/api.dart';
import 'login_screen.dart';

class BookingScreen extends StatefulWidget {
  final Map listing;
  const BookingScreen({super.key, required this.listing});

  @override
  State<BookingScreen> createState() => _BookingScreenState();
}

class _BookingScreenState extends State<BookingScreen> {
  DateTime start = DateTime.now().add(const Duration(days: 1));
  DateTime end = DateTime.now().add(const Duration(days: 2));
  int guests = 1;
  int quantity = 1;
  bool busy = false;

  int get nights => end.difference(start).inDays.clamp(1, 365);
  num get price => num.tryParse('${widget.listing['price']}') ?? 0;
  num get total => price * nights * quantity;

  String fmt(DateTime d) => '${d.year}-${d.month}-${d.day}';

  Future<void> pick(bool isStart) async {
    final picked = await showDatePicker(
      context: context,
      initialDate: isStart ? start : end,
      firstDate: DateTime.now(),
      lastDate: DateTime.now().add(const Duration(days: 365)),
    );
    if (picked == null) return;
    setState(() {
      if (isStart) {
        start = picked;
        if (!end.isAfter(start)) end = start.add(const Duration(days: 1));
      } else {
        end = picked.isAfter(start)
            ? picked
            : start.add(const Duration(days: 1));
      }
    });
  }

  Future<void> submit() async {
    if (Api.token == null || Api.token!.isEmpty) {
      final ok = await Navigator.push<bool>(
        context,
        MaterialPageRoute(builder: (_) => const LoginScreen()),
      );
      if (!mounted) return;
      setState(() {});
      if (ok != true || Api.token == null || Api.token!.isEmpty) return;
    }
    setState(() => busy = true);
    try {
      final res = await Api.createBooking(
        listingId: '${widget.listing['id']}',
        startDate: start,
        endDate: end,
        guests: guests,
        quantity: quantity,
      );
      if (!mounted) return;
      await showDialog(
        context: context,
        builder: (_) => AlertDialog(
          title: const Text('تم إنشاء الحجز ✓'),
          content: Text('رقم الحجز: ${res['id'] ?? res}\n'
              'الحالة: ${res['status'] ?? 'pending'}'),
          actions: [
            TextButton(
                onPressed: () => Navigator.pop(context),
                child: const Text('تمام'))
          ],
        ),
      );
      if (mounted) Navigator.pop(context);
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text('$e')));
      }
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Widget stepper(String label, int value, ValueChanged<int> onChange) {
    return Row(
      mainAxisAlignment: MainAxisAlignment.spaceBetween,
      children: [
        Text(label),
        Row(children: [
          IconButton(
              onPressed: value > 1 ? () => onChange(value - 1) : null,
              icon: const Icon(Icons.remove_circle_outline)),
          Text('$value', style: const TextStyle(fontSize: 18)),
          IconButton(
              onPressed: () => onChange(value + 1),
              icon: const Icon(Icons.add_circle_outline)),
        ]),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    final loggedIn = Api.token != null && Api.token!.isNotEmpty;
    return Scaffold(
      appBar: AppBar(title: const Text('إتمام الحجز')),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          Text('${widget.listing['title'] ?? ''}',
              style: Theme.of(context).textTheme.titleLarge),
          const SizedBox(height: 16),
          ListTile(
            leading: const Icon(Icons.login),
            title: const Text('تاريخ الوصول'),
            trailing: Text(fmt(start)),
            onTap: () => pick(true),
          ),
          ListTile(
            leading: const Icon(Icons.logout),
            title: const Text('تاريخ المغادرة'),
            trailing: Text(fmt(end)),
            onTap: () => pick(false),
          ),
          stepper('عدد الضيوف', guests, (v) => setState(() => guests = v)),
          stepper(
              'الكمية', quantity, (v) => setState(() => quantity = v)),
          const Divider(),
          ListTile(
            title: Text('المجموع التقديري ($nights ليلة)'),
            trailing: Text('$total د.أ',
                style: const TextStyle(
                    fontSize: 20, fontWeight: FontWeight.bold)),
          ),
          const SizedBox(height: 12),
          ListTile(
            leading: Icon(loggedIn ? Icons.verified_user : Icons.lock),
            title: Text(loggedIn
                ? 'مسجل دخول: ${Api.phone ?? ''}'
                : 'لازم تسجل دخولك قبل تأكيد الحجز'),
          ),
          const SizedBox(height: 20),
          FilledButton(
            onPressed: busy ? null : submit,
            child: Text(busy
                ? 'جاري الحجز…'
                : (loggedIn ? 'تأكيد الحجز' : 'سجل دخولك وكمل الحجز')),
          ),
        ],
      ),
    );
  }
}
