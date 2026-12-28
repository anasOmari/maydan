import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'core/api.dart';
import 'features/bookings/presentation/my_bookings_screen.dart';
import 'features/kyc/presentation/kyc_screen.dart';
import 'features/listing_details.dart';
import 'features/login_screen.dart';
import 'features/publish_listing/presentation/publish_listing_screen.dart';
import 'features/section_details.dart';

void main() => runApp(const ProviderScope(child: MaydanApp()));

class MaydanApp extends StatelessWidget {
  const MaydanApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'ميدان',
      debugShowCheckedModeBanner: false,
      theme: ThemeData(
        colorSchemeSeed: const Color(0xFF0E7C5B),
        useMaterial3: true,
      ),
      builder: (context, child) => Directionality(
        textDirection: TextDirection.rtl,
        child: child!,
      ),
      home: const HomeScreen(),
    );
  }
}

class HomeScreen extends StatefulWidget {
  const HomeScreen({super.key});

  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> {
  String section = 'farm';
  late Future<List<dynamic>> future = Api.listings(section);

  void pick(String s) {
    setState(() {
      section = s;
      future = Api.listings(s);
    });
  }

  Future<void> openLogin() async {
    if (Api.token != null && Api.token!.isNotEmpty) {
      final me = await Api.me().catchError((_) => <String, dynamic>{});
      if (!mounted) return;
      await showDialog(
        context: context,
        builder: (_) => AlertDialog(
          title: const Text('حسابي'),
          content: Text('الهاتف: ${me['phone'] ?? Api.phone ?? ''}\n'
              'الأدوار: ${me['roles'] ?? ''}'),
          actions: [
            TextButton(
              onPressed: () {
                Api.logout();
                Navigator.pop(context);
                setState(() {});
              },
              child: const Text('تسجيل خروج'),
            ),
            TextButton(
                onPressed: () => Navigator.pop(context),
                child: const Text('إغلاق')),
          ],
        ),
      );
      return;
    }
    await Navigator.push(
      context,
      MaterialPageRoute(builder: (_) => const LoginScreen()),
    );
    if (mounted) setState(() {});
  }

  Future<void> openPublish() async {
    if (Api.token == null || Api.token!.isEmpty) {
      await Navigator.push(
        context,
        MaterialPageRoute(builder: (_) => const LoginScreen()),
      );
      if (!mounted) return;
      setState(() {});
      if (Api.token == null || Api.token!.isEmpty) return;
    }
    await Navigator.push(
      context,
      MaterialPageRoute(builder: (_) => const PublishListingScreen()),
    );
    if (mounted) pick(section);
  }

  Future<void> openKyc() async {
    if (Api.token == null || Api.token!.isEmpty) {
      await Navigator.push(
        context,
        MaterialPageRoute(builder: (_) => const LoginScreen()),
      );
      if (!mounted) return;
      setState(() {});
      if (Api.token == null || Api.token!.isEmpty) return;
    }
    await Navigator.push(
      context,
      MaterialPageRoute(builder: (_) => const KycScreen()),
    );
  }

  Future<void> openBookings() async {
    if (Api.token == null || Api.token!.isEmpty) {
      await Navigator.push(
        context,
        MaterialPageRoute(builder: (_) => const LoginScreen()),
      );
      if (!mounted) return;
      setState(() {});
      if (Api.token == null || Api.token!.isEmpty) return;
    }
    await Navigator.push(
      context,
      MaterialPageRoute(builder: (_) => const MyBookingsScreen()),
    );
  }

  @override
  Widget build(BuildContext context) {
    final loggedIn = Api.token != null && Api.token!.isNotEmpty;
    final meta = SectionMeta.of(section);
    return Scaffold(
      appBar: AppBar(
        title: const Text('ميدان — خدمات الأردن'),
        actions: [
          IconButton(
            icon: const Icon(Icons.event_note),
            tooltip: 'حجوزاتي',
            onPressed: openBookings,
          ),
          IconButton(
            icon: const Icon(Icons.verified_user),
            tooltip: 'توثيق الحساب',
            onPressed: openKyc,
          ),
          IconButton(
            icon: Icon(loggedIn ? Icons.account_circle : Icons.login),
            tooltip: loggedIn ? 'حسابي' : 'تسجيل الدخول',
            onPressed: openLogin,
          ),
        ],
      ),
      floatingActionButton: FloatingActionButton.extended(
        onPressed: openPublish,
        icon: const Icon(Icons.add),
        label: const Text('انشر إعلان'),
      ),
      body: Column(
        children: [
          Padding(
            padding: const EdgeInsets.all(12),
            child: Row(
              children: [
                _chip('tourism', 'سياحة'),
                const SizedBox(width: 8),
                _chip('farm', 'مزارع'),
                const SizedBox(width: 8),
                _chip('market', 'سوق'),
              ],
            ),
          ),
          Card(
            margin: const EdgeInsets.symmetric(horizontal: 12),
            child: ListTile(
              leading: Icon(meta.icon, size: 32),
              title: Text('قسم ${meta.label}'),
              subtitle: Text(meta.tagline),
              trailing: Text('السعر ${meta.unit}'),
            ),
          ),
          const SizedBox(height: 8),
          Expanded(
            child: FutureBuilder<List<dynamic>>(
              future: future,
              builder: (context, snap) {
                if (snap.connectionState == ConnectionState.waiting) {
                  return const Center(child: CircularProgressIndicator());
                }
                if (snap.hasError) {
                  return Center(
                      child: Text('ما قدرنا نتصل بالسيرفر: ${snap.error}'));
                }
                final items = snap.data ?? [];
                if (items.isEmpty) {
                  return Center(
                      child: Text('لا توجد إعلانات بعد في قسم ${meta.label}'));
                }
                return ListView.builder(
                  itemCount: items.length,
                  itemBuilder: (context, i) {
                    final it = items[i] as Map;
                    return Card(
                      margin: const EdgeInsets.symmetric(
                          horizontal: 12, vertical: 6),
                      child: ListTile(
                        leading: Icon(meta.icon),
                        title: Text('${it['title'] ?? 'بدون عنوان'}'),
                        subtitle: Text('${it['description'] ?? ''}'),
                        trailing: Text(
                          '${it['price']} د.أ\n${meta.unit}',
                          textAlign: TextAlign.center,
                          style: const TextStyle(fontWeight: FontWeight.bold),
                        ),
                        onTap: () => Navigator.push(
                          context,
                          MaterialPageRoute(
                            builder: (_) => ListingDetailsScreen(
                                listing: it, sectionSlug: section),
                          ),
                        ),
                      ),
                    );
                  },
                );
              },
            ),
          ),
        ],
      ),
    );
  }

  Widget _chip(String value, String label) {
    return ChoiceChip(
      label: Text(label),
      selected: section == value,
      onSelected: (_) => pick(value),
    );
  }
}
