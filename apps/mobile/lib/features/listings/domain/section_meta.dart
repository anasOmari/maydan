import 'package:material_ui/material_ui.dart';

class SectionMeta {
  final String slug;
  final String label;
  final String unit;
  final String cta;
  final String tagline;
  final IconData icon;
  const SectionMeta(this.slug, this.label, this.unit, this.cta, this.tagline,
      this.icon);

  static const tourism = SectionMeta('tourism', 'سياحة', 'للرحلة',
      'احجز رحلتك', 'رحلات وجولات مرتبة بالأرخص أولًا', Icons.travel_explore);
  static const farm = SectionMeta('farm', 'مزارع', 'لليلة', 'احجز المزرعة',
      'مزارع وشاليهات مرتبة بالأرخص أولًا', Icons.agriculture);
  static const market = SectionMeta('market', 'سوق', 'للمنتج', 'اطلب الآن',
      'منتجات ومتاجر مرتبة بالأرخص أولًا', Icons.storefront);

  static SectionMeta of(String? slug) {
    switch (slug) {
      case 'tourism':
        return tourism;
      case 'market':
        return market;
      default:
        return farm;
    }
  }

  static String slugOf(Map listing, String? fallback) {
    final s = listing['section'];
    if (s is Map) {
      final v = s['slug'] ?? s['code'] ?? s['name'];
      if (v != null && '$v'.isNotEmpty) return '$v';
    }
    if (s is String && s.isNotEmpty) return s;
    return fallback ?? 'farm';
  }
}

const Map<String, String> kDetailLabels = {
  'duration': 'المدة',
  'destination': 'الوجهة',
  'departure': 'نقطة الانطلاق',
  'includes': 'يشمل',
  'capacity': 'السعة',
  'guests': 'عدد الضيوف',
  'pool': 'مسبح',
  'bedrooms': 'غرف النوم',
  'bathrooms': 'الحمامات',
  'area': 'المساحة',
  'delivery': 'التوصيل',
  'stock': 'المتوفر',
  'condition': 'الحالة',
  'brand': 'العلامة',
  'warranty': 'الكفالة',
  'address': 'العنوان',
  'phone': 'الهاتف',
};

String formatDetailValue(dynamic v) {
  if (v is bool) return v ? 'نعم' : 'لا';
  if (v is List) return v.map((e) => '$e').join('، ');
  if (v is Map) return '${v['nameAr'] ?? v['name'] ?? v}';
  return '$v';
}

List<MapEntry<String, String>> listingDetailRows(Map listing) {
  final rows = <MapEntry<String, String>>[];
  final gov = listing['governorate'];
  if (gov != null) {
    rows.add(MapEntry('المحافظة', formatDetailValue(gov)));
  }
  final cat = listing['category'];
  if (cat != null) {
    rows.add(MapEntry('التصنيف', formatDetailValue(cat)));
  }
  for (final key in ['attributes', 'details', 'meta']) {
    final attrs = listing[key];
    if (attrs is Map) {
      for (final e in attrs.entries) {
        final v = e.value;
        if (v == null || '$v'.isEmpty) continue;
        rows.add(MapEntry(
            kDetailLabels['${e.key}'] ?? '${e.key}', formatDetailValue(v)));
      }
      break;
    }
  }
  return rows;
}

String? primaryListingImageUrl(Map listing, String baseUrl) {
  final images = listing['images'];
  if (images is List && images.isNotEmpty) {
    final first = images.first;
    final raw = first is Map ? '${first['url'] ?? ''}' : '$first';
    if (raw.isEmpty) return null;
    if (raw.startsWith('http://') || raw.startsWith('https://')) return raw;
    return '$baseUrl${raw.startsWith('/') ? '' : '/'}$raw';
  }
  return null;
}
