import 'package:material_ui/material_ui.dart';
import '../../../core/api.dart';
import '../../bookings/presentation/booking_screen.dart';
import '../domain/section_meta.dart';
import 'widgets/listing_image.dart';

class ListingDetailsScreen extends StatelessWidget {
  final Map listing;
  final String? sectionSlug;
  const ListingDetailsScreen(
      {super.key, required this.listing, this.sectionSlug});

  @override
  Widget build(BuildContext context) {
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
