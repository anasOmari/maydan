import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import '../../../core/api.dart';
import '../../../core/theme/app_theme.dart';
import '../../auth/application/auth_providers.dart';
import '../../auth/presentation/login_screen.dart';
import '../../bookings/presentation/my_bookings_screen.dart';
import '../../delegate_tasks/presentation/delegate_tasks_screen.dart';
import '../../kyc/presentation/kyc_screen.dart';
import '../../listings/application/listings_providers.dart';
import '../../listings/domain/browse_filters.dart';
import '../../listings/domain/section_meta.dart';
import '../../listings/presentation/listing_details_screen.dart';
import '../../listings/presentation/widgets/listing_image.dart';
import '../../publish_listing/presentation/publish_listing_screen.dart';

class HomeScreen extends ConsumerStatefulWidget {
  const HomeScreen({super.key});

  @override
  ConsumerState<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends ConsumerState<HomeScreen> {
  // Draft filter text only; committed filters live in Riverpod
  // (browseFiltersProvider); app state stays in Riverpod.
  final _search = TextEditingController();
  final _minPrice = TextEditingController();
  final _maxPrice = TextEditingController();

  @override
  void initState() {
    super.initState();
    // Committed filters survive screen recreation; show them in fields.
    final filters = ref.read(browseFiltersProvider).filters;
    _search.text = filters.searchText;
    _minPrice.text = filters.minPriceText;
    _maxPrice.text = filters.maxPriceText;
  }

  @override
  void dispose() {
    _search.dispose();
    _minPrice.dispose();
    _maxPrice.dispose();
    super.dispose();
  }

  void _applyFilters() {
    ref.read(browseFiltersProvider.notifier).applyInput(
          searchText: _search.text,
          minPriceText: _minPrice.text,
          maxPriceText: _maxPrice.text,
        );
  }

  void _clearFilters() {
    _search.clear();
    _minPrice.clear();
    _maxPrice.clear();
    ref.read(browseFiltersProvider.notifier).clear();
  }

  Future<bool> _ensureLogin(BuildContext context, WidgetRef ref) async {
    if (ref.read(authProvider).loggedIn) return true;
    final ok = await Navigator.push<bool>(
      context,
      MaterialPageRoute(builder: (_) => const LoginScreen()),
    );
    return ok == true && ref.read(authProvider).loggedIn;
  }

  Future<void> _openLogin(BuildContext context, WidgetRef ref) async {
    if (!ref.read(authProvider).loggedIn) {
      await _ensureLogin(context, ref);
      return;
    }
    final me = await ref
        .read(authProvider.notifier)
        .me()
        .catchError((_) => <String, dynamic>{});
    if (!context.mounted) return;
    await showDialog(
      context: context,
      builder: (_) => AlertDialog(
        title: const Text('حسابي'),
        content: Text(
            'الهاتف: ${me['phone'] ?? ref.read(authProvider).phone ?? ''}\n'
            'الأدوار: ${me['roles'] ?? ''}'),
        actions: [
          TextButton(
            onPressed: () async {
              await ref.read(authProvider.notifier).logout();
              if (context.mounted) Navigator.pop(context);
            },
            child: const Text('تسجيل خروج'),
          ),
          TextButton(
              onPressed: () => Navigator.pop(context),
              child: const Text('إغلاق')),
        ],
      ),
    );
  }

  Future<void> _openGuarded(
    BuildContext context,
    WidgetRef ref,
    Widget screen, {
    bool refreshListings = false,
  }) async {
    if (!await _ensureLogin(context, ref)) return;
    if (!context.mounted) return;
    await Navigator.push(
      context,
      MaterialPageRoute(builder: (_) => screen),
    );
    if (refreshListings) ref.read(listingsProvider.notifier).refresh();
  }

  @override
  Widget build(BuildContext context) {
    final section = ref.watch(selectedSectionProvider);
    final listings = ref.watch(listingsProvider);
    final filtersState = ref.watch(browseFiltersProvider);
    final loggedIn = ref.watch(authProvider).loggedIn;
    // T75: session died mid-use -> Arabic message + back to login.
    ref.listen(authProvider.select((a) => a.sessionMessage), (prev, next) {
      if (next == null || next == prev) return;
      if (ModalRoute.of(context)?.isCurrent != true) return;
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text(next)));
      Navigator.push<bool>(
        context,
        MaterialPageRoute(builder: (_) => const LoginScreen()),
      );
    });
    final meta = SectionMeta.of(section);
    return Scaffold(
      appBar: AppBar(
        title: const Text('ميدان — خدمات الأردن'),
        actions: [
          IconButton(
            icon: const Icon(Icons.event_note),
            tooltip: 'حجوزاتي',
            onPressed: () =>
                _openGuarded(context, ref, const MyBookingsScreen()),
          ),
          IconButton(
            icon: const Icon(Icons.assignment_ind),
            tooltip: 'مهام المندوب',
            onPressed: () =>
                _openGuarded(context, ref, const DelegateTasksScreen()),
          ),
          IconButton(
            icon: const Icon(Icons.verified_user),
            tooltip: 'توثيق الحساب',
            onPressed: () =>
                _openGuarded(context, ref, const KycScreen()),
          ),
          IconButton(
            icon: Icon(loggedIn ? Icons.account_circle : Icons.login),
            tooltip: loggedIn ? 'حسابي' : 'تسجيل الدخول',
            onPressed: () => _openLogin(context, ref),
          ),
        ],
      ),
      floatingActionButton: FloatingActionButton.extended(
        onPressed: () => _openGuarded(
          context,
          ref,
          const PublishListingScreen(),
          refreshListings: true,
        ),
        icon: const Icon(Icons.add),
        label: const Text('انشر إعلان'),
      ),
      body: Column(
        children: [
          Padding(
            padding: const EdgeInsets.all(AppSpacing.md),
            child: Row(
              children: [
                _chip(ref, section, 'tourism', 'سياحة'),
                const SizedBox(width: AppSpacing.sm),
                _chip(ref, section, 'farm', 'مزارع'),
                const SizedBox(width: AppSpacing.sm),
                _chip(ref, section, 'market', 'سوق'),
              ],
            ),
          ),
          Card(
            margin: const EdgeInsets.symmetric(horizontal: AppSpacing.md),
            child: ListTile(
              leading: Icon(meta.icon, size: 32),
              title: Text('قسم ${meta.label}'),
              subtitle: Text(meta.tagline),
              trailing: Text('السعر ${meta.unit}'),
            ),
          ),
          const SizedBox(height: AppSpacing.sm),
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: AppSpacing.md),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                TextField(
                  controller: _search,
                  textInputAction: TextInputAction.search,
                  onSubmitted: (_) => _applyFilters(),
                  decoration: const InputDecoration(
                    labelText: 'ابحث في الإعلانات',
                    hintText: 'مثال: مسبح',
                    prefixIcon: Icon(Icons.search),
                  ),
                ),
                const SizedBox(height: AppSpacing.sm),
                Row(
                  children: [
                    Expanded(
                      child: TextField(
                        controller: _minPrice,
                        keyboardType: const TextInputType.numberWithOptions(
                            decimal: true),
                        decoration: const InputDecoration(
                          labelText: 'السعر من (د.أ)',
                        ),
                      ),
                    ),
                    const SizedBox(width: AppSpacing.sm),
                    Expanded(
                      child: TextField(
                        controller: _maxPrice,
                        keyboardType: const TextInputType.numberWithOptions(
                            decimal: true),
                        decoration: const InputDecoration(
                          labelText: 'السعر إلى (د.أ)',
                        ),
                      ),
                    ),
                  ],
                ),
                if (filtersState.error != null) ...[
                  const SizedBox(height: AppSpacing.sm),
                  Text(
                    filtersState.error!,
                    style: TextStyle(
                        color: Theme.of(context).colorScheme.error),
                  ),
                ],
                const SizedBox(height: AppSpacing.sm),
                // T47 sort + trust filter: labels/values from domain,
                // state in Riverpod; presentation only renders + calls.
                Wrap(
                  spacing: AppSpacing.sm,
                  children: [
                    for (final sort in BrowseSort.values)
                      ChoiceChip(
                        label: Text(sort.label),
                        selected: filtersState.filters.sort == sort,
                        onSelected: (_) => ref
                            .read(browseFiltersProvider.notifier)
                            .setSort(sort),
                      ),
                  ],
                ),
                SwitchListTile(
                  contentPadding: EdgeInsets.zero,
                  title: const Text(browseVerifiedOnlyLabel),
                  value: filtersState.filters.verifiedOnly,
                  onChanged: (value) => ref
                      .read(browseFiltersProvider.notifier)
                      .setVerifiedOnly(value),
                ),
                Row(
                  children: [
                    FilledButton(
                      onPressed: _applyFilters,
                      child: const Text('طبّق البحث والفلترة'),
                    ),
                    const SizedBox(width: AppSpacing.sm),
                    TextButton(
                      onPressed: _clearFilters,
                      child: const Text('مسح'),
                    ),
                  ],
                ),
              ],
            ),
          ),
          const SizedBox(height: AppSpacing.sm),
          Expanded(
            child: listings.when(
              loading: () =>
                  const Center(child: CircularProgressIndicator()),
              error: (error, _) => Center(
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Text('ما قدرنا نتصل بالسيرفر: $error'),
                    const SizedBox(height: AppSpacing.md),
                    FilledButton(
                      onPressed: () =>
                          ref.read(listingsProvider.notifier).refresh(),
                      child: const Text('حاول مرة ثانية'),
                    ),
                  ],
                ),
              ),
              data: (browse) {
                final items = browse.items;
                if (items.isEmpty && !browse.hasMore) {
                  return Center(
                      child: Text(filtersState.filters.isActive
                          ? 'لا توجد نتائج مطابقة للبحث أو الفلاتر'
                          : 'لا توجد إعلانات بعد في قسم ${meta.label}'));
                }
                return ListView.builder(
                  itemCount: items.length + 1,
                  itemBuilder: (context, i) {
                    if (i == items.length) {
                      return Padding(
                        padding: const EdgeInsets.all(AppSpacing.md),
                        child: Column(
                          children: [
                            Text(
                                'عرض ${items.length} من ${browse.total} إعلان'),
                            if (browse.loadMoreError != null) ...[
                              const SizedBox(height: AppSpacing.sm),
                              Text(browse.loadMoreError!),
                            ],
                            if (browse.hasMore) ...[
                              const SizedBox(height: AppSpacing.sm),
                              FilledButton(
                                onPressed: browse.loadingMore
                                    ? null
                                    : () => ref
                                        .read(listingsProvider.notifier)
                                        .loadMore(),
                                child: Text(browse.loadingMore
                                    ? 'جاري التحميل…'
                                    : 'حمّل المزيد'),
                              ),
                            ],
                          ],
                        ),
                      );
                    }
                    final it = items[i] as Map;
                    final imageUrl =
                        primaryListingImageUrl(it, Api.baseUrl);
                    return Card(
                      clipBehavior: Clip.antiAlias,
                      margin: const EdgeInsets.symmetric(
                          horizontal: AppSpacing.md, vertical: 6),
                      child: InkWell(
                        onTap: () => Navigator.push(
                          context,
                          MaterialPageRoute(
                            builder: (_) => ListingDetailsScreen(
                                listing: it, sectionSlug: section),
                          ),
                        ),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            ListingImage(imageUrl: imageUrl, height: 150),
                            ListTile(
                              leading: Icon(meta.icon),
                              title: Text('${it['title'] ?? 'بدون عنوان'}'),
                              subtitle: Text('${it['description'] ?? ''}'),
                              trailing: Text(
                                '${it['price']} د.أ\n${meta.unit}',
                                textAlign: TextAlign.center,
                                style: const TextStyle(
                                    fontWeight: FontWeight.bold),
                              ),
                            ),
                          ],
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

  Widget _chip(WidgetRef ref, String current, String value, String label) {
    return ChoiceChip(
      label: Text(label),
      selected: current == value,
      onSelected: (_) =>
          ref.read(selectedSectionProvider.notifier).pick(value),
    );
  }
}
