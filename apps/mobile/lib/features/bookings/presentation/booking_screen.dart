import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import '../../../core/theme/app_theme.dart';
import '../../auth/application/auth_providers.dart';
import '../../auth/presentation/login_screen.dart';
import '../application/booking_form_providers.dart';
import '../application/bookings_providers.dart';
import '../domain/booking_errors.dart';

class BookingScreen extends ConsumerStatefulWidget {
  final Map listing;
  const BookingScreen({super.key, required this.listing});

  @override
  ConsumerState<BookingScreen> createState() => _BookingScreenState();
}

class _BookingScreenState extends ConsumerState<BookingScreen> {
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) ref.read(bookingFormProvider.notifier).reset();
    });
  }

  num get _price => num.tryParse('${widget.listing['price']}') ?? 0;

  String _fmt(DateTime d) => '${d.year}-${d.month}-${d.day}';

  Future<void> _pick(bool isStart) async {
    final form = ref.read(bookingFormProvider);
    final picked = await showDatePicker(
      context: context,
      initialDate: isStart ? form.start : form.end,
      firstDate: DateTime.now(),
      lastDate: DateTime.now().add(const Duration(days: 365)),
    );
    if (picked == null || !mounted) return;
    final notifier = ref.read(bookingFormProvider.notifier);
    if (isStart) {
      notifier.pickStart(picked);
    } else {
      notifier.pickEnd(picked);
    }
  }

  Future<void> _submit() async {
    if (!ref.read(authProvider).loggedIn) {
      final ok = await Navigator.push<bool>(
        context,
        MaterialPageRoute(builder: (_) => const LoginScreen()),
      );
      if (!mounted) return;
      if (ok != true || !ref.read(authProvider).loggedIn) return;
    }
    final form = ref.read(bookingFormProvider);
    final notifier = ref.read(bookingFormProvider.notifier);
    notifier.setBusy(true);
    try {
      final res = await ref.read(bookingsRepositoryProvider).create(
            listingId: '${widget.listing['id']}',
            startDate: form.start,
            endDate: form.end,
            guests: form.guests,
            quantity: form.quantity,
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
            .showSnackBar(SnackBar(content: Text(bookingErrorMessageAr(e))));
      }
    } finally {
      notifier.setBusy(false);
    }
  }

  Widget _stepper(String label, int value, ValueChanged<int> onChange) {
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
    final form = ref.watch(bookingFormProvider);
    final auth = ref.watch(authProvider);
    final total = _price * form.nights * form.quantity;
    return Scaffold(
      appBar: AppBar(title: const Text('إتمام الحجز')),
      body: ListView(
        padding: const EdgeInsets.all(AppSpacing.lg),
        children: [
          Text('${widget.listing['title'] ?? ''}',
              style: Theme.of(context).textTheme.titleLarge),
          const SizedBox(height: AppSpacing.lg),
          ListTile(
            leading: const Icon(Icons.login),
            title: const Text('تاريخ الوصول'),
            trailing: Text(_fmt(form.start)),
            onTap: () => _pick(true),
          ),
          ListTile(
            leading: const Icon(Icons.logout),
            title: const Text('تاريخ المغادرة'),
            trailing: Text(_fmt(form.end)),
            onTap: () => _pick(false),
          ),
          _stepper('عدد الضيوف', form.guests,
              (v) => ref.read(bookingFormProvider.notifier).setGuests(v)),
          _stepper('الكمية', form.quantity,
              (v) => ref.read(bookingFormProvider.notifier).setQuantity(v)),
          const Divider(),
          ListTile(
            title: Text('المجموع التقديري (${form.nights} ليلة)'),
            trailing: Text('$total د.أ',
                style: const TextStyle(
                    fontSize: 20, fontWeight: FontWeight.bold)),
          ),
          const SizedBox(height: AppSpacing.md),
          ListTile(
            leading:
                Icon(auth.loggedIn ? Icons.verified_user : Icons.lock),
            title: Text(auth.loggedIn
                ? 'مسجل دخول: ${auth.phone ?? ''}'
                : 'لازم تسجل دخولك قبل تأكيد الحجز'),
          ),
          const SizedBox(height: 20),
          FilledButton(
            onPressed: form.busy ? null : _submit,
            child: Text(form.busy
                ? 'جاري الحجز…'
                : (auth.loggedIn
                    ? 'تأكيد الحجز'
                    : 'سجل دخولك وكمل الحجز')),
          ),
        ],
      ),
    );
  }
}
