// This is a basic Flutter widget test.
//
// To perform an interaction with a widget in your test, use the WidgetTester
// utility in the flutter_test package. For example, you can send tap and scroll
// gestures. You can also use WidgetTester to find child widgets in the widget
// tree, read text, and verify that the values of widget properties are correct.

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'package:parking_app/main.dart';

void main() {
  testWidgets('App renders splash screen', (WidgetTester tester) async {
    await tester.pumpWidget(const ParkSmartApp());

    // Initial route is SplashScreen (do not advance time to avoid plugin calls).
    expect(find.text('ParkSmart'), findsOneWidget);
    expect(find.text('Quản lý xe — Thanh toán thông minh'), findsOneWidget);
    expect(find.byType(LinearProgressIndicator), findsOneWidget);

    // Clean up
    await tester.pumpWidget(Container());
  });
}
