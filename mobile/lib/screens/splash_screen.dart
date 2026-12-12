import 'dart:async';
import 'dart:math' as math;
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../models/models.dart';
import '../services/api_service.dart';
import '../services/websocket_service.dart';
import '../theme/neubrutalism.dart';
import '../widgets/delta_skeleton_loader.dart';
import 'cockpit_screen.dart';
import 'login_screen.dart';

/// Next-Generation 120 FPS Tactical Holographic Aerospace Splash
/// Features:
/// - Pure vector-assisted glowing Delta Reactor Core (0 text fragments)
/// - Dual orbital radar rings & scanning laser beam
/// - Live RF spectrum visualizer & terminal diagnostic readout
/// - Instant tap-to-skip with haptic pulse & portal zoom transition
class SplashScreen extends StatefulWidget {
  const SplashScreen({super.key});

  @override
  State<SplashScreen> createState() => _SplashScreenState();
}

class _SplashScreenState extends State<SplashScreen> with TickerProviderStateMixin {
  late AnimationController _masterController;
  late AnimationController _radarController;
  late AnimationController _scannerController;

  late Animation<double> _coreGlowAnim;
  late Animation<double> _titleFadeAnim;
  late Animation<double> _progressAnim;

  OperatorSession? _resolvedSession;
  bool _isNavigating = false;
  final ApiService _api = ApiService();
  final Completer<void> _firstFrameCompleter = Completer<void>();
  DateTime? _firstFrameShownAt;

  int _currentLogIndex = 0;
  final List<String> _bootLogs = [
    'INIT: ARM64 KERNEL ENGINE ............ [OK]',
    'LINK: SENSOR MESH (2.4GHz) ........... [SYNCED]',
    'SEC: LIFE-SAFETY PROTOCOL ALPHA ...... [ARMED]',
    'GATEWAY: LOCAL EDGE ROUTER ........... [ACTIVE 2ms]',
    'COCKPIT: FLIGHT SYSTEMS READY ........ [LAUNCH]',
  ];

  @override
  void initState() {
    super.initState();

    // 1. Master Sequence Controller (1150ms target so Delta convergence locks cleanly)
    _masterController = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 1150),
    );

    // 2. Continuous Tactical Radar Orbital Controller
    _radarController = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 4000),
    )..repeat();

    // 3. Fast Laser Scanner Sweep Controller
    _scannerController = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 1400),
    )..repeat();

    _coreGlowAnim = Tween<double>(begin: 0.2, end: 1.0).animate(
      CurvedAnimation(
        parent: _masterController,
        curve: const Interval(0.15, 0.60, curve: Curves.easeOut),
      ),
    );

    _titleFadeAnim = Tween<double>(begin: 0.0, end: 1.0).animate(
      CurvedAnimation(
        parent: _masterController,
        curve: const Interval(0.20, 0.55, curve: Curves.easeOut),
      ),
    );

    _progressAnim = Tween<double>(begin: 0.0, end: 1.0).animate(
      CurvedAnimation(
        parent: _masterController,
        curve: const Interval(0.05, 0.95, curve: Curves.easeInOutCubic),
      ),
    );

    _masterController.addListener(_onProgressUpdate);

    // Start splash animation & visibility countdown only after Frame 1 renders on screen
    WidgetsBinding.instance.addPostFrameCallback((_) {
      _firstFrameShownAt ??= DateTime.now();
      if (!_firstFrameCompleter.isCompleted) {
        _firstFrameCompleter.complete();
      }
      if (mounted && !_masterController.isAnimating) {
        _masterController.forward();
      }
    });

    // Begin background parallel initialization immediately
    _warmUpAndNavigate();
  }

  void _onProgressUpdate() {
    if (!mounted) return;
    final progress = _progressAnim.value;
    final targetIndex = (progress * (_bootLogs.length - 1)).clamp(0, _bootLogs.length - 1).toInt();
    if (targetIndex != _currentLogIndex) {
      setState(() {
        _currentLogIndex = targetIndex;
      });
      HapticFeedback.selectionClick();
    }
  }

  Future<void> _warmUpAndNavigate() async {
    // Parallel edge gateway detection & cached session check
    try {
      await _api.init();
      final session = await _api.restoreSessionFromStorage();
      if (session != null && !session.isExpired) {
        final isValid = await _api.validateSession().timeout(
          const Duration(milliseconds: 500),
          onTimeout: () => true, // Offline entry permitted if unexpired
        );
        if (isValid) {
          _resolvedSession = session;
          WebSocketService().connect();
        }
      }
    } catch (_) {}

    // Ensure splash screen rendered cleanly with bounded wait
    await _firstFrameCompleter.future.timeout(
      const Duration(milliseconds: 500),
      onTimeout: () {},
    );
    final shownAt = _firstFrameShownAt ?? DateTime.now();
    final elapsedSinceFrame1 = DateTime.now().difference(shownAt).inMilliseconds;
    final remaining = 1250 - elapsedSinceFrame1;
    if (remaining > 0) {
      await Future.delayed(Duration(milliseconds: remaining));
    }

    _proceedToNextScreen();
  }

  void _proceedToNextScreen() {
    if (_isNavigating || !mounted) return;
    _isNavigating = true;
    HapticFeedback.mediumImpact();

    final nextScreen = (_resolvedSession != null)
        ? CockpitScreen(session: _resolvedSession!)
        : const LoginScreen();

    Navigator.of(context).pushReplacement(
      PageRouteBuilder(
        transitionDuration: const Duration(milliseconds: 320),
        pageBuilder: (context, animation, secondaryAnimation) => nextScreen,
        transitionsBuilder: (context, animation, secondaryAnimation, child) {
          // Futuristic Zoom Portal Dissolve
          final scaleAnim = Tween<double>(begin: 0.96, end: 1.0).animate(
            CurvedAnimation(parent: animation, curve: Curves.easeOutCubic),
          );
          final fadeAnim = CurvedAnimation(parent: animation, curve: Curves.easeOut);
          return FadeTransition(
            opacity: fadeAnim,
            child: ScaleTransition(
              scale: scaleAnim,
              child: child,
            ),
          );
        },
      ),
    );
  }

  @override
  void dispose() {
    _masterController.removeListener(_onProgressUpdate);
    _masterController.dispose();
    _radarController.dispose();
    _scannerController.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: DeltaColors.canvas,
      body: GestureDetector(
        onTap: _proceedToNextScreen, // 0ms tap-to-skip at any instant
        behavior: HitTestBehavior.opaque,
        child: Stack(
          fit: StackFit.expand,
          children: [
            // 1. High-Performance Tactical Grid & Kinetic Volt Radar Background
            AnimatedBuilder(
              animation: _radarController,
              builder: (context, _) {
                return CustomPaint(
                  painter: _HolographicBackgroundPainter(
                    radarAngle: _radarController.value * 2 * math.pi,
                  ),
                );
              },
            ),

            // 2. Top Tactical Status Header
            SafeArea(
              child: Align(
                alignment: Alignment.topCenter,
                child: Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 12),
                  child: Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      // Status Pill
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
                        decoration: BoxDecoration(
                          color: DeltaColors.card,
                          borderRadius: BorderRadius.circular(8),
                          border: Border.all(color: DeltaColors.cardBorder, width: 1),
                        ),
                        child: Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            const PulsingDot(color: DeltaColors.voltLime, size: 7),
                            const SizedBox(width: 8),
                            Text(
                              'DELTA-OS :: KINETIC VOLT',
                              style: DeltaTypography.kvMono(
                                fontSize: 10,
                                fontWeight: FontWeight.w700,
                                color: DeltaColors.voltLime,
                                letterSpacing: 0.8,
                              ),
                            ),
                          ],
                        ),
                      ),

                      // Tap to Skip Shortcut
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
                        decoration: BoxDecoration(
                          color: DeltaColors.card,
                          borderRadius: BorderRadius.circular(8),
                          border: Border.all(
                            color: Colors.white.withValues(alpha: 0.12),
                            width: 1,
                          ),
                        ),
                        child: Text(
                          'TAP TO SKIP ▶',
                          style: DeltaTypography.kvMono(
                            fontSize: 9.5,
                            fontWeight: FontWeight.w700,
                            color: Colors.white.withValues(alpha: 0.72),
                            letterSpacing: 0.8,
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ),

            // 3. Central Kinetic Volt 3-Piece Converging Core
            Center(
              child: AnimatedBuilder(
                animation: Listenable.merge([
                  _masterController,
                  _radarController,
                  _scannerController,
                ]),
                builder: (context, _) {
                  return Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      // Orbital Ring + 3-Piece Converging Delta Card
                      SizedBox(
                        width: 244,
                        height: 244,
                        child: Stack(
                          alignment: Alignment.center,
                          children: [
                            // Outer Gimbal Radar Rings & Sonar Pings
                            CustomPaint(
                              size: const Size(244, 244),
                              painter: _OrbitalRadarPainter(
                                angle: _radarController.value * 2 * math.pi,
                                pulseProgress: _masterController.value,
                              ),
                            ),

                            // Central Kinetic Volt Core Card
                            Container(
                              width: 152,
                              height: 152,
                              decoration: BoxDecoration(
                                color: DeltaColors.card,
                                borderRadius: BorderRadius.circular(18),
                                border: Border.all(
                                  color: DeltaColors.voltLime.withValues(
                                    alpha: 0.45 + 0.45 * _coreGlowAnim.value,
                                  ),
                                  width: 1.5,
                                ),
                                boxShadow: [
                                  BoxShadow(
                                    color: DeltaColors.voltLime.withValues(
                                      alpha: 0.18 * _coreGlowAnim.value,
                                    ),
                                    blurRadius: 32,
                                    spreadRadius: 2,
                                  ),
                                  const BoxShadow(
                                    color: Colors.black,
                                    offset: Offset(0, 12),
                                    blurRadius: 22,
                                  ),
                                ],
                              ),
                              child: Stack(
                                alignment: Alignment.center,
                                children: [
                                  // Sequential 3-Spoke Delta Emblem
                                  const Center(
                                    child: DeltaSkeletonLoader(
                                      size: 112,
                                      repeat: false,
                                      duration: Duration(milliseconds: 1280),
                                      showBrandTitle: false,
                                    ),
                                  ),

                                  // Corner HUD Micro-Brackets
                                  const CustomPaint(
                                    size: Size(152, 152),
                                    painter: _CornerBracketsPainter(),
                                  ),
                                ],
                              ),
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(height: 24),

                      // Brand Titles & Kinetic Volt Status
                      FadeTransition(
                        opacity: _titleFadeAnim,
                        child: Column(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            const Text(
                              'DELTA ENGINE',
                              style: TextStyle(
                                fontSize: 26,
                                fontWeight: FontWeight.w900,
                                color: DeltaColors.textLight,
                                letterSpacing: 5.0,
                              ),
                            ),
                            const SizedBox(height: 8),
                            Row(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                const PulsingDot(color: DeltaColors.voltLime, size: 6),
                                const SizedBox(width: 8),
                                Text(
                                  'INITIALIZING DELTA MESH...',
                                  style: DeltaTypography.kvMono(
                                    fontSize: 10.5,
                                    fontWeight: FontWeight.w700,
                                    color: DeltaColors.voltLime,
                                    letterSpacing: 1.6,
                                  ),
                                ),
                              ],
                            ),
                          ],
                        ),
                      ),
                    ],
                  );
                },
              ),
            ),

            // 4. Bottom Tactical Telemetry & Progress Matrix
            Positioned(
              left: 20,
              right: 20,
              bottom: 34,
              child: AnimatedBuilder(
                animation: Listenable.merge([_masterController, _scannerController]),
                builder: (context, _) {
                  final progress = _progressAnim.value;
                  final pct = (progress * 100).toInt();

                  return Column(
                    mainAxisSize: MainAxisSize.min,
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      // Real-time Boot Event Terminal Readout
                      Container(
                        width: double.infinity,
                        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
                        decoration: BoxDecoration(
                          color: DeltaColors.card,
                          borderRadius: BorderRadius.circular(8),
                          border: Border.all(color: DeltaColors.cardBorder, width: 1),
                        ),
                        child: Row(
                          mainAxisAlignment: MainAxisAlignment.spaceBetween,
                          children: [
                            Expanded(
                              child: Text(
                                _bootLogs[_currentLogIndex],
                                style: DeltaTypography.kvMono(
                                  fontSize: 10,
                                  fontWeight: FontWeight.w700,
                                  color: DeltaColors.voltLime,
                                  letterSpacing: 0.4,
                                ),
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                              ),
                            ),
                            // Micro Spectrum Bars
                            _RfSpectrumBars(sweep: _scannerController.value),
                          ],
                        ),
                      ),
                      const SizedBox(height: 10),

                      // Progress Percentage Header
                      Row(
                        mainAxisAlignment: MainAxisAlignment.spaceBetween,
                        children: [
                          Text(
                            'BOOT VECTOR PREPARATION',
                            style: DeltaTypography.kvMono(
                              fontSize: 9.5,
                              fontWeight: FontWeight.w700,
                              color: DeltaColors.textMuted,
                              letterSpacing: 0.8,
                            ),
                          ),
                          Text(
                            '$pct%',
                            style: DeltaTypography.kvMono(
                              fontSize: 12,
                              fontWeight: FontWeight.w900,
                              color: DeltaColors.voltLime,
                              letterSpacing: 0.5,
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 6),

                      // Kinetic Volt Segmented Progress Track
                      Container(
                        height: 5,
                        width: double.infinity,
                        decoration: BoxDecoration(
                          color: DeltaColors.subcard,
                          borderRadius: BorderRadius.circular(3),
                          border: Border.all(
                            color: DeltaColors.cardBorder,
                            width: 0.8,
                          ),
                        ),
                        alignment: Alignment.centerLeft,
                        child: FractionallySizedBox(
                          widthFactor: progress.clamp(0.04, 1.0),
                          child: Container(
                            decoration: BoxDecoration(
                              borderRadius: BorderRadius.circular(3),
                              gradient: const LinearGradient(
                                colors: [
                                  DeltaColors.nominal,
                                  DeltaColors.voltLime,
                                ],
                              ),
                              boxShadow: [
                                BoxShadow(
                                  color: DeltaColors.voltLime.withValues(alpha: 0.55),
                                  blurRadius: 8,
                                ),
                              ],
                            ),
                          ),
                        ),
                      ),
                      const SizedBox(height: 8),

                      // Bottom Metadata Tags
                      Row(
                        mainAxisAlignment: MainAxisAlignment.spaceBetween,
                        children: [
                          Text(
                            'AES-256 ENCRYPTED',
                            style: DeltaTypography.kvMono(
                              fontSize: 8.5,
                              fontWeight: FontWeight.w600,
                              color: Colors.white.withValues(alpha: 0.38),
                            ),
                          ),
                          Text(
                            'ULTRA-LOW LATENCY EDGE DEPLOY',
                            style: DeltaTypography.kvMono(
                              fontSize: 8.5,
                              fontWeight: FontWeight.w600,
                              color: Colors.white.withValues(alpha: 0.38),
                            ),
                          ),
                        ],
                      ),
                    ],
                  );
                },
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// Dynamic 8-bar RF Spectrum Audio-Visualizer
class _RfSpectrumBars extends StatelessWidget {
  final double sweep;
  const _RfSpectrumBars({required this.sweep});

  @override
  Widget build(BuildContext context) {
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: List.generate(8, (i) {
        // Pseudo-random dynamic bar heights driven by sweep
        final height = 4.0 + (math.sin((sweep * 2 * math.pi) + (i * 0.8)).abs() * 10.0);
        return Container(
          width: 2.2,
          height: height,
          margin: const EdgeInsets.symmetric(horizontal: 1.2),
          decoration: BoxDecoration(
            color: (i % 2 == 0) ? DeltaColors.voltLime : DeltaColors.nominal,
            borderRadius: BorderRadius.circular(1),
          ),
        );
      }),
    );
  }
}

/// Dual Orbital Radar Rings & Expanding Sonar Painter
class _OrbitalRadarPainter extends CustomPainter {
  final double angle;
  final double pulseProgress;

  const _OrbitalRadarPainter({
    required this.angle,
    required this.pulseProgress,
  });

  @override
  void paint(Canvas canvas, Size size) {
    final center = Offset(size.width / 2, size.height / 2);

    // 1. Expanding Sonar Shockwave Ping
    final pingRadius = 80.0 + (40.0 * (pulseProgress % 1.0));
    final pingOpacity = (1.0 - (pulseProgress % 1.0)).clamp(0.0, 1.0);
    final pingPaint = Paint()
      ..color = DeltaColors.voltLime.withValues(alpha: 0.40 * pingOpacity)
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1.4;
    canvas.drawCircle(center, pingRadius, pingPaint);

    // 2. Outer Clockwise Ring with Cardinal Tick Marks
    canvas.save();
    canvas.translate(center.dx, center.dy);
    canvas.rotate(angle);

    final outerRingPaint = Paint()
      ..color = Colors.white.withValues(alpha: 0.14)
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1.0;
    canvas.drawCircle(Offset.zero, 110, outerRingPaint);

    // Cardinal tick marks
    final tickPaint = Paint()
      ..color = DeltaColors.voltLime.withValues(alpha: 0.8)
      ..strokeWidth = 1.6;

    for (int i = 0; i < 12; i++) {
      final rad = (i * 30) * math.pi / 180;
      final isCardinal = (i % 3 == 0);
      final r1 = isCardinal ? 105.0 : 108.0;
      const r2 = 113.0;

      canvas.drawLine(
        Offset(math.cos(rad) * r1, math.sin(rad) * r1),
        Offset(math.cos(rad) * r2, math.sin(rad) * r2),
        isCardinal ? tickPaint : outerRingPaint,
      );
    }
    canvas.restore();

    // 3. Inner Counter-Clockwise Dashed Ring
    canvas.save();
    canvas.translate(center.dx, center.dy);
    canvas.rotate(-angle * 1.5);

    final innerRingPaint = Paint()
      ..color = DeltaColors.nominal.withValues(alpha: 0.45)
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1.0;

    for (int i = 0; i < 8; i++) {
      final startAngle = (i * 45) * math.pi / 180;
      canvas.drawArc(
        Rect.fromCircle(center: Offset.zero, radius: 90),
        startAngle,
        20 * math.pi / 180,
        false,
        innerRingPaint,
      );
    }
    canvas.restore();
  }

  @override
  bool shouldRepaint(covariant _OrbitalRadarPainter oldDelegate) {
    return oldDelegate.angle != angle || oldDelegate.pulseProgress != pulseProgress;
  }
}

/// Corner HUD Precision Reticle Brackets
class _CornerBracketsPainter extends CustomPainter {
  const _CornerBracketsPainter();

  @override
  void paint(Canvas canvas, Size size) {
    final paint = Paint()
      ..color = DeltaColors.voltLime.withValues(alpha: 0.78)
      ..strokeWidth = 1.4
      ..style = PaintingStyle.stroke;

    const arm = 9.0;
    const pad = 7.0;

    // Top-Left
    canvas.drawLine(const Offset(pad, pad + arm), const Offset(pad, pad), paint);
    canvas.drawLine(const Offset(pad, pad), const Offset(pad + arm, pad), paint);

    // Top-Right
    canvas.drawLine(Offset(size.width - pad - arm, pad), Offset(size.width - pad, pad), paint);
    canvas.drawLine(Offset(size.width - pad, pad), Offset(size.width - pad, pad + arm), paint);

    // Bottom-Left
    canvas.drawLine(Offset(pad, size.height - pad - arm), Offset(pad, size.height - pad), paint);
    canvas.drawLine(Offset(pad, size.height - pad), Offset(pad + arm, size.height - pad), paint);

    // Bottom-Right
    canvas.drawLine(Offset(size.width - pad - arm, size.height - pad), Offset(size.width - pad, size.height - pad), paint);
    canvas.drawLine(Offset(size.width - pad, size.height - pad), Offset(size.width - pad, size.height - pad - arm), paint);
  }

  @override
  bool shouldRepaint(covariant CustomPainter oldDelegate) => false;
}

/// Kinetic Volt Grid & Ambient Radar Beam Background Painter
class _HolographicBackgroundPainter extends CustomPainter {
  final double radarAngle;
  static final Paint _gridPaint = Paint()
    ..color = Colors.white.withValues(alpha: 0.04)
    ..strokeWidth = 0.6;
  static final Paint _cornerPaint = Paint()
    ..color = DeltaColors.voltLime.withValues(alpha: 0.35)
    ..strokeWidth = 1.0;

  const _HolographicBackgroundPainter({required this.radarAngle});

  @override
  void paint(Canvas canvas, Size size) {
    final center = Offset(size.width / 2, size.height / 2);

    // 1. Subtle Background Tactical Grid
    const step = 44.0;
    for (double x = 0; x < size.width; x += step) {
      canvas.drawLine(Offset(x, 0), Offset(x, size.height), _gridPaint);
    }
    for (double y = 0; y < size.height; y += step) {
      canvas.drawLine(Offset(0, y), Offset(size.width, y), _gridPaint);
    }

    // 2. Ambient Rotating Tactical Radar Beam
    final radarPaint = Paint()
      ..shader = SweepGradient(
        center: Alignment.center,
        startAngle: 0.0,
        endAngle: math.pi / 2,
        colors: [
          DeltaColors.voltLime.withValues(alpha: 0.05),
          Colors.transparent,
        ],
        transform: GradientRotation(radarAngle),
      ).createShader(Rect.fromCircle(center: center, radius: size.width * 0.8));

    canvas.drawCircle(center, size.width * 0.7, radarPaint);

    // 3. Screen Edge Precision Corner Crosshairs
    const arm = 14.0;
    // Top-Left
    canvas.drawLine(const Offset(16, 16), const Offset(16 + arm, 16), _cornerPaint);
    canvas.drawLine(const Offset(16, 16), const Offset(16, 16 + arm), _cornerPaint);

    // Top-Right
    canvas.drawLine(Offset(size.width - 16, 16), Offset(size.width - 16 - arm, 16), _cornerPaint);
    canvas.drawLine(Offset(size.width - 16, 16), Offset(size.width - 16, 16 + arm), _cornerPaint);

    // Bottom-Left
    canvas.drawLine(Offset(16, size.height - 16), Offset(16 + arm, size.height - 16), _cornerPaint);
    canvas.drawLine(Offset(16, size.height - 16), Offset(16, size.height - 16 - arm), _cornerPaint);

    // Bottom-Right
    canvas.drawLine(Offset(size.width - 16, size.height - 16), Offset(size.width - 16 - arm, size.height - 16), _cornerPaint);
    canvas.drawLine(Offset(size.width - 16, size.height - 16), Offset(size.width - 16, size.height - 16 - arm), _cornerPaint);
  }

  @override
  bool shouldRepaint(covariant _HolographicBackgroundPainter oldDelegate) {
    return oldDelegate.radarAngle != radarAngle;
  }
}
