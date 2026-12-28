import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import '../application/kyc_providers.dart';
import '../domain/kyc_document_type.dart';

class KycScreen extends ConsumerStatefulWidget {
  const KycScreen({super.key});

  @override
  ConsumerState<KycScreen> createState() => _KycScreenState();
}

class _KycScreenState extends ConsumerState<KycScreen> {
  final _fileUrl = TextEditingController();

  @override
  void dispose() {
    _fileUrl.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final ok = await ref.read(kycFormProvider.notifier).submit(_fileUrl.text);
    if (!mounted || !ok) return;
    final s = ref.read(kycFormProvider);
    await showDialog(
      context: context,
      builder: (_) => AlertDialog(
        title: const Text('وصل مستندك للمراجعة'),
        content: Text('الحالة: ${s.submittedStatus}\nرقم المستند: ${s.submittedId}\n'
            'بعد اعتماد الأدمن بتظهر شارة التوثيق على إعلاناتك.'),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: const Text('تمام'),
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final form = ref.watch(kycFormProvider);
    final me = ref.watch(kycMeProvider);
    return Scaffold(
      appBar: AppBar(title: const Text('توثيق الحساب')),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          me.when(
            loading: () => const Center(child: CircularProgressIndicator()),
            error: (e, _) => Text('ما قدرنا نجيب حالة التوثيق: $e'),
            data: (data) {
              final docs = (data['documents'] as List?) ?? [];
              final accountStatus =
                  KycStatus.fromApi(data['kycStatus'] as String?);
              return Card(
                child: Padding(
                  padding: const EdgeInsets.all(16),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text('حالة حسابك: ${accountStatus.labelAr}',
                          style: const TextStyle(
                              fontSize: 18, fontWeight: FontWeight.bold)),
                      const SizedBox(height: 8),
                      if (docs.isEmpty)
                        const Text('لسا ما بعثت أي مستند توثيق.'),
                      for (final d in docs)
                        ListTile(
                          leading: const Icon(Icons.description),
                          title: Text(KycDocumentType.labelFromApi(
                              d['docType'] as String?)),
                          subtitle: Text(
                              KycStatus.fromApi(d['status'] as String?)
                                  .labelAr),
                        ),
                    ],
                  ),
                ),
              );
            },
          ),
          const SizedBox(height: 24),
          const Text('نوع المستند'),
          const SizedBox(height: 8),
          Wrap(
            spacing: 8,
            children: [
              for (final docType in KycDocumentType.values)
                ChoiceChip(
                  label: Text(docType.labelAr),
                  selected: form.docType == docType.apiValue,
                  onSelected: (_) => ref
                      .read(kycFormProvider.notifier)
                      .pickDocType(docType.apiValue),
                ),
            ],
          ),
          const SizedBox(height: 16),
          TextField(
            controller: _fileUrl,
            keyboardType: TextInputType.url,
            decoration: const InputDecoration(
              labelText: 'رابط المستند',
              hintText: 'https://...',
              border: OutlineInputBorder(),
            ),
          ),
          const SizedBox(height: 8),
          const Text(
            'رفع الملفات من الجهاز بيجي مع مهمة التخزين، هلق بنبعث رابط المستند.',
            style: TextStyle(color: Colors.grey),
          ),
          if (form.error != null) ...[
            const SizedBox(height: 12),
            Text(form.error!, style: const TextStyle(color: Colors.red)),
          ],
          const SizedBox(height: 24),
          FilledButton(
            onPressed: form.submitting ? null : _submit,
            child: Text(form.submitting ? 'جاري الإرسال...' : 'ابعت للمراجعة'),
          ),
        ],
      ),
    );
  }
}
