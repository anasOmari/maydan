import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import '../../../core/api.dart';
import '../../bookings/presentation/booking_screen.dart';
import '../../publish_listing/application/publish_providers.dart';
import '../domain/section_meta.dart';
import 'widgets/listing_image.dart';

class ListingDetailsScreen extends ConsumerWidget {
  final Map listing;
  final String? sectionSlug;
  const ListingDetailsScreen(
      {super.key, required this.listing, this.sectionSlug});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final meta = SectionMeta.of(SectionMeta.slugOf(listing, sectionSlug));
    final verified = listing['isVerified'] == true ||
        listing['verified'] == true ||
        listing['status'] == 'published';
    final rows = listingDetailRows(listing);
    final imageUrl = primaryListingImageUrl(listing, Api.baseUrl);
    return Scaffold(
      appBar: AppBar(title: Text('${listing['title'] ?? 'تفاصيل الإعلان'}')),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          ClipRRect(
            borderRadius: BorderRadius.circular(12),
            child: ListingImage(imageUrl: imageUrl, height: 220),
          ),
          const SizedBox(height: 12),
          Wrap(
            spacing: 8,
            children: [
              Chip(
                avatar: Icon(meta.icon, size: 18),
                label: Text('قسم ${meta.label}'),
              ),
              if (verified)
                const Chip(
                  avatar: Icon(Icons.verified, size: 18),
                  label: Text('إعلان موثق'),
                ),
            ],
          ),
          const SizedBox(height: 12),
          Text('${listing['title'] ?? 'بدون عنوان'}',
              style: Theme.of(context).textTheme.headlineSmall),
          const SizedBox(height: 8),
          Text('${listing['description'] ?? ''}'),
          const SizedBox(height: 16),
          Card(
            child: ListTile(
              leading: Icon(meta.icon),
              title: Text('السعر ${meta.unit}'),
              subtitle: const Text('الأرخص يظهر أولًا في المقارنة'),
              trailing: Text('${listing['price']} د.أ',
                  style: const TextStyle(
                      fontSize: 20, fontWeight: FontWeight.bold)),
            ),
          ),
          if (rows.isNotEmpty) ...[
            const SizedBox(height: 12),
            Text('تفاصيل ${meta.label}',
                style: Theme.of(context).textTheme.titleMedium),
            const SizedBox(height: 4),
            Card(
              child: Column(
                children: [
                  for (final r in rows)
                    ListTile(
                      dense: true,
                      title: Text(r.key),
                      trailing: Text(r.value),
                    ),
                ],
              ),
            ),
          ],
          const SizedBox(height: 16),
          _EditPriceSection(listing: listing),
          const SizedBox(height: 24),
          FilledButton.icon(
            icon: const Icon(Icons.calendar_month),
            label: Text(meta.cta),
            onPressed: () => Navigator.push(
              context,
              MaterialPageRoute(
                  builder: (_) => BookingScreen(listing: listing)),
            ),
          ),
        ],
      ),
    );
  }
}

/// Owner price edit (T40). UI only: all hold/review decisions and messages
/// come from the backend through PriceEditNotifier.
class _EditPriceSection extends ConsumerStatefulWidget {
  final Map listing;
  const _EditPriceSection({required this.listing});

  @override
  ConsumerState<_EditPriceSection> createState() => _EditPriceSectionState();
}

class _EditPriceSectionState extends ConsumerState<_EditPriceSection> {
  final _controller = TextEditingController();

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final state = ref.watch(priceEditProvider);
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text('تعديل سعر إعلانك',
                style: Theme.of(context).textTheme.titleMedium),
            const SizedBox(height: 8),
            TextField(
              controller: _controller,
              keyboardType: TextInputType.number,
              decoration: const InputDecoration(
                labelText: 'السعر الجديد (د.أ)',
                border: OutlineInputBorder(),
              ),
            ),
            const SizedBox(height: 8),
            FilledButton(
              onPressed: state.submitting
                  ? null
                  : () => ref.read(priceEditProvider.notifier).submit(
                        listingId: '${widget.listing['id'] ?? ''}',
                        priceText: _controller.text,
                      ),
              child: Text(state.submitting ? 'جارٍ الحفظ…' : 'حفظ السعر'),
            ),
            if (state.error != null) ...[
              const SizedBox(height: 8),
              Text(state.error!,
                  style: TextStyle(color: Theme.of(context).colorScheme.error)),
            ],
            if (state.message != null) ...[
              const SizedBox(height: 8),
              Text(state.message!),
            ],
          ],
        ),
      ),
    );
  }
}
