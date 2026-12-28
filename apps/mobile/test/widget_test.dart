import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:maydan/main.dart';

void main() {
  testWidgets('MaydanApp renders Arabic RTL home screen', (WidgetTester tester) async {
    await tester.pumpWidget(const MaydanApp());

    expect(find.text('ميدان — خدمات الأردن'), findsOneWidget);
    expect(find.text('سياحة'), findsOneWidget);
    expect(find.text('مزارع'), findsOneWidget);
    expect(find.text('سوق'), findsOneWidget);

    expect(Directionality.of(tester.element(find.byType(HomeScreen))), TextDirection.rtl);
  });
}
