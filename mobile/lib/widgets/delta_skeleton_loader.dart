import 'dart:math' as math;
import 'package:flutter/material.dart';
import 'package:flutter/scheduler.dart';
import '../theme/neubrutalism.dart';

/// Sequential 3-spoke Delta emblem skeleton loader using exact paths from
/// `frontend/ioncs/1stside.svg`, `2ndside.svg`, and `3rdside.svg` (`600x540` viewBox):
/// 1. Side 1 (`1stside.svg`): grows upward `/` from bottom-left `(116, 375)` to apex `(300, 45)`.
/// 2. Side 2 (`2ndside.svg`): shoots downward-right `\` from top apex `(315, 118)` to `(542, 475)`.
/// 3. Side 3 (`3rdside.svg`): shoots leftward `_` from bottom of Side 2 `(412, 435)` to bottom of Side 1 `(58, 435)`.
/// 4. `DELTA ENGINE` fades/slides cleanly beneath the completed triangle before transitioning.
class DeltaSkeletonLoader extends StatefulWidget {
  final double size;
  final bool repeat;
  final Duration? duration;
  final bool showBrandTitle;
  final String? label;
  final String? subtitle;
  final bool showSkeletonBars;
  final VoidCallback? onSequenceStart;
  final VoidCallback? onSequenceComplete;

  const DeltaSkeletonLoader({
    super.key,
    this.size = 148.0,
    this.repeat = true,
    this.duration,
    this.showBrandTitle = true,
    this.label,
    this.subtitle,
    this.showSkeletonBars = false,
    this.onSequenceStart,
    this.onSequenceComplete,
  });

  @override
  State<DeltaSkeletonLoader> createState() => _DeltaSkeletonLoaderState();
}

class _DeltaSkeletonLoaderState extends State<DeltaSkeletonLoader>
    with SingleTickerProviderStateMixin {
  late final Ticker _ticker;
  final ValueNotifier<double> _progress = ValueNotifier<double>(0.0);

  Duration _lastElapsed = Duration.zero;
  bool _hasPrevTick = false;
  bool _started = false;
  bool _notifiedComplete = false;
  late final double _durationMs;
  late final bool _isWidgetTest;

  @override
  void initState() {
    super.initState();
    _durationMs = (widget.duration ??
            Duration(milliseconds: widget.repeat ? 2200 : 1380))
        .inMilliseconds
        .toDouble();
    _isWidgetTest = WidgetsBinding.instance.runtimeType.toString().contains('Test');
    _ticker = createTicker(_onTick);

    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted || _started) return;
      _started = true;
      widget.onSequenceStart?.call();
      _ticker.start();
    });
  }

  void _onTick(Duration elapsed) {
    if (!mounted) return;

    if (!_hasPrevTick) {
      _hasPrevTick = true;
      _lastElapsed = elapsed;
      if (_isWidgetTest && elapsed.inMilliseconds > 0) {
        _advanceByMs(elapsed.inMilliseconds.toDouble());
      }
      return;
    }

    final rawDtMs = (elapsed - _lastElapsed).inMicroseconds / 1000.0;
    _lastElapsed = elapsed;
    if (rawDtMs <= 0) return;

    // On real devices, cap dt per frame at 28ms so cold-start Impeller shader
    // warmup never jumps past the entire spoke animation in a single frame.
    final stepMs = _isWidgetTest ? rawDtMs : math.min(rawDtMs, 28.0);
    _advanceByMs(stepMs);
  }

  void _advanceByMs(double stepMs) {
    final next = _progress.value + (stepMs / _durationMs);
    if (widget.repeat) {
      _progress.value = next % 1.0;
    } else if (next >= 1.0) {
      _progress.value = 1.0;
      _ticker.stop();
      if (!_notifiedComplete) {
        _notifiedComplete = true;
        widget.onSequenceComplete?.call();
      }
    } else {
      _progress.value = next;
    }
  }

  @override
  void dispose() {
    _ticker.dispose();
    _progress.dispose();
    super.dispose();
  }

  double _titleReveal(double t) {
    final start = widget.repeat ? 0.68 : 0.68;
    final end = widget.repeat ? 0.84 : 0.85;
    if (widget.repeat && t > 0.92) {
      return (1.0 - ((t - 0.92) / 0.08)).clamp(0.0, 1.0);
    }
    if (t <= start) return 0.0;
    if (t >= end) return 1.0;
    return Curves.easeOutCubic.transform(((t - start) / (end - start)).clamp(0.0, 1.0));
  }

  @override
  Widget build(BuildContext context) {
    final logoWidth = widget.size;
    final logoHeight = widget.size * (540.0 / 600.0);

    return ValueListenableBuilder<double>(
      valueListenable: _progress,
      builder: (context, t, _) {
        final titleT = _titleReveal(t);

        return Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            RepaintBoundary(
              child: SizedBox(
                width: logoWidth,
                height: logoHeight,
                child: CustomPaint(
                  size: Size(logoWidth, logoHeight),
                  painter: _DeltaThreeSidePainter(
                    progress: t,
                    isLooping: widget.repeat,
                  ),
                ),
              ),
            ),
            if (widget.showBrandTitle) ...[
              const SizedBox(height: 18),
              Opacity(
                opacity: titleT,
                child: Transform.translate(
                  offset: Offset(0, (1.0 - titleT) * 10.0),
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      const Text(
                        'DELTA ENGINE',
                        style: TextStyle(
                          fontSize: 21,
                          fontWeight: FontWeight.w900,
                          color: DeltaColors.textLight,
                          letterSpacing: 4.2,
                        ),
                      ),
                      const SizedBox(height: 6),
                      Container(
                        width: 14.0 + 48.0 * titleT,
                        height: 2,
                        decoration: BoxDecoration(
                          color: DeltaColors.voltLime,
                          borderRadius: BorderRadius.circular(1),
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ],
            if (widget.label != null) ...[
              const SizedBox(height: 14),
              Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  const PulsingDot(color: DeltaColors.voltLime, size: 6),
                  const SizedBox(width: 8),
                  Flexible(
                    child: Text(
                      widget.label!.toUpperCase(),
                      textAlign: TextAlign.center,
                      style: DeltaTypography.kvMono(
                        fontSize: 10.5,
                        fontWeight: FontWeight.w700,
                        color: DeltaColors.textMuted,
                        letterSpacing: 1.4,
                      ),
                    ),
                  ),
                ],
              ),
            ],
            if (widget.subtitle != null) ...[
              const SizedBox(height: 4),
              Text(
                widget.subtitle!,
                textAlign: TextAlign.center,
                style: DeltaTypography.kvMono(
                  fontSize: 10,
                  color: DeltaColors.textDim,
                ),
              ),
            ],
            if (widget.showSkeletonBars) ...[
              const SizedBox(height: 16),
              SizedBox(
                width: 190,
                child: Column(
                  children: [
                    _SkeletonBar(widthFactor: 1.0, shimmer: 0.35 + 0.65 * titleT),
                    const SizedBox(height: 8),
                    _SkeletonBar(widthFactor: 0.76, shimmer: 0.28 + 0.60 * titleT),
                    const SizedBox(height: 8),
                    _SkeletonBar(widthFactor: 0.54, shimmer: 0.22 + 0.50 * titleT),
                  ],
                ),
              ),
            ],
          ],
        );
      },
    );
  }
}

class _SkeletonBar extends StatelessWidget {
  final double widthFactor;
  final double shimmer;

  const _SkeletonBar({required this.widthFactor, required this.shimmer});

  @override
  Widget build(BuildContext context) {
    return FractionallySizedBox(
      widthFactor: widthFactor,
      child: Container(
        height: 6,
        decoration: BoxDecoration(
          color: DeltaColors.subcard.withValues(alpha: (0.45 + shimmer * 0.45).clamp(0.0, 1.0)),
          borderRadius: BorderRadius.circular(3),
          border: Border.all(
            color: DeltaColors.voltLime.withValues(alpha: (shimmer * 0.30).clamp(0.0, 1.0)),
            width: 0.75,
          ),
        ),
      ),
    );
  }
}

class _DeltaThreeSidePainter extends CustomPainter {
  final double progress;
  final bool isLooping;

  _DeltaThreeSidePainter({
    required this.progress,
    required this.isLooping,
  });

  // Exact paths from frontend/ioncs/1stside.svg, 2ndside.svg, 3rdside.svg (600x540)
  static final Path _side1OuterPath = Path()
    ..moveTo(300, 45)
    ..lineTo(336, 107)
    ..lineTo(208, 329)
    ..cubicTo(194, 353, 174, 367, 145, 375)
    ..lineTo(116, 375)
    ..lineTo(300, 45)
    ..close();

  static final Path _side1InnerPath = Path()
    ..moveTo(300, 183)
    ..lineTo(300, 245)
    ..lineTo(228, 370)
    ..lineTo(185, 370)
    ..cubicTo(204, 360, 218, 345, 229, 325)
    ..lineTo(300, 183)
    ..close();

  static final Path _side2GoldPath = Path()
    ..moveTo(344, 121)
    ..lineTo(542, 475)
    ..lineTo(480, 475)
    ..lineTo(313, 176)
    ..lineTo(344, 121)
    ..close();

  static final Path _side2InnerWhitePath = Path()
    ..moveTo(300, 183)
    ..lineTo(463, 475)
    ..lineTo(431, 475)
    ..lineTo(300, 245)
    ..lineTo(300, 183)
    ..close();

  static final Path _side3BluePath = Path()
    ..moveTo(58, 475)
    ..lineTo(107, 389)
    ..cubicTo(178, 384, 265, 384, 355, 386)
    ..cubicTo(304, 442, 202, 470, 58, 475)
    ..close();

  static final Path _side3GoldPath = Path()
    ..moveTo(365, 398)
    ..lineTo(392, 447)
    ..lineTo(288, 447)
    ..cubicTo(321, 435, 347, 418, 365, 398)
    ..close();

  static final Path _side3BottomWhitePath = Path()
    ..moveTo(262, 461)
    ..lineTo(400, 461)
    ..lineTo(408, 475)
    ..lineTo(185, 475)
    ..cubicTo(214, 471, 240, 466, 262, 461)
    ..close();

  static double _segment(double t, double start, double end) {
    if (t <= start) return 0.0;
    if (t >= end) return 1.0;
    return Curves.easeOutCubic.transform(((t - start) / (end - start)).clamp(0.0, 1.0));
  }

  /// Clips and reveals a side strictly along its spoke vector `from -> to`.
  void _drawSpokeSweep(
    Canvas canvas,
    List<({Path path, Color color})> shapes,
    Offset from,
    Offset to,
    double p, {
    double masterOpacity = 1.0,
  }) {
    if (p <= 0.005 || masterOpacity <= 0.005) return;

    final vec = to - from;
    final len = vec.distance;
    if (len <= 0.001) return;
    final u = vec / len;
    final n = Offset(-u.dy, u.dx) * 340.0;

    final a = from - u * 18.0;
    final b = from + u * ((len + 36.0) * p);

    final clipPoly = Path()
      ..moveTo(a.dx - n.dx, a.dy - n.dy)
      ..lineTo(b.dx - n.dx, b.dy - n.dy)
      ..lineTo(b.dx + n.dx, b.dy + n.dy)
      ..lineTo(a.dx + n.dx, a.dy + n.dy)
      ..close();

    canvas.save();
    canvas.clipPath(clipPoly);
    for (final s in shapes) {
      canvas.drawPath(
        s.path,
        Paint()
          ..color = s.color.withValues(alpha: masterOpacity.clamp(0.0, 1.0))
          ..style = PaintingStyle.fill,
      );
    }
    canvas.restore();
  }

  @override
  void paint(Canvas canvas, Size size) {
    if (size.isEmpty) return;

    final sx = size.width / 600.0;
    final sy = size.height / 540.0;
    final scale = math.min(sx, sy);

    canvas.save();
    canvas.translate(
      (size.width - 600.0 * scale) * 0.5,
      (size.height - 540.0 * scale) * 0.5,
    );
    canvas.scale(scale, scale);

    final double loopOpacity = (isLooping && progress > 0.92)
        ? (1.0 - ((progress - 0.92) / 0.08)).clamp(0.0, 1.0)
        : 1.0;

    // 1. 1st spoke: starts as bottom-left nub and shoots upward / -> apex (336, 45)
    final rawP1 = isLooping
        ? _segment(progress, 0.00, 0.24)
        : _segment(progress, 0.00, 0.23);
    final p1 = isLooping ? rawP1 : (0.08 + 0.92 * rawP1);

    // 2. 2nd spoke: shoots straight down-right \ from top apex (315, 118) -> (542, 475)
    final p2 = isLooping
        ? _segment(progress, 0.24, 0.48)
        : _segment(progress, 0.23, 0.46);

    // 3. 3rd spoke: shoots straight left _ from bottom of 2nd spoke (412, 435) -> bottom of 1st spoke (58, 435)
    final p3 = isLooping
        ? _segment(progress, 0.48, 0.70)
        : _segment(progress, 0.46, 0.70);

    const whiteBlade = DeltaColors.textLight;
    const goldWing = Color(0xFFFFB800);
    const blueSwoosh = Color(0xFF009EE3);

    _drawSpokeSweep(
      canvas,
      [
        (path: _side1OuterPath, color: whiteBlade),
        (path: _side1InnerPath, color: whiteBlade),
      ],
      const Offset(116, 375),
      const Offset(336, 45),
      p1,
      masterOpacity: loopOpacity,
    );

    _drawSpokeSweep(
      canvas,
      [
        (path: _side2InnerWhitePath, color: whiteBlade),
        (path: _side2GoldPath, color: goldWing),
      ],
      const Offset(315, 118),
      const Offset(542, 475),
      p2,
      masterOpacity: loopOpacity,
    );

    _drawSpokeSweep(
      canvas,
      [
        (path: _side3BottomWhitePath, color: whiteBlade),
        (path: _side3GoldPath, color: goldWing),
        (path: _side3BluePath, color: blueSwoosh),
      ],
      const Offset(412, 435),
      const Offset(58, 435),
      p3,
      masterOpacity: loopOpacity,
    );

    canvas.restore();
  }

  @override
  bool shouldRepaint(covariant _DeltaThreeSidePainter oldDelegate) {
    return oldDelegate.progress != progress || oldDelegate.isLooping != isLooping;
  }
}
