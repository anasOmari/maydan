/// T51: OTP error labels live in domain, not presentation/application.
/// The API already returns clear Arabic messages (including the 429
/// rate-limit message); pass them through, never show a raw exception.
const String otpRateLimitMessageAr =
    'طلبت رمز التحقق عدة مرات. انتظر 10 دقائق ثم حاول مجددًا';
const String authGenericErrorMessageAr = 'حدث خطأ، حاول مرة أخرى';

String authErrorMessageAr(Object error) {
  final text = '$error'.replaceFirst('Exception: ', '').trim();
  if (text.isEmpty) return authGenericErrorMessageAr;
  if (text.contains('429') || text.contains('طلبت رمز التحقق')) {
    return otpRateLimitMessageAr;
  }
  // Arabic server message: show as-is.
  if (RegExp(r'[\u0600-\u06FF]').hasMatch(text)) return text;
  return authGenericErrorMessageAr;
}
