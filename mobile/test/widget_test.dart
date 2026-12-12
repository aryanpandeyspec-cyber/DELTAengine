import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:delta_mobile/main.dart';
import 'package:delta_mobile/theme/neubrutalism.dart';
import 'package:delta_mobile/screens/cockpit_screen.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  testWidgets('Delta Mobile App smoke test & zero-secret LoginScreen guard', (WidgetTester tester) async {
    SharedPreferences.setMockInitialValues({});
    await tester.pumpWidget(const DeltaMobileApp());

    // Advance frame for _DeltaBootGate animation + navigation transition to complete
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 1450));
    await tester.pump(const Duration(milliseconds: 250));

    // Verify that the login screen header and components render properly
    expect(find.text('DELTA ENGINE'), findsWidgets);
    expect(find.text('MOBILE COORDINATOR OS'), findsOneWidget);
    expect(find.text('OPERATOR AUTH'), findsOneWidget);

    // Ensure hardened login never pre-fills hardcoded demo credentials
    expect(find.text('deltaAdmin2026!'), findsNothing);
    expect(find.text('delta2026'), findsNothing);
  });

  test('Kinetic Volt color tokens & typography helpers are configured', () {
    expect(DeltaColors.voltLime, const Color(0xFFBEF264));
    expect(DeltaColors.canvas, const Color(0xFF0A0A0B));
    expect(DeltaColors.card, const Color(0xFF121215));
    expect(DeltaTypography.kvMono().fontSize, 13.0);
  });

  testWidgets('KineticTacticalDispatchCard & KineticPhraseTile dispatch callbacks cleanly', (WidgetTester tester) async {
    var dispatched = 0;
    var phrased = 0;

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          backgroundColor: DeltaColors.canvas,
          body: Column(
            children: [
              SizedBox(
                width: 180,
                height: 110,
                child: KineticTacticalDispatchCard(
                  title: 'OPEN OVERFLOW',
                  icon: Icons.bolt,
                  accentColor: DeltaColors.voltLime,
                  onDispatch: () => dispatched++,
                ),
              ),
              KineticPhraseTile(
                prefix: 'GATE A',
                msg: 'Divert overflow to Keynote Arena',
                onTap: () => phrased++,
              ),
            ],
          ),
        ),
      ),
    );

    expect(find.text('OPEN OVERFLOW'), findsOneWidget);
    expect(find.text('GATE A'), findsOneWidget);

    await tester.tap(find.text('OPEN OVERFLOW'));
    await tester.pump(const Duration(milliseconds: 1000));
    await tester.tap(find.text('GATE A'));
    await tester.pump();

    expect(dispatched, 1);
    expect(phrased, 1);
  });
}
