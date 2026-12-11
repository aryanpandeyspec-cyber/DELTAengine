import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';

/// Kinetic Volt Tactical Color Tokens & Legacy Aliases for DELTA Engine
class DeltaColors {
  // Primary Kinetic Volt Palette
  static const Color canvas = Color(0xFF0A0A0B);
  static const Color card = Color(0xFF121215);
  static const Color subcard = Color(0xFF19191E);
  static const Color voltLime = Color(0xFFBEF264);
  static const Color voltDarkText = Color(0xFF090A0B);
  static const Color nominal = Color(0xFF34D399);
  static const Color critical = Color(0xFFFF453A);
  static const Color pillBg = Color(0x0DFFFFFF); // rgba(255,255,255,0.05)
  static const Color pillBorder = Color(0x1AFFFFFF); // rgba(255,255,255,0.10)

  // Primary brand anchors
  static const Color yaleBlue = Color(0xFF0E223D);
  static const Color balticBlue = Color(0xFF1E3A5F);
  static const Color skyAqua = Color(0xFF38BDF8);
  static const Color mustard = Color(0xFFF59E0B);
  static const Color deepSaffron = Color(0xFFF97316);

  // Neon & Tactical Accents
  static const Color neonCyan = Color(0xFF00F5D4);
  static const Color electricPurple = Color(0xFF8B5CF6);
  static const Color hotPink = Color(0xFFEC4899);
  static const Color mintGreen = nominal;
  static const Color coralRed = critical;

  // Kinetic Volt Dark Surfaces
  static const Color background = canvas;
  static const Color surface = card;
  static const Color surfaceLight = subcard;
  static const Color surfaceElevated = subcard;
  static const Color cardBorder = Color(0x14FFFFFF); // 1px solid rgba(255,255,255,0.08)
  static const Color borderSubtle = Color(0x14FFFFFF);
  static const Color borderBlack = Color(0xFF1B2436);
  static const Color textLight = Color(0xFFF8FAFC);
  static const Color textMuted = Color(0xFF94A3B8);
  static const Color textDim = Color(0xFF64748B);
  static const Color dangerRed = critical;
  static const Color successGreen = nominal;
}

/// Kinetic Volt Font Stack: Inter (body/headings) + JetBrains Mono tabular-nums (.kv-mono)
class DeltaTypography {
  static const List<FontFeature> _tabularNums = [FontFeature.tabularFigures()];

  // Headings & Brand Elements (Inter)
  static TextStyle displayHero({Color color = DeltaColors.textLight, double fontSize = 28}) =>
      GoogleFonts.inter(
        fontSize: fontSize,
        fontWeight: FontWeight.w800,
        color: color,
        letterSpacing: -0.6,
      );

  static TextStyle titleLarge({Color color = DeltaColors.textLight, double fontSize = 18}) =>
      GoogleFonts.inter(
        fontSize: fontSize,
        fontWeight: FontWeight.w700,
        color: color,
        letterSpacing: -0.3,
      );

  static TextStyle titleMedium({Color color = DeltaColors.textLight, double fontSize = 14.5}) =>
      GoogleFonts.inter(
        fontSize: fontSize,
        fontWeight: FontWeight.w700,
        color: color,
        letterSpacing: -0.2,
      );

  static TextStyle titleSmall({Color color = DeltaColors.textLight, double fontSize = 12.5}) =>
      GoogleFonts.inter(
        fontSize: fontSize,
        fontWeight: FontWeight.w600,
        color: color,
      );

  // Precision Telemetry & Tabular Figures (.kv-mono -> JetBrains Mono tabular-nums)
  static TextStyle kvMono({
    Color color = DeltaColors.textLight,
    double fontSize = 13,
    FontWeight fontWeight = FontWeight.w700,
    double? letterSpacing,
  }) =>
      GoogleFonts.jetBrainsMono(
        fontSize: fontSize,
        fontWeight: fontWeight,
        color: color,
        letterSpacing: letterSpacing,
        fontFeatures: _tabularNums,
      );

  static TextStyle monoHero({Color color = DeltaColors.voltLime}) =>
      kvMono(
        fontSize: 38,
        fontWeight: FontWeight.w800,
        color: color,
        letterSpacing: -1.0,
      );

  static TextStyle monoStat({Color color = DeltaColors.textLight, double fontSize = 13}) =>
      kvMono(
        fontSize: fontSize,
        fontWeight: FontWeight.w700,
        color: color,
      );

  static TextStyle monoLabel({Color color = DeltaColors.textMuted, double fontSize = 10.5}) =>
      kvMono(
        fontSize: fontSize,
        fontWeight: FontWeight.w600,
        color: color,
        letterSpacing: 0.5,
      );

  static TextStyle monoBadge({Color color = DeltaColors.voltDarkText, double fontSize = 10.5}) =>
      kvMono(
        fontSize: fontSize,
        fontWeight: FontWeight.w800,
        color: color,
        letterSpacing: 0.4,
      );

  // Clean Body & Functional Micro-Labels (Inter)
  static TextStyle body({Color color = DeltaColors.textLight, double fontSize = 13}) =>
      GoogleFonts.inter(
        fontSize: fontSize,
        fontWeight: FontWeight.w400,
        color: color,
        height: 1.35,
      );

  static TextStyle bodyBold({Color color = DeltaColors.textLight, double fontSize = 13}) =>
      GoogleFonts.inter(
        fontSize: fontSize,
        fontWeight: FontWeight.w600,
        color: color,
      );

  static TextStyle bodyMuted({Color color = DeltaColors.textMuted, double fontSize = 11.5}) =>
      GoogleFonts.inter(
        fontSize: fontSize,
        fontWeight: FontWeight.w400,
        color: color,
        height: 1.3,
      );

  static TextStyle microCaps({Color color = DeltaColors.textMuted, double fontSize = 9.5}) =>
      GoogleFonts.inter(
        fontSize: fontSize,
        fontWeight: FontWeight.w700,
        color: color,
        letterSpacing: 0.8,
      );

  static TextStyle button({Color color = DeltaColors.voltDarkText, double fontSize = 12}) =>
      GoogleFonts.inter(
        fontSize: fontSize,
        fontWeight: FontWeight.w800,
        color: color,
        letterSpacing: 0.4,
      );
}

/// Kinetic Volt Decorator Utilities (#0A0A0B canvas, #121215 cards, #19191E subcards)
class Neubrutalism {
  static const double borderWidth = 1.0;
  static const double borderRadius = 8.0;
  static const double subcardRadius = 6.0;
  static const Offset shadowOffset = Offset(0, 4);

  static BoxDecoration boxDecoration({
    Color color = DeltaColors.card,
    Color? borderColor,
    double radius = borderRadius,
    Color? shadowColor,
    Offset shadow = shadowOffset,
    Gradient? gradient,
  }) {
    final effectiveBorderColor = borderColor ?? DeltaColors.cardBorder;
    final effectiveShadowColor = shadowColor ?? const Color(0x38000000);

    return BoxDecoration(
      color: gradient == null ? color : null,
      gradient: gradient,
      borderRadius: BorderRadius.circular(radius),
      border: Border.all(
        color: effectiveBorderColor,
        width: borderWidth,
      ),
      boxShadow: [
        BoxShadow(
          color: effectiveShadowColor,
          offset: shadow,
          blurRadius: 14,
          spreadRadius: 0,
        ),
      ],
    );
  }

  static BoxDecoration subcardDecoration({
    Color color = DeltaColors.subcard,
    Color? borderColor,
    double radius = subcardRadius,
  }) {
    return BoxDecoration(
      color: color,
      borderRadius: BorderRadius.circular(radius),
      border: Border.all(
        color: borderColor ?? DeltaColors.cardBorder,
        width: borderWidth,
      ),
    );
  }

  static ThemeData get themeData {
    final baseTextTheme = GoogleFonts.interTextTheme(ThemeData.dark().textTheme);

    return ThemeData(
      useMaterial3: true,
      brightness: Brightness.dark,
      scaffoldBackgroundColor: DeltaColors.canvas,
      primaryColor: DeltaColors.voltLime,
      colorScheme: const ColorScheme.dark(
        primary: DeltaColors.voltLime,
        onPrimary: DeltaColors.voltDarkText,
        secondary: DeltaColors.nominal,
        surface: DeltaColors.card,
        error: DeltaColors.critical,
      ),
      textTheme: baseTextTheme.copyWith(
        displayLarge: GoogleFonts.inter(
          fontSize: 28,
          fontWeight: FontWeight.w800,
          color: DeltaColors.textLight,
          letterSpacing: -0.5,
        ),
        headlineMedium: GoogleFonts.inter(
          fontSize: 20,
          fontWeight: FontWeight.w700,
          color: DeltaColors.textLight,
          letterSpacing: -0.3,
        ),
        titleMedium: GoogleFonts.inter(
          fontSize: 16,
          fontWeight: FontWeight.w700,
          color: DeltaColors.textLight,
        ),
        bodyLarge: GoogleFonts.inter(
          fontSize: 14,
          fontWeight: FontWeight.w500,
          color: DeltaColors.textLight,
        ),
        bodyMedium: GoogleFonts.inter(
          fontSize: 12.5,
          fontWeight: FontWeight.w400,
          color: DeltaColors.textMuted,
        ),
        labelLarge: GoogleFonts.inter(
          fontSize: 13,
          fontWeight: FontWeight.w700,
          color: DeltaColors.voltDarkText,
        ),
      ),
    );
  }
}

/// Refined Tactical Glass Card with Micro-Haptic Spring Animation
class NeubrutalistCard extends StatefulWidget {
  final Widget child;
  final Color backgroundColor;
  final EdgeInsetsGeometry padding;
  final VoidCallback? onTap;
  final double radius;
  final Gradient? gradient;
  final Color? borderColor;

  const NeubrutalistCard({
    super.key,
    required this.child,
    this.backgroundColor = DeltaColors.surface,
    this.padding = const EdgeInsets.all(16),
    this.onTap,
    this.radius = Neubrutalism.borderRadius,
    this.gradient,
    this.borderColor,
  });

  @override
  State<NeubrutalistCard> createState() => _NeubrutalistCardState();
}

class _NeubrutalistCardState extends State<NeubrutalistCard> {
  bool _isPressed = false;

  @override
  Widget build(BuildContext context) {
    final effectiveBorder = widget.borderColor ?? DeltaColors.cardBorder;

    Widget card = AnimatedScale(
      scale: _isPressed ? 0.985 : 1.0,
      duration: const Duration(milliseconds: 120),
      curve: Curves.easeOutCubic,
      child: Container(
        padding: widget.padding,
        decoration: BoxDecoration(
          color: widget.gradient == null ? widget.backgroundColor : null,
          gradient: widget.gradient,
          borderRadius: BorderRadius.circular(widget.radius),
          border: Border.all(
            color: effectiveBorder,
            width: 1.0,
          ),
          boxShadow: [
            BoxShadow(
              color: Colors.black.withValues(alpha: 0.35),
              offset: const Offset(0, 6),
              blurRadius: 18,
              spreadRadius: 0,
            ),
          ],
        ),
        child: widget.child,
      ),
    );

    if (widget.onTap != null) {
      return GestureDetector(
        onTapDown: (_) => setState(() => _isPressed = true),
        onTapUp: (_) {
          setState(() => _isPressed = false);
          widget.onTap!();
        },
        onTapCancel: () => setState(() => _isPressed = false),
        child: card,
      );
    }
    return card;
  }
}

/// Refined Tactical Action Button (Modern Linear / Obsidian Style)
class NeubrutalistButton extends StatefulWidget {
  final String label;
  final IconData? icon;
  final VoidCallback? onPressed;
  final Color backgroundColor;
  final Color textColor;
  final bool isFullWidth;
  final bool isLoading;
  final double height;
  final double fontSize;
  final EdgeInsetsGeometry? padding;
  final Gradient? gradient;

  const NeubrutalistButton({
    super.key,
    required this.label,
    this.icon,
    this.onPressed,
    this.backgroundColor = DeltaColors.mustard,
    this.textColor = Colors.black,
    this.isFullWidth = true,
    this.isLoading = false,
    this.height = 44,
    this.fontSize = 12,
    this.padding,
    this.gradient,
  });

  @override
  State<NeubrutalistButton> createState() => _NeubrutalistButtonState();
}

class _NeubrutalistButtonState extends State<NeubrutalistButton> {
  bool _isPressed = false;

  @override
  Widget build(BuildContext context) {
    final isAmber = widget.backgroundColor == DeltaColors.mustard;

    return GestureDetector(
      onTapDown: (_) {
        if (!widget.isLoading && widget.onPressed != null) {
          setState(() => _isPressed = true);
        }
      },
      onTapUp: (_) {
        setState(() => _isPressed = false);
        if (!widget.isLoading && widget.onPressed != null) {
          widget.onPressed!();
        }
      },
      onTapCancel: () => setState(() => _isPressed = false),
      child: AnimatedScale(
        scale: _isPressed ? 0.98 : 1.0,
        duration: const Duration(milliseconds: 100),
        curve: Curves.easeOutCubic,
        child: Container(
          width: widget.isFullWidth ? double.infinity : null,
          height: widget.height,
          padding: widget.padding ?? const EdgeInsets.symmetric(horizontal: 12),
          decoration: BoxDecoration(
            gradient: widget.gradient ??
                (isAmber
                    ? const LinearGradient(
                        colors: [Color(0xFFFBBF24), Color(0xFFF59E0B)],
                        begin: Alignment.topCenter,
                        end: Alignment.bottomCenter,
                      )
                    : null),
            color: (widget.gradient != null || isAmber) ? null : widget.backgroundColor,
            borderRadius: BorderRadius.circular(10),
            border: Border.all(
              color: isAmber
                  ? const Color(0xFFFCD34D).withValues(alpha: 0.5)
                  : Colors.white.withValues(alpha: 0.15),
              width: 1.0,
            ),
            boxShadow: [
              BoxShadow(
                color: widget.backgroundColor.withValues(alpha: 0.25),
                blurRadius: 10,
                offset: const Offset(0, 3),
              ),
            ],
          ),
          child: Row(
            mainAxisSize: widget.isFullWidth ? MainAxisSize.max : MainAxisSize.min,
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              if (widget.isLoading) ...[
                SizedBox(
                  width: 14,
                  height: 14,
                  child: CircularProgressIndicator(
                    strokeWidth: 2.0,
                    valueColor: AlwaysStoppedAnimation<Color>(widget.textColor),
                  ),
                ),
                const SizedBox(width: 6),
              ] else if (widget.icon != null) ...[
                Icon(widget.icon, color: widget.textColor, size: 15),
                const SizedBox(width: 6),
              ],
              Flexible(
                child: Text(
                  widget.label,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  softWrap: false,
                  style: DeltaTypography.button(
                    fontSize: widget.fontSize,
                    color: widget.textColor,
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// Compact Modern Pill Badge
class NeubrutalistBadge extends StatelessWidget {
  final String label;
  final Color backgroundColor;
  final Color textColor;
  final IconData? icon;

  const NeubrutalistBadge({
    super.key,
    required this.label,
    this.backgroundColor = DeltaColors.skyAqua,
    this.textColor = Colors.black,
    this.icon,
  });

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 7.5, vertical: 3.5),
      decoration: BoxDecoration(
        color: backgroundColor,
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: Colors.white.withValues(alpha: 0.18), width: 1.0),
        boxShadow: [
          BoxShadow(
            color: backgroundColor.withValues(alpha: 0.25),
            blurRadius: 8,
            offset: const Offset(0, 2),
          ),
        ],
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (icon != null) ...[
            Icon(icon, size: 11, color: textColor),
            const SizedBox(width: 4),
          ],
          Text(
            label,
            style: DeltaTypography.monoBadge(
              fontSize: 10.0,
              color: textColor,
            ),
          ),
        ],
      ),
    );
  }
}

/// Animated High-Precision Signal Beacon / Live Signal Dot
class PulsingDot extends StatefulWidget {
  final Color color;
  final double size;

  const PulsingDot({
    super.key,
    this.color = DeltaColors.successGreen,
    this.size = 8.0,
  });

  @override
  State<PulsingDot> createState() => _PulsingDotState();
}

class _PulsingDotState extends State<PulsingDot> with SingleTickerProviderStateMixin {
  late AnimationController _controller;
  late Animation<double> _scaleAnimation;
  late Animation<double> _opacityAnimation;

  @override
  void initState() {
    super.initState();
    _controller = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 1400),
    )..repeat(reverse: true);

    _scaleAnimation = Tween<double>(begin: 0.85, end: 1.5).animate(
      CurvedAnimation(parent: _controller, curve: Curves.easeInOut),
    );

    _opacityAnimation = Tween<double>(begin: 0.3, end: 0.9).animate(
      CurvedAnimation(parent: _controller, curve: Curves.easeInOut),
    );
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final fixedExtent = widget.size * 1.8;
    return SizedBox(
      width: fixedExtent,
      height: fixedExtent,
      child: AnimatedBuilder(
        animation: _controller,
        builder: (context, child) {
          return Stack(
            alignment: Alignment.center,
            clipBehavior: Clip.none,
            children: [
              Transform.scale(
                scale: _scaleAnimation.value,
                child: Container(
                  width: widget.size * 1.4,
                  height: widget.size * 1.4,
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    color: widget.color.withValues(alpha: 0.25 * _opacityAnimation.value),
                  ),
                ),
              ),
              child!,
            ],
          );
        },
        child: Container(
          width: widget.size,
          height: widget.size,
          decoration: BoxDecoration(
            shape: BoxShape.circle,
            color: widget.color,
            boxShadow: [
              BoxShadow(
                color: widget.color.withValues(alpha: 0.6),
                blurRadius: 6,
                spreadRadius: 1,
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// Kinetic Volt Segmented Progress Gauge (.kv-segmented-track / .kv-segmented-fill)
class KvSegmentedGauge extends StatelessWidget {
  final double value; // 0.0 to 1.0
  final int segments;
  final double height;
  final double gap;
  final Color? fillColor;
  final Color trackColor;

  const KvSegmentedGauge({
    super.key,
    required this.value,
    this.segments = 16,
    this.height = 8.0,
    this.gap = 3.0,
    this.fillColor,
    this.trackColor = DeltaColors.subcard,
  });

  @override
  Widget build(BuildContext context) {
    final clamped = value.clamp(0.0, 1.0);
    final activeCount = (clamped * segments).round().clamp(0, segments);
    final resolvedFill = fillColor ??
        (clamped >= 0.8
            ? DeltaColors.critical
            : clamped >= 0.6
                ? DeltaColors.voltLime
                : DeltaColors.nominal);

    return Row(
      children: List.generate(segments, (index) {
        final isActive = index < activeCount;
        return Expanded(
          child: Container(
            height: height,
            margin: EdgeInsets.only(right: index == segments - 1 ? 0 : gap),
            decoration: BoxDecoration(
              color: isActive ? resolvedFill : trackColor,
              borderRadius: BorderRadius.circular(2.0),
              border: Border.all(
                color: isActive
                    ? resolvedFill.withValues(alpha: 0.9)
                    : DeltaColors.cardBorder,
                width: 0.5,
              ),
            ),
          ),
        );
      }),
    );
  }
}

/// Dynamic Tactical Progress Bar with Glow and Auto-Severity Color Grading
class TacticalProgressBar extends StatelessWidget {
  final double value; // 0.0 to 1.0 (or percentage ratio)
  final double height;
  final Color? colorOverride;
  final bool showSegments;

  const TacticalProgressBar({
    super.key,
    required this.value,
    this.height = 6.0,
    this.colorOverride,
    this.showSegments = false,
  });

  @override
  Widget build(BuildContext context) {
    final clamped = value.clamp(0.0, 1.0);
    final effectiveColor = colorOverride ??
        (clamped >= 0.8
            ? DeltaColors.dangerRed
            : clamped >= 0.6
                ? DeltaColors.mustard
                : DeltaColors.mintGreen);

    return Container(
      height: height,
      width: double.infinity,
      decoration: BoxDecoration(
        color: DeltaColors.surfaceElevated,
        borderRadius: BorderRadius.circular(height / 2),
      ),
      child: Stack(
        children: [
          LayoutBuilder(
            builder: (context, constraints) {
              return AnimatedContainer(
                duration: const Duration(milliseconds: 350),
                curve: Curves.easeOutCubic,
                width: constraints.maxWidth * clamped,
                height: height,
                decoration: BoxDecoration(
                  gradient: LinearGradient(
                    colors: [
                      effectiveColor.withValues(alpha: 0.75),
                      effectiveColor,
                    ],
                  ),
                  borderRadius: BorderRadius.circular(height / 2),
                  boxShadow: [
                    BoxShadow(
                      color: effectiveColor.withValues(alpha: 0.5),
                      blurRadius: 6,
                      spreadRadius: 0,
                    ),
                  ],
                ),
              );
            },
          ),
          if (showSegments)
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceEvenly,
              children: List.generate(
                4,
                (_) => Container(
                  width: 1.5,
                  height: height,
                  color: Colors.black.withValues(alpha: 0.35),
                ),
              ),
            ),
        ],
      ),
    );
  }
}

/// Live Audio Waveform Equalizer Visualizer (Expanded 16-Band Array)
class AudioWaveformVisualizer extends StatefulWidget {
  final bool isBroadcasting;
  final Color barColor;

  const AudioWaveformVisualizer({
    super.key,
    required this.isBroadcasting,
    this.barColor = DeltaColors.skyAqua,
  });

  @override
  State<AudioWaveformVisualizer> createState() => _AudioWaveformVisualizerState();
}

class _AudioWaveformVisualizerState extends State<AudioWaveformVisualizer> with SingleTickerProviderStateMixin {
  late AnimationController _anim;

  @override
  void initState() {
    super.initState();
    _anim = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 550),
    )..repeat(reverse: true);
  }

  @override
  void dispose() {
    _anim.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final multipliers = [
      0.3, 0.7, 0.45, 0.9, 0.6, 1.0, 0.8, 0.5,
      0.85, 0.4, 0.95, 0.65, 0.75, 0.5, 0.85, 0.35
    ];

    return SizedBox(
      height: 42,
      child: AnimatedBuilder(
        animation: _anim,
        builder: (context, _) {
          return Row(
            mainAxisAlignment: MainAxisAlignment.center,
            crossAxisAlignment: CrossAxisAlignment.center,
            children: List.generate(multipliers.length, (index) {
              final wave = (index % 2 == 0) ? _anim.value : (1.0 - _anim.value);
              final activeHeight = widget.isBroadcasting
                  ? 8.0 + (32.0 * multipliers[index] * (0.35 + 0.65 * wave))
                  : 6.0;

              return Container(
                margin: const EdgeInsets.symmetric(horizontal: 2.0),
                width: 3.5,
                height: activeHeight,
                decoration: BoxDecoration(
                  color: widget.isBroadcasting ? widget.barColor : DeltaColors.textMuted.withValues(alpha: 0.25),
                  borderRadius: BorderRadius.circular(3),
                  boxShadow: widget.isBroadcasting
                      ? [
                          BoxShadow(
                            color: widget.barColor.withValues(alpha: 0.45),
                            blurRadius: 5,
                          ),
                        ]
                      : null,
                ),
              );
            }),
          );
        },
      ),
    );
  }
}
