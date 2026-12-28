enum KycDocumentType {
  nationalId('national_id', 'هوية شخصية'),
  commercialRegister('commercial_register', 'سجل تجاري'),
  license('license', 'ترخيص مزاولة');

  const KycDocumentType(this.apiValue, this.labelAr);
  final String apiValue;
  final String labelAr;

  static String labelFromApi(String? value) {
    for (final t in values) {
      if (t.apiValue == value) return t.labelAr;
    }
    return value ?? '';
  }
}

enum KycStatus {
  pending('قيد المراجعة'),
  verified('موثق ✓'),
  rejected('مرفوض — ابعث مستند جديد');

  const KycStatus(this.labelAr);
  final String labelAr;

  static KycStatus fromApi(String? value) => switch (value) {
        'verified' => KycStatus.verified,
        'rejected' => KycStatus.rejected,
        _ => KycStatus.pending,
      };
}
