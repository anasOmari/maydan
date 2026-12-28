/// T48: user-facing Arabic booking error text (labels outside
/// presentation). The API already returns Arabic messages; this maps
/// the date-conflict (409) to guidance and strips the raw
/// "Exception: " prefix so the snackbar never shows plumbing.
const String bookingDateConflictMessageAr =
    'هذه التواريخ محجوزة مسبقًا لهذا الإعلان، اختر تواريخ أخرى';
const String bookingGenericErrorMessageAr =
    'ما تم الحجز، جرّب مرة ثانية أو اختر تواريخ أخرى';

String bookingErrorMessageAr(Object error) {
  var text = '$error'.trim();
  if (text.startsWith('Exception:')) {
    text = text.substring('Exception:'.length).trim();
  }
  if (text.contains('محجوزة مسبقًا') || text.contains('409')) {
    return bookingDateConflictMessageAr;
  }
  if (text.isEmpty) return bookingGenericErrorMessageAr;
  return text;
}
