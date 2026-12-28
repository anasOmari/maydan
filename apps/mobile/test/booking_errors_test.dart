import 'package:flutter_test/flutter_test.dart';
import 'package:maydan/features/bookings/domain/booking_errors.dart';

void main() {
  test('T48 date conflict maps to clear Arabic guidance', () {
    expect(
      bookingErrorMessageAr(
        Exception('هذه التواريخ محجوزة مسبقًا لهذا الإعلان، اختر تواريخ أخرى'),
      ),
      bookingDateConflictMessageAr,
    );
    expect(
      bookingErrorMessageAr(Exception('Create booking failed 409')),
      bookingDateConflictMessageAr,
    );
  });

  test('other Arabic API messages pass through without Exception prefix', () {
    expect(
      bookingErrorMessageAr(Exception('تواريخ الحجز غير صالحة')),
      'تواريخ الحجز غير صالحة',
    );
    expect(bookingErrorMessageAr(Exception('')), bookingGenericErrorMessageAr);
  });
}
