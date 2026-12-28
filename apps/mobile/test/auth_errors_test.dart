import 'package:flutter_test/flutter_test.dart';
import 'package:maydan/features/auth/domain/auth_errors.dart';

void main() {
  test('T51 OTP rate limit maps to clear Arabic guidance', () {
    expect(
      authErrorMessageAr(
        Exception('طلبت رمز التحقق عدة مرات. انتظر 10 دقائق ثم حاول مجددًا'),
      ),
      otpRateLimitMessageAr,
    );
    expect(authErrorMessageAr(Exception('Request OTP failed 429')),
        otpRateLimitMessageAr);
  });

  test('other Arabic API messages pass through, raw errors do not', () {
    expect(
      authErrorMessageAr(Exception('اكتب رقم أردني كامل بصيغة +9627xxxxxxxx')),
      'اكتب رقم أردني كامل بصيغة +9627xxxxxxxx',
    );
    expect(authErrorMessageAr(Exception('SocketException: refused')),
        authGenericErrorMessageAr);
    expect(authErrorMessageAr(Exception('')), authGenericErrorMessageAr);
  });
}
