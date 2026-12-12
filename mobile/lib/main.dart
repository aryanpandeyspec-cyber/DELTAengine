import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:google_fonts/google_fonts.dart';
import 'models/models.dart';
import 'screens/cockpit_screen.dart';
import 'screens/login_screen.dart';
import 'services/api_service.dart';
import 'services/websocket_service.dart';
import 'theme/neubrutalism.dart';
import 'widgets/delta_skeleton_loader.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  // Allow Google Fonts runtime fetching and local caching
  GoogleFonts.config.allowRuntimeFetching = true;
  SystemChrome.setSystemUIOverlayStyle(
    const SystemUiOverlayStyle(
      statusBarColor: Colors.transparent,
      statusBarIconBrightness: Brightness.light,
      systemNavigationBarColor: Color(0xFF0A0A0B),
      systemNavigationBarIconBrightness: Brightness.light,
    ),
  );
  runApp(const DeltaMobileApp());
}

class DeltaMobileApp extends StatelessWidget {
  const DeltaMobileApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'DELTA Engine Mobile',
      debugShowCheckedModeBanner: false,
      theme: Neubrutalism.themeData,
      home: const _DeltaBootGate(),
    );
  }
}

/// Bootstraps local session storage while displaying the 3-spoke sequential
/// `DeltaSkeletonLoader`, transitioning cleanly once both finish (with a hard fail-safe).
class _DeltaBootGate extends StatefulWidget {
  const _DeltaBootGate();

  @override
  State<_DeltaBootGate> createState() => _DeltaBootGateState();
}

class _DeltaBootGateState extends State<_DeltaBootGate> {
  final _api = ApiService();
  OperatorSession? _resolvedSession;
  bool _animDone = false;
  bool _sessionDone = false;
  bool _navigated = false;
  Timer? _postFrameFailsafeTimer;
  Timer? _outerFailsafeTimer;

  @override
  void initState() {
    super.initState();
    _resolveSession();
    _outerFailsafeTimer = Timer(const Duration(milliseconds: 6000), _forceProceed);
  }

  Future<void> _resolveSession() async {
    try {
      await _api.init();
      final session = await _api.restoreSessionFromStorage();
      if (session != null && !session.isExpired) {
        final isValid = await _api.validateSession().timeout(
          const Duration(milliseconds: 500),
          onTimeout: () => true, // Allow offline entry if session is active
        );
        if (isValid) {
          _resolvedSession = session;
          WebSocketService().connect();
        }
      }
    } catch (_) {}

    _sessionDone = true;
    _tryNavigate();
  }

  void _onAnimationStart() {
    _postFrameFailsafeTimer?.cancel();
    _postFrameFailsafeTimer = Timer(const Duration(milliseconds: 3500), _forceProceed);
  }

  void _onAnimationDone() {
    _animDone = true;
    _tryNavigate();
  }

  void _forceProceed() {
    _animDone = true;
    _sessionDone = true;
    _tryNavigate();
  }

  void _tryNavigate() {
    if (_navigated || !mounted || !_animDone || !_sessionDone) return;
    _navigated = true;
    _postFrameFailsafeTimer?.cancel();
    _outerFailsafeTimer?.cancel();

    final nextScreen = (_resolvedSession != null)
        ? CockpitScreen(session: _resolvedSession!)
        : const LoginScreen(skipAutoLogin: true);

    Navigator.of(context).pushReplacement(
      PageRouteBuilder(
        transitionDuration: const Duration(milliseconds: 180),
        pageBuilder: (context, animation, secondaryAnimation) => nextScreen,
        transitionsBuilder: (context, animation, secondaryAnimation, child) {
          return FadeTransition(
            opacity: CurvedAnimation(parent: animation, curve: Curves.easeOut),
            child: child,
          );
        },
      ),
    );
  }

  @override
  void dispose() {
    _postFrameFailsafeTimer?.cancel();
    _outerFailsafeTimer?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: DeltaColors.canvas,
      body: Center(
        child: DeltaSkeletonLoader(
          size: 148,
          repeat: false,
          duration: const Duration(milliseconds: 1380),
          showBrandTitle: true,
          onSequenceStart: _onAnimationStart,
          onSequenceComplete: _onAnimationDone,
        ),
      ),
    );
  }
}
