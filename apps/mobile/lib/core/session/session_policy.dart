/// T75 session policy (core): single source for the Arabic messages
/// shown when a session can no longer be refreshed. The server sends
/// the same wording; the client falls back to these when the network
/// or payload gives nothing usable.
const String sessionExpiredMessageAr =
    'انتهت الجلسة أو أُلغيت، سجّل الدخول من جديد';
const String sessionBannedMessageAr =
    'تم حظر هذا الحساب لمخالفة سياسات المنصة.';

/// Raised after local tokens were cleared because refresh failed or a
/// retried request still returned 401. Carries the Arabic message the
/// login screen shows; never a raw server/network error.
class SessionExpiredException implements Exception {
  final String messageAr;
  const SessionExpiredException(this.messageAr);
  @override
  String toString() => messageAr;
}

/// Pick the user-facing message for a failed refresh: banned wording
/// from the server wins, any other Arabic server message passes
/// through, everything else maps to the expired-session message.
String sessionFailureMessageAr(String? serverMessage) {
  final text = (serverMessage ?? '').trim();
  if (text.contains('حظر') || text.contains('إيقاف حسابك')) {
    return sessionBannedMessageAr;
  }
  if (RegExp(r'[\u0600-\u06FF]').hasMatch(text)) return text;
  return sessionExpiredMessageAr;
}
