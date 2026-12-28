import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:image_picker/image_picker.dart';
import 'package:material_ui/material_ui.dart';
import '../../listings/domain/section_meta.dart';
import '../application/publish_providers.dart';

class PublishListingScreen extends ConsumerStatefulWidget {
  const PublishListingScreen({super.key});

  @override
  ConsumerState<PublishListingScreen> createState() =>
      _PublishListingScreenState();
}

class _PublishListingScreenState extends ConsumerState<PublishListingScreen> {
  final _title = TextEditingController();
  final _description = TextEditingController();
  final _price = TextEditingController();
  final _picker = ImagePicker();

  @override
  void dispose() {
    _title.dispose();
    _description.dispose();
    _price.dispose();
    super.dispose();
  }

  Future<void> _pickImage() async {
    final picked = await _picker.pickImage(
      source: ImageSource.gallery,
      maxWidth: 1600,
      imageQuality: 85,
    );
    if (picked == null) return;
    final bytes = await picked.readAsBytes();
    ref.read(publishFormProvider.notifier).setImage(bytes, picked.name);
  }

  Future<void> _submit() async {
    final ok = await ref.read(publishFormProvider.notifier).submit(
          title: _title.text,
          description: _description.text,
          priceText: _price.text,
        );
    if (!mounted || !ok) return;
    final s = ref.read(publishFormProvider);
    await showDialog(
      context: context,
      builder: (_) => AlertDialog(
        title: const Text('وصل إعلانك للمراجعة'),
        content: Text('الحالة: ${s.createdStatus}\n'
            'رقم الإعلان: ${s.createdId}\n'
            'لن يظهر بالتصفح إلا بعد اعتماد الأدمن، حماية من الإعلانات الاحتيالية.'),
        actions: [
          TextButton(
            onPressed: () {
              Navigator.pop(context);
              Navigator.pop(context);
            },
            child: const Text('تمام'),
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final form = ref.watch(publishFormProvider);
    final governorates = ref.watch(governoratesProvider);
    final meta = SectionMeta.of(form.section);
    return Scaffold(
      appBar: AppBar(title: const Text('انشر إعلان')),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          const Text('القسم'),
          const SizedBox(height: 8),
          Wrap(
            spacing: 8,
            children: [
              for (final m in [
                SectionMeta.tourism,
                SectionMeta.farm,
                SectionMeta.market,
              ])
                ChoiceChip(
                  avatar: Icon(m.icon, size: 18),
                  label: Text(m.label),
                  selected: form.section == m.slug,
                  onSelected: (_) => ref
                      .read(publishFormProvider.notifier)
                      .pickSection(m.slug),
                ),
            ],
          ),
          const SizedBox(height: 16),
          TextField(
            controller: _title,
            decoration: const InputDecoration(
              labelText: 'عنوان الإعلان',
              border: OutlineInputBorder(),
            ),
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _description,
            maxLines: 4,
            decoration: const InputDecoration(
              labelText: 'الوصف',
              border: OutlineInputBorder(),
            ),
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _price,
            keyboardType: const TextInputType.numberWithOptions(decimal: true),
            decoration: InputDecoration(
              labelText: 'السعر بالدينار ${meta.unit}',
              border: OutlineInputBorder(),
            ),
          ),
          const SizedBox(height: 12),
          governorates.when(
            loading: () => const Center(child: CircularProgressIndicator()),
            error: (e, _) => Text('ما قدرنا نجيب المحافظات: $e'),
            data: (items) => DropdownButtonFormField<String>(
              initialValue: form.governorateId,
              decoration: const InputDecoration(
                labelText: 'المحافظة',
                border: OutlineInputBorder(),
              ),
              items: [
                for (final g in items)
                  DropdownMenuItem(
                    value: '${g['id']}',
                    child: Text('${g['nameAr'] ?? g['nameEn'] ?? g['id']}'),
                  ),
              ],
              onChanged: ref
                  .read(publishFormProvider.notifier)
                  .pickGovernorate,
            ),
          ),
          const SizedBox(height: 16),
          OutlinedButton.icon(
            icon: const Icon(Icons.photo_library_outlined),
            label: Text(
              form.imageName != null
                  ? 'تغيير الصورة (${form.imageName})'
                  : 'اختر صورة للإعلان (اختياري)',
            ),
            onPressed: form.submitting ? null : _pickImage,
          ),
          if (form.imageBytes != null) ...[
            const SizedBox(height: 8),
            ClipRRect(
              borderRadius: BorderRadius.circular(12),
              child: Image.memory(
                form.imageBytes!,
                height: 160,
                width: double.infinity,
                fit: BoxFit.cover,
              ),
            ),
            Align(
              alignment: Alignment.centerLeft,
              child: TextButton(
                onPressed: form.submitting
                    ? null
                    : () => ref.read(publishFormProvider.notifier).clearImage(),
                child: const Text('إزالة الصورة'),
              ),
            ),
          ],
          if (form.error != null) ...[
            const SizedBox(height: 12),
            Text(form.error!,
                style: TextStyle(color: Theme.of(context).colorScheme.error)),
          ],
          const SizedBox(height: 24),
          FilledButton.icon(
            icon: const Icon(Icons.publish),
            label: Text(form.submitting ? 'جاري الإرسال...' : 'أرسل للمراجعة'),
            onPressed: form.submitting ? null : _submit,
          ),
          const SizedBox(height: 8),
          const Text('الإعلان يدخل pending_review وما بيظهر إلا بعد اعتماد الأدمن.'),
        ],
      ),
    );
  }
}
