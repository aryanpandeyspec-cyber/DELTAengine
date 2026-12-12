import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:delta_mobile/models/models.dart';
import 'package:delta_mobile/screens/cockpit_screen.dart';
import 'package:delta_mobile/screens/login_screen.dart';
import 'package:delta_mobile/theme/neubrutalism.dart';
import 'package:delta_mobile/widgets/delta_skeleton_loader.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  OperatorSession makeSession({String role = 'ADMIN'}) {
    return OperatorSession(
      id: 'usr-qa-1',
      email: 'aryan.pandey777hyd@gmail.com',
      name: 'Suryansh Sharma',
      role: role,
      token: 'qa-token',
      sessionId: 'sess-qa-1',
      expiresAt: DateTime.now().add(const Duration(hours: 4)),
      rememberMe: true,
    );
  }

  Future<void> pumpAtViewport(WidgetTester tester, Size size, Widget child) async {
    tester.view.physicalSize = size;
    tester.view.devicePixelRatio = 1.0;
    addTearDown(() {
      tester.view.resetPhysicalSize();
      tester.view.resetDevicePixelRatio();
    });
    await tester.pumpWidget(
      MaterialApp(
        theme: Neubrutalism.themeData,
        home: child,
      ),
    );
    await tester.pump(const Duration(milliseconds: 50));
  }

  for (final size in [const Size(360, 800), const Size(412, 915)]) {
    testWidgets('Auth screen QA sweep at ${size.width.toInt()}x${size.height.toInt()}', (WidgetTester tester) async {
      SharedPreferences.setMockInitialValues({});
      await pumpAtViewport(tester, size, const LoginScreen());
      await tester.pump(const Duration(milliseconds: 250));

      expect(find.text('DELTA ENGINE'), findsWidgets);
      expect(find.text('Lead Coordinator'), findsOneWidget);
      await tester.tap(find.text('Lead Coordinator'));
      await tester.pump(const Duration(milliseconds: 100));

      await tester.ensureVisible(find.text('INITIALIZE COCKPIT'));
      expect(find.text('INITIALIZE COCKPIT').hitTestable(), findsOneWidget);

      await tester.pumpWidget(const SizedBox.shrink());
      await tester.pump();
    });

    testWidgets('Cockpit all 5 tabs + SOS QA sweep at ${size.width.toInt()}x${size.height.toInt()}', (WidgetTester tester) async {
      SharedPreferences.setMockInitialValues({});
      await pumpAtViewport(tester, size, CockpitScreen(session: makeSession(role: 'ADMIN')));
      await tester.pump(const Duration(milliseconds: 150));

      // Header lockup & SOS hit-testable
      expect(find.text('DELTA ENGINE'), findsOneWidget);
      expect(find.text('SOS').hitTestable(), findsOneWidget);

      // 1. RADAR tab: Instant Tactical Dispatch multi-tap queue & counters
      expect(find.text('EDGE ENGINE TELEMETRY'), findsOneWidget);
      final restockBtn = find.text('RESTOCK WATER');
      await tester.scrollUntilVisible(restockBtn, 160, scrollable: find.byType(Scrollable).first);
      await tester.drag(find.byType(Scrollable).first, const Offset(0, 180));
      await tester.pump(const Duration(milliseconds: 50));
      await tester.tap(restockBtn.first);
      await tester.pump(const Duration(milliseconds: 30));
      expect(find.text('SENT ✓'), findsWidgets);
      expect(find.text('LIVE DISPATCH QUEUE (1)'), findsOneWidget);

      await tester.tap(restockBtn.first);
      await tester.pump(const Duration(milliseconds: 30));
      await tester.tap(find.text('DEPLOY SECURITY').first);
      await tester.pump(const Duration(milliseconds: 30));
      expect(find.text('LIVE DISPATCH QUEUE (3)'), findsOneWidget);
      expect(find.text('#03'), findsOneWidget);
      expect(find.text('#02'), findsOneWidget);
      expect(find.text('#01'), findsOneWidget);
      expect(find.text('×2'), findsWidgets);

      // Verify popup notifications auto-dismiss after 4 seconds
      await tester.pump(const Duration(seconds: 4));
      expect(find.text('LIVE DISPATCH QUEUE (3)'), findsNothing);
      expect(find.text('#03'), findsNothing);

      // Scroll bottom of Radar room cards
      await tester.drag(find.byType(ListView).first, const Offset(0, -1200));
      await tester.pump(const Duration(milliseconds: 50));

      // 2. TASKS tab + empty filter/search state
      await tester.tap(find.text('TASKS'));
      await tester.pump(const Duration(milliseconds: 100));
      expect(find.text('FIELD INCIDENT QUEUE'), findsOneWidget);
      await tester.tap(find.textContaining('URGENT'));
      await tester.pump(const Duration(milliseconds: 50));
      await tester.enterText(find.byType(TextField).first, 'nonexistent_qa_query_xyz');
      await tester.pump(const Duration(milliseconds: 50));
      expect(find.textContaining('No incidents matching'), findsOneWidget);

      // 3. COMMS tab: Channel strip + PTT hold/drag/release + 1-Tap phrase
      await tester.tap(find.text('COMMS'));
      await tester.pump(const Duration(milliseconds: 100));
      expect(find.text('TACTICAL WALKIE MESH'), findsOneWidget);
      await tester.tap(find.textContaining('CH 2: SEC'));
      await tester.pump(const Duration(milliseconds: 50));

      final micFinder = find.byIcon(Icons.mic);
      await tester.ensureVisible(micFinder);
      final micCenter = tester.getCenter(micFinder);
      final gesture = await tester.startGesture(micCenter);
      await tester.pump(const Duration(milliseconds: 40));
      expect(find.text('TRANSMITTING LIVE RADIO...'), findsOneWidget);
      // Simulate slight finger jitter while holding PTT
      await gesture.moveBy(const Offset(0, 35));
      await tester.pump(const Duration(milliseconds: 40));
      expect(find.text('TRANSMITTING LIVE RADIO...'), findsOneWidget);
      await gesture.up();
      await tester.pump(const Duration(milliseconds: 100));
      expect(find.text('HOLD / TAP TO BROADCAST'), findsOneWidget);

      // Scroll down to 1-tap phrases
      final phrase = find.text('All primary venue exits verified clear.');
      await tester.scrollUntilVisible(phrase, 200, scrollable: find.byType(Scrollable).first);
      expect(phrase.hitTestable(), findsOneWidget);

      // 4. SCAN tab: Torch + manual credential input + honest offline queue verification
      await tester.tap(find.text('SCAN'));
      await tester.pump(const Duration(milliseconds: 100));
      expect(find.text('OPTICAL SCANNER READY'), findsOneWidget);
      await tester.tap(find.text('TORCH OFF'));
      await tester.pump(const Duration(milliseconds: 50));
      expect(find.text('TORCH ON'), findsOneWidget);
      await tester.enterText(find.byType(TextField).first, 'DELTA-8492');
      await tester.pump(const Duration(milliseconds: 50));
      final verifyBtn = find.text('VERIFY & GRANT GATE ENTRY');
      expect(verifyBtn.hitTestable(), findsOneWidget);
      await tester.tap(verifyBtn);
      await tester.pump(const Duration(milliseconds: 150));
      expect(find.text('VERIFICATION QUEUED / DENIED'), findsOneWidget);
      expect(find.textContaining('DENIED'), findsWidgets);

      // 5. ADMIN tab + empty lists
      await tester.tap(find.text('ADMIN'));
      await tester.pump(const Duration(milliseconds: 100));
      expect(find.text('OPERATOR MESH RADAR'), findsOneWidget);
      expect(find.text('Zero Discrepancies Detected'), findsOneWidget);

      // 6. SOS Dialog at narrow width (verify no shaking/shifting across animation frames)
      await tester.tap(find.text('SOS'));
      await tester.pump(const Duration(milliseconds: 100));
      final sosTitleFinder = find.text('TRIGGER EMERGENCY SOS');
      expect(sosTitleFinder, findsOneWidget);
      final initialRect = tester.getRect(sosTitleFinder);
      await tester.pump(const Duration(milliseconds: 500));
      expect(tester.getRect(sosTitleFinder), equals(initialRect));
      await tester.pump(const Duration(milliseconds: 500));
      expect(tester.getRect(sosTitleFinder), equals(initialRect));
      await tester.tap(find.text('CANCEL'));
      await tester.pump(const Duration(milliseconds: 100));

      // Dispose cleanly (check no dangling timers/animation controllers)
      await tester.pumpWidget(const SizedBox.shrink());
      await tester.pump(const Duration(milliseconds: 100));
    });
  }

  testWidgets('DeltaSkeletonLoader converges cleanly across full 2.2s cycle', (WidgetTester tester) async {
    tester.view.physicalSize = const Size(360, 800);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(() {
      tester.view.resetPhysicalSize();
      tester.view.resetDevicePixelRatio();
    });

    await tester.pumpWidget(
      MaterialApp(
        theme: Neubrutalism.themeData,
        home: const Scaffold(
          backgroundColor: DeltaColors.canvas,
          body: Center(
            child: DeltaSkeletonLoader(
              size: 112,
              label: 'SYNCHRONIZING DELTA MESH',
              subtitle: 'Hydrating room telemetry...',
              showSkeletonBars: true,
            ),
          ),
        ),
      ),
    );

    expect(find.text('SYNCHRONIZING DELTA MESH'), findsOneWidget);
    for (final step in [300, 450, 500, 550, 400]) {
      await tester.pump(Duration(milliseconds: step));
      expect(tester.takeException(), isNull);
    }

    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump(const Duration(milliseconds: 50));
  });
}
