import 'package:material_ui/material_ui.dart';
import 'booking_screen.dart';

class ListingDetailsScreen extends StatelessWidget {
  final Map listing;
  const ListingDetailsScreen({super.key, required this.listing});

  @override
  Widget build(BuildContext context) {
    final verified = listing['isVerified'] == true ||
        listing['verified'] == true ||
        listing['status'] == 'published';
    final gov = listing['governorate'];
    final govLabel = gov is Map ? (gov['nameAr'] ?? gov['name'] ?? gov) : gov;
    return Scaffold(
      appBar: AppBar(title: Text('${listing['title'] ?? 'تفاصيل الإعلان'}')),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          if (verified)
            const Align(
              alignment: Alignment.centerRight,
              child: Chip(
                avatar: Icon(Icons.verified, size: 18),
                label: Text('إعلان موثق'),
              ),
            ),
          const SizedBox(height: 12),
          Text('${listing['title'] ?? 'بدون عنوان'}',
              style: Theme.of(context).textTheme.headlineSmall),
          const SizedBox(height: 8),
          Text('${listing['description'] ?? ''}'),
          const SizedBox(height: 16),
          Card(
            child: ListTile(
              title: const Text('السعر'),
              trailing: Text('${listing['price']} د.أ',
                  style: const TextStyle(
                      fontSize: 20, fontWeight: FontWeight.bold)),
            ),
          ),
          if (govLabel != null)
            ListTile(
              leading: const Icon(Icons.place),
              title: Text('$govLabel'),
            ),
          const SizedBox(height: 24),
          FilledButton.icon(
            icon: const Icon(Icons.calendar_month),
            label: const Text('احجز الآن'),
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
