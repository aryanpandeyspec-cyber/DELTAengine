import 'dart:async';
import 'dart:convert';
import 'dart:math' as math;
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:mobile_scanner/mobile_scanner.dart';
import '../models/models.dart';
import '../services/api_service.dart';
import '../services/websocket_service.dart';
import '../theme/neubrutalism.dart';
import '../widgets/delta_skeleton_loader.dart';
import 'login_screen.dart';

class CockpitScreen extends StatefulWidget {
  final OperatorSession session;

  const CockpitScreen({super.key, required this.session});

  @override
  State<CockpitScreen> createState() => _CockpitScreenState();
}

class _CockpitScreenState extends State<CockpitScreen> with TickerProviderStateMixin {
  String _zoneFilter = 'ALL';
  bool _torchEnabled = false;
  late AnimationController _pttAnim;
  final _api = ApiService();
  final _ws = WebSocketService();

  int _currentTabIndex = 0;
  bool _isLoading = false;
  bool _isWsConnected = false;
  String _taskFilter = 'ALL';
  String _taskSearchQuery = '';
  final _taskSearchController = TextEditingController();
  String? _selectedBlueprintRoomId;

  List<RoomTelemetry> _rooms = [
    RoomTelemetry(id: 'room1', name: 'Turing Grand Hall', currentDensity: 84.0, capacity: 500, currentOccupancy: 420, status: 'CRITICAL', predictedRisk: 0.88, doorCountIn: 480, doorCountOut: 60, temperature: 24.2, co2: 780),
    RoomTelemetry(id: 'room2', name: 'Lovelace Auditorium', currentDensity: 65.0, capacity: 250, currentOccupancy: 162, status: 'ELEVATED', predictedRisk: 0.65, doorCountIn: 190, doorCountOut: 28, temperature: 22.8, co2: 640),
    RoomTelemetry(id: 'room3', name: 'Von Neumann Hub', currentDensity: 42.0, capacity: 180, currentOccupancy: 75, status: 'OPTIMAL', predictedRisk: 0.30, doorCountIn: 92, doorCountOut: 17, temperature: 21.5, co2: 520),
    RoomTelemetry(id: 'room4', name: 'Shannon Workshop Suite', currentDensity: 52.0, capacity: 120, currentOccupancy: 62, status: 'OPTIMAL', predictedRisk: 0.40, doorCountIn: 70, doorCountOut: 8, temperature: 22.0, co2: 590),
    RoomTelemetry(id: 'room5', name: 'Hopper Tech Pavilion', currentDensity: 35.0, capacity: 1200, currentOccupancy: 420, status: 'OPTIMAL', predictedRisk: 0.25, doorCountIn: 490, doorCountOut: 70, temperature: 20.8, co2: 480),
  ];
  List<TaskItem> _tasks = [
    TaskItem(
      id: 'task-init-1',
      title: 'Turing Hall Optical Turnstile Influx Monitor',
      description: 'Active crowd surge monitoring at entry gates',
      location: 'Turing Grand Hall - Sector A',
      severity: 'HIGH',
      status: 'IN_PROGRESS',
      assignedTo: 'Aryan Pandey',
      createdAt: DateTime.now(),
    ),
    TaskItem(
      id: 'task-init-2',
      title: 'Perimeter Laser Tripwire Calibration Check',
      description: 'Verify optical beam tripwire alignment',
      location: 'Main Concourse North',
      severity: 'MEDIUM',
      status: 'PENDING',
      assignedTo: null,
      createdAt: DateTime.now(),
    ),
    TaskItem(
      id: 'task-init-3',
      title: 'Life-Safety Evacuation Egress Path Clear',
      description: 'Ensure double-door emergency exits are unblocked',
      location: 'Lovelace Auditorium Egress',
      severity: 'CRITICAL',
      status: 'RESOLVED',
      assignedTo: 'S. Sharma (Lead Ops)',
      createdAt: DateTime.now(),
    ),
  ];
  final List<VoiceTransmission> _voiceTransmissions = [];
  AttendeeBadgeResult? _lastScannedBadge;
  int _totalGateCheckins = 842;
  final _scannerCodeController = TextEditingController(text: 'VIP-9941');

  // Walkie talkie state
  String _activeChannel = '1';
  bool _isBroadcasting = false;

  // Live Event Phase Countdown Ticker (from Suryansh)
  int _tickerSeconds = 868; // 14 mins 28s
  int _currentStageIdx = 0;
  Timer? _tickerTimer;
  Timer? _telemetryTimer;

  final List<Map<String, dynamic>> _eventScheduleStages = [
    {'title': 'KEYNOTE: "Autonomous AI Swarms"', 'stage': 'STAGE 2 / TURING', 'timer': 868},
    {'title': 'WORKSHOP: "Edge Spatial Perception"', 'stage': 'STAGE 3 / LOVELACE', 'timer': 1200},
    {'title': 'CROWD TRANSITION & LUNCH RELAY', 'stage': 'MAIN CONCOURSE', 'timer': 1800},
    {'title': 'PANEL: "Future of Event Safety OS"', 'stage': 'STAGE 1 / HOPPER', 'timer': 2400},
  ];

  // Scanner animation & live camera QR scanning
  late AnimationController _scannerAnim;
  late Animation<double> _scanLinePosition;
  MobileScannerController? _qrCameraController;
  bool _cameraActive = true;
  String? _lastScannedRawQr;
  DateTime? _lastQrScanAt;
  String? _decodedQrRawPayload;
  bool _isVerifyingQr = false;

  bool get _isWidgetTestEnv =>
      WidgetsBinding.instance.runtimeType.toString().contains('Test');

  StreamSubscription? _wsStateSub;
  StreamSubscription? _taskSub;
  StreamSubscription? _taskBatchSub;
  int _sessionValidateTick = 0;
  StreamSubscription? _roomSub;
  StreamSubscription? _voiceSub;
  StreamSubscription? _sosSub;
  StreamSubscription? _scheduleSub;
  StreamSubscription? _quickActionSub;
  StreamSubscription? _sessionRevokedSub;
  StreamSubscription? _badgeSub;

  // Admin Governance & Session Discrepancy State
  List<ActiveOperatorSession> _adminSessions = [];
  List<SecurityDiscrepancy> _adminDiscrepancies = [];
  bool _isLoadingAdminSessions = false;
  Timer? _adminSessionsTimer;

  // Instant One-Tap Tactical Dispatch Counter & Stacked Feed
  final Map<String, int> _dispatchTapCounts = {};
  int _totalDispatchTaps = 0;
  final List<({int seq, String title, String actionCode, IconData icon, Color color, int buttonCount, String timeLabel, bool synced})> _dispatchLog = [];
  final Map<String, DateTime> _recentLocalDispatches = {};
  final List<Timer> _dispatchTimers = [];

  @override
  void initState() {
    super.initState();
    _scannerAnim = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 1800),
    )..repeat(reverse: true);

    _scanLinePosition = Tween<double>(begin: 0.1, end: 0.9).animate(
      CurvedAnimation(parent: _scannerAnim, curve: Curves.easeInOut),
    );

    _startEventPhaseTicker();
    _startTelemetryRefresher();
    _loadInitialData();
    _setupWebSocketListeners();
    _pttAnim = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 1000),
    )..repeat();

    if (widget.session.isAdmin) {
      _fetchAdminGovernanceData();
      _adminSessionsTimer = Timer.periodic(const Duration(seconds: 5), (_) {
        if (mounted && widget.session.isAdmin) {
          _fetchAdminGovernanceData(silent: true);
        }
      });
    }
  }

  void _startEventPhaseTicker() {
    _tickerTimer = Timer.periodic(const Duration(seconds: 1), (timer) {
      if (mounted) {
        setState(() {
          if (_tickerSeconds > 0) {
            _tickerSeconds--;
          } else {
            _currentStageIdx = (_currentStageIdx + 1) % _eventScheduleStages.length;
            _tickerSeconds = _eventScheduleStages[_currentStageIdx]['timer'] as int;
          }
        });
      }
    });
  }

  void _startTelemetryRefresher() {
    _telemetryTimer = Timer.periodic(const Duration(seconds: 4), (timer) async {
      if (!mounted) return;
      try {
        _sessionValidateTick++;
        // Validate active session every 8 ticks (~32s) to prevent hot-path network blocking
        if (_sessionValidateTick % 8 == 0) {
          final isSessionValid = await _api.validateSession();
          if (!isSessionValid && mounted) {
            _handleForcedLogout(reason: 'Session revoked or expired by Administrator.');
            return;
          }
        }

        // Concurrent parallel fetching
        final results = await Future.wait([
          _api.fetchRooms(),
          _api.fetchTasks(),
        ]);
        final rooms = results[0];
        final tasks = results[1];
        if (mounted && rooms.isNotEmpty) {
          setState(() {
            _rooms = List<RoomTelemetry>.from(rooms);
            _tasks = List<TaskItem>.from(tasks);
          });
        }
      } catch (_) {
        if (mounted && _rooms.isNotEmpty) {
          setState(() {
            final now = DateTime.now().millisecondsSinceEpoch;
            for (int i = 0; i < _rooms.length; i++) {
              final r = _rooms[i];
              final delta = (now % (i + 3) == 0) ? (now % 2 == 0 ? 1 : -1) : 0;
              final newOcc = (r.currentOccupancy + delta).clamp(1, r.capacity);
              final newDensity = r.capacity > 0 ? (newOcc / r.capacity * 100.0) : r.currentDensity;
              _rooms[i] = RoomTelemetry(
                id: r.id,
                name: r.name,
                currentDensity: double.parse(newDensity.toStringAsFixed(1)),
                capacity: r.capacity,
                currentOccupancy: newOcc,
                status: newDensity >= 80 ? 'CRITICAL' : (newDensity >= 60 ? 'ELEVATED' : 'OPTIMAL'),
                predictedRisk: r.predictedRisk,
                trend: delta > 0 ? 'RISING' : (delta < 0 ? 'FALLING' : r.trend),
                doorCountIn: delta > 0 ? r.doorCountIn + 1 : r.doorCountIn,
                doorCountOut: delta < 0 ? r.doorCountOut + 1 : r.doorCountOut,
                temperature: r.temperature,
                co2: r.co2,
              );
            }
          });
        }
      }
    });
  }

  @override
  void dispose() {
    _tickerTimer?.cancel();
    _telemetryTimer?.cancel();
    _adminSessionsTimer?.cancel();
    for (final t in _dispatchTimers) {
      t.cancel();
    }
    _dispatchTimers.clear();
    _scannerAnim.dispose();
    _qrCameraController?.dispose().ignore();
    _qrCameraController = null;
    _pttAnim.dispose();
    _scannerCodeController.dispose();
    _wsStateSub?.cancel();
    _taskSub?.cancel();
    _taskBatchSub?.cancel();
    _roomSub?.cancel();
    _voiceSub?.cancel();
    _sosSub?.cancel();
    _scheduleSub?.cancel();
    _quickActionSub?.cancel();
    _sessionRevokedSub?.cancel();
    _badgeSub?.cancel();
    _taskSearchController.dispose();
    super.dispose();
  }

  Future<void> _loadInitialData() async {
    // 1. Immediately hydrate cached rooms & tasks for zero perceived latency
    final cachedRooms = _api.getCachedRooms();
    final cachedTasks = _api.getCachedTasks();
    if (cachedRooms.isNotEmpty && mounted) {
      setState(() => _rooms = List<RoomTelemetry>.from(cachedRooms));
    }
    if (cachedTasks.isNotEmpty && mounted) {
      setState(() => _tasks = List<TaskItem>.from(cachedTasks));
    }

    // 2. Fetch fresh telemetry concurrently in the background
    try {
      final results = await Future.wait([
        _api.fetchRooms().timeout(const Duration(milliseconds: 2500)),
        _api.fetchTasks().timeout(const Duration(milliseconds: 2500)),
      ]);

      if (mounted) {
        setState(() {
          _rooms = List<RoomTelemetry>.from(results[0] as List<RoomTelemetry>);
          _tasks = List<TaskItem>.from(results[1] as List<TaskItem>);
          _isLoading = false;
        });
      }
    } catch (_) {
      if (mounted) {
        setState(() => _isLoading = false);
      }
    }
  }

  void _setupWebSocketListeners() {
    _isWsConnected = _ws.isConnected;

    _wsStateSub = _ws.isConnectedStream.listen((connected) {
      if (mounted) setState(() => _isWsConnected = connected);
    });

    _taskSub = _ws.onTaskEvent.listen((task) {
      if (mounted) {
        setState(() {
          final copy = List<TaskItem>.from(_tasks);
          final index = copy.indexWhere((t) => t.id == task.id);
          if (index != -1) {
            copy[index] = task;
          } else {
            copy.insert(0, task);
          }
          _tasks = copy;
        });
      }
    });

    _taskBatchSub = _ws.onTaskBatchEvent.listen((batch) {
      if (mounted && batch.isNotEmpty) {
        setState(() {
          _tasks = List<TaskItem>.from(batch);
        });
      }
    });

    _roomSub = _ws.onRoomEvent.listen((rooms) {
      if (mounted) {
        setState(() => _rooms = List<RoomTelemetry>.from(rooms));
      }
    });

    _voiceSub = _ws.onVoiceEvent.listen((voice) {
      if (mounted) {
        setState(() {
          _voiceTransmissions.insert(0, voice);
          if (_voiceTransmissions.length > 50) {
            _voiceTransmissions.removeLast();
          }
        });
        ScaffoldMessenger.of(context).hideCurrentSnackBar();
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            backgroundColor: DeltaColors.surfaceLight,
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(8),
              side: const BorderSide(color: DeltaColors.cardBorder, width: 1.0),
            ),
            content: Row(
              children: [
                const Icon(Icons.radio, color: DeltaColors.neonCyan, size: 20),
                const SizedBox(width: 10),
                Expanded(
                  child: Text(
                    '📻 [CH ${voice.channel}] ${voice.speaker}: "${voice.message}"',
                    style: GoogleFonts.spaceGrotesk(color: Colors.white, fontWeight: FontWeight.bold),
                  ),
                ),
              ],
            ),
            duration: const Duration(seconds: 4),
          ),
        );
      }
    });

    _sosSub = _ws.onSosEvent.listen((sos) {
      if (mounted) {
        _showEmergencyAlertBanner(sos);
      }
    });

    _scheduleSub = _ws.onScheduleEvent.listen((data) {
      if (mounted) {
        final reason = data['conflictReason'] ?? data['reason'] ?? 'Schedule optimized by Self-Healing Swarm';
        ScaffoldMessenger.of(context).hideCurrentSnackBar();
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            backgroundColor: DeltaColors.surfaceLight,
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(8),
              side: const BorderSide(color: DeltaColors.mustard, width: 1.0),
            ),
            content: Row(
              children: [
                const Icon(Icons.auto_fix_high, color: DeltaColors.mustard, size: 20),
                const SizedBox(width: 10),
                Expanded(
                  child: Text(
                    '⚡ [SELF-HEALING OPTIMIZER] $reason',
                    style: GoogleFonts.spaceGrotesk(color: Colors.white, fontWeight: FontWeight.bold),
                  ),
                ),
              ],
            ),
            duration: const Duration(seconds: 4),
          ),
        );
      }
    });

    _quickActionSub = _ws.onQuickActionEvent.listen((action) {
      if (mounted) {
        final actionKey = action['action']?.toString() ?? '';
        final sender = action['sender']?.toString() ?? 'Field Operations';
        final recentAt = _recentLocalDispatches[actionKey];
        final isOwnRecentEcho = sender == widget.session.name &&
            recentAt != null &&
            DateTime.now().difference(recentAt).inSeconds < 4;
        if (isOwnRecentEcho) return;

        final label = action['label'] ?? action['action'] ?? 'Tactical Action';
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            backgroundColor: DeltaColors.surfaceLight,
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(8),
              side: const BorderSide(color: DeltaColors.neonCyan, width: 1.0),
            ),
            content: Row(
              children: [
                const Icon(Icons.flash_on, color: DeltaColors.neonCyan, size: 20),
                const SizedBox(width: 10),
                Expanded(
                  child: Text(
                    '⚡ [DISPATCH SYNC] $label by $sender',
                    style: GoogleFonts.spaceGrotesk(color: Colors.white, fontWeight: FontWeight.bold),
                  ),
                ),
              ],
            ),
            duration: const Duration(seconds: 3),
          ),
        );
      }
    });

    _badgeSub = _ws.onBadgeEvent.listen((badgeData) {
      if (mounted) {
        final total = badgeData['totalCheckedIn'];
        if (total is int) {
          setState(() => _totalGateCheckins = total);
        }
      }
    });

    _sessionRevokedSub = _ws.onSessionRevoked.listen((data) {
      if (mounted) {
        final sessId = data['sessionId']?.toString();
        final email = data['email']?.toString();
        final isMe = (widget.session.sessionId.isNotEmpty && sessId != null && sessId.isNotEmpty)
            ? (widget.session.sessionId == sessId)
            : (email != null && email.toLowerCase() == widget.session.email.toLowerCase());
        if (isMe) {
          _handleForcedLogout(reason: data['reason']?.toString() ?? 'Session revoked by Administrator.');
        } else if (widget.session.isAdmin) {
          // If this terminal is Admin and another terminal was revoked, refresh live session roster
          _fetchAdminGovernanceData(silent: true);
        }
      }
    });
  }

  Future<void> _fetchAdminGovernanceData({bool silent = false}) async {
    if (!silent && mounted) setState(() => _isLoadingAdminSessions = true);
    try {
      final res = await _api.fetchAdminSessions();
      if (mounted) {
        setState(() {
          _adminSessions = res['sessions'] as List<ActiveOperatorSession>? ?? [];
          _adminDiscrepancies = res['discrepancies'] as List<SecurityDiscrepancy>? ?? [];
          _isLoadingAdminSessions = false;
        });
      }
    } catch (_) {
      if (mounted && !silent) {
        setState(() => _isLoadingAdminSessions = false);
      }
    }
  }

  Future<void> _handleForcedLogout({String reason = 'Session terminated by Administrator.'}) async {
    _telemetryTimer?.cancel();
    _tickerTimer?.cancel();
    _adminSessionsTimer?.cancel();
    await _api.clearStoredSession();
    _ws.disconnect();

    if (!mounted) return;
    showDialog(
      context: context,
      barrierDismissible: false,
      builder: (ctx) => AlertDialog(
        backgroundColor: const Color(0xFF0F1523),
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(16),
          side: const BorderSide(color: DeltaColors.dangerRed, width: 2.0),
        ),
        title: Row(
          children: [
            const Icon(Icons.gavel, color: DeltaColors.dangerRed, size: 24),
            const SizedBox(width: 10),
            Text(
              'ACCESS REVOKED',
              style: GoogleFonts.outfit(
                color: Colors.white,
                fontWeight: FontWeight.w900,
                fontSize: 16,
              ),
            ),
          ],
        ),
        content: Text(
          'Your terminal authorization has been revoked by the Super Administrator.\n\nReason: $reason',
          style: GoogleFonts.spaceGrotesk(color: const Color(0xFFCBD5E1), fontSize: 13),
        ),
        actions: [
          ElevatedButton(
            style: ElevatedButton.styleFrom(
              backgroundColor: DeltaColors.dangerRed,
              foregroundColor: Colors.white,
              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
            ),
            onPressed: () {
              Navigator.of(ctx).pop();
              if (mounted) {
                Navigator.of(context).pushReplacement(
                  MaterialPageRoute(builder: (_) => const LoginScreen()),
                );
              }
            },
            child: Text('RETURN TO LOGIN', style: GoogleFonts.spaceGrotesk(fontWeight: FontWeight.bold)),
          ),
        ],
      ),
    );
  }

  Future<void> _handleLogout() async {
    final confirm = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        backgroundColor: const Color(0xFF0F1523),
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(16),
          side: const BorderSide(color: Color(0xFF222F47), width: 1.0),
        ),
        title: Text(
          'DISCONNECT TERMINAL',
          style: GoogleFonts.outfit(color: Colors.white, fontWeight: FontWeight.w800, fontSize: 16),
        ),
        content: Text(
          'Are you sure you want to sign out? This will end your active event session on this device.',
          style: GoogleFonts.spaceGrotesk(color: DeltaColors.textMuted, fontSize: 12),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: Text('CANCEL', style: GoogleFonts.spaceGrotesk(color: DeltaColors.textMuted)),
          ),
          ElevatedButton(
            style: ElevatedButton.styleFrom(
              backgroundColor: DeltaColors.dangerRed,
              foregroundColor: Colors.white,
              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
            ),
            onPressed: () => Navigator.pop(ctx, true),
            child: Text('LOGOUT', style: GoogleFonts.spaceGrotesk(fontWeight: FontWeight.bold)),
          ),
        ],
      ),
    );

    if (confirm == true && mounted) {
      _telemetryTimer?.cancel();
      _tickerTimer?.cancel();
      _adminSessionsTimer?.cancel();
      await _api.clearStoredSession();
      _ws.disconnect();
      if (!mounted) return;
      Navigator.of(context).pushReplacement(
        MaterialPageRoute(builder: (_) => const LoginScreen()),
      );
    }
  }

  void _showSessionDetailsDialog() {
    showDialog(
      context: context,
      builder: (ctx) => AlertDialog(
        backgroundColor: const Color(0xFF0F1523),
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(16),
          side: const BorderSide(color: Color(0xFF23324C), width: 1.0),
        ),
        title: Row(
          children: [
            Container(
              padding: const EdgeInsets.all(6),
              decoration: BoxDecoration(
                color: const Color(0xFF162238),
                borderRadius: BorderRadius.circular(8),
              ),
              child: const Icon(Icons.verified_user_outlined, color: DeltaColors.skyAqua, size: 20),
            ),
            const SizedBox(width: 10),
            Text(
              'SESSION SECURITY',
              style: GoogleFonts.outfit(fontWeight: FontWeight.w800, color: Colors.white, fontSize: 16),
            ),
          ],
        ),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            _buildSessionMetaRow('Terminal Operator', widget.session.name),
            _buildSessionMetaRow('Role Hierarchy', (widget.session.role.trim().isNotEmpty ? widget.session.role.trim() : 'OPERATOR').toUpperCase()),
            _buildSessionMetaRow('Operator Email', widget.session.email),
            _buildSessionMetaRow('Session ID', widget.session.sessionId),
            _buildSessionMetaRow('Event Window', widget.session.remainingDurationFormatted),
            _buildSessionMetaRow('Remember Me Status', widget.session.rememberMe ? 'Persisted (4h Token)' : 'Single Session'),
            _buildSessionMetaRow('Engine Endpoint', _api.baseUrl),
          ],
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx),
            child: Text('CLOSE', style: GoogleFonts.spaceGrotesk(color: DeltaColors.textMuted)),
          ),
          ElevatedButton(
            style: ElevatedButton.styleFrom(
              backgroundColor: DeltaColors.dangerRed,
              foregroundColor: Colors.white,
              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
            ),
            onPressed: () {
              Navigator.pop(ctx);
              _handleLogout();
            },
            child: Text('LOGOUT', style: GoogleFonts.spaceGrotesk(fontWeight: FontWeight.bold)),
          ),
        ],
      ),
    );
  }

  Widget _buildSessionMetaRow(String label, String val) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 4),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SizedBox(
            width: 110,
            child: Text(
              label,
              style: GoogleFonts.spaceGrotesk(fontSize: 11, color: DeltaColors.textDim, fontWeight: FontWeight.w600),
            ),
          ),
          Expanded(
            child: Text(
              val,
              style: GoogleFonts.spaceGrotesk(fontSize: 11, color: Colors.white, fontWeight: FontWeight.bold),
              overflow: TextOverflow.ellipsis,
            ),
          ),
        ],
      ),
    );
  }

  Future<void> _handleForceRevokeSession(ActiveOperatorSession targetSession) async {
    HapticFeedback.heavyImpact();
    final isSelf = targetSession.sessionId == widget.session.sessionId ||
        targetSession.email.toLowerCase() == widget.session.email.toLowerCase();

    final confirm = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        backgroundColor: const Color(0xFF0F1523),
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(16),
          side: const BorderSide(color: DeltaColors.dangerRed, width: 2.0),
        ),
        title: Row(
          children: [
            const Icon(Icons.gavel, color: DeltaColors.dangerRed, size: 22),
            const SizedBox(width: 8),
            Text(
              isSelf ? 'REVOKE OWN SESSION' : 'FORCE LOGOUT OPERATOR',
              style: GoogleFonts.outfit(
                color: DeltaColors.dangerRed,
                fontWeight: FontWeight.w900,
                fontSize: 15,
              ),
            ),
          ],
        ),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              isSelf
                  ? 'End and revoke your own active terminal session on this device?'
                  : 'Revoke active terminal session for ${targetSession.name}?',
              style: GoogleFonts.spaceGrotesk(fontSize: 13, fontWeight: FontWeight.bold, color: Colors.white),
            ),
            const SizedBox(height: 8),
            Container(
              padding: const EdgeInsets.all(10),
              decoration: BoxDecoration(
                color: const Color(0xFF1A121E),
                borderRadius: BorderRadius.circular(8),
                border: Border.all(color: DeltaColors.dangerRed.withValues(alpha: 0.3)),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text('Terminal: ${targetSession.deviceModel} (${targetSession.ip})', style: GoogleFonts.spaceGrotesk(fontSize: 11, color: DeltaColors.textMuted)),
                  Text('Role: ${targetSession.role} • Title: ${targetSession.title}', style: GoogleFonts.spaceGrotesk(fontSize: 11, color: DeltaColors.textMuted)),
                  Text('Session ID: ${targetSession.sessionId}', style: GoogleFonts.spaceGrotesk(fontSize: 10, color: DeltaColors.textDim)),
                ],
              ),
            ),
            const SizedBox(height: 10),
            Text(
              'This action will immediately terminate their authorization token, force disconnect their terminal, and log them out back to the authentication screen.',
              style: GoogleFonts.spaceGrotesk(fontSize: 11, color: DeltaColors.textMuted),
            ),
          ],
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: Text('CANCEL', style: GoogleFonts.spaceGrotesk(color: DeltaColors.textMuted)),
          ),
          ElevatedButton(
            style: ElevatedButton.styleFrom(
              backgroundColor: DeltaColors.dangerRed,
              foregroundColor: Colors.white,
              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
            ),
            onPressed: () => Navigator.pop(ctx, true),
            child: Text(isSelf ? 'REVOKE & LOGOUT' : 'CONFIRM REVOCATION', style: GoogleFonts.spaceGrotesk(fontWeight: FontWeight.w800, fontSize: 11)),
          ),
        ],
      ),
    );

    if (confirm == true && mounted) {
      final success = await _api.revokeSession(
        sessionId: targetSession.sessionId,
        reason: 'Revoked by Administrator command (${widget.session.name})',
      );
      if (mounted) {
        ScaffoldMessenger.of(context).hideCurrentSnackBar();
        if (success) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
              backgroundColor: const Color(0xFF1A1E2C),
              content: Text(
                '✓ Revoked session for ${targetSession.name}. Terminal forcibly logged out.',
                style: GoogleFonts.spaceGrotesk(color: DeltaColors.neonCyan, fontWeight: FontWeight.bold),
              ),
            ),
          );
          if (isSelf || targetSession.sessionId == widget.session.sessionId) {
            _handleForcedLogout(reason: 'You revoked your own session.');
            return;
          }
          _fetchAdminGovernanceData(silent: true);
        } else {
          ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(content: Text('Failed to revoke session. Verify server connectivity.')),
          );
        }
      }
    }
  }

  bool _isSosDialogActive = false;

  void _showEmergencyAlertBanner(Map<String, dynamic> sos) {
    if (_isSosDialogActive || !mounted) return;
    _isSosDialogActive = true;
    showDialog(
      context: context,
      barrierDismissible: false,
      builder: (ctx) => AlertDialog(
        backgroundColor: DeltaColors.surface,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(14),
          side: const BorderSide(color: DeltaColors.dangerRed, width: 3.5),
        ),
        title: Row(
          children: [
            const PulsingDot(color: DeltaColors.dangerRed, size: 14),
            const SizedBox(width: 10),
            Text(
              'FIELD MARSHAL SOS!',
              style: GoogleFonts.outfit(
                color: DeltaColors.dangerRed,
                fontWeight: FontWeight.w900,
                fontSize: 18,
              ),
            ),
          ],
        ),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              'Marshal: ${sos['volunteerName'] ?? 'Safety Lead'}',
              style: GoogleFonts.spaceGrotesk(fontWeight: FontWeight.bold, color: Colors.white, fontSize: 13),
            ),
            const SizedBox(height: 4),
            Text(
              'Location: ${sos['hallName'] ?? sos['hallId'] ?? 'Auditorium'}',
              style: GoogleFonts.spaceGrotesk(color: DeltaColors.mustard, fontWeight: FontWeight.bold),
            ),
            const SizedBox(height: 8),
            Container(
              padding: const EdgeInsets.all(10),
              decoration: BoxDecoration(
                color: DeltaColors.dangerRed.withValues(alpha: 0.15),
                borderRadius: BorderRadius.circular(8),
                border: Border.all(color: DeltaColors.dangerRed, width: 1.5),
              ),
              child: Text(
                'Note: "${sos['note'] ?? 'Critical crowd surge detected!'}"',
                style: GoogleFonts.spaceGrotesk(color: Colors.white, fontSize: 12),
              ),
            ),
          ],
        ),
        actions: [
          ElevatedButton(
            style: ElevatedButton.styleFrom(
              backgroundColor: DeltaColors.dangerRed,
              foregroundColor: Colors.white,
              shape: RoundedRectangleBorder(
                borderRadius: BorderRadius.circular(8),
                side: const BorderSide(color: DeltaColors.cardBorder, width: 1.0),
              ),
            ),
            onPressed: () => Navigator.pop(ctx),
            child: Text('ACKNOWLEDGE & DISPATCH', style: GoogleFonts.spaceGrotesk(fontWeight: FontWeight.bold)),
          ),
        ],
      ),
    ).then((_) {
      _isSosDialogActive = false;
    });
  }

  // Active Terminal Roster & Tactical Contacts Sheet
  void _showTeamRosterDialog() {
    final teamMembers = [
      {'name': 'Suryansh Sharma', 'role': 'Lead Coordinator', 'phone': '+91 83030 09159', 'avatar': 'OPS', 'ch': 'CH 1'},
      {'name': 'Aryan Pandey', 'role': 'Core Systems Commander', 'phone': '+91 91542 76178', 'avatar': 'SYS', 'ch': 'CH 1'},
      {'name': 'Shahid Khan', 'role': 'Audio & Comms Lead', 'phone': '+91 63035 70916', 'avatar': 'COM', 'ch': 'CH 4'},
      {'name': 'Perimeter Unit Alpha', 'role': 'Field Gate Team', 'phone': 'Gate Desk Alpha', 'avatar': 'SEC', 'ch': 'CH 2'},
    ];

    showModalBottomSheet(
      context: context,
      backgroundColor: DeltaColors.surface,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(16)),
        side: BorderSide(color: DeltaColors.cardBorder, width: 1.0),
      ),
      builder: (ctx) => Padding(
        padding: const EdgeInsets.all(18),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Row(
                  children: [
                    const Icon(Icons.people_alt, color: DeltaColors.mustard, size: 20),
                    const SizedBox(width: 8),
                    Text(
                      'COORDINATOR TEAM ROSTER',
                      style: GoogleFonts.outfit(fontSize: 16, fontWeight: FontWeight.w900, color: Colors.white),
                    ),
                  ],
                ),
                NeubrutalistBadge(label: '4 ON-GROUND', backgroundColor: DeltaColors.neonCyan, textColor: Colors.black),
              ],
            ),
            const SizedBox(height: 12),
            ...teamMembers.map((m) => Container(
              margin: const EdgeInsets.only(bottom: 8),
              padding: const EdgeInsets.all(10),
              decoration: Neubrutalism.boxDecoration(color: DeltaColors.surfaceLight, radius: 8),
              child: Row(
                children: [
                  Container(
                    width: 36,
                    height: 36,
                    alignment: Alignment.center,
                    decoration: BoxDecoration(
                      color: const Color(0xFF131D31),
                      borderRadius: BorderRadius.circular(8),
                      border: Border.all(color: DeltaColors.skyAqua.withValues(alpha: 0.4), width: 1.0),
                    ),
                    child: Text(
                      m['avatar']!,
                      style: GoogleFonts.spaceGrotesk(
                        fontSize: 10,
                        fontWeight: FontWeight.w900,
                        color: DeltaColors.skyAqua,
                        letterSpacing: 0.5,
                      ),
                    ),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(m['name']!, style: GoogleFonts.outfit(fontWeight: FontWeight.w800, color: Colors.white, fontSize: 13)),
                        Text('${m['role']} • ${m['phone']}', style: GoogleFonts.spaceGrotesk(color: DeltaColors.textMuted, fontSize: 11)),
                      ],
                    ),
                  ),
                  InkWell(
                    onTap: () {
                      Navigator.pop(ctx);
                      _api.broadcastVoice(
                        sender: widget.session.name,
                        channel: m['ch']!.replaceAll('CH ', ''),
                        text: 'Paging ${m['name']} over ${m['ch']}',
                      );
                      ScaffoldMessenger.of(context).hideCurrentSnackBar();
                      ScaffoldMessenger.of(context).showSnackBar(
                        SnackBar(content: Text('Paging ${m['name']} on ${m['ch']}!')),
                      );
                    },
                    child: Container(
                      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                      decoration: BoxDecoration(
                        color: DeltaColors.mustard,
                        borderRadius: BorderRadius.circular(6),
                        border: Border.all(color: DeltaColors.cardBorder, width: 1.0),
                      ),
                      child: Text(
                        'PAGE ${m['ch']}',
                        style: GoogleFonts.spaceGrotesk(fontSize: 10, fontWeight: FontWeight.w900, color: Colors.black),
                      ),
                    ),
                  ),
                ],
              ),
            )),
          ],
        ),
      ),
    );
  }


  Future<void> _showHostConfigDialog() async {
    final hostController = TextEditingController(text: _api.baseUrl);

    try {
      await showDialog(
        context: context,
        builder: (ctx) => AlertDialog(
          backgroundColor: DeltaColors.surface,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(16),
            side: const BorderSide(color: DeltaColors.cardBorder, width: 1.0),
          ),
          title: Row(
            children: [
              Container(
                padding: const EdgeInsets.all(7),
                decoration: BoxDecoration(
                  color: DeltaColors.surfaceLight,
                  borderRadius: BorderRadius.circular(8),
                  border: Border.all(color: DeltaColors.cardBorder, width: 1.0),
                ),
                child: const Icon(Icons.dns_outlined, color: DeltaColors.skyAqua, size: 20),
              ),
              const SizedBox(width: 10),
              Text(
                'NETWORK BACKEND',
                style: GoogleFonts.outfit(
                  fontWeight: FontWeight.w800,
                  color: Colors.white,
                  fontSize: 16,
                ),
              ),
            ],
          ),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  'DELTA Engine Host Address:',
                style: GoogleFonts.spaceGrotesk(fontSize: 12, color: DeltaColors.textMuted),
              ),
              const SizedBox(height: 8),
              TextField(
                controller: hostController,
                style: GoogleFonts.spaceGrotesk(color: Colors.white, fontSize: 13),
                decoration: InputDecoration(
                  filled: true,
                  fillColor: DeltaColors.background,
                  contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
                  border: OutlineInputBorder(
                    borderRadius: BorderRadius.circular(10),
                    borderSide: const BorderSide(color: DeltaColors.cardBorder, width: 1.0),
                  ),
                  focusedBorder: OutlineInputBorder(
                    borderRadius: BorderRadius.circular(10),
                    borderSide: const BorderSide(color: DeltaColors.skyAqua, width: 1.5),
                  ),
                ),
              ),
              const SizedBox(height: 14),
              Text(
                'Quick Rebind Presets:',
                style: GoogleFonts.spaceGrotesk(fontSize: 11, fontWeight: FontWeight.bold, color: DeltaColors.textMuted),
              ),
              const SizedBox(height: 8),
              Wrap(
                spacing: 6,
                runSpacing: 6,
                children: [
                  _buildHostPresetChip('Wi-Fi Host (192.168.1.5:3000)', 'http://192.168.1.5:3000', hostController),
                  _buildHostPresetChip('Localhost / Reverse ADB', 'http://127.0.0.1:3000', hostController),
                  _buildHostPresetChip('Wi-Fi (192.168.1.6)', 'http://192.168.1.6:3000', hostController),
                  _buildHostPresetChip('Wi-Fi LAN (3000)', 'http://192.168.1.4:3000', hostController),
                  _buildHostPresetChip('Hotspot (3000)', 'http://192.168.137.1:3000', hostController),
                  _buildHostPresetChip('Android Emulator', 'http://10.0.2.2:3000', hostController),
                  _buildHostPresetChip('Production Cloud', 'https://deltaengine.vercel.app', hostController),
                ],
              ),
            ],
          ),
        ),
        actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx),
              child: Text(
                'CANCEL',
                style: GoogleFonts.spaceGrotesk(color: DeltaColors.textMuted, fontWeight: FontWeight.bold),
              ),
            ),
            ElevatedButton(
              style: ElevatedButton.styleFrom(
                backgroundColor: DeltaColors.skyAqua,
                foregroundColor: Colors.black,
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(10),
                ),
                padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
              ),
              onPressed: () async {
                final nav = Navigator.of(ctx);
                await _api.setBaseUrl(hostController.text);
                WebSocketService().connect();
                if (mounted) setState(() {});
                nav.pop();
              },
              child: Text(
                'SAVE & REBIND',
                style: GoogleFonts.spaceGrotesk(fontWeight: FontWeight.w800, fontSize: 12),
              ),
            ),
          ],
        ),
      );
    } finally {
      hostController.dispose();
    }
  }

  Widget _buildHostPresetChip(String label, String url, TextEditingController controller) {
    return ActionChip(
      backgroundColor: DeltaColors.surfaceLight,
      label: Text(label, style: const TextStyle(fontSize: 11, color: DeltaColors.skyAqua, fontWeight: FontWeight.bold)),
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(8),
        side: const BorderSide(color: DeltaColors.cardBorder, width: 1.0),
      ),
      onPressed: () {
        controller.text = url;
      },
    );
  }

  void _showNetworkDiagnosticsModal() {
    HapticFeedback.mediumImpact();
    showModalBottomSheet(
      context: context,
      backgroundColor: DeltaColors.canvas,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(16)),
        side: BorderSide(color: DeltaColors.cardBorder, width: 1.0),
      ),
      builder: (ctx) => Padding(
        padding: const EdgeInsets.all(18),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            _buildEdgeHardwareTelemetryCard(
              statusLabel: _isWsConnected ? '● EDGE SYNC • <1ms' : '● LOCAL MESH • <1ms',
              metrics: [
                (
                  label: 'LATENCY',
                  value: '0.19ms',
                  load: 0.92,
                  accent: DeltaColors.voltLime,
                ),
                (
                  label: 'OUTBOX',
                  value: '${_api.offlineQueueCount} QUEUED',
                  load: _api.offlineQueueCount == 0 ? 1.0 : 0.45,
                  accent: _api.offlineQueueCount == 0 ? DeltaColors.nominal : DeltaColors.voltLime,
                ),
                (
                  label: 'STREAM',
                  value: _isWsConnected ? 'REALTIME' : 'MESH',
                  load: _isWsConnected ? 0.95 : 0.60,
                  accent: _isWsConnected ? DeltaColors.nominal : DeltaColors.voltLime,
                ),
                (
                  label: 'SEAL',
                  value: 'HMAC-256',
                  load: 1.0,
                  accent: DeltaColors.voltLime,
                ),
              ],
            ),
            const SizedBox(height: 16),
            Row(
              children: [
                Expanded(
                  child: OutlinedButton.icon(
                    style: OutlinedButton.styleFrom(
                      side: const BorderSide(color: DeltaColors.cardBorder, width: 1.0),
                      padding: const EdgeInsets.symmetric(vertical: 12),
                      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
                    ),
                    onPressed: () {
                      Navigator.pop(ctx);
                      _showHostConfigDialog();
                    },
                    icon: const Icon(Icons.settings, size: 16, color: DeltaColors.skyAqua),
                    label: Text(
                      'HOST CONFIG',
                      style: GoogleFonts.spaceGrotesk(fontSize: 11, fontWeight: FontWeight.w800, color: DeltaColors.skyAqua),
                    ),
                  ),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: ElevatedButton.icon(
                    style: ElevatedButton.styleFrom(
                      backgroundColor: DeltaColors.skyAqua,
                      foregroundColor: Colors.black,
                      padding: const EdgeInsets.symmetric(vertical: 12),
                      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(10)),
                    ),
                    onPressed: () async {
                      Navigator.pop(ctx);
                      await _loadInitialData();
                      if (mounted) {
                        ScaffoldMessenger.of(context).hideCurrentSnackBar();
                        ScaffoldMessenger.of(context).showSnackBar(
                          const SnackBar(content: Text('✓ Resynced live telemetry graph from Edge')),
                        );
                      }
                    },
                    icon: const Icon(Icons.refresh, size: 16, color: Colors.black),
                    label: Text(
                      'FORCE RE-SYNC',
                      style: GoogleFonts.spaceGrotesk(fontSize: 11, fontWeight: FontWeight.w900, color: Colors.black),
                    ),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 10),
          ],
        ),
      ),
    );
  }

  Widget _buildEdgeHardwareTelemetryCard({
    required String statusLabel,
    required List<({String label, String value, double load, Color accent})> metrics,
  }) {
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: DeltaColors.card,
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: DeltaColors.cardBorder, width: 1.0),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              const Flexible(
                child: Text(
                  'EDGE ENGINE TELEMETRY',
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    fontFamily: 'JetBrainsMono',
                    fontSize: 11,
                    fontWeight: FontWeight.w700,
                    color: Color(0xFFA1A1AA),
                    letterSpacing: 0.9,
                  ),
                ),
              ),
              const SizedBox(width: 8),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                decoration: BoxDecoration(
                  color: DeltaColors.voltLime.withValues(alpha: 0.10),
                  borderRadius: BorderRadius.circular(999),
                  border: Border.all(
                    color: DeltaColors.voltLime.withValues(alpha: 0.35),
                    width: 1.0,
                  ),
                ),
                child: Text(
                  statusLabel,
                  style: DeltaTypography.kvMono(
                    fontSize: 9.5,
                    fontWeight: FontWeight.w700,
                    color: DeltaColors.voltLime,
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 12),
          for (int row = 0; row < metrics.length; row += 2) ...[
            if (row > 0) const SizedBox(height: 8),
            IntrinsicHeight(
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Expanded(child: _buildEdgeHardwareSubTile(metrics[row])),
                  const SizedBox(width: 8),
                  if (row + 1 < metrics.length)
                    Expanded(child: _buildEdgeHardwareSubTile(metrics[row + 1]))
                  else
                    const Expanded(child: SizedBox.shrink()),
                ],
              ),
            ),
          ],
        ],
      ),
    );
  }

  Widget _buildEdgeHardwareSubTile(({String label, String value, double load, Color accent}) m) {
    final filledSegments = (m.load.clamp(0.0, 1.0) * 6).round();
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 9),
      decoration: BoxDecoration(
        color: DeltaColors.subcard,
        borderRadius: BorderRadius.circular(6),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisAlignment: MainAxisAlignment.spaceBetween,
        children: [
          Text(
            m.label,
            maxLines: 1,
            style: DeltaTypography.kvMono(
              fontSize: 9.5,
              fontWeight: FontWeight.w600,
              color: const Color(0xFFA1A1AA),
              letterSpacing: 0.6,
            ),
          ),
          const SizedBox(height: 4),
          FittedBox(
            fit: BoxFit.scaleDown,
            alignment: Alignment.centerLeft,
            child: Text(
              m.value,
              maxLines: 1,
              style: DeltaTypography.kvMono(
                fontSize: 18,
                fontWeight: FontWeight.w700,
                color: DeltaColors.textLight,
              ),
            ),
          ),
          const SizedBox(height: 6),
          Row(
            children: [
              for (int i = 0; i < 6; i++) ...[
                if (i > 0) const SizedBox(width: 2.5),
                Expanded(
                  child: Container(
                    height: 3,
                    decoration: BoxDecoration(
                      color: i < filledSegments ? m.accent : Colors.white.withValues(alpha: 0.08),
                      borderRadius: BorderRadius.circular(1.5),
                    ),
                  ),
                ),
              ],
            ],
          ),
        ],
      ),
    );
  }

  Widget _buildZoneFilterChip(String key, String label, {Color color = DeltaColors.skyAqua}) {
    final isSelected = _zoneFilter == key;
    return GestureDetector(
      onTap: () {
        HapticFeedback.selectionClick();
        setState(() => _zoneFilter = key);
      },
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
        decoration: BoxDecoration(
          color: isSelected ? color.withValues(alpha: 0.18) : const Color(0xFF101726),
          borderRadius: BorderRadius.circular(8),
          border: Border.all(
            color: isSelected ? color : const Color(0xFF222F47),
            width: 1.0,
          ),
        ),
        child: Text(
          label,
          style: GoogleFonts.spaceGrotesk(
            fontSize: 10.5,
            fontWeight: FontWeight.w800,
            color: isSelected ? color : DeltaColors.textMuted,
          ),
        ),
      ),
    );
  }

  // --- ACTIONS ---

  Future<void> _handleClaimTask(TaskItem task) async {
    try {
      await _api.claimTask(taskId: task.id, claimedBy: widget.session.name);
      if (mounted) {
        setState(() {
          final idx = _tasks.indexWhere((t) => t.id == task.id);
          if (idx != -1) {
            _tasks[idx] = task.copyWith(status: 'CLAIMED', assignedTo: widget.session.name);
          }
        });
        ScaffoldMessenger.of(context).hideCurrentSnackBar();
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            backgroundColor: DeltaColors.surfaceLight,
            content: Text('Claimed task: ${task.title}', style: const TextStyle(color: DeltaColors.skyAqua, fontWeight: FontWeight.bold)),
          ),
        );
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).hideCurrentSnackBar();
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Failed to claim: $e')),
        );
      }
    }
  }

  Future<void> _handleResolveTask(TaskItem task) async {
    try {
      await _api.resolveTask(taskId: task.id, resolvedBy: widget.session.name);
      if (mounted) {
        setState(() {
          final idx = _tasks.indexWhere((t) => t.id == task.id);
          if (idx != -1) {
            _tasks[idx] = task.copyWith(status: 'RESOLVED');
          }
        });
        ScaffoldMessenger.of(context).hideCurrentSnackBar();
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            backgroundColor: DeltaColors.surfaceLight,
            content: Text('Resolved task: ${task.title}', style: const TextStyle(color: DeltaColors.successGreen, fontWeight: FontWeight.bold)),
          ),
        );
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).hideCurrentSnackBar();
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Failed to resolve: $e')),
        );
      }
    }
  }

  Future<void> _showCreateTaskDialog() async {
    final titleCtrl = TextEditingController();
    final defaultLocation = _rooms.isNotEmpty ? _rooms.first.name : 'Room 1 (Turing Grand Hall)';
    final locationCtrl = TextEditingController(text: defaultLocation);
    String priority = 'urgent';

    final presetTasks = [
      'Stage wireless lapel battery swap',
      'Restock 20 water bottles for speaker lounge',
      'Crowd bottleneck surge near main entrance',
      'First aid emergency marshal required',
      'HVAC thermal cooling boost requested',
    ];

    try {
      await showDialog(
        context: context,
        builder: (ctx) => StatefulBuilder(
          builder: (ctx, setDialogState) => AlertDialog(
            backgroundColor: DeltaColors.surface,
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(14),
              side: const BorderSide(color: DeltaColors.cardBorder, width: 1.0),
            ),
            title: Row(
              children: [
                const Icon(Icons.add_task, color: DeltaColors.mustard, size: 22),
                const SizedBox(width: 8),
                Text(
                  'DISPATCH FIELD TASK',
                  style: GoogleFonts.outfit(fontWeight: FontWeight.w900, color: DeltaColors.mustard, fontSize: 17),
                ),
              ],
            ),
            content: SingleChildScrollView(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text('Directive / Title:', style: GoogleFonts.spaceGrotesk(fontSize: 11, fontWeight: FontWeight.bold, color: DeltaColors.textMuted)),
                  const SizedBox(height: 4),
                  TextField(
                    controller: titleCtrl,
                    style: const TextStyle(color: Colors.white, fontSize: 13),
                    decoration: InputDecoration(
                      hintText: 'e.g. Stage wireless lapel battery swap',
                      filled: true,
                      fillColor: DeltaColors.surfaceLight,
                      border: OutlineInputBorder(borderRadius: BorderRadius.circular(8)),
                    ),
                  ),
                  const SizedBox(height: 10),
                  Text('Quick Directives:', style: GoogleFonts.spaceGrotesk(fontSize: 10, color: DeltaColors.mustard, fontWeight: FontWeight.bold)),
                  const SizedBox(height: 4),
                  Wrap(
                    spacing: 6,
                    runSpacing: 6,
                    children: presetTasks.map((preset) => InkWell(
                      onTap: () => setDialogState(() => titleCtrl.text = preset),
                      child: Container(
                        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                        decoration: BoxDecoration(
                          color: DeltaColors.surfaceLight,
                          borderRadius: BorderRadius.circular(6),
                          border: Border.all(color: DeltaColors.cardBorder, width: 1.0),
                        ),
                        child: Text(preset, style: const TextStyle(fontSize: 10, color: DeltaColors.skyAqua)),
                      ),
                    )).toList(),
                  ),
                  const SizedBox(height: 14),
                  Text('Target Zone / Room:', style: GoogleFonts.spaceGrotesk(fontSize: 11, fontWeight: FontWeight.bold, color: DeltaColors.textMuted)),
                  const SizedBox(height: 4),
                  TextField(
                    controller: locationCtrl,
                    style: const TextStyle(color: Colors.white, fontSize: 13),
                    decoration: InputDecoration(
                      filled: true,
                      fillColor: DeltaColors.surfaceLight,
                      border: OutlineInputBorder(borderRadius: BorderRadius.circular(8)),
                    ),
                  ),
                  const SizedBox(height: 14),
                  Text('Priority Level:', style: GoogleFonts.spaceGrotesk(fontSize: 11, fontWeight: FontWeight.bold, color: DeltaColors.textMuted)),
                  const SizedBox(height: 6),
                  Row(
                    children: [
                      ChoiceChip(
                        label: const Text('URGENT'),
                        selected: priority == 'urgent',
                        selectedColor: DeltaColors.dangerRed,
                        labelStyle: TextStyle(
                          color: priority == 'urgent' ? Colors.white : DeltaColors.textMuted,
                          fontWeight: FontWeight.bold,
                          fontSize: 11,
                        ),
                        onSelected: (_) => setDialogState(() => priority = 'urgent'),
                      ),
                      const SizedBox(width: 8),
                      ChoiceChip(
                        label: const Text('NORMAL'),
                        selected: priority == 'normal',
                        selectedColor: DeltaColors.skyAqua,
                        labelStyle: TextStyle(
                          color: priority == 'normal' ? Colors.black : DeltaColors.textMuted,
                          fontWeight: FontWeight.bold,
                          fontSize: 11,
                        ),
                        onSelected: (_) => setDialogState(() => priority = 'normal'),
                      ),
                    ],
                  ),
                ],
              ),
            ),
            actions: [
              TextButton(
                onPressed: () => Navigator.pop(ctx),
                child: const Text('CANCEL', style: TextStyle(color: DeltaColors.textMuted)),
              ),
              ElevatedButton(
                style: ElevatedButton.styleFrom(
                  backgroundColor: DeltaColors.mustard,
                  foregroundColor: Colors.black,
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(8),
                    side: const BorderSide(color: DeltaColors.cardBorder, width: 1.0),
                  ),
                ),
                onPressed: () async {
                  final enteredTitle = titleCtrl.text.trim();
                  if (enteredTitle.isEmpty) {
                    ScaffoldMessenger.of(context).hideCurrentSnackBar();
                    ScaffoldMessenger.of(context).showSnackBar(
                      const SnackBar(content: Text('Please enter a directive or title for the field task.')),
                    );
                    return;
                  }
                  final enteredLocation = locationCtrl.text.trim().isNotEmpty
                      ? locationCtrl.text.trim()
                      : defaultLocation;
                  try {
                    final newTask = await _api.createTask(
                      title: enteredTitle,
                      location: enteredLocation,
                      priority: priority,
                      creator: widget.session.name,
                    );
                    if (mounted) {
                      setState(() {
                        final idx = _tasks.indexWhere((t) => t.id == newTask.id);
                        if (idx >= 0) {
                          _tasks[idx] = newTask;
                        } else {
                          _tasks.insert(0, newTask);
                        }
                      });
                    }
                    if (ctx.mounted) Navigator.pop(ctx);
                  } catch (e) {
                    final fallback = TaskItem(
                      id: 'task_${DateTime.now().millisecondsSinceEpoch}',
                      title: enteredTitle,
                      location: enteredLocation,
                      severity: priority.toUpperCase(),
                      status: 'PENDING',
                      description: '',
                      createdAt: DateTime.now(),
                    );
                    if (mounted) {
                      setState(() {
                        final idx = _tasks.indexWhere((t) => t.id == fallback.id);
                        if (idx >= 0) {
                          _tasks[idx] = fallback;
                        } else {
                          _tasks.insert(0, fallback);
                        }
                      });
                    }
                    if (ctx.mounted) Navigator.pop(ctx);
                  }
                },
                child: Text('DISPATCH NOW', style: GoogleFonts.spaceGrotesk(fontWeight: FontWeight.w800)),
              ),
            ],
          ),
        ),
      );
    } finally {
      titleCtrl.dispose();
      locationCtrl.dispose();
    }
  }

  Future<void> _showSosConfirmationDialog() async {
    String selectedHall = _rooms.isNotEmpty ? _rooms.first.id : 'room1';
    final noteCtrl = TextEditingController(text: 'Crowd bottleneck surge near main entrance!');

    try {
      await showDialog(
        context: context,
        builder: (ctx) => AlertDialog(
          backgroundColor: DeltaColors.surface,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(14),
            side: const BorderSide(color: DeltaColors.dangerRed, width: 3.5),
          ),
          title: Row(
            children: [
              const PulsingDot(color: DeltaColors.dangerRed, size: 12),
              const SizedBox(width: 8),
              Expanded(
                child: FittedBox(
                  fit: BoxFit.scaleDown,
                  alignment: Alignment.centerLeft,
                  child: Text(
                    'TRIGGER EMERGENCY SOS',
                    maxLines: 1,
                    style: GoogleFonts.outfit(fontWeight: FontWeight.w900, color: DeltaColors.dangerRed, fontSize: 16),
                  ),
                ),
              ),
            ],
          ),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text('Broadcasts immediate high-priority override to all command dashboards, mesh radios, and safety marshals.',
                  style: GoogleFonts.spaceGrotesk(fontSize: 12, color: DeltaColors.textMuted)),
              const SizedBox(height: 14),
              Text('Incident Location:', style: GoogleFonts.spaceGrotesk(fontSize: 11, fontWeight: FontWeight.bold, color: Colors.white)),
              const SizedBox(height: 4),
              DropdownButtonFormField<String>(
                initialValue: selectedHall,
                isExpanded: true,
                dropdownColor: DeltaColors.surfaceLight,
                items: _rooms.isNotEmpty
                    ? _rooms.map((r) => DropdownMenuItem(value: r.id, child: Text(r.name, style: const TextStyle(color: Colors.white)))).toList()
                    : const [
                        DropdownMenuItem(value: 'room1', child: Text('Turing Grand Hall', style: TextStyle(color: Colors.white))),
                        DropdownMenuItem(value: 'room2', child: Text('Lovelace Auditorium', style: TextStyle(color: Colors.white))),
                        DropdownMenuItem(value: 'room3', child: Text('Von Neumann Hub', style: TextStyle(color: Colors.white))),
                        DropdownMenuItem(value: 'room4', child: Text('Shannon Workshop', style: TextStyle(color: Colors.white))),
                        DropdownMenuItem(value: 'room5', child: Text('Hopper Pavilion', style: TextStyle(color: Colors.white))),
                      ],
                onChanged: (val) {
                  if (val != null) selectedHall = val;
                },
                decoration: InputDecoration(
                  filled: true,
                  fillColor: DeltaColors.surfaceLight,
                  border: OutlineInputBorder(borderRadius: BorderRadius.circular(8)),
                ),
              ),
              const SizedBox(height: 12),
              Text('Urgent Field Note:', style: GoogleFonts.spaceGrotesk(fontSize: 11, fontWeight: FontWeight.bold, color: Colors.white)),
              const SizedBox(height: 4),
              TextField(
                controller: noteCtrl,
                style: const TextStyle(color: Colors.white, fontSize: 13),
                decoration: InputDecoration(
                  filled: true,
                  fillColor: DeltaColors.surfaceLight,
                  border: OutlineInputBorder(borderRadius: BorderRadius.circular(8)),
                ),
              ),
            ],
          ),
        ),
        actions: [
            TextButton(
              onPressed: () => Navigator.pop(ctx),
              child: const Text('CANCEL', style: TextStyle(color: DeltaColors.textMuted)),
            ),
            ElevatedButton(
              style: ElevatedButton.styleFrom(
                backgroundColor: DeltaColors.dangerRed,
                foregroundColor: Colors.white,
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(8),
                  side: const BorderSide(color: DeltaColors.cardBorder, width: 1.0),
                ),
              ),
              onPressed: () async {
                Navigator.pop(ctx);
                final ok = await _api.triggerEmergencySos(
                  volunteerName: widget.session.name,
                  hallId: selectedHall,
                  note: noteCtrl.text.trim(),
                );
                if (mounted) {
                  ScaffoldMessenger.of(context).hideCurrentSnackBar();
                  if (ok) {
                    ScaffoldMessenger.of(context).showSnackBar(
                      const SnackBar(
                        backgroundColor: DeltaColors.dangerRed,
                        content: Text('🚨 Emergency SOS Broadcast Sent to Central Command Deck!'),
                      ),
                    );
                  } else {
                    ScaffoldMessenger.of(context).showSnackBar(
                      const SnackBar(
                        backgroundColor: Color(0xFF1E293B),
                        content: Text('⚠️ SOS Queued Locally: Offline Mesh will relay when connection restores.'),
                      ),
                    );
                  }
                }
              },
              child: Text('SEND SOS ALERT', style: GoogleFonts.spaceGrotesk(fontWeight: FontWeight.w900)),
            ),
          ],
        ),
      );
    } finally {
      noteCtrl.dispose();
    }
  }

  // --- RENDER APP BAR & TABS ---

  @override
  Widget build(BuildContext context) {
    final roleColor = _getRoleColor(widget.session.role);

    return Scaffold(
      backgroundColor: DeltaColors.canvas,
      appBar: AppBar(
        backgroundColor: DeltaColors.canvas,
        elevation: 0,
        titleSpacing: 10,
        toolbarHeight: 62,
        shape: const Border(
          bottom: BorderSide(color: DeltaColors.cardBorder, width: 1.0),
        ),
        title: Row(
          crossAxisAlignment: CrossAxisAlignment.center,
          children: [
            Container(
              width: 32,
              height: 32,
              padding: const EdgeInsets.all(5),
              decoration: BoxDecoration(
                color: DeltaColors.card,
                borderRadius: BorderRadius.circular(6),
                border: Border.all(color: DeltaColors.pillBorder, width: 1.0),
              ),
              alignment: Alignment.center,
              child: Image.asset(
                'assets/images/delta_emblem.png',
                fit: BoxFit.contain,
              ),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisSize: MainAxisSize.min,
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  Text(
                    'DELTA ENGINE',
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: GoogleFonts.inter(
                      fontSize: 14,
                      fontWeight: FontWeight.w700,
                      color: DeltaColors.textLight,
                      letterSpacing: -0.3,
                      height: 1.0,
                    ),
                  ),
                  const SizedBox(height: 2),
                  ConstrainedBox(
                    constraints: const BoxConstraints(maxWidth: 150),
                    child: Text.rich(
                      TextSpan(
                        style: DeltaTypography.kvMono(
                          fontSize: 11,
                          fontWeight: FontWeight.w500,
                          color: const Color(0xFFA1A1AA),
                        ),
                        children: [
                          TextSpan(
                            text: (widget.session.role.trim().isNotEmpty ? widget.session.role.trim() : 'OPERATOR').toUpperCase(),
                            style: TextStyle(color: roleColor, fontWeight: FontWeight.w700),
                          ),
                          TextSpan(text: ' · ${widget.session.name}'),
                        ],
                      ),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
        actions: [
          // Unified Operational Status Pill (Muted dark pill: bg-white/[0.05] border-white/10)
          Tooltip(
            message: 'Operational Session & Telemetry Status',
            child: InkWell(
              borderRadius: BorderRadius.circular(999),
              onTap: _showNetworkDiagnosticsModal,
              child: Container(
                margin: const EdgeInsets.symmetric(vertical: 16, horizontal: 3),
                padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 3.5),
                decoration: BoxDecoration(
                  color: DeltaColors.pillBg,
                  borderRadius: BorderRadius.circular(999),
                  border: Border.all(color: DeltaColors.pillBorder, width: 1.0),
                ),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    PulsingDot(
                      color: _isWsConnected ? DeltaColors.nominal : DeltaColors.textMuted,
                      size: 6,
                    ),
                    const SizedBox(width: 5),
                    Text(
                      _isWsConnected ? widget.session.remainingDurationFormatted : 'OFFLINE',
                      style: DeltaTypography.kvMono(
                        fontSize: 9.5,
                        fontWeight: FontWeight.w700,
                        color: _isWsConnected ? DeltaColors.textLight : DeltaColors.textMuted,
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),

          // High-Priority Emergency SOS Button (#FF453A)
          Center(
            child: Padding(
              padding: const EdgeInsets.only(left: 4, right: 2),
              child: _KineticPressScale(
                onTap: _showSosConfirmationDialog,
                child: Container(
                  height: 32,
                  padding: const EdgeInsets.symmetric(horizontal: 12),
                  decoration: BoxDecoration(
                    color: DeltaColors.critical.withValues(alpha: 0.15),
                    borderRadius: BorderRadius.circular(6),
                    border: Border.all(
                      color: DeltaColors.critical.withValues(alpha: 0.50),
                      width: 1.0,
                    ),
                  ),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    crossAxisAlignment: CrossAxisAlignment.center,
                    children: [
                      const IgnorePointer(
                        child: PulsingDot(color: DeltaColors.critical, size: 6),
                      ),
                      const SizedBox(width: 6),
                      Text(
                        'SOS',
                        style: DeltaTypography.kvMono(
                          fontSize: 12,
                          fontWeight: FontWeight.w700,
                          color: DeltaColors.critical,
                          letterSpacing: 0.8,
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ),

          // Operations Overflow Menu
          PopupMenuButton<String>(
            icon: const Icon(Icons.more_vert, color: DeltaColors.textMuted, size: 19),
            padding: EdgeInsets.zero,
            constraints: const BoxConstraints(minWidth: 32, minHeight: 32),
            color: DeltaColors.card,
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(8),
              side: const BorderSide(color: DeltaColors.cardBorder, width: 1.0),
            ),
            onSelected: (val) {
              if (val == 'session') _showSessionDetailsDialog();
              if (val == 'roster') _showTeamRosterDialog();
              if (val == 'diag') _showNetworkDiagnosticsModal();
              if (val == 'host') _showHostConfigDialog();
              if (val == 'logout') _handleLogout();
            },
            itemBuilder: (ctx) => [
              PopupMenuItem(
                value: 'session',
                child: Row(
                  children: [
                    const Icon(Icons.access_time, size: 15, color: DeltaColors.voltLime),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Text(
                        'Session (${widget.session.remainingDurationFormatted})',
                        style: DeltaTypography.kvMono(fontSize: 12, color: DeltaColors.textLight),
                      ),
                    ),
                  ],
                ),
              ),
              PopupMenuItem(
                value: 'roster',
                child: Row(
                  children: [
                    const Icon(Icons.groups_outlined, size: 15, color: DeltaColors.voltLime),
                    const SizedBox(width: 10),
                    Text('Team Contacts', style: GoogleFonts.inter(fontSize: 12, color: DeltaColors.textLight)),
                  ],
                ),
              ),
              PopupMenuItem(
                value: 'diag',
                child: Row(
                  children: [
                    const Icon(Icons.hub_outlined, size: 15, color: DeltaColors.nominal),
                    const SizedBox(width: 10),
                    Text('Engine Telemetry', style: GoogleFonts.inter(fontSize: 12, color: DeltaColors.textLight)),
                  ],
                ),
              ),
              PopupMenuItem(
                value: 'host',
                child: Row(
                  children: [
                    const Icon(Icons.dns_outlined, size: 15, color: DeltaColors.textMuted),
                    const SizedBox(width: 10),
                    Text('Host IP Config', style: GoogleFonts.inter(fontSize: 12, color: DeltaColors.textLight)),
                  ],
                ),
              ),
              const PopupMenuDivider(height: 1),
              PopupMenuItem(
                value: 'logout',
                child: Row(
                  children: [
                    const Icon(Icons.logout, size: 15, color: DeltaColors.critical),
                    const SizedBox(width: 10),
                    Text('Logout Terminal', style: GoogleFonts.inter(fontSize: 12, color: DeltaColors.critical, fontWeight: FontWeight.w700)),
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(width: 4),
        ],
      ),
      body: (_isLoading && _rooms.isEmpty)
          ? const Center(
              child: DeltaSkeletonLoader(
                size: 112,
                label: 'SYNCHRONIZING DELTA MESH',
                subtitle: 'Hydrating room telemetry & field tactical routes...',
                showSkeletonBars: true,
              ),
            )
          : IndexedStack(
              index: _currentTabIndex.clamp(0, widget.session.isAdmin ? 4 : 3),
              children: [
                _buildTelemetryTab(),
                _buildTasksTab(),
                _buildWalkieTalkieTab(),
                _buildBadgeScannerTab(),
                if (widget.session.isAdmin)
                  _buildAdminGovernanceTab(),
              ],
            ),
      bottomNavigationBar: Container(
        padding: const EdgeInsets.symmetric(horizontal: 8),
        decoration: BoxDecoration(
          color: DeltaColors.canvas.withValues(alpha: 0.95),
          border: const Border(top: BorderSide(color: DeltaColors.cardBorder, width: 1.0)),
        ),
        child: SafeArea(
          top: false,
          child: Row(
            children: [
              _buildKineticNavItem(0, Icons.dashboard_outlined, 'RADAR'),
              _buildKineticNavItem(1, Icons.assignment_outlined, 'TASKS'),
              _buildKineticNavItem(2, Icons.radio_outlined, 'COMMS'),
              _buildKineticNavItem(3, Icons.qr_code_scanner_outlined, 'SCAN'),
              if (widget.session.isAdmin)
                _buildKineticNavItem(4, Icons.admin_panel_settings_outlined, 'ADMIN'),
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildKineticNavItem(int index, IconData icon, String label) {
    final activeIndex = _currentTabIndex.clamp(0, widget.session.isAdmin ? 4 : 3);
    final isSelected = activeIndex == index;
    final color = isSelected ? DeltaColors.voltLime : const Color(0xFF71717A);

    return Expanded(
      child: _KineticPressScale(
        onTap: () => _onTabSelected(index),
        child: Container(
          padding: const EdgeInsets.symmetric(vertical: 9),
          decoration: BoxDecoration(
            gradient: isSelected
                ? LinearGradient(
                    begin: Alignment.topCenter,
                    end: Alignment.bottomCenter,
                    colors: [
                      DeltaColors.voltLime.withValues(alpha: 0.10),
                      Colors.transparent,
                    ],
                  )
                : null,
            border: Border(
              top: BorderSide(
                color: isSelected ? DeltaColors.voltLime : Colors.transparent,
                width: 2.0,
              ),
            ),
          ),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(icon, color: color, size: 18),
              const SizedBox(height: 3),
              FittedBox(
                fit: BoxFit.scaleDown,
                child: Text(
                  label,
                  maxLines: 1,
                  softWrap: false,
                  style: DeltaTypography.kvMono(
                    fontSize: 10,
                    fontWeight: isSelected ? FontWeight.w700 : FontWeight.w500,
                    color: color,
                    letterSpacing: 0.5,
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  // ==========================================
  // TAB 1: TELEMETRY & 1-TAP QUICK DISPATCH
  // ==========================================
  Widget _buildTelemetryTab() {
    final totalOccupancy = _rooms.fold<int>(0, (sum, r) => sum + r.currentOccupancy);
    final totalCapacity = _rooms.fold<int>(0, (sum, r) => sum + r.capacity);
    final avgDensity = totalCapacity > 0 ? ((totalOccupancy / totalCapacity) * 100).round() : 0;
    final totalIn = _rooms.fold<int>(0, (sum, r) => sum + r.doorCountIn);
    final totalOut = _rooms.fold<int>(0, (sum, r) => sum + r.doorCountOut);

    final criticalRoom = _rooms.cast<RoomTelemetry?>().firstWhere(
      (r) => (r?.currentDensity ?? 0) >= 80,
      orElse: () => null,
    );
    final hasCriticalSurge = criticalRoom != null;

    final currentStage = _eventScheduleStages[_currentStageIdx];
    final m = _tickerSeconds ~/ 60;
    final s = _tickerSeconds % 60;
    final timeStr = '${m.toString().padLeft(2, '0')}:${s.toString().padLeft(2, '0')}';

    return RefreshIndicator(
      onRefresh: _loadInitialData,
      color: DeltaColors.mustard,
      child: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          // EVENT PHASE ENGINE: Live Event Phase Countdown Ticker
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
            decoration: Neubrutalism.boxDecoration(
              color: DeltaColors.surfaceLight,
              radius: 10,
              borderColor: DeltaColors.borderBlack,
            ),
            child: Row(
              children: [
                const PulsingDot(color: DeltaColors.mustard, size: 8),
                const SizedBox(width: 10),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        currentStage['stage']!.toString(),
                        style: DeltaTypography.microCaps(color: DeltaColors.mustard, fontSize: 10),
                      ),
                      const SizedBox(height: 2),
                      Text(
                        currentStage['title']!.toString(),
                        style: DeltaTypography.titleSmall(color: Colors.white),
                        overflow: TextOverflow.ellipsis,
                      ),
                    ],
                  ),
                ),
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
                  decoration: BoxDecoration(
                    color: Colors.black,
                    borderRadius: BorderRadius.circular(8),
                    border: Border.all(color: DeltaColors.skyAqua, width: 1.5),
                  ),
                  child: Text(
                    '⏱️ $timeStr',
                    style: DeltaTypography.monoBadge(fontSize: 12, color: DeltaColors.skyAqua),
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 14),

          // Autonomous Spatial Flow & Safety Steering Engine
          NeubrutalistCard(
            backgroundColor: DeltaColors.surface,
            padding: const EdgeInsets.all(14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    Expanded(
                      child: Row(
                        children: [
                          const Icon(Icons.alt_route_rounded, color: DeltaColors.neonCyan, size: 18),
                          const SizedBox(width: 8),
                          Expanded(
                            child: Text(
                              'LIVE FLOW & SAFETY STEERING',
                              style: DeltaTypography.titleSmall(color: Colors.white),
                              overflow: TextOverflow.ellipsis,
                            ),
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(width: 8),
                    NeubrutalistBadge(
                      label: hasCriticalSurge ? 'DIVERSION ACTIVE' : 'STEERING NOMINAL',
                      backgroundColor: hasCriticalSurge ? DeltaColors.dangerRed : DeltaColors.mintGreen,
                      textColor: hasCriticalSurge ? Colors.white : Colors.black,
                    ),
                  ],
                ),
                const SizedBox(height: 8),
                Text(
                  criticalRoom != null
                      ? '⚠️ Elevated pressure in ${criticalRoom.name} (${criticalRoom.currentDensity.toStringAsFixed(0)}%). Autonomous edge swarms actively steering ingress away from chokepoints.'
                      : 'Real-time AI spatial balancing active across all 5 monitored sectors. Pedestrian velocities and corridor capacities nominal.',
                  style: DeltaTypography.bodyMuted(fontSize: 11.5),
                ),
                const SizedBox(height: 12),
                // Hairline 4-column metric grid (divide-x divide-white/[0.08] bg-[#19191E] rounded-md)
                Container(
                  decoration: BoxDecoration(
                    color: DeltaColors.subcard,
                    borderRadius: BorderRadius.circular(6),
                    border: Border.all(color: DeltaColors.cardBorder, width: 1.0),
                  ),
                  child: IntrinsicHeight(
                    child: Row(
                      children: [
                        Expanded(
                          child: _buildHairlineStat(
                            'FLOW',
                            '+${(totalIn / 60).clamp(18, 95).round()} pax/m',
                          ),
                        ),
                        const VerticalDivider(width: 1, thickness: 1, color: DeltaColors.cardBorder),
                        Expanded(
                          child: _buildHairlineStat(
                            'CHOKEPOINTS',
                            hasCriticalSurge ? '1 Active' : '0 Clear',
                            valueColor: hasCriticalSurge ? DeltaColors.critical : DeltaColors.nominal,
                          ),
                        ),
                        const VerticalDivider(width: 1, thickness: 1, color: DeltaColors.cardBorder),
                        Expanded(
                          child: _buildHairlineStat('MESH', '5 Nodes'),
                        ),
                        const VerticalDivider(width: 1, thickness: 1, color: DeltaColors.cardBorder),
                        Expanded(
                          child: _buildHairlineStat('SLA', '1.2ms', valueColor: DeltaColors.voltLime),
                        ),
                      ],
                    ),
                  ),
                ),
                const SizedBox(height: 12),
                Row(
                  children: [
                    Expanded(
                      child: InkWell(
                        borderRadius: BorderRadius.circular(6),
                        onTap: () async {
                          HapticFeedback.heavyImpact();
                          await _api.triggerTacticalAction('gate_release');
                          if (mounted) {
                            ScaffoldMessenger.of(context).hideCurrentSnackBar();
                            ScaffoldMessenger.of(context).showSnackBar(
                              SnackBar(
                                backgroundColor: DeltaColors.card,
                                content: Text(
                                  '⚡ Edge Gate Reroute Executed: Secondary ingress corridors opened.',
                                  style: DeltaTypography.bodyBold(color: Colors.white, fontSize: 12),
                                ),
                              ),
                            );
                          }
                        },
                        child: Container(
                          height: 38,
                          padding: const EdgeInsets.symmetric(horizontal: 10),
                          decoration: BoxDecoration(
                            color: DeltaColors.voltLime,
                            borderRadius: BorderRadius.circular(6),
                          ),
                          child: Center(
                            child: FittedBox(
                              fit: BoxFit.scaleDown,
                              child: Text(
                                (hasCriticalSurge ? 'EXECUTE CORRIDOR RELIEF' : 'REBALANCE INGRESS GATES').toUpperCase(),
                                maxLines: 1,
                                style: DeltaTypography.kvMono(
                                  fontSize: 11,
                                  fontWeight: FontWeight.w800,
                                  color: DeltaColors.voltDarkText,
                                  letterSpacing: 0.4,
                                ),
                              ),
                            ),
                          ),
                        ),
                      ),
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: InkWell(
                        borderRadius: BorderRadius.circular(6),
                        onTap: () async {
                          HapticFeedback.lightImpact();
                          await _loadInitialData();
                          if (mounted) {
                            ScaffoldMessenger.of(context).hideCurrentSnackBar();
                            ScaffoldMessenger.of(context).showSnackBar(
                              SnackBar(
                                backgroundColor: DeltaColors.successGreen,
                                content: Text(
                                  '✅ Telemetry recalibrated with Edge Gateway.',
                                  style: DeltaTypography.bodyBold(color: Colors.black, fontSize: 12),
                                ),
                              ),
                            );
                          }
                        },
                        child: Container(
                          height: 38,
                          padding: const EdgeInsets.symmetric(horizontal: 10),
                          decoration: BoxDecoration(
                            color: DeltaColors.subcard,
                            borderRadius: BorderRadius.circular(6),
                            border: Border.all(
                              color: Colors.white.withValues(alpha: 0.15),
                              width: 1.0,
                            ),
                          ),
                          child: Center(
                            child: FittedBox(
                              fit: BoxFit.scaleDown,
                              child: Text(
                                'CALIBRATE SENSORS',
                                maxLines: 1,
                                style: DeltaTypography.kvMono(
                                  fontSize: 11,
                                  fontWeight: FontWeight.w700,
                                  color: const Color(0xFFFAFAFA),
                                  letterSpacing: 0.4,
                                ),
                              ),
                            ),
                          ),
                        ),
                      ),
                    ),
                  ],
                ),
              ],
            ),
          ),
          const SizedBox(height: 14),

          // Venue Global Pressure Index Card
          NeubrutalistCard(
            backgroundColor: DeltaColors.card,
            radius: 8,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    Expanded(
                      child: Row(
                        children: [
                          const Icon(Icons.hub_outlined, color: DeltaColors.voltLime, size: 18),
                          const SizedBox(width: 8),
                          Flexible(
                            child: Text(
                              'GLOBAL VENUE PRESSURE',
                              style: DeltaTypography.titleMedium(
                                color: Colors.white,
                              ),
                              overflow: TextOverflow.ellipsis,
                            ),
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(width: 8),
                    NeubrutalistBadge(
                      label: avgDensity >= 80 ? 'HIGH SURGE' : avgDensity >= 60 ? 'ELEVATED' : 'NOMINAL',
                      backgroundColor: avgDensity >= 80 ? DeltaColors.critical : avgDensity >= 60 ? DeltaColors.voltLime : DeltaColors.nominal,
                      textColor: avgDensity >= 80 ? Colors.white : DeltaColors.voltDarkText,
                    ),
                  ],
                ),
                const SizedBox(height: 14),
                Row(
                  crossAxisAlignment: CrossAxisAlignment.end,
                  children: [
                    Text(
                      '$avgDensity%',
                      style: DeltaTypography.monoHero(
                        color: avgDensity >= 80 ? DeltaColors.critical : (avgDensity >= 60 ? DeltaColors.voltLime : DeltaColors.nominal),
                      ),
                    ),
                    const SizedBox(width: 14),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            '$totalOccupancy / $totalCapacity Attendees',
                            style: DeltaTypography.kvMono(
                              fontSize: 12.5,
                              color: Colors.white,
                            ),
                          ),
                          const SizedBox(height: 2),
                          Text(
                            'Turnstile Mesh: +$totalIn IN / -$totalOut OUT',
                            style: DeltaTypography.kvMono(
                              fontSize: 11,
                              fontWeight: FontWeight.w600,
                              color: DeltaColors.textMuted,
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 12),

                // Kinetic Volt Segmented Progress Gauge (.kv-segmented-track / .kv-segmented-fill)
                KvSegmentedGauge(
                  value: avgDensity / 100.0,
                  segments: 20,
                  height: 10,
                ),
              ],
            ),
          ),
          const SizedBox(height: 14),

          // Kinetic Volt Edge Engine Hardware Telemetry Card
          _buildEdgeHardwareTelemetryCard(
            statusLabel: '● EDGE SYNC • <1ms',
            metrics: [
              (label: 'TEMP', value: '22.4°C', load: 0.65, accent: DeltaColors.voltLime),
              (label: 'CO2', value: '620 ppm', load: 0.55, accent: DeltaColors.voltLime),
              (label: 'SLA', value: '0.7ms', load: 0.95, accent: DeltaColors.voltLime),
              (
                label: 'SURGES',
                value: hasCriticalSurge ? '1 ACTIVE' : '0 CLEAR',
                load: hasCriticalSurge ? 1.0 : 0.25,
                accent: hasCriticalSurge ? DeltaColors.critical : DeltaColors.nominal,
              ),
            ],
          ),
          const SizedBox(height: 14),

          // TACTICAL VENUE BLUEPRINT: Interactive Venue Blueprint Floorplan
          _buildInteractiveBlueprintFloorplan(),
          const SizedBox(height: 14),

          // Store-and-Forward Mesh Relay Bar
          _buildStoreAndForwardMeshBar(),
          const SizedBox(height: 14),

          // 1-Tap Emergency SOS Banner
          NeubrutalistCard(
            backgroundColor: DeltaColors.dangerRed.withValues(alpha: 0.18),
            borderColor: DeltaColors.dangerRed,
            onTap: _showSosConfirmationDialog,
            child: Row(
              children: [
                Container(
                  padding: const EdgeInsets.all(10),
                  decoration: BoxDecoration(
                    color: DeltaColors.dangerRed,
                    borderRadius: BorderRadius.circular(8),
                    border: Border.all(color: DeltaColors.cardBorder, width: 1.0),
                    boxShadow: const [
                      BoxShadow(color: Color(0x38000000), offset: Offset(0, 2), blurRadius: 8),
                    ],
                  ),
                  child: const Icon(Icons.warning_amber_rounded, color: Colors.white, size: 24),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        '1-TAP FIELD MARSHAL SOS',
                        style: GoogleFonts.outfit(
                          fontSize: 15,
                          fontWeight: FontWeight.w900,
                          color: DeltaColors.dangerRed,
                        ),
                      ),
                      Text(
                        'Instant crowd surge & emergency safety escalation',
                        style: GoogleFonts.spaceGrotesk(fontSize: 11, color: DeltaColors.textLight),
                      ),
                    ],
                  ),
                ),
                const Icon(Icons.arrow_forward_ios, size: 14, color: DeltaColors.dangerRed),
              ],
            ),
          ),
          const SizedBox(height: 16),

          // DEMAND 3: VIRTUAL TURNSTILE TALLY CLICKER (Zero-Hardware Mode)
          NeubrutalistCard(
            backgroundColor: DeltaColors.surfaceLight,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    Expanded(
                      child: Row(
                        children: [
                          const Icon(Icons.touch_app, color: DeltaColors.skyAqua, size: 18),
                          const SizedBox(width: 8),
                          Expanded(
                            child: Text(
                              'VIRTUAL TURNSTILE CLICKER',
                              style: DeltaTypography.titleSmall(color: Colors.white, fontSize: 12.5),
                              overflow: TextOverflow.ellipsis,
                            ),
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(width: 8),
                    NeubrutalistBadge(
                      label: 'HAPTIC ACTIVE',
                      backgroundColor: DeltaColors.mustard,
                      textColor: Colors.black,
                    ),
                  ],
                ),
                const SizedBox(height: 8),
                Text(
                  '1-Tap tactile passage counting with instant edge store-and-forward sync.',
                  style: GoogleFonts.spaceGrotesk(fontSize: 11, color: DeltaColors.textLight),
                ),
                const SizedBox(height: 12),
                Row(
                  children: [
                    Expanded(
                      flex: 3,
                      child: InkWell(
                        onTap: () {
                          HapticFeedback.heavyImpact();
                          final targetHallId = _selectedBlueprintRoomId ?? (_rooms.isNotEmpty ? _rooms.first.id : 'hall-1');
                          _api.recordDoorTally(hallId: targetHallId, type: 'in', count: 1);
                          if (mounted) {
                            setState(() {
                              _totalGateCheckins++;
                              final idx = _rooms.indexWhere((r) => r.id == targetHallId);
                              if (idx != -1) {
                                final r = _rooms[idx];
                                final newOcc = r.currentOccupancy + 1;
                                final newDensity = r.capacity > 0 ? (newOcc / r.capacity * 100.0) : r.currentDensity;
                                _rooms[idx] = RoomTelemetry(
                                  id: r.id,
                                  name: r.name,
                                  currentDensity: newDensity,
                                  capacity: r.capacity,
                                  currentOccupancy: newOcc,
                                  status: newDensity > 85 ? 'CRITICAL' : (newDensity > 65 ? 'ELEVATED' : 'OPTIMAL'),
                                  predictedRisk: r.predictedRisk,
                                  trend: 'RISING',
                                  temperature: r.temperature,
                                  co2: r.co2,
                                  doorCountIn: r.doorCountIn + 1,
                                  doorCountOut: r.doorCountOut,
                                );
                              }
                            });
                          }
                          ScaffoldMessenger.of(context).hideCurrentSnackBar();
                          ScaffoldMessenger.of(context).showSnackBar(
                            const SnackBar(
                              content: Text('Gate Passage Recorded (+1 IN)'),
                              duration: Duration(milliseconds: 600),
                            ),
                          );
                        },
                        child: Container(
                          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 14),
                          decoration: Neubrutalism.boxDecoration(
                            color: const Color(0xFF22C55E),
                            radius: 8,
                            borderColor: DeltaColors.cardBorder,
                          ),
                          child: Row(
                            mainAxisAlignment: MainAxisAlignment.center,
                            children: [
                              const Icon(Icons.add_circle, color: Colors.black, size: 20),
                              const SizedBox(width: 6),
                              Flexible(
                                child: FittedBox(
                                  fit: BoxFit.scaleDown,
                                  child: Text(
                                    '+ ENTRY IN',
                                    maxLines: 1,
                                    style: GoogleFonts.spaceGrotesk(
                                      fontSize: 14,
                                      fontWeight: FontWeight.w900,
                                      color: Colors.black,
                                    ),
                                  ),
                                ),
                              ),
                            ],
                          ),
                        ),
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      flex: 2,
                      child: InkWell(
                        onTap: () {
                          HapticFeedback.mediumImpact();
                          final targetHallId = _selectedBlueprintRoomId ?? (_rooms.isNotEmpty ? _rooms.first.id : 'hall-1');
                          _api.recordDoorTally(hallId: targetHallId, type: 'out', count: 1);
                          if (mounted) {
                            setState(() {
                              if (_totalGateCheckins > 0) _totalGateCheckins--;
                              final idx = _rooms.indexWhere((r) => r.id == targetHallId);
                              if (idx != -1 && _rooms[idx].currentOccupancy > 0) {
                                final r = _rooms[idx];
                                final newOcc = r.currentOccupancy - 1;
                                final newDensity = r.capacity > 0 ? (newOcc / r.capacity * 100.0) : r.currentDensity;
                                _rooms[idx] = RoomTelemetry(
                                  id: r.id,
                                  name: r.name,
                                  currentDensity: newDensity,
                                  capacity: r.capacity,
                                  currentOccupancy: newOcc,
                                  status: newDensity > 85 ? 'CRITICAL' : (newDensity > 65 ? 'ELEVATED' : 'OPTIMAL'),
                                  predictedRisk: r.predictedRisk,
                                  trend: 'FALLING',
                                  temperature: r.temperature,
                                  co2: r.co2,
                                  doorCountIn: r.doorCountIn,
                                  doorCountOut: r.doorCountOut + 1,
                                );
                              }
                            });
                          }
                          ScaffoldMessenger.of(context).hideCurrentSnackBar();
                          ScaffoldMessenger.of(context).showSnackBar(
                            const SnackBar(
                              content: Text('Gate Passage Recorded (-1 OUT)'),
                              duration: Duration(milliseconds: 600),
                            ),
                          );
                        },
                        child: Container(
                          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 14),
                          decoration: Neubrutalism.boxDecoration(
                            color: Colors.white,
                            radius: 8,
                            borderColor: DeltaColors.cardBorder,
                          ),
                          child: Row(
                            mainAxisAlignment: MainAxisAlignment.center,
                            children: [
                              const Icon(Icons.remove_circle_outline, color: Colors.black, size: 20),
                              const SizedBox(width: 6),
                              Flexible(
                                child: FittedBox(
                                  fit: BoxFit.scaleDown,
                                  child: Text(
                                    '- EXIT',
                                    maxLines: 1,
                                    style: GoogleFonts.spaceGrotesk(
                                      fontSize: 13,
                                      fontWeight: FontWeight.w900,
                                      color: Colors.black,
                                    ),
                                  ),
                                ),
                              ),
                            ],
                          ),
                        ),
                      ),
                    ),
                  ],
                ),
              ],
            ),
          ),
          const SizedBox(height: 20),

          // 1-Tap Quick Action Dispatch Grid
          Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              Expanded(
                child: Text(
                  '1-TAP TACTICAL DISPATCH',
                  style: DeltaTypography.titleMedium(color: Colors.white),
                  overflow: TextOverflow.ellipsis,
                ),
              ),
              const SizedBox(width: 8),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                decoration: BoxDecoration(
                  color: _totalDispatchTaps > 0
                      ? DeltaColors.voltLime.withValues(alpha: 0.14)
                      : DeltaColors.subcard,
                  borderRadius: BorderRadius.circular(4),
                  border: Border.all(
                    color: _totalDispatchTaps > 0 ? DeltaColors.voltLime : DeltaColors.cardBorder,
                    width: 1.0,
                  ),
                ),
                child: Text(
                  _totalDispatchTaps > 0 ? '$_totalDispatchTaps DISPATCHED' : 'INSTANT RELAY',
                  style: DeltaTypography.kvMono(
                    fontSize: 9.5,
                    fontWeight: FontWeight.w800,
                    color: _totalDispatchTaps > 0 ? DeltaColors.voltLime : DeltaColors.mustard,
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 10),
          GridView.count(
            crossAxisCount: 2,
            shrinkWrap: true,
            physics: const NeverScrollableScrollPhysics(),
            crossAxisSpacing: 10,
            mainAxisSpacing: 10,
            childAspectRatio: 2.15,
            children: [
              _buildTacticalActionCard('RESTOCK WATER', 'water_supply', Icons.water_drop, DeltaColors.skyAqua),
              _buildTacticalActionCard('DEPLOY SECURITY', 'security_post', Icons.shield, DeltaColors.mustard),
              _buildTacticalActionCard('OPEN OVERFLOW', 'gate_release', Icons.door_sliding, DeltaColors.deepSaffron),
              _buildTacticalActionCard('COOLING BOOST', 'hvac_boost', Icons.ac_unit, DeltaColors.balticBlue),
            ],
          ),
          if (_dispatchLog.isNotEmpty) ...[
            const SizedBox(height: 10),
            Container(
              padding: const EdgeInsets.all(10),
              decoration: BoxDecoration(
                color: DeltaColors.card,
                borderRadius: BorderRadius.circular(8),
                border: Border.all(color: DeltaColors.voltLime.withValues(alpha: 0.35), width: 1.0),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      Expanded(
                        child: Text(
                          'LIVE DISPATCH QUEUE (${_dispatchLog.length})',
                          overflow: TextOverflow.ellipsis,
                          style: DeltaTypography.kvMono(
                            fontSize: 9.5,
                            fontWeight: FontWeight.w700,
                            color: DeltaColors.textMuted,
                            letterSpacing: 0.6,
                          ),
                        ),
                      ),
                      InkWell(
                        borderRadius: BorderRadius.circular(4),
                        onTap: () => setState(() {
                          for (final t in _dispatchTimers) {
                            t.cancel();
                          }
                          _dispatchTimers.clear();
                          _dispatchLog.clear();
                          _dispatchTapCounts.clear();
                          _totalDispatchTaps = 0;
                        }),
                        child: Padding(
                          padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                          child: Text(
                            'CLEAR',
                            style: DeltaTypography.kvMono(
                              fontSize: 9.5,
                              fontWeight: FontWeight.w700,
                              color: DeltaColors.textDim,
                            ),
                          ),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 6),
                  ..._dispatchLog.take(6).map((entry) {
                    final seqTag = '#${entry.seq.toString().padLeft(2, '0')}';
                    return Container(
                      margin: const EdgeInsets.only(top: 5),
                      padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 6),
                      decoration: BoxDecoration(
                        color: DeltaColors.subcard,
                        borderRadius: BorderRadius.circular(6),
                        border: Border.all(
                          color: entry.synced
                              ? DeltaColors.nominal.withValues(alpha: 0.35)
                              : DeltaColors.voltLime.withValues(alpha: 0.45),
                          width: 1.0,
                        ),
                      ),
                      child: Row(
                        children: [
                          Text(
                            seqTag,
                            style: DeltaTypography.kvMono(
                              fontSize: 10,
                              fontWeight: FontWeight.w800,
                              color: DeltaColors.voltLime,
                            ),
                          ),
                          const SizedBox(width: 7),
                          Icon(entry.icon, size: 13, color: entry.color),
                          const SizedBox(width: 6),
                          Expanded(
                            child: Text(
                              entry.title,
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: DeltaTypography.kvMono(
                                fontSize: 10.5,
                                fontWeight: FontWeight.w700,
                                color: DeltaColors.textLight,
                              ),
                            ),
                          ),
                          const SizedBox(width: 6),
                          Container(
                            padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1.5),
                            decoration: BoxDecoration(
                              color: DeltaColors.voltLime.withValues(alpha: 0.14),
                              borderRadius: BorderRadius.circular(4),
                            ),
                            child: Text(
                              '×${entry.buttonCount}',
                              style: DeltaTypography.kvMono(
                                fontSize: 9.5,
                                fontWeight: FontWeight.w800,
                                color: DeltaColors.voltLime,
                              ),
                            ),
                          ),
                          const SizedBox(width: 6),
                          Text(
                            entry.synced ? 'SYNCED ✓' : 'SENT ✓',
                            style: DeltaTypography.kvMono(
                              fontSize: 9,
                              fontWeight: FontWeight.w800,
                              color: entry.synced ? DeltaColors.nominal : DeltaColors.voltLime,
                            ),
                          ),
                        ],
                      ),
                    );
                  }),
                ],
              ),
            ),
          ],
          const SizedBox(height: 24),

          // Monitored Zone Gauges Header
          Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              Expanded(
                child: Text(
                  'MONITORED ZONE DENSITY',
                  style: DeltaTypography.titleMedium(color: Colors.white),
                  overflow: TextOverflow.ellipsis,
                ),
              ),
              const SizedBox(width: 8),
              Text(
                '${_rooms.length} ZONES ACTIVE',
                style: GoogleFonts.spaceGrotesk(fontSize: 11, color: DeltaColors.neonCyan, fontWeight: FontWeight.bold),
              ),
            ],
          ),
          const SizedBox(height: 12),

          // Datadog-style Zone Severity Filter Chips
          SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            child: Row(
              children: [
                _buildZoneFilterChip('ALL', 'ALL (${_rooms.length})'),
                const SizedBox(width: 6),
                _buildZoneFilterChip('CRITICAL', 'CRITICAL (${_rooms.where((r) => r.status == "CRITICAL" || r.isCritical).length})', color: DeltaColors.dangerRed),
                const SizedBox(width: 6),
                _buildZoneFilterChip('ELEVATED', 'ELEVATED (${_rooms.where((r) => r.status == "ELEVATED" || (!r.isCritical && r.currentDensity >= 60)).length})', color: DeltaColors.mustard),
                const SizedBox(width: 6),
                _buildZoneFilterChip('OPTIMAL', 'OPTIMAL (${_rooms.where((r) => r.status == "OPTIMAL" || r.currentDensity < 60).length})', color: DeltaColors.successGreen),
              ],
            ),
          ),
          const SizedBox(height: 12),

          // Zone Density List filtered by _zoneFilter
          ..._rooms
              .where((room) {
                if (_zoneFilter == 'CRITICAL') return room.status == 'CRITICAL' || room.isCritical;
                if (_zoneFilter == 'ELEVATED') return room.status == 'ELEVATED' || (!room.isCritical && room.currentDensity >= 60);
                if (_zoneFilter == 'OPTIMAL') return room.status == 'OPTIMAL' || (room.status != 'CRITICAL' && room.currentDensity < 60);
                return true;
              })
              .map((room) => _buildEnhancedRoomCard(room)),
          const SizedBox(height: 24),
        ],
      ),
    );
  }

  // TACTICAL VENUE BLUEPRINT: Interactive Venue Blueprint Floorplan + 60fps Isometric Radar Canvas
  Widget _buildInteractiveBlueprintFloorplan() {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Container(
          height: 224, // h-56
          decoration: BoxDecoration(
            color: DeltaColors.card,
            borderRadius: BorderRadius.circular(8),
            border: Border.all(color: DeltaColors.cardBorder, width: 1.0),
          ),
          clipBehavior: Clip.antiAlias,
          child: Stack(
            children: [
              // Pointer-events-none 60fps Isometric Wireframe + Pulsing Zones + Volt-Lime Swarm Arrows
              Positioned.fill(
                child: IgnorePointer(
                  child: RepaintBoundary(
                    child: _KineticRadarCanvas(rooms: _rooms),
                  ),
                ),
              ),
              Padding(
                padding: const EdgeInsets.all(12),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        Expanded(
                          child: Row(
                            children: [
                              const Icon(Icons.radar_rounded, color: DeltaColors.voltLime, size: 17),
                              const SizedBox(width: 7),
                              Flexible(
                                child: Text(
                                  'VENUE BLUEPRINT',
                                  style: GoogleFonts.inter(
                                    fontSize: 13.5,
                                    fontWeight: FontWeight.w800,
                                    color: DeltaColors.textLight,
                                    letterSpacing: 0.3,
                                  ),
                                  overflow: TextOverflow.ellipsis,
                                ),
                              ),
                            ],
                          ),
                        ),
                        const SizedBox(width: 8),
                        Container(
                          padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
                          decoration: BoxDecoration(
                            color: DeltaColors.pillBg,
                            borderRadius: BorderRadius.circular(999),
                            border: Border.all(color: DeltaColors.pillBorder, width: 1.0),
                          ),
                          child: Text(
                            'FLOOR 1 • 60FPS',
                            style: DeltaTypography.kvMono(
                              fontSize: 9,
                              fontWeight: FontWeight.w700,
                              color: DeltaColors.voltLime,
                            ),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 10),
                    Expanded(
                      child: Column(
                        children: [
                          Expanded(
                            child: Row(
                              children: [
                                Expanded(
                                  flex: 3,
                                  child: _buildLiveBlueprintChamber('room1', 'TURING HALL'),
                                ),
                                const SizedBox(width: 8),
                                Expanded(
                                  flex: 2,
                                  child: _buildLiveBlueprintChamber('room2', 'LOVELACE'),
                                ),
                              ],
                            ),
                          ),
                          const SizedBox(height: 8),
                          Expanded(
                            child: Row(
                              children: [
                                Expanded(
                                  child: _buildLiveBlueprintChamber('room3', 'HUB'),
                                ),
                                const SizedBox(width: 8),
                                Expanded(
                                  child: _buildLiveBlueprintChamber('room4', 'SHANNON'),
                                ),
                                const SizedBox(width: 8),
                                Expanded(
                                  child: _buildLiveBlueprintChamber('room5', 'PAVILION'),
                                ),
                              ],
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
        if (_selectedBlueprintRoomId != null) ...[
          const SizedBox(height: 8),
          Builder(builder: (_) {
            final focusedRoom = _rooms.cast<RoomTelemetry?>().firstWhere(
              (r) => r?.id == _selectedBlueprintRoomId,
              orElse: () => _rooms.isNotEmpty ? _rooms.first : null,
            );
            return Container(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
              decoration: BoxDecoration(
                color: DeltaColors.subcard,
                borderRadius: BorderRadius.circular(6),
                border: Border.all(color: DeltaColors.voltLime, width: 1.0),
              ),
              child: Row(
                children: [
                  const Icon(Icons.pin_drop, size: 14, color: DeltaColors.voltLime),
                  const SizedBox(width: 6),
                  Expanded(
                    child: Text(
                      'Focused on ${focusedRoom?.name ?? _selectedBlueprintRoomId ?? "Zone"}',
                      style: DeltaTypography.kvMono(fontSize: 11, fontWeight: FontWeight.w700, color: Colors.white),
                      overflow: TextOverflow.ellipsis,
                    ),
                  ),
                ],
              ),
            );
          }),
        ],
      ],
    );
  }

  Widget _buildLiveBlueprintChamber(String id, String label) {
    final r = _rooms.cast<RoomTelemetry?>().firstWhere(
      (room) => room?.id.toLowerCase() == id.toLowerCase() ||
                room?.id.toLowerCase() == id.replaceAll('room', 'hall-').toLowerCase(),
      orElse: () => null,
    );
    final density = r?.currentDensity ?? 0.0;
    final densityStr = '${density.toStringAsFixed(0)}%';
    final heatColor = density >= 80
        ? DeltaColors.critical
        : (density >= 60 ? DeltaColors.voltLime : DeltaColors.nominal);
    return _buildBlueprintChamber(id, label, densityStr, heatColor);
  }

  Widget _buildBlueprintChamber(String id, String label, String density, Color heatColor) {
    final isSelected = _selectedBlueprintRoomId == id;
    return GestureDetector(
      onTap: () {
        if (mounted) {
          setState(() {
            _selectedBlueprintRoomId = (_selectedBlueprintRoomId == id) ? null : id;
          });
        }
      },
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 160),
        padding: const EdgeInsets.symmetric(vertical: 8, horizontal: 8),
        decoration: BoxDecoration(
          color: isSelected
              ? heatColor.withValues(alpha: 0.22)
              : DeltaColors.subcard.withValues(alpha: 0.78),
          borderRadius: BorderRadius.circular(6),
          border: Border.all(
            color: isSelected ? heatColor : DeltaColors.cardBorder,
            width: isSelected ? 1.5 : 1.0,
          ),
        ),
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Text(
              label,
              style: DeltaTypography.microCaps(color: Colors.white, fontSize: 9.5),
              overflow: TextOverflow.ellipsis,
            ),
            const SizedBox(height: 4),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
              decoration: BoxDecoration(
                color: heatColor,
                borderRadius: BorderRadius.circular(4),
              ),
              child: Text(
                density,
                style: DeltaTypography.kvMono(
                  fontSize: 9.5,
                  fontWeight: FontWeight.w800,
                  color: heatColor == DeltaColors.critical ? Colors.white : DeltaColors.voltDarkText,
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  // Store-and-Forward Mesh Relay Bar
  Widget _buildStoreAndForwardMeshBar() {
    final queuedCount = _api.offlineQueueCount;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
      decoration: BoxDecoration(
        color: DeltaColors.surface,
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: DeltaColors.cardBorder, width: 1.0),
        boxShadow: const [
          BoxShadow(color: Color(0x38000000), offset: Offset(0, 2), blurRadius: 8),
        ],
      ),
      child: Row(
        mainAxisAlignment: MainAxisAlignment.spaceBetween,
        children: [
          Expanded(
            child: Row(
              children: [
                const Icon(Icons.wifi_tethering, size: 16, color: DeltaColors.neonCyan),
                const SizedBox(width: 8),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text('LOCAL HOTSPOT MESH RELAY', style: DeltaTypography.microCaps(color: DeltaColors.mustard, fontSize: 10)),
                      Text(
                        queuedCount == 0 ? '● Online (Area 1 Link • 0 pending)' : '○ Roaming ($queuedCount actions queued)',
                        style: DeltaTypography.bodyMuted(
                          fontSize: 10.5,
                          color: queuedCount == 0 ? DeltaColors.successGreen : Colors.orangeAccent,
                        ),
                        overflow: TextOverflow.ellipsis,
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(width: 8),
          InkWell(
            onTap: () async {
              final flushed = await _api.flushOfflineQueue();
              if (mounted) {
                ScaffoldMessenger.of(context).hideCurrentSnackBar();
                ScaffoldMessenger.of(context).showSnackBar(
                  SnackBar(content: Text('⚡ Mesh Relay Synced ($flushed delivered)')),
                );
              }
            },
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
              decoration: BoxDecoration(
                color: DeltaColors.surfaceLight,
                borderRadius: BorderRadius.circular(6),
                border: Border.all(color: DeltaColors.skyAqua, width: 1.2),
              ),
              child: Text(
                'SYNC QUEUE',
                style: DeltaTypography.monoBadge(fontSize: 10, color: DeltaColors.skyAqua),
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildHairlineStat(String label, String value, {Color valueColor = Colors.white}) {
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisSize: MainAxisSize.min,
        children: [
          Text(
            label,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: DeltaTypography.microCaps(fontSize: 8.5, color: DeltaColors.textMuted),
          ),
          const SizedBox(height: 2),
          FittedBox(
            fit: BoxFit.scaleDown,
            alignment: Alignment.centerLeft,
            child: Text(
              value,
              maxLines: 1,
              style: DeltaTypography.kvMono(fontSize: 11, fontWeight: FontWeight.w700, color: valueColor),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildTacticalActionCard(String title, String actionCode, IconData icon, Color color) {
    final tapCount = _dispatchTapCounts[actionCode] ?? 0;
    return _KineticTacticalDispatchCard(
      title: title,
      icon: icon,
      accentColor: color,
      tapCount: tapCount,
      showWaterDropFill: actionCode == 'water_supply',
      showSecurityShieldFill: actionCode == 'security_post',
      showOverflowCrowdFill: actionCode == 'gate_release',
      showCoolingSnowFill: actionCode == 'hvac_boost',
      onDispatch: () {
        final now = DateTime.now();
        final timeStr =
            '${now.hour.toString().padLeft(2, '0')}:${now.minute.toString().padLeft(2, '0')}:${now.second.toString().padLeft(2, '0')}';
        late final int seqNum;
        setState(() {
          final nextCount = (_dispatchTapCounts[actionCode] ?? 0) + 1;
          _dispatchTapCounts[actionCode] = nextCount;
          _totalDispatchTaps++;
          seqNum = _totalDispatchTaps;
          _recentLocalDispatches[actionCode] = now;
          _dispatchLog.insert(0, (
            seq: seqNum,
            title: title,
            actionCode: actionCode,
            icon: icon,
            color: color,
            buttonCount: nextCount,
            timeLabel: timeStr,
            synced: false,
          ));
          if (_dispatchLog.length > 12) _dispatchLog.removeLast();
        });

        late final Timer expiryTimer;
        expiryTimer = Timer(const Duration(seconds: 4), () {
          _dispatchTimers.remove(expiryTimer);
          if (!mounted) return;
          setState(() {
            _dispatchLog.removeWhere((e) => e.seq == seqNum);
          });
        });
        _dispatchTimers.add(expiryTimer);

        _api.dispatchQuickAction(
          action: actionCode,
          label: title,
          sender: widget.session.name,
        ).then((ok) {
          if (!mounted || !ok) return;
          final idx = _dispatchLog.indexWhere((e) => e.seq == seqNum);
          if (idx != -1) {
            final cur = _dispatchLog[idx];
            setState(() {
              _dispatchLog[idx] = (
                seq: cur.seq,
                title: cur.title,
                actionCode: cur.actionCode,
                icon: cur.icon,
                color: cur.color,
                buttonCount: cur.buttonCount,
                timeLabel: cur.timeLabel,
                synced: true,
              );
            });
          }
        });
      },
    );
  }

  Widget _buildEnhancedRoomCard(RoomTelemetry room) {
    final isCritical = room.currentDensity >= 80;
    final isElevated = room.currentDensity >= 60 && room.currentDensity < 80;
    final statusColor = isCritical ? DeltaColors.dangerRed : isElevated ? DeltaColors.mustard : DeltaColors.neonCyan;

    return Container(
      margin: const EdgeInsets.only(bottom: 12),
      child: NeubrutalistCard(
        backgroundColor: DeltaColors.surface,
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Expanded(
                  child: Row(
                    children: [
                      Container(
                        width: 8,
                        height: 8,
                        decoration: BoxDecoration(
                          color: statusColor,
                          shape: BoxShape.circle,
                          boxShadow: [
                            BoxShadow(
                              color: statusColor.withValues(alpha: 0.6),
                              blurRadius: 6,
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Text(
                          room.name,
                          style: DeltaTypography.titleMedium(
                            color: Colors.white,
                          ),
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                    ],
                  ),
                ),
                NeubrutalistBadge(
                  label: '${room.currentDensity.toStringAsFixed(0)}% • ${room.status}',
                  backgroundColor: statusColor,
                  textColor: isCritical ? Colors.white : Colors.black,
                ),
              ],
            ),
            const SizedBox(height: 12),

            // Animated Tactical Capacity Progress Bar
            TacticalProgressBar(
              value: room.currentDensity / 100.0,
              height: 7,
              showSegments: true,
            ),
            const SizedBox(height: 12),

            // Telemetry Metrics Row
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Flexible(
                  child: Text(
                    '${room.currentOccupancy} / ${room.capacity} seats (${(room.currentDensity).toStringAsFixed(1)}%)',
                    overflow: TextOverflow.ellipsis,
                    style: DeltaTypography.monoStat(fontSize: 11.5, color: DeltaColors.textLight),
                  ),
                ),
                const SizedBox(width: 8),
                Flexible(
                  child: FittedBox(
                    fit: BoxFit.scaleDown,
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Text(
                          '↑${room.doorCountIn}  ↓${room.doorCountOut}',
                          style: DeltaTypography.monoLabel(fontSize: 11, color: DeltaColors.skyAqua),
                        ),
                        const SizedBox(width: 8),
                        Text(
                          '• ${room.temperature}°C',
                          style: DeltaTypography.monoLabel(fontSize: 11, color: DeltaColors.mustard),
                        ),
                      ],
                    ),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 10),

            // Room-Specific Tactical Dispatch Controls
            Row(
              children: [
                Expanded(
                  child: InkWell(
                    onTap: () {
                      HapticFeedback.lightImpact();
                      _api.dispatchQuickAction(
                        action: 'gate_release',
                        label: 'Reroute flow from ${room.name}',
                        sender: widget.session.name,
                      );
                      ScaffoldMessenger.of(context).hideCurrentSnackBar();
                      ScaffoldMessenger.of(context).showSnackBar(
                        SnackBar(
                          backgroundColor: DeltaColors.surfaceLight,
                          content: Text('⚡ Diverting corridor flow from ${room.name}'),
                          duration: const Duration(seconds: 2),
                        ),
                      );
                    },
                    borderRadius: BorderRadius.circular(6),
                    child: Container(
                      padding: const EdgeInsets.symmetric(vertical: 6),
                      decoration: BoxDecoration(
                        color: DeltaColors.surfaceLight,
                        borderRadius: BorderRadius.circular(6),
                        border: Border.all(color: DeltaColors.cardBorder, width: 1.0),
                      ),
                      child: Center(
                        child: Text(
                          '⚡ REROUTE FLOW',
                          style: DeltaTypography.microCaps(color: DeltaColors.skyAqua),
                        ),
                      ),
                    ),
                  ),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: InkWell(
                    onTap: () {
                      HapticFeedback.lightImpact();
                      _api.dispatchQuickAction(
                        action: 'security_post',
                        label: 'Marshal to ${room.name}',
                        sender: widget.session.name,
                      );
                      ScaffoldMessenger.of(context).hideCurrentSnackBar();
                      ScaffoldMessenger.of(context).showSnackBar(
                        SnackBar(
                          backgroundColor: DeltaColors.surfaceLight,
                          content: Text('👮 Marshalling nearest safety volunteer to ${room.name}'),
                          duration: const Duration(seconds: 2),
                        ),
                      );
                    },
                    borderRadius: BorderRadius.circular(6),
                    child: Container(
                      padding: const EdgeInsets.symmetric(vertical: 6),
                      decoration: BoxDecoration(
                        color: DeltaColors.surfaceLight,
                        borderRadius: BorderRadius.circular(6),
                        border: Border.all(color: DeltaColors.cardBorder, width: 1.0),
                      ),
                      child: Center(
                        child: Text(
                          '👮 DISPATCH TEAM',
                          style: DeltaTypography.microCaps(color: DeltaColors.mustard),
                        ),
                      ),
                    ),
                  ),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }

  // ==========================================
  // TAB 2: INCIDENT TASK DISPATCH BOARD
  // ==========================================
  Widget _buildTasksTab() {
    final filteredTasks = _tasks.where((t) {
      if (_taskFilter == 'URGENT' && !t.isUrgent) return false;
      if (_taskFilter == 'CLAIMED' && !t.isClaimed) return false;
      if (_taskFilter == 'RESOLVED' && !t.isResolved) return false;
      if (_taskSearchQuery.isNotEmpty) {
        final matchesTitle = t.title.toLowerCase().contains(_taskSearchQuery);
        final matchesLocation = t.location.toLowerCase().contains(_taskSearchQuery);
        final matchesAssignee = t.assignedTo?.toLowerCase().contains(_taskSearchQuery) ?? false;
        if (!matchesTitle && !matchesLocation && !matchesAssignee) return false;
      }
      return true;
    }).toList();

    final urgentCount = _tasks.where((t) => t.isUrgent).length;
    final claimedCount = _tasks.where((t) => t.isClaimed).length;
    final resolvedCount = _tasks.where((t) => t.isResolved).length;

    return Scaffold(
      backgroundColor: Colors.transparent,
      floatingActionButton: FloatingActionButton.extended(
        backgroundColor: DeltaColors.voltLime,
        foregroundColor: DeltaColors.voltDarkText,
        elevation: 0,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(6),
        ),
        onPressed: _showCreateTaskDialog,
        icon: const Icon(Icons.add_task_outlined, color: DeltaColors.voltDarkText),
        label: Text(
          'DISPATCH TASK',
          style: DeltaTypography.kvMono(
            fontSize: 12,
            fontWeight: FontWeight.w700,
            color: DeltaColors.voltDarkText,
            letterSpacing: 0.6,
          ),
        ),
      ),
      body: RefreshIndicator(
        onRefresh: _loadInitialData,
        color: DeltaColors.voltLime,
        child: ListView(
          padding: const EdgeInsets.all(16),
          children: [
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Expanded(
                  child: Text(
                    'FIELD INCIDENT QUEUE',
                    style: DeltaTypography.titleLarge(
                      color: DeltaColors.textLight,
                    ),
                    overflow: TextOverflow.ellipsis,
                  ),
                ),
                const SizedBox(width: 8),
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                  decoration: BoxDecoration(
                    color: DeltaColors.subcard,
                    borderRadius: BorderRadius.circular(6),
                    border: Border.all(color: DeltaColors.cardBorder, width: 1.0),
                  ),
                  child: Text(
                    '${_tasks.length} TOTAL',
                    style: DeltaTypography.kvMono(
                      fontSize: 10.5,
                      fontWeight: FontWeight.w700,
                      color: DeltaColors.voltLime,
                    ),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 12),

            // Real-Time Incident Search Bar
            Container(
              decoration: BoxDecoration(
                color: DeltaColors.card,
                borderRadius: BorderRadius.circular(8),
                border: Border.all(color: DeltaColors.cardBorder, width: 1.0),
              ),
              child: TextField(
                controller: _taskSearchController,
                onChanged: (q) => setState(() => _taskSearchQuery = q.trim().toLowerCase()),
                style: DeltaTypography.body(color: DeltaColors.textLight, fontSize: 13),
                decoration: InputDecoration(
                  hintText: 'Search incidents by title, room, or assignee...',
                  hintStyle: DeltaTypography.bodyMuted(fontSize: 12),
                  prefixIcon: const Icon(Icons.search_outlined, color: DeltaColors.textMuted, size: 18),
                  suffixIcon: _taskSearchQuery.isNotEmpty
                      ? IconButton(
                          icon: const Icon(Icons.close, size: 16, color: DeltaColors.textMuted),
                          onPressed: () {
                            _taskSearchController.clear();
                            setState(() => _taskSearchQuery = '');
                          },
                        )
                      : null,
                  border: InputBorder.none,
                  contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
                ),
              ),
            ),
            const SizedBox(height: 12),

            // Filter Tabs Row
            Container(
              decoration: const BoxDecoration(
                border: Border(
                  bottom: BorderSide(color: DeltaColors.cardBorder, width: 1.0),
                ),
              ),
              child: SingleChildScrollView(
                scrollDirection: Axis.horizontal,
                child: Row(
                  children: [
                    _buildTaskFilterChip('ALL', 'ALL (${_tasks.length})', Icons.list_alt_outlined),
                    const SizedBox(width: 4),
                    _buildTaskFilterChip('URGENT', 'URGENT ($urgentCount)', Icons.local_fire_department_outlined),
                    const SizedBox(width: 4),
                    _buildTaskFilterChip('CLAIMED', 'CLAIMED ($claimedCount)', Icons.pan_tool_outlined),
                    const SizedBox(width: 4),
                    _buildTaskFilterChip('RESOLVED', 'RESOLVED ($resolvedCount)', Icons.check_circle_outline),
                  ],
                ),
              ),
            ),
            const SizedBox(height: 16),

            if (filteredTasks.isEmpty)
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 40),
                child: Center(
                  child: Column(
                    children: [
                      const Icon(Icons.task_alt_outlined, size: 48, color: DeltaColors.textMuted),
                      const SizedBox(height: 8),
                      Text(
                        _taskSearchQuery.isNotEmpty
                            ? 'No incidents matching "$_taskSearchQuery"'
                            : 'No incidents matching $_taskFilter filter.',
                        style: DeltaTypography.bodyMuted(fontSize: 13),
                      ),
                    ],
                  ),
                ),
              )
            else
              ...filteredTasks.map((task) => _buildEnhancedTaskCard(task)),
            const SizedBox(height: 80),
          ],
        ),
      ),
    );
  }

  Widget _buildTaskFilterChip(String filterKey, String label, IconData icon) {
    final isSelected = _taskFilter == filterKey;
    return GestureDetector(
      onTap: () {
        HapticFeedback.selectionClick();
        setState(() => _taskFilter = filterKey);
      },
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 9),
        decoration: BoxDecoration(
          color: isSelected ? DeltaColors.voltLime.withValues(alpha: 0.08) : Colors.transparent,
          border: Border(
            bottom: BorderSide(
              color: isSelected ? DeltaColors.voltLime : Colors.transparent,
              width: 2.0,
            ),
          ),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(
              icon,
              size: 13,
              color: isSelected ? DeltaColors.voltLime : DeltaColors.textMuted,
            ),
            const SizedBox(width: 5),
            Text(
              label,
              style: DeltaTypography.kvMono(
                fontSize: 10.5,
                fontWeight: isSelected ? FontWeight.w700 : FontWeight.w600,
                color: isSelected ? DeltaColors.voltLime : DeltaColors.textMuted,
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildEnhancedTaskCard(TaskItem task) {
    final isUrgent = task.isUrgent;
    final isClaimed = task.isClaimed;
    final isResolved = task.isResolved;

    final Color urgencyLeftBorderColor = isResolved
        ? DeltaColors.nominal
        : isUrgent
            ? DeltaColors.critical
            : isClaimed
                ? DeltaColors.voltLime
                : DeltaColors.cardBorder;

    return Container(
      margin: const EdgeInsets.only(bottom: 12),
      decoration: BoxDecoration(
        color: DeltaColors.card,
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: DeltaColors.cardBorder, width: 1.0),
      ),
      child: ClipRRect(
        borderRadius: BorderRadius.circular(7),
        child: IntrinsicHeight(
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Container(width: 3.0, color: urgencyLeftBorderColor),
              Expanded(
                child: Padding(
                  padding: const EdgeInsets.all(14),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        mainAxisAlignment: MainAxisAlignment.spaceBetween,
                        children: [
                          Container(
                            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                            decoration: BoxDecoration(
                              color: isUrgent
                                  ? DeltaColors.critical.withValues(alpha: 0.14)
                                  : DeltaColors.subcard,
                              borderRadius: BorderRadius.circular(4),
                              border: Border.all(
                                color: isUrgent
                                    ? DeltaColors.critical.withValues(alpha: 0.5)
                                    : DeltaColors.cardBorder,
                                width: 1.0,
                              ),
                            ),
                            child: Row(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                if (isUrgent) ...[
                                  const Icon(Icons.warning_amber_outlined, size: 12, color: DeltaColors.critical),
                                  const SizedBox(width: 4),
                                ],
                                Text(
                                  task.severity.toUpperCase(),
                                  style: DeltaTypography.kvMono(
                                    fontSize: 10,
                                    fontWeight: FontWeight.w700,
                                    color: isUrgent ? DeltaColors.critical : DeltaColors.textMuted,
                                  ),
                                ),
                              ],
                            ),
                          ),
                          Container(
                            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                            decoration: BoxDecoration(
                              color: isResolved
                                  ? DeltaColors.nominal.withValues(alpha: 0.14)
                                  : isClaimed
                                      ? DeltaColors.voltLime.withValues(alpha: 0.12)
                                      : DeltaColors.subcard,
                              borderRadius: BorderRadius.circular(4),
                              border: Border.all(
                                color: isResolved
                                    ? DeltaColors.nominal.withValues(alpha: 0.45)
                                    : isClaimed
                                        ? DeltaColors.voltLime.withValues(alpha: 0.45)
                                        : DeltaColors.cardBorder,
                                width: 1.0,
                              ),
                            ),
                            child: Text(
                              task.status.toUpperCase(),
                              style: DeltaTypography.kvMono(
                                fontSize: 10,
                                fontWeight: FontWeight.w700,
                                color: isResolved
                                    ? DeltaColors.nominal
                                    : isClaimed
                                        ? DeltaColors.voltLime
                                        : DeltaColors.textLight,
                              ),
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 10),
                      Text(
                        task.title,
                        style: DeltaTypography.titleMedium(
                          color: DeltaColors.textLight,
                        ),
                      ),
                      const SizedBox(height: 6),
                      Row(
                        children: [
                          const Icon(Icons.location_on_outlined, size: 14, color: DeltaColors.textMuted),
                          const SizedBox(width: 4),
                          Flexible(
                            child: Text(
                              task.location,
                              style: DeltaTypography.bodyMuted(fontSize: 12),
                              overflow: TextOverflow.ellipsis,
                            ),
                          ),
                          if (task.assignedTo != null) ...[
                            const SizedBox(width: 12),
                            const Icon(Icons.person_outline, size: 14, color: DeltaColors.voltLime),
                            const SizedBox(width: 4),
                            Flexible(
                              child: Text(
                                task.assignedTo!,
                                style: DeltaTypography.kvMono(
                                  fontSize: 11.5,
                                  fontWeight: FontWeight.w600,
                                  color: DeltaColors.voltLime,
                                ),
                                overflow: TextOverflow.ellipsis,
                              ),
                            ),
                          ],
                        ],
                      ),
                      const SizedBox(height: 14),

                      // Action Buttons
                      if (!isResolved) ...[
                        Row(
                          children: [
                            if (!isClaimed) ...[
                              Expanded(
                                child: SizedBox(
                                  height: 38,
                                  child: ElevatedButton.icon(
                                    style: ElevatedButton.styleFrom(
                                      backgroundColor: DeltaColors.voltLime,
                                      foregroundColor: DeltaColors.voltDarkText,
                                      elevation: 0,
                                      padding: const EdgeInsets.symmetric(horizontal: 8),
                                      shape: RoundedRectangleBorder(
                                        borderRadius: BorderRadius.circular(6),
                                      ),
                                    ),
                                    icon: const Icon(Icons.pan_tool_outlined, size: 15),
                                    label: Text(
                                      'CLAIM TASK',
                                      overflow: TextOverflow.ellipsis,
                                      style: DeltaTypography.kvMono(
                                        fontSize: 11,
                                        fontWeight: FontWeight.w700,
                                        color: DeltaColors.voltDarkText,
                                      ),
                                    ),
                                    onPressed: () => _handleClaimTask(task),
                                  ),
                                ),
                              ),
                              const SizedBox(width: 8),
                            ],
                            Expanded(
                              child: SizedBox(
                                height: 38,
                                child: ElevatedButton.icon(
                                  style: ElevatedButton.styleFrom(
                                    backgroundColor: isClaimed ? DeltaColors.voltLime : DeltaColors.subcard,
                                    foregroundColor: isClaimed ? DeltaColors.voltDarkText : DeltaColors.textLight,
                                    elevation: 0,
                                    padding: const EdgeInsets.symmetric(horizontal: 8),
                                    side: isClaimed
                                        ? BorderSide.none
                                        : const BorderSide(color: Color(0x26FFFFFF), width: 1.0),
                                    shape: RoundedRectangleBorder(
                                      borderRadius: BorderRadius.circular(6),
                                    ),
                                  ),
                                  icon: Icon(
                                    Icons.check_circle_outline,
                                    size: 15,
                                    color: isClaimed ? DeltaColors.voltDarkText : DeltaColors.nominal,
                                  ),
                                  label: Text(
                                    'MARK RESOLVED',
                                    overflow: TextOverflow.ellipsis,
                                    style: DeltaTypography.kvMono(
                                      fontSize: 11,
                                      fontWeight: FontWeight.w700,
                                      color: isClaimed ? DeltaColors.voltDarkText : DeltaColors.textLight,
                                    ),
                                  ),
                                  onPressed: () => _handleResolveTask(task),
                                ),
                              ),
                            ),
                          ],
                        ),
                      ],
                    ],
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  // ==========================================
  // TAB 3: WALKIE-TALKIE MESH HUD
  // ==========================================
  Widget _buildWalkieTalkieTab() {
    final quickVoiceMessages = [
      'All primary venue exits verified clear.',
      'Requesting logistics support at Turing Main Stage.',
      'Crowd pressure building at Gate A. Requesting marshal relay.',
      'Medical first-aid responder on standby at Central Command.',
    ];

    return ListView(
      padding: const EdgeInsets.fromLTRB(16, 16, 16, 96),
      children: [
        Row(
          mainAxisAlignment: MainAxisAlignment.spaceBetween,
          children: [
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    'TACTICAL WALKIE MESH',
                    style: DeltaTypography.titleLarge(
                      color: Colors.white,
                    ),
                    overflow: TextOverflow.ellipsis,
                  ),
                  Text(
                    'Encrypted low-latency tactical radio dispatch',
                    style: DeltaTypography.bodyMuted(fontSize: 11),
                    overflow: TextOverflow.ellipsis,
                  ),
                ],
              ),
            ),
            const SizedBox(width: 8),
            NeubrutalistBadge(
              label: 'MESH CH $_activeChannel',
              backgroundColor: DeltaColors.voltLime,
              textColor: DeltaColors.voltDarkText,
            ),
          ],
        ),
        const SizedBox(height: 16),

        // Channel Selector
        NeubrutalistCard(
          backgroundColor: DeltaColors.card,
          radius: 8,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text('ACTIVE RADIO CHANNEL:', style: DeltaTypography.kvMono(fontSize: 10, fontWeight: FontWeight.w700, color: DeltaColors.textMuted)),
              const SizedBox(height: 8),
              IntrinsicHeight(
                child: Row(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Expanded(child: _buildChannelPill('CH 1: OPS • 4', '1')),
                    const SizedBox(width: 6),
                    Expanded(child: _buildChannelPill('CH 2: SEC • 2', '2')),
                    const SizedBox(width: 6),
                    Expanded(child: _buildChannelPill('CH 3: MED • 1', '3')),
                    const SizedBox(width: 6),
                    Expanded(child: _buildChannelPill('CH 4: AV • 3', '4')),
                  ],
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 18),

        // PTT Big Broadcast Trigger Card (relative overflow-hidden bg-[#121215] border border-white/[0.08] rounded-lg)
        Container(
          decoration: BoxDecoration(
            color: DeltaColors.card,
            borderRadius: BorderRadius.circular(8),
            border: Border.all(color: DeltaColors.cardBorder, width: 1.0),
          ),
          clipBehavior: Clip.antiAlias,
          child: Stack(
            children: [
              Positioned.fill(
                child: IgnorePointer(
                  child: RepaintBoundary(
                    child: _KineticAcousticCanvas(isBroadcasting: _isBroadcasting),
                  ),
                ),
              ),
              SizedBox(
                width: double.infinity,
                child: SelectionContainer.disabled(
                  child: Padding(
                    padding: const EdgeInsets.symmetric(vertical: 24, horizontal: 20),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.center,
                      children: [
                        // 16-Band Waveform Visualizer
                        AudioWaveformVisualizer(
                          isBroadcasting: _isBroadcasting,
                          barColor: _isBroadcasting ? DeltaColors.critical : DeltaColors.voltLime,
                        ),
                        const SizedBox(height: 20),

                        // Interactive PTT Mic Button (touch-none select-none, pointer-events-none waves)
                        SizedBox(
                          width: 140,
                          height: 140,
                          child: AnimatedBuilder(
                            animation: _pttAnim,
                            builder: (context, child) {
                              return Stack(
                                alignment: Alignment.center,
                                clipBehavior: Clip.none,
                                children: [
                                  if (_isBroadcasting) ...[
                                    // Outer pulse ring
                                    IgnorePointer(
                                      child: Container(
                                        width: 98 + (38 * _pttAnim.value),
                                        height: 98 + (38 * _pttAnim.value),
                                        decoration: BoxDecoration(
                                          shape: BoxShape.circle,
                                          border: Border.all(
                                            color: DeltaColors.voltLime.withValues(alpha: (1.0 - _pttAnim.value).clamp(0.0, 1.0)),
                                            width: 2.0,
                                          ),
                                        ),
                                      ),
                                    ),
                                    // Inner pulse ring
                                    IgnorePointer(
                                      child: Container(
                                        width: 98 + (18 * _pttAnim.value),
                                        height: 98 + (18 * _pttAnim.value),
                                        decoration: BoxDecoration(
                                          shape: BoxShape.circle,
                                          border: Border.all(
                                            color: DeltaColors.critical.withValues(alpha: (0.85 - 0.5 * _pttAnim.value).clamp(0.0, 1.0)),
                                            width: 1.5,
                                          ),
                                        ),
                                      ),
                                    ),
                                  ],
                                  child!,
                                ],
                              );
                            },
                            child: GestureDetector(
                              behavior: HitTestBehavior.opaque,
                              onVerticalDragStart: (_) {},
                              child: Listener(
                                behavior: HitTestBehavior.opaque,
                                onPointerDown: (_) {
                                  HapticFeedback.heavyImpact();
                                  if (mounted) setState(() => _isBroadcasting = true);
                                },
                                onPointerUp: (_) async {
                                  HapticFeedback.mediumImpact();
                                  if (!_isBroadcasting) return;
                                  if (mounted) setState(() => _isBroadcasting = false);
                                  try {
                                    await _api.broadcastVoice(
                                      sender: widget.session.name,
                                      channel: _activeChannel,
                                      text: 'Live radio transmission from ${widget.session.name}',
                                    );
                                  } catch (_) {
                                    if (mounted) {
                                      final localTransmission = VoiceTransmission(
                                        channel: _activeChannel,
                                        speaker: widget.session.name,
                                        message: 'Live radio transmission from ${widget.session.name} (Offline Mesh)',
                                        timestamp: DateTime.now(),
                                        waveform: [0.3, 0.7, 0.9, 0.4, 0.2, 0.8, 0.5, 0.3],
                                      );
                                      setState(() {
                                        _voiceTransmissions.insert(0, localTransmission);
                                        if (_voiceTransmissions.length > 50) _voiceTransmissions.removeLast();
                                      });
                                    }
                                  }
                                },
                                onPointerCancel: (_) {
                                  if (mounted) setState(() => _isBroadcasting = false);
                                },
                                child: AnimatedScale(
                                  scale: _isBroadcasting ? 0.95 : 1.0,
                                  duration: const Duration(milliseconds: 100),
                                  curve: Curves.easeOut,
                                  child: Container(
                                    width: 102,
                                    height: 102,
                                    padding: const EdgeInsets.all(5),
                                    decoration: BoxDecoration(
                                      shape: BoxShape.circle,
                                      color: DeltaColors.subcard,
                                      border: Border.all(
                                        color: _isBroadcasting ? DeltaColors.critical : DeltaColors.voltLime,
                                        width: 2.5,
                                      ),
                                      boxShadow: [
                                        BoxShadow(
                                          color: (_isBroadcasting ? DeltaColors.critical : DeltaColors.voltLime).withValues(alpha: 0.28),
                                          blurRadius: 18,
                                          spreadRadius: 1,
                                        ),
                                      ],
                                    ),
                                    child: Container(
                                      decoration: BoxDecoration(
                                        shape: BoxShape.circle,
                                        color: _isBroadcasting ? DeltaColors.critical : DeltaColors.voltLime,
                                      ),
                                      child: Icon(
                                        _isBroadcasting ? Icons.graphic_eq : Icons.mic,
                                        size: 42,
                                        color: _isBroadcasting ? Colors.white : DeltaColors.voltDarkText,
                                      ),
                                    ),
                                  ),
                                ),
                              ),
                            ),
                          ),
                        ),
                        const SizedBox(height: 16),
                        Text(
                          _isBroadcasting ? 'TRANSMITTING LIVE RADIO...' : 'HOLD / TAP TO BROADCAST',
                          textAlign: TextAlign.center,
                          style: DeltaTypography.kvMono(
                            fontSize: 13,
                            fontWeight: FontWeight.w800,
                            color: _isBroadcasting ? DeltaColors.voltLime : DeltaColors.textLight,
                            letterSpacing: 0.5,
                          ),
                        ),
                        const SizedBox(height: 4),
                        Text(
                          'Transmits encrypted voice burst to all channel $_activeChannel marshals',
                          textAlign: TextAlign.center,
                          style: GoogleFonts.inter(fontSize: 11, color: DeltaColors.textMuted),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 18),

        // Quick Tactical Voice Callouts (grid-cols-2 gap-2 with 01-04 monospace prefixes in #BEF264)
        Text(
          '1-TAP RADIO PHRASES:',
          style: DeltaTypography.kvMono(fontSize: 10, fontWeight: FontWeight.w700, color: DeltaColors.textMuted),
        ),
        const SizedBox(height: 8),
        for (int rowStart = 0; rowStart < quickVoiceMessages.length; rowStart += 2) ...[
          if (rowStart > 0) const SizedBox(height: 8),
          IntrinsicHeight(
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                for (int col = 0; col < 2; col++) ...[
                  if (col > 0) const SizedBox(width: 8),
                  if (rowStart + col < quickVoiceMessages.length)
                    Expanded(
                      child: _buildQuickPhraseTile(
                        index: rowStart + col,
                        msg: quickVoiceMessages[rowStart + col],
                      ),
                    )
                  else
                    const Expanded(child: SizedBox.shrink()),
                ],
              ],
            ),
          ),
        ],
        const SizedBox(height: 24),

        // Transmission Feed
        Text(
          'TRANSMISSION FEED LOG',
          style: DeltaTypography.titleMedium(color: Colors.white),
        ),
        const SizedBox(height: 10),

        if (_voiceTransmissions.isEmpty)
          Container(
            padding: const EdgeInsets.all(16),
            decoration: Neubrutalism.boxDecoration(color: DeltaColors.card, radius: 8),
            child: Text(
              'No voice transmissions recorded yet. Tap microphone or select phrase above.',
              style: DeltaTypography.bodyMuted(fontSize: 12),
            ),
          )
        else
          ..._voiceTransmissions.map((v) => Container(
                margin: const EdgeInsets.only(bottom: 8),
                padding: const EdgeInsets.all(12),
                decoration: Neubrutalism.boxDecoration(color: DeltaColors.card, radius: 8),
                child: Row(
                  children: [
                    Container(
                      padding: const EdgeInsets.all(7),
                      decoration: BoxDecoration(
                        color: DeltaColors.subcard,
                        borderRadius: BorderRadius.circular(6),
                        border: Border.all(color: DeltaColors.cardBorder, width: 1.0),
                      ),
                      child: const Icon(Icons.volume_up, color: DeltaColors.voltLime, size: 16),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Row(
                            mainAxisAlignment: MainAxisAlignment.spaceBetween,
                            children: [
                              Expanded(
                                child: Text(
                                  '${v.speaker} (CH ${v.channel})',
                                  overflow: TextOverflow.ellipsis,
                                  style: DeltaTypography.kvMono(fontSize: 11, fontWeight: FontWeight.w700, color: DeltaColors.voltLime),
                                ),
                              ),
                              const SizedBox(width: 8),
                              Text(
                                '${v.timestamp.hour.toString().padLeft(2, '0')}:${v.timestamp.minute.toString().padLeft(2, '0')}',
                                style: DeltaTypography.kvMono(fontSize: 10, fontWeight: FontWeight.w600, color: DeltaColors.textMuted),
                              ),
                            ],
                          ),
                          const SizedBox(height: 3),
                          Text(v.message, style: DeltaTypography.body(fontSize: 12.5, color: Colors.white)),
                        ],
                      ),
                    ),
                  ],
                ),
              )),
      ],
    );
  }

  Widget _buildQuickPhraseTile({required int index, required String msg}) {
    final prefix = (index + 1).toString().padLeft(2, '0');
    return _KineticPhraseTile(
      prefix: prefix,
      msg: msg,
      onTap: () async {
        HapticFeedback.lightImpact();
        try {
          await _api.broadcastVoice(
            sender: widget.session.name,
            channel: _activeChannel,
            text: msg,
          );
        } catch (_) {
          if (mounted) {
            final localTransmission = VoiceTransmission(
              channel: _activeChannel,
              speaker: widget.session.name,
              message: '$msg (Offline Mesh)',
              timestamp: DateTime.now(),
              waveform: [0.4, 0.8, 0.6, 0.5, 0.7],
            );
            setState(() {
              _voiceTransmissions.insert(0, localTransmission);
              if (_voiceTransmissions.length > 50) _voiceTransmissions.removeLast();
            });
          }
        }
        if (mounted) {
          ScaffoldMessenger.of(context).hideCurrentSnackBar();
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
              backgroundColor: DeltaColors.card,
              content: Text(
                'Dispatched to Channel $_activeChannel: "$msg"',
                style: DeltaTypography.bodyBold(color: Colors.white, fontSize: 11.5),
              ),
              duration: const Duration(seconds: 2),
            ),
          );
        }
      },
    );
  }

  Widget _buildChannelPill(String title, String chNum) {
    final isSelected = _activeChannel == chNum;
    return GestureDetector(
      onTap: () {
        HapticFeedback.selectionClick();
        setState(() => _activeChannel = chNum);
      },
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 100),
        padding: const EdgeInsets.symmetric(vertical: 9, horizontal: 4),
        decoration: BoxDecoration(
          color: isSelected
              ? DeltaColors.voltLime.withValues(alpha: 0.10)
              : DeltaColors.subcard,
          borderRadius: BorderRadius.circular(6),
          border: Border.all(
            color: isSelected ? DeltaColors.voltLime : DeltaColors.cardBorder,
            width: isSelected ? 1.2 : 1.0,
          ),
        ),
        child: Center(
          child: FittedBox(
            fit: BoxFit.scaleDown,
            child: Text(
              title,
              maxLines: 1,
              style: DeltaTypography.kvMono(
                fontSize: 9.5,
                fontWeight: FontWeight.w800,
                color: isSelected ? DeltaColors.voltLime : const Color(0xFFA1A1AA),
              ),
            ),
          ),
        ),
      ),
    );
  }

  // ==========================================
  // TAB 4: BADGE SCANNER & ACCESS CONTROL
  // ==========================================
  Widget _buildClearanceTierTile({
    required String tierLabel,
    required String code,
    required IconData icon,
    required Color accentColor,
  }) {
    final isSelected = _scannerCodeController.text.trim() == code;
    return Expanded(
      child: Material(
        color: Colors.transparent,
        child: InkWell(
          borderRadius: BorderRadius.circular(6),
          onTap: () => setState(() => _scannerCodeController.text = code),
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 9),
            decoration: BoxDecoration(
              color: isSelected ? DeltaColors.voltLime.withValues(alpha: 0.09) : DeltaColors.subcard,
              borderRadius: BorderRadius.circular(6),
              border: Border.all(
                color: isSelected ? DeltaColors.voltLime : DeltaColors.cardBorder,
                width: 1.0,
              ),
            ),
            child: Row(
              children: [
                Icon(icon, size: 14, color: isSelected ? DeltaColors.voltLime : accentColor),
                const SizedBox(width: 7),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Text(
                        tierLabel,
                        style: DeltaTypography.kvMono(
                          fontSize: 10,
                          fontWeight: FontWeight.w700,
                          color: isSelected ? DeltaColors.voltLime : DeltaColors.textLight,
                        ),
                        overflow: TextOverflow.ellipsis,
                      ),
                      Text(
                        code,
                        style: DeltaTypography.kvMono(
                          fontSize: 9.5,
                          color: DeltaColors.textMuted,
                        ),
                        overflow: TextOverflow.ellipsis,
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  MobileScannerController _createQrController() {
    return MobileScannerController(
      detectionSpeed: DetectionSpeed.normal,
      detectionTimeoutMs: 250,
      torchEnabled: _torchEnabled,
      autoStart: true,
    );
  }

  void _onTabSelected(int index) {
    if (index == _currentTabIndex) return;
    setState(() {
      _currentTabIndex = index;
      if (index == 3 && _cameraActive && !_isWidgetTestEnv) {
        _qrCameraController ??= _createQrController();
      } else if (index != 3 && _qrCameraController != null) {
        _qrCameraController?.dispose().ignore();
        _qrCameraController = null;
        _torchEnabled = false;
      }
    });
  }

  void _toggleScannerTorch() {
    HapticFeedback.selectionClick();
    final next = !_torchEnabled;
    setState(() => _torchEnabled = next);
    final ctrl = _qrCameraController;
    if (ctrl != null && ctrl.value.isRunning) {
      ctrl.toggleTorch().catchError((_) {});
    }
  }

  void _toggleCameraFeed() {
    HapticFeedback.selectionClick();
    setState(() {
      _cameraActive = !_cameraActive;
      if (_cameraActive && _currentTabIndex == 3 && !_isWidgetTestEnv) {
        _qrCameraController ??= _createQrController();
      } else {
        _qrCameraController?.dispose().ignore();
        _qrCameraController = null;
        _torchEnabled = false;
      }
    });
  }

  String _extractBadgeCodeFromQr(String raw) {
    final trimmed = raw.trim();
    if (trimmed.isEmpty) return '';
    try {
      final decoded = jsonDecode(trimmed);
      if (decoded is Map) {
        for (final key in ['code', 'ticketId', 'badgeId', 'id']) {
          final val = decoded[key]?.toString().trim();
          if (val != null && val.isNotEmpty) return val;
        }
      }
    } catch (_) {}
    final uri = Uri.tryParse(trimmed);
    if (uri != null && uri.queryParameters.isNotEmpty) {
      for (final key in ['code', 'badge', 'ticket', 'id']) {
        final val = uri.queryParameters[key]?.trim();
        if (val != null && val.isNotEmpty) return val;
      }
    }
    return trimmed;
  }

  void _onBarcodeDetected(BarcodeCapture capture) {
    if (!mounted || _isVerifyingQr || _currentTabIndex != 3) return;
    String? rawValue;
    for (final barcode in capture.barcodes) {
      final candidate = (barcode.rawValue ?? barcode.displayValue)?.trim();
      if (candidate != null && candidate.isNotEmpty) {
        rawValue = candidate;
        break;
      }
    }
    if (rawValue == null || rawValue.isEmpty) return;

    final now = DateTime.now();
    if (rawValue == _lastScannedRawQr &&
        _lastQrScanAt != null &&
        now.difference(_lastQrScanAt!) < const Duration(milliseconds: 1800)) {
      return;
    }

    _lastScannedRawQr = rawValue;
    _lastQrScanAt = now;
    final extractedCode = _extractBadgeCodeFromQr(rawValue);
    _scannerCodeController.text = extractedCode;
    _verifyEnteredBadgeCode(extractedCode, rawPayload: rawValue);
  }

  Future<void> _verifyEnteredBadgeCode(String enteredCode, {String? rawPayload}) async {
    final clean = enteredCode.trim();
    if (clean.isEmpty) {
      ScaffoldMessenger.of(context).hideCurrentSnackBar();
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Please enter or select a badge code to verify.')),
      );
      return;
    }
    if (_isVerifyingQr) return;

    HapticFeedback.mediumImpact();
    setState(() => _isVerifyingQr = true);
    try {
      final res = await _api.verifyBadge(code: clean, scannedBy: widget.session.name);
      if (mounted) {
        setState(() {
          _lastScannedBadge = res;
          _decodedQrRawPayload = rawPayload;
          _totalGateCheckins++;
          _isVerifyingQr = false;
        });
      }
    } catch (e) {
      if (mounted) {
        setState(() => _isVerifyingQr = false);
        ScaffoldMessenger.of(context).hideCurrentSnackBar();
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Badge verification error: $e')),
        );
      }
    }
  }

  Widget _buildBadgeScannerTab() {
    return ListView(
      padding: const EdgeInsets.all(16),
      children: [
        Row(
          mainAxisAlignment: MainAxisAlignment.spaceBetween,
          children: [
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    'BADGE SCANNER DECK',
                    style: DeltaTypography.titleLarge(
                      color: DeltaColors.textLight,
                    ),
                    overflow: TextOverflow.ellipsis,
                  ),
                  Text(
                    'Anti-tamper holographic attendee pass validation',
                    style: DeltaTypography.bodyMuted(fontSize: 11),
                    overflow: TextOverflow.ellipsis,
                  ),
                ],
              ),
            ),
            const SizedBox(width: 8),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
              decoration: BoxDecoration(
                color: DeltaColors.subcard,
                borderRadius: BorderRadius.circular(6),
                border: Border.all(color: DeltaColors.cardBorder, width: 1.0),
              ),
              child: Text(
                '$_totalGateCheckins CHECK-INS',
                style: DeltaTypography.kvMono(
                  fontSize: 10.5,
                  fontWeight: FontWeight.w700,
                  color: DeltaColors.voltLime,
                ),
              ),
            ),
          ],
        ),
        const SizedBox(height: 16),

        // Kinetic Volt Optical Lidar Scanner Deck
        Container(
          padding: const EdgeInsets.all(16),
          decoration: BoxDecoration(
            color: DeltaColors.card,
            borderRadius: BorderRadius.circular(8),
            border: Border.all(color: DeltaColors.cardBorder, width: 1.0),
          ),
          child: Column(
            children: [
              ClipRRect(
                borderRadius: BorderRadius.circular(8),
                child: Container(
                  height: 224,
                  width: double.infinity,
                  decoration: BoxDecoration(
                    color: DeltaColors.canvas,
                    borderRadius: BorderRadius.circular(8),
                    border: Border.all(color: DeltaColors.cardBorder, width: 1.0),
                  ),
                  child: Stack(
                    children: [
                      // Live Camera Feed (only mounted when SCAN tab is active on device)
                      if (_currentTabIndex == 3 &&
                          _cameraActive &&
                          !_isWidgetTestEnv &&
                          _qrCameraController != null)
                        Positioned.fill(
                          child: MobileScanner(
                            controller: _qrCameraController!,
                            fit: BoxFit.cover,
                            tapToFocus: true,
                            onDetect: _onBarcodeDetected,
                            placeholderBuilder: (_) => Center(
                              child: Column(
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  Icon(
                                    Icons.qr_code_2,
                                    size: 64,
                                    color: DeltaColors.textMuted.withValues(alpha: 0.25),
                                  ),
                                  const SizedBox(height: 6),
                                  Text(
                                    'INITIALIZING OPTICAL FEED...',
                                    style: DeltaTypography.kvMono(
                                      fontSize: 9.5,
                                      color: DeltaColors.textDim,
                                    ),
                                  ),
                                ],
                              ),
                            ),
                            errorBuilder: (ctx, error) => Container(
                              color: DeltaColors.canvas,
                              alignment: Alignment.center,
                              padding: const EdgeInsets.all(16),
                              child: Column(
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  const Icon(Icons.videocam_off_outlined, color: DeltaColors.critical, size: 28),
                                  const SizedBox(height: 6),
                                  Text(
                                    'CAMERA ACCESS: ${error.errorCode.name.toUpperCase()}',
                                    textAlign: TextAlign.center,
                                    style: DeltaTypography.kvMono(
                                      fontSize: 10,
                                      fontWeight: FontWeight.w700,
                                      color: DeltaColors.critical,
                                    ),
                                  ),
                                  const SizedBox(height: 8),
                                  InkWell(
                                    onTap: () {
                                      setState(() {
                                        _qrCameraController?.dispose().ignore();
                                        _qrCameraController = _createQrController();
                                      });
                                    },
                                    borderRadius: BorderRadius.circular(6),
                                    child: Container(
                                      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
                                      decoration: BoxDecoration(
                                        color: DeltaColors.voltLime,
                                        borderRadius: BorderRadius.circular(6),
                                      ),
                                      child: Text(
                                        'RETRY CAMERA',
                                        style: DeltaTypography.kvMono(
                                          fontSize: 9.5,
                                          fontWeight: FontWeight.w800,
                                          color: DeltaColors.voltDarkText,
                                        ),
                                      ),
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          ),
                        )
                      else
                        Center(
                          child: Icon(
                            Icons.qr_code_2,
                            size: 80,
                            color: DeltaColors.textMuted.withValues(alpha: 0.22),
                          ),
                        ),
                      // Pointer-events-none Lidar dot-grid overlay
                      const Positioned.fill(
                        child: IgnorePointer(
                          child: CustomPaint(
                            painter: _KineticLidarDotGridPainter(),
                          ),
                        ),
                      ),
                      // Sharp 2px #BEF264 L-shaped corner brackets
                      Positioned.fill(
                        child: IgnorePointer(
                          child: Padding(
                            padding: const EdgeInsets.all(10.0),
                            child: CustomPaint(
                              painter: ReticleCornerPainter(
                                color: _torchEnabled ? DeltaColors.nominal : DeltaColors.voltLime,
                                cornerLength: 18.0,
                              ),
                            ),
                          ),
                        ),
                      ),
                      // Sweeping Kinetic Laser Beam
                      AnimatedBuilder(
                        animation: _scannerAnim,
                        builder: (context, _) {
                          return Positioned(
                            top: 224 * _scanLinePosition.value,
                            left: 0,
                            right: 0,
                            child: IgnorePointer(
                              child: Container(
                                height: 2.0,
                                decoration: BoxDecoration(
                                  color: DeltaColors.voltLime,
                                  boxShadow: [
                                    BoxShadow(
                                      color: DeltaColors.voltLime.withValues(alpha: 0.35),
                                      blurRadius: 6,
                                      spreadRadius: 0.5,
                                    ),
                                  ],
                                ),
                              ),
                            ),
                          );
                        },
                      ),
                      if (!_isWidgetTestEnv)
                        Positioned(
                          top: 10,
                          left: 10,
                          child: InkWell(
                            onTap: _toggleCameraFeed,
                            borderRadius: BorderRadius.circular(6),
                            child: Container(
                              padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                              decoration: BoxDecoration(
                                color: _cameraActive
                                    ? DeltaColors.nominal.withValues(alpha: 0.16)
                                    : const Color(0xE60A0A0B),
                                borderRadius: BorderRadius.circular(6),
                                border: Border.all(
                                  color: _cameraActive ? DeltaColors.nominal : DeltaColors.pillBorder,
                                  width: 1.0,
                                ),
                              ),
                              child: Row(
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  Icon(
                                    _cameraActive ? Icons.videocam_outlined : Icons.videocam_off_outlined,
                                    size: 13,
                                    color: _cameraActive ? DeltaColors.nominal : DeltaColors.textMuted,
                                  ),
                                  const SizedBox(width: 4),
                                  Text(
                                    _cameraActive ? 'LIVE CAM' : 'CAM OFF',
                                    style: DeltaTypography.kvMono(
                                      color: _cameraActive ? DeltaColors.nominal : DeltaColors.textMuted,
                                      fontSize: 9,
                                      fontWeight: FontWeight.w700,
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          ),
                        ),
                      Positioned(
                        top: 10,
                        right: 10,
                        child: InkWell(
                          onTap: _toggleScannerTorch,
                          borderRadius: BorderRadius.circular(6),
                          child: Container(
                            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                            decoration: BoxDecoration(
                              color: _torchEnabled
                                  ? DeltaColors.voltLime.withValues(alpha: 0.14)
                                  : const Color(0xE60A0A0B),
                              borderRadius: BorderRadius.circular(6),
                              border: Border.all(
                                color: _torchEnabled ? DeltaColors.voltLime : DeltaColors.pillBorder,
                                width: 1.0,
                              ),
                            ),
                            child: Row(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                Icon(
                                  _torchEnabled ? Icons.flashlight_on_outlined : Icons.flashlight_off_outlined,
                                  size: 13,
                                  color: _torchEnabled ? DeltaColors.voltLime : DeltaColors.textMuted,
                                ),
                                const SizedBox(width: 4),
                                Text(
                                  _torchEnabled ? 'TORCH ON' : 'TORCH OFF',
                                  style: DeltaTypography.kvMono(
                                    color: _torchEnabled ? DeltaColors.voltLime : DeltaColors.textMuted,
                                    fontSize: 9,
                                    fontWeight: FontWeight.w700,
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ),
                      ),
                      // Dark pill status indicator
                      Positioned(
                        bottom: 10,
                        right: 10,
                        child: Container(
                          padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 4),
                          decoration: BoxDecoration(
                            color: const Color(0xE60A0A0B),
                            borderRadius: BorderRadius.circular(999),
                            border: Border.all(color: DeltaColors.pillBorder, width: 1.0),
                          ),
                          child: Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              PulsingDot(
                                color: _isVerifyingQr ? DeltaColors.nominal : DeltaColors.voltLime,
                                size: 5,
                              ),
                              const SizedBox(width: 6),
                              Text(
                                _isVerifyingQr ? 'DECODING QR...' : 'OPTICAL SCANNER READY',
                                style: DeltaTypography.kvMono(
                                  fontSize: 9,
                                  fontWeight: FontWeight.w700,
                                  color: _isVerifyingQr ? DeltaColors.nominal : DeltaColors.voltLime,
                                  letterSpacing: 0.5,
                                ),
                              ),
                            ],
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              ),
              const SizedBox(height: 14),

              // Code Input & Presets
              TextField(
                controller: _scannerCodeController,
                style: DeltaTypography.kvMono(color: DeltaColors.textLight, fontSize: 14, fontWeight: FontWeight.w600),
                decoration: InputDecoration(
                  filled: true,
                  fillColor: DeltaColors.subcard,
                  prefixIcon: const Icon(Icons.qr_code_outlined, color: DeltaColors.voltLime),
                  hintText: 'e.g. VIP-9941',
                  hintStyle: DeltaTypography.bodyMuted(fontSize: 13),
                  enabledBorder: OutlineInputBorder(
                    borderRadius: BorderRadius.circular(6),
                    borderSide: const BorderSide(color: DeltaColors.cardBorder, width: 1.0),
                  ),
                  focusedBorder: OutlineInputBorder(
                    borderRadius: BorderRadius.circular(6),
                    borderSide: const BorderSide(color: DeltaColors.voltLime, width: 1.2),
                  ),
                  border: OutlineInputBorder(
                    borderRadius: BorderRadius.circular(6),
                    borderSide: const BorderSide(color: DeltaColors.cardBorder, width: 1.0),
                  ),
                ),
              ),
              const SizedBox(height: 12),
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  Expanded(
                    child: Text(
                      'SECURITY CLEARANCE TIERS',
                      overflow: TextOverflow.ellipsis,
                      style: DeltaTypography.microCaps(color: DeltaColors.textMuted, fontSize: 10),
                    ),
                  ),
                  const SizedBox(width: 8),
                  Flexible(
                    child: Text(
                      'RAPID ENTRY QUEUE',
                      overflow: TextOverflow.ellipsis,
                      style: DeltaTypography.kvMono(color: DeltaColors.voltLime, fontSize: 10, fontWeight: FontWeight.w700),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 8),
              Column(
                children: [
                  Row(
                    children: [
                      _buildClearanceTierTile(
                        tierLabel: 'VIP PASS',
                        code: 'DELTA-8492',
                        icon: Icons.star_outline,
                        accentColor: DeltaColors.voltLime,
                      ),
                      const SizedBox(width: 8),
                      _buildClearanceTierTile(
                        tierLabel: 'KEYNOTE',
                        code: 'SPK-1022',
                        icon: Icons.mic_none_outlined,
                        accentColor: DeltaColors.nominal,
                      ),
                    ],
                  ),
                  const SizedBox(height: 8),
                  Row(
                    children: [
                      _buildClearanceTierTile(
                        tierLabel: 'DELEGATE',
                        code: 'DELTA-1024',
                        icon: Icons.badge_outlined,
                        accentColor: DeltaColors.nominal,
                      ),
                      const SizedBox(width: 8),
                      _buildClearanceTierTile(
                        tierLabel: 'CREW',
                        code: 'CREW-0771',
                        icon: Icons.shield_outlined,
                        accentColor: DeltaColors.critical,
                      ),
                    ],
                  ),
                ],
              ),
              const SizedBox(height: 14),
              SizedBox(
                width: double.infinity,
                height: 46,
                child: ElevatedButton.icon(
                  style: ElevatedButton.styleFrom(
                    backgroundColor: DeltaColors.voltLime,
                    foregroundColor: DeltaColors.voltDarkText,
                    elevation: 0,
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(6),
                    ),
                  ),
                  icon: const Icon(Icons.verified_user_outlined, size: 17, color: DeltaColors.voltDarkText),
                  label: Text(
                    'VERIFY & GRANT GATE ENTRY',
                    style: DeltaTypography.kvMono(
                      fontSize: 12,
                      fontWeight: FontWeight.w700,
                      color: DeltaColors.voltDarkText,
                      letterSpacing: 0.5,
                    ),
                  ),
                  onPressed: () => _verifyEnteredBadgeCode(_scannerCodeController.text),
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 20),

        // Holographic Attendee Pass Card Result
        if (_lastScannedBadge != null) ...[
          Container(
            padding: const EdgeInsets.all(16),
            decoration: BoxDecoration(
              color: DeltaColors.card,
              borderRadius: BorderRadius.circular(8),
              border: Border.all(
                color: _lastScannedBadge!.valid ? DeltaColors.nominal : DeltaColors.critical,
                width: 1.2,
              ),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    Expanded(
                      child: Row(
                        children: [
                          Icon(
                            _lastScannedBadge!.valid ? Icons.check_circle_outline : Icons.error_outline,
                            color: _lastScannedBadge!.valid ? DeltaColors.nominal : DeltaColors.critical,
                            size: 20,
                          ),
                          const SizedBox(width: 8),
                          Flexible(
                            child: Text(
                              _lastScannedBadge!.valid ? 'CLEARANCE APPROVED' : 'CLEARANCE DENIED',
                              overflow: TextOverflow.ellipsis,
                              style: DeltaTypography.kvMono(
                                fontSize: 12,
                                fontWeight: FontWeight.w700,
                                color: _lastScannedBadge!.valid ? DeltaColors.nominal : DeltaColors.critical,
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(width: 8),
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                      decoration: BoxDecoration(
                        color: DeltaColors.voltLime,
                        borderRadius: BorderRadius.circular(4),
                      ),
                      child: Text(
                        _lastScannedBadge!.tier,
                        style: DeltaTypography.kvMono(
                          fontSize: 10,
                          fontWeight: FontWeight.w700,
                          color: DeltaColors.voltDarkText,
                        ),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 14),
                Text(
                  _lastScannedBadge!.name,
                  style: DeltaTypography.displayHero(fontSize: 22, color: DeltaColors.textLight),
                ),
                Text(
                  'Credential ID: ${_lastScannedBadge!.ticketId}',
                  style: DeltaTypography.kvMono(fontSize: 12, color: DeltaColors.voltLime),
                ),
                const SizedBox(height: 12),
                const Divider(color: DeltaColors.cardBorder, thickness: 1.0),
                const SizedBox(height: 8),
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    Text('Zone Clearance:', style: DeltaTypography.bodyMuted(fontSize: 12)),
                    const SizedBox(width: 8),
                    Flexible(
                      child: Text(
                        _lastScannedBadge!.allowedZones.join(', '),
                        textAlign: TextAlign.right,
                        overflow: TextOverflow.ellipsis,
                        style: DeltaTypography.kvMono(fontSize: 11, fontWeight: FontWeight.w700, color: DeltaColors.textLight),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 6),
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    Text('Anti-Tamper Seal:', style: DeltaTypography.bodyMuted(fontSize: 12)),
                    const SizedBox(width: 8),
                    Flexible(
                      child: Text(
                        'HMAC-SHA256 VERIFIED',
                        textAlign: TextAlign.right,
                        overflow: TextOverflow.ellipsis,
                        style: DeltaTypography.kvMono(fontSize: 10.5, fontWeight: FontWeight.w700, color: DeltaColors.nominal),
                      ),
                    ),
                  ],
                ),
                if (_decodedQrRawPayload != null &&
                    _decodedQrRawPayload!.trim().toUpperCase() != _lastScannedBadge!.ticketId) ...[
                  const SizedBox(height: 6),
                  Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      Text('Decoded QR:', style: DeltaTypography.bodyMuted(fontSize: 12)),
                      const SizedBox(width: 8),
                      Flexible(
                        child: Text(
                          _decodedQrRawPayload!,
                          textAlign: TextAlign.right,
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                          style: DeltaTypography.kvMono(fontSize: 10.5, fontWeight: FontWeight.w600, color: DeltaColors.textLight),
                        ),
                      ),
                    ],
                  ),
                ],
              ],
            ),
          ),
        ],
        const SizedBox(height: 24),
      ],
    );
  }

  Future<void> _showDiscrepancyDetailsDialog(SecurityDiscrepancy d) async {
    HapticFeedback.lightImpact();
    final sevUpper = d.severity.toUpperCase();
    final isCrit = sevUpper == 'CRITICAL' || sevUpper == 'HIGH';

    await showDialog(
      context: context,
      builder: (ctx) => AlertDialog(
        backgroundColor: const Color(0xFF0F1523),
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(16),
          side: BorderSide(
            color: isCrit ? DeltaColors.dangerRed : DeltaColors.mustard,
            width: 1.5,
          ),
        ),
        title: Row(
          children: [
            Icon(
              isCrit ? Icons.warning_rounded : Icons.info_outline,
              color: isCrit ? DeltaColors.dangerRed : DeltaColors.mustard,
              size: 22,
            ),
            const SizedBox(width: 8),
            Expanded(
              child: Text(
                d.title,
                style: GoogleFonts.outfit(
                  color: Colors.white,
                  fontWeight: FontWeight.w900,
                  fontSize: 15,
                ),
              ),
            ),
          ],
        ),
        content: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                decoration: BoxDecoration(
                  color: (isCrit ? DeltaColors.dangerRed : DeltaColors.mustard).withValues(alpha: 0.2),
                  borderRadius: BorderRadius.circular(6),
                ),
                child: Text(
                  '${d.severity} • ${d.type.replaceAll('_', ' ')}',
                  style: GoogleFonts.spaceGrotesk(
                    fontSize: 10,
                    fontWeight: FontWeight.w800,
                    color: isCrit ? DeltaColors.dangerRed : DeltaColors.mustard,
                  ),
                ),
              ),
              const SizedBox(height: 12),
              Text(
                d.description,
                style: GoogleFonts.spaceGrotesk(fontSize: 12.5, color: const Color(0xFFCBD5E1), height: 1.4),
              ),
              if (d.affectedUser != null || d.roomId != null || d.email != null || d.sessionIds.isNotEmpty) ...[
                const SizedBox(height: 12),
                Container(
                  padding: const EdgeInsets.all(10),
                  decoration: BoxDecoration(
                    color: const Color(0xFF162238),
                    borderRadius: BorderRadius.circular(8),
                    border: Border.all(color: const Color(0xFF222F47)),
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      if (d.affectedUser != null)
                        Text('Target: ${d.affectedUser}', style: GoogleFonts.spaceGrotesk(fontSize: 11, color: Colors.white)),
                      if (d.email != null)
                        Text('Email: ${d.email}', style: GoogleFonts.spaceGrotesk(fontSize: 11, color: DeltaColors.skyAqua)),
                      if (d.roomId != null)
                        Text('Chokepoint: ${d.roomId}', style: GoogleFonts.spaceGrotesk(fontSize: 11, color: DeltaColors.mustard)),
                      if (d.sessionIds.isNotEmpty)
                        Text('Active Tokens: ${d.sessionIds.length}', style: GoogleFonts.spaceGrotesk(fontSize: 10.5, color: DeltaColors.textDim)),
                    ],
                  ),
                ),
              ],
            ],
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx),
            child: Text('DISMISS', style: GoogleFonts.spaceGrotesk(color: DeltaColors.textMuted, fontWeight: FontWeight.bold)),
          ),
          if (d.sessionIds.isNotEmpty && d.sessionIds.length > 1)
            ElevatedButton(
              style: ElevatedButton.styleFrom(
                backgroundColor: DeltaColors.dangerRed,
                foregroundColor: Colors.white,
                shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
              ),
              onPressed: () async {
                Navigator.pop(ctx);
                final dupSessionId = d.sessionIds.last;
                final ok = await _api.revokeSession(
                  sessionId: dupSessionId,
                  reason: 'Automatic Anomaly Resolution: Revoked duplicate session',
                );
                if (mounted) {
                  ScaffoldMessenger.of(context).hideCurrentSnackBar();
                  ScaffoldMessenger.of(context).showSnackBar(
                    SnackBar(
                      content: Text(ok
                          ? '✓ Terminated duplicate session (${dupSessionId.length > 8 ? dupSessionId.substring(0, 8) : dupSessionId}...)'
                          : 'Failed to revoke duplicate session'),
                    ),
                  );
                  await _fetchAdminGovernanceData();
                }
              },
              child: Text('REVOKE DUPLICATE', style: GoogleFonts.spaceGrotesk(fontWeight: FontWeight.bold, fontSize: 11)),
            ),
        ],
      ),
    );
  }

  // ==========================================
  // TAB 5: ADMIN GOVERNANCE & ACTIVE SESSIONS
  // ==========================================
  Widget _buildAdminGovernanceTab() {
    return RefreshIndicator(
      color: DeltaColors.voltLime,
      backgroundColor: DeltaColors.card,
      onRefresh: () => _fetchAdminGovernanceData(),
      child: ListView(
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
        physics: const AlwaysScrollableScrollPhysics(parent: BouncingScrollPhysics()),
        children: [
          // Header Card with Summary
          Container(
            padding: const EdgeInsets.all(16),
            decoration: BoxDecoration(
              color: DeltaColors.card,
              borderRadius: BorderRadius.circular(8),
              border: Border.all(color: DeltaColors.cardBorder, width: 1.0),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    Expanded(
                      child: Row(
                        children: [
                          Container(
                            padding: const EdgeInsets.all(8),
                            decoration: BoxDecoration(
                              color: DeltaColors.subcard,
                              borderRadius: BorderRadius.circular(6),
                              border: Border.all(color: DeltaColors.voltLime.withValues(alpha: 0.35)),
                            ),
                            child: const Icon(Icons.admin_panel_settings_outlined, color: DeltaColors.voltLime, size: 20),
                          ),
                          const SizedBox(width: 10),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  'ADMIN COMMAND & AUDIT',
                                  style: GoogleFonts.inter(
                                    fontSize: 15,
                                    fontWeight: FontWeight.w800,
                                    color: DeltaColors.textLight,
                                    letterSpacing: 0.3,
                                  ),
                                  overflow: TextOverflow.ellipsis,
                                ),
                                Text(
                                  'Session Governance & Remote Force-Logout',
                                  style: GoogleFonts.inter(
                                    fontSize: 11,
                                    color: DeltaColors.textMuted,
                                  ),
                                  overflow: TextOverflow.ellipsis,
                                ),
                              ],
                            ),
                          ),
                        ],
                      ),
                    ),
                    IconButton(
                      icon: _isLoadingAdminSessions
                          ? const SizedBox(
                              width: 16,
                              height: 16,
                              child: CircularProgressIndicator(strokeWidth: 2, color: DeltaColors.voltLime),
                            )
                          : const Icon(Icons.refresh, color: DeltaColors.voltLime, size: 20),
                      tooltip: 'Refresh Active Sessions',
                      onPressed: _isLoadingAdminSessions ? null : () => _fetchAdminGovernanceData(),
                    ),
                  ],
                ),
                const SizedBox(height: 14),
                Row(
                  children: [
                    Expanded(
                      child: Container(
                        padding: const EdgeInsets.all(10),
                        decoration: BoxDecoration(
                          color: DeltaColors.card,
                          borderRadius: BorderRadius.circular(8),
                          border: Border.all(color: DeltaColors.cardBorder, width: 1.0),
                        ),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              'ACTIVE TERMINALS',
                              style: DeltaTypography.microCaps(fontSize: 9, color: DeltaColors.textDim),
                            ),
                            const SizedBox(height: 4),
                            Row(
                              children: [
                                const PulsingDot(color: DeltaColors.nominal, size: 7),
                                const SizedBox(width: 6),
                                Flexible(
                                  child: Text(
                                    '${_adminSessions.length} Connected',
                                    style: DeltaTypography.kvMono(
                                      fontSize: 14,
                                      fontWeight: FontWeight.w800,
                                      color: DeltaColors.textLight,
                                    ),
                                    overflow: TextOverflow.ellipsis,
                                  ),
                                ),
                              ],
                            ),
                          ],
                        ),
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: Container(
                        padding: const EdgeInsets.all(10),
                        decoration: BoxDecoration(
                          color: DeltaColors.card,
                          borderRadius: BorderRadius.circular(8),
                          border: Border.all(
                            color: _adminDiscrepancies.isNotEmpty
                                ? DeltaColors.critical.withValues(alpha: 0.6)
                                : DeltaColors.cardBorder,
                            width: 1.0,
                          ),
                        ),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              'DISCREPANCIES',
                              style: DeltaTypography.microCaps(fontSize: 9, color: DeltaColors.textDim),
                            ),
                            const SizedBox(height: 4),
                            Row(
                              children: [
                                PulsingDot(
                                  color: _adminDiscrepancies.isNotEmpty ? DeltaColors.critical : DeltaColors.nominal,
                                  size: 7,
                                ),
                                const SizedBox(width: 6),
                                Flexible(
                                  child: Text(
                                    _adminDiscrepancies.isNotEmpty ? '${_adminDiscrepancies.length} Anomalies' : '0 Flagged',
                                    style: DeltaTypography.kvMono(
                                      fontSize: 14,
                                      fontWeight: FontWeight.w800,
                                      color: _adminDiscrepancies.isNotEmpty ? DeltaColors.critical : DeltaColors.nominal,
                                    ),
                                    overflow: TextOverflow.ellipsis,
                                  ),
                                ),
                              ],
                            ),
                          ],
                        ),
                      ),
                    ),
                  ],
                ),
              ],
            ),
          ),
          const SizedBox(height: 18),

          // Section 1: Security Audit & Discrepancies Deck
          Row(
            children: [
              const Icon(Icons.verified_user_outlined, size: 14, color: DeltaColors.nominal),
              const SizedBox(width: 6),
              Expanded(
                child: Text(
                  'SECURITY AUDIT & DISCREPANCY DETECTOR',
                  overflow: TextOverflow.ellipsis,
                  style: DeltaTypography.kvMono(
                    fontSize: 10.5,
                    fontWeight: FontWeight.w700,
                    color: DeltaColors.textMuted,
                    letterSpacing: 0.6,
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 10),

          if (_adminDiscrepancies.isEmpty)
            ClipRRect(
              borderRadius: BorderRadius.circular(8),
              child: Container(
                decoration: BoxDecoration(
                  color: DeltaColors.card,
                  borderRadius: BorderRadius.circular(8),
                  border: Border.all(color: DeltaColors.cardBorder, width: 1.0),
                ),
                child: IntrinsicHeight(
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Container(width: 2.5, color: DeltaColors.nominal),
                      Expanded(
                        child: Padding(
                          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
                          child: Row(
                            children: [
                              const Icon(Icons.shield_outlined, color: DeltaColors.nominal, size: 20),
                              const SizedBox(width: 10),
                              Expanded(
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Text(
                                      'Zero Discrepancies Detected',
                                      style: GoogleFonts.inter(
                                        fontWeight: FontWeight.w700,
                                        color: DeltaColors.textLight,
                                        fontSize: 13,
                                      ),
                                    ),
                                    const SizedBox(height: 2),
                                    Text(
                                      'All volunteer terminals verified. No duplicate IPs or unmarshaled chokepoints.',
                                      style: GoogleFonts.inter(fontSize: 11, color: DeltaColors.textMuted),
                                    ),
                                  ],
                                ),
                              ),
                            ],
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            )
          else
            ..._adminDiscrepancies.map((d) {
              final sevUpper = d.severity.toUpperCase();
              final isCrit = sevUpper == 'CRITICAL' || sevUpper == 'HIGH';
              final accent = isCrit ? DeltaColors.critical : DeltaColors.voltLime;
              return Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: InkWell(
                  borderRadius: BorderRadius.circular(8),
                  onTap: () => _showDiscrepancyDetailsDialog(d),
                  child: ClipRRect(
                    borderRadius: BorderRadius.circular(8),
                    child: Container(
                      decoration: BoxDecoration(
                        color: DeltaColors.card,
                        borderRadius: BorderRadius.circular(8),
                        border: Border.all(color: DeltaColors.cardBorder, width: 1.0),
                      ),
                      child: IntrinsicHeight(
                        child: Row(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            Container(width: 2.5, color: accent),
                            Expanded(
                              child: Padding(
                                padding: const EdgeInsets.all(12),
                                child: Row(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Icon(
                                      isCrit ? Icons.warning_amber_rounded : Icons.info_outline,
                                      color: accent,
                                      size: 19,
                                    ),
                                    const SizedBox(width: 10),
                                    Expanded(
                                      child: Column(
                                        crossAxisAlignment: CrossAxisAlignment.start,
                                        children: [
                                          Row(
                                            crossAxisAlignment: CrossAxisAlignment.start,
                                            children: [
                                              Expanded(
                                                child: Text(
                                                  d.title,
                                                  style: GoogleFonts.inter(
                                                    fontWeight: FontWeight.w700,
                                                    color: DeltaColors.textLight,
                                                    fontSize: 12.5,
                                                  ),
                                                ),
                                              ),
                                              const SizedBox(width: 8),
                                              Container(
                                                padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                                                decoration: BoxDecoration(
                                                  color: accent.withValues(alpha: 0.16),
                                                  borderRadius: BorderRadius.circular(4),
                                                ),
                                                child: Text(
                                                  d.type.replaceAll('_', ' '),
                                                  style: DeltaTypography.kvMono(
                                                    fontSize: 8.5,
                                                    fontWeight: FontWeight.w800,
                                                    color: accent,
                                                  ),
                                                ),
                                              ),
                                            ],
                                          ),
                                          const SizedBox(height: 3),
                                          Text(
                                            d.description,
                                            style: GoogleFonts.inter(fontSize: 11, color: DeltaColors.textMuted),
                                          ),
                                        ],
                                      ),
                                    ),
                                    const SizedBox(width: 6),
                                    const Icon(Icons.chevron_right, color: DeltaColors.textDim, size: 18),
                                  ],
                                ),
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                  ),
                ),
              );
            }),

          const SizedBox(height: 20),

          // Section 2: Connected Operators / Hexagonal Orbital Mesh Radar (h-52 = 208px)
          Container(
            height: 208,
            margin: const EdgeInsets.only(bottom: 12),
            decoration: BoxDecoration(
              color: DeltaColors.card,
              borderRadius: BorderRadius.circular(8),
              border: Border.all(color: DeltaColors.cardBorder, width: 1.0),
            ),
            clipBehavior: Clip.antiAlias,
            child: Stack(
              children: [
                Positioned.fill(
                  child: IgnorePointer(
                    child: RepaintBoundary(
                      child: _KineticOrbitalMeshCanvas(
                        nodeCount: _adminSessions.isEmpty ? 6 : _adminSessions.length.clamp(3, 8),
                      ),
                    ),
                  ),
                ),
                Positioned(
                  top: 10,
                  left: 12,
                  right: 12,
                  child: Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      Expanded(
                        child: Row(
                          children: [
                            const Icon(Icons.hub_outlined, size: 14, color: DeltaColors.voltLime),
                            const SizedBox(width: 6),
                            Flexible(
                              child: Text(
                                'OPERATOR MESH RADAR',
                                overflow: TextOverflow.ellipsis,
                                style: DeltaTypography.kvMono(
                                  fontSize: 10,
                                  fontWeight: FontWeight.w700,
                                  color: DeltaColors.textLight,
                                  letterSpacing: 0.5,
                                ),
                              ),
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(width: 8),
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2.5),
                        decoration: BoxDecoration(
                          color: DeltaColors.pillBg,
                          borderRadius: BorderRadius.circular(999),
                          border: Border.all(color: DeltaColors.pillBorder, width: 1.0),
                        ),
                        child: Text(
                          '${_adminSessions.length} ACTIVE',
                          style: DeltaTypography.kvMono(
                            fontSize: 9,
                            fontWeight: FontWeight.w700,
                            color: DeltaColors.voltLime,
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),

          // Active Connected Terminals Roster Header
          Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              Expanded(
                child: Row(
                  children: [
                    const Icon(Icons.devices_outlined, size: 14, color: DeltaColors.voltLime),
                    const SizedBox(width: 6),
                    Expanded(
                      child: Text(
                        'CONNECTED OPERATORS (${_adminSessions.length})',
                        style: DeltaTypography.kvMono(
                          fontSize: 10.5,
                          fontWeight: FontWeight.w700,
                          color: DeltaColors.textMuted,
                          letterSpacing: 0.5,
                        ),
                        overflow: TextOverflow.ellipsis,
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 8),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                decoration: BoxDecoration(
                  color: DeltaColors.critical.withValues(alpha: 0.14),
                  borderRadius: BorderRadius.circular(4),
                  border: Border.all(color: DeltaColors.critical.withValues(alpha: 0.4), width: 0.8),
                ),
                child: Text(
                  'REVOCATION READY',
                  style: DeltaTypography.kvMono(
                    fontSize: 8.5,
                    fontWeight: FontWeight.w800,
                    color: DeltaColors.critical,
                    letterSpacing: 0.4,
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 10),

          if (_isLoadingAdminSessions && _adminSessions.isEmpty)
            Container(
              padding: const EdgeInsets.all(16),
              decoration: BoxDecoration(
                color: DeltaColors.canvas,
                borderRadius: BorderRadius.circular(8),
                border: Border.all(color: DeltaColors.cardBorder, width: 1.0),
              ),
              child: const Center(
                child: DeltaSkeletonLoader(
                  size: 72,
                  label: 'SYNCING OPERATOR MESH...',
                  showSkeletonBars: true,
                ),
              ),
            )
          else if (_adminSessions.isEmpty)
            Container(
              padding: const EdgeInsets.all(24),
              decoration: BoxDecoration(
                color: DeltaColors.card,
                borderRadius: BorderRadius.circular(8),
                border: Border.all(color: DeltaColors.cardBorder, width: 1.0),
              ),
              child: Center(
                child: Column(
                  children: [
                    const Icon(Icons.people_outline, color: DeltaColors.textDim, size: 32),
                    const SizedBox(height: 10),
                    Text(
                      'No other operator sessions registered.',
                      style: GoogleFonts.inter(color: DeltaColors.textMuted, fontSize: 12),
                    ),
                  ],
                ),
              ),
            )
          else
            ..._adminSessions.map((session) {
              final isSelf = session.sessionId == widget.session.sessionId ||
                  session.email.toLowerCase() == widget.session.email.toLowerCase();
              final roleColor = _getRoleColor(session.role);

              return Container(
                margin: const EdgeInsets.only(bottom: 10),
                padding: const EdgeInsets.all(14),
                decoration: BoxDecoration(
                  color: DeltaColors.card,
                  borderRadius: BorderRadius.circular(8),
                  border: Border.all(
                    color: isSelf
                        ? DeltaColors.voltLime.withValues(alpha: 0.45)
                        : DeltaColors.cardBorder,
                    width: 1.0,
                  ),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        CircleAvatar(
                          radius: 16,
                          backgroundColor: DeltaColors.subcard,
                          child: Text(
                            session.name.trim().isNotEmpty ? session.name.trim()[0].toUpperCase() : '?',
                            style: DeltaTypography.kvMono(
                              color: roleColor,
                              fontWeight: FontWeight.w800,
                              fontSize: 13,
                            ),
                          ),
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Row(
                                children: [
                                  Flexible(
                                    child: Text(
                                      session.name,
                                      style: GoogleFonts.inter(
                                        fontSize: 13.5,
                                        fontWeight: FontWeight.w700,
                                        color: DeltaColors.textLight,
                                      ),
                                      overflow: TextOverflow.ellipsis,
                                    ),
                                  ),
                                  if (isSelf) ...[
                                    const SizedBox(width: 6),
                                    Container(
                                      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 1.5),
                                      decoration: BoxDecoration(
                                        color: DeltaColors.voltLime.withValues(alpha: 0.16),
                                        borderRadius: BorderRadius.circular(4),
                                        border: Border.all(color: DeltaColors.voltLime.withValues(alpha: 0.45), width: 0.8),
                                      ),
                                      child: Text(
                                        'THIS DEVICE',
                                        style: DeltaTypography.kvMono(
                                          fontSize: 8.5,
                                          fontWeight: FontWeight.w800,
                                          color: DeltaColors.voltLime,
                                        ),
                                      ),
                                    ),
                                  ],
                                ],
                              ),
                              Text(
                                '${session.email} • ${session.title}',
                                style: GoogleFonts.inter(
                                  fontSize: 11,
                                  color: DeltaColors.textMuted,
                                ),
                                overflow: TextOverflow.ellipsis,
                              ),
                            ],
                          ),
                        ),
                        Container(
                          padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3.5),
                          decoration: BoxDecoration(
                            color: DeltaColors.subcard,
                            borderRadius: BorderRadius.circular(6),
                            border: Border.all(color: roleColor.withValues(alpha: 0.45), width: 1.0),
                          ),
                          child: Text(
                            (session.role.trim().isNotEmpty ? session.role.trim() : 'OPERATOR').toUpperCase(),
                            style: DeltaTypography.kvMono(
                              fontSize: 9,
                              fontWeight: FontWeight.w800,
                              color: roleColor,
                            ),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 10),
                    const Divider(color: DeltaColors.cardBorder, height: 1),
                    const SizedBox(height: 10),

                    // Metadata details (JetBrains Mono tabular numbers)
                    Row(
                      children: [
                        Expanded(
                          flex: 3,
                          child: Row(
                            children: [
                              const Icon(Icons.phone_android_outlined, size: 13, color: DeltaColors.textDim),
                              const SizedBox(width: 4),
                              Expanded(
                                child: Text(
                                  session.deviceModel,
                                  style: DeltaTypography.kvMono(fontSize: 10, fontWeight: FontWeight.w600, color: DeltaColors.textDim),
                                  overflow: TextOverflow.ellipsis,
                                ),
                              ),
                            ],
                          ),
                        ),
                        const SizedBox(width: 8),
                        Flexible(
                          flex: 2,
                          child: Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              const Icon(Icons.wifi, size: 13, color: DeltaColors.textDim),
                              const SizedBox(width: 4),
                              Flexible(
                                child: Text(
                                  session.ip,
                                  style: DeltaTypography.kvMono(fontSize: 10, fontWeight: FontWeight.w600, color: DeltaColors.textDim),
                                  overflow: TextOverflow.ellipsis,
                                ),
                              ),
                            ],
                          ),
                        ),
                        const SizedBox(width: 8),
                        Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            const PulsingDot(color: DeltaColors.nominal, size: 5),
                            const SizedBox(width: 4),
                            Text(
                              '${session.durationMinutes}m active',
                              style: DeltaTypography.kvMono(fontSize: 10, color: DeltaColors.nominal, fontWeight: FontWeight.w700),
                            ),
                          ],
                        ),
                      ],
                    ),
                    const SizedBox(height: 12),

                    // Action buttons
                    Row(
                      children: [
                        Expanded(
                          child: OutlinedButton.icon(
                            style: OutlinedButton.styleFrom(
                              side: BorderSide(
                                color: DeltaColors.critical.withValues(alpha: 0.6),
                                width: 1.0,
                              ),
                              backgroundColor: DeltaColors.critical.withValues(alpha: 0.08),
                              foregroundColor: DeltaColors.critical,
                              padding: const EdgeInsets.symmetric(vertical: 8),
                              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(6)),
                            ),
                            icon: const Icon(Icons.power_settings_new, size: 15),
                            label: Text(
                              isSelf ? 'REVOKE & LOGOUT MY SESSION' : 'FORCE LOGOUT ${session.role.toUpperCase()}',
                              style: DeltaTypography.kvMono(
                                fontSize: 10.5,
                                fontWeight: FontWeight.w800,
                                color: DeltaColors.critical,
                                letterSpacing: 0.3,
                              ),
                            ),
                            onPressed: () => _handleForceRevokeSession(session),
                          ),
                        ),
                      ],
                    ),
                  ],
                ),
              );
            }),
          const SizedBox(height: 30),
        ],
      ),
    );
  }

  Color _getRoleColor(String role) {
    switch (role.toUpperCase().replaceAll('_', ' ').trim()) {
      case 'ADMIN':
      case 'SUPER ADMIN':
        return DeltaColors.mustard;
      case 'COORDINATOR':
      case 'LEAD OPS':
        return DeltaColors.skyAqua;
      case 'SAFETY':
      case 'SAFETY DIRECTOR':
      case 'FIRE MARSHAL':
        return DeltaColors.coralRed;
      case 'VOLUNTEER':
      default:
        return DeltaColors.neonCyan;
    }
  }
}

/// Cyberpunk Reticle Corner Painter for Optical Scanner Viewfinder
class _KineticLidarDotGridPainter extends CustomPainter {
  const _KineticLidarDotGridPainter();

  @override
  void paint(Canvas canvas, Size size) {
    final dotPaint = Paint()
      ..color = Colors.white.withValues(alpha: 0.14)
      ..style = PaintingStyle.fill;
    final accentPaint = Paint()
      ..color = DeltaColors.voltLime.withValues(alpha: 0.22)
      ..style = PaintingStyle.fill;

    const double spacing = 14.0;
    for (double y = spacing * 0.5; y < size.height; y += spacing) {
      for (double x = spacing * 0.5; x < size.width; x += spacing) {
        final isIntersection = ((x / spacing).round() % 3 == 0) && ((y / spacing).round() % 3 == 0);
        canvas.drawCircle(
          Offset(x, y),
          isIntersection ? 1.25 : 0.75,
          isIntersection ? accentPaint : dotPaint,
        );
      }
    }
  }

  @override
  bool shouldRepaint(covariant _KineticLidarDotGridPainter oldDelegate) => false;
}

class ReticleCornerPainter extends CustomPainter {
  final Color color;
  final double cornerLength;

  ReticleCornerPainter({required this.color, this.cornerLength = 16.0});

  @override
  void paint(Canvas canvas, Size size) {
    final paint = Paint()
      ..color = color
      ..strokeWidth = 2.0
      ..strokeCap = StrokeCap.square
      ..style = PaintingStyle.stroke;

    // Top Left
    canvas.drawLine(const Offset(0, 0), Offset(cornerLength, 0), paint);
    canvas.drawLine(const Offset(0, 0), Offset(0, cornerLength), paint);

    // Top Right
    canvas.drawLine(Offset(size.width, 0), Offset(size.width - cornerLength, 0), paint);
    canvas.drawLine(Offset(size.width, 0), Offset(size.width, cornerLength), paint);

    // Bottom Left
    canvas.drawLine(Offset(0, size.height), Offset(cornerLength, size.height), paint);
    canvas.drawLine(Offset(0, size.height), Offset(0, size.height - cornerLength), paint);

    // Bottom Right
    canvas.drawLine(Offset(size.width, size.height), Offset(size.width - cornerLength, size.height), paint);
    canvas.drawLine(Offset(size.width, size.height), Offset(size.width, size.height - cornerLength), paint);
  }

  @override
  bool shouldRepaint(covariant ReticleCornerPainter oldDelegate) {
    return oldDelegate.color != color || oldDelegate.cornerLength != cornerLength;
  }
}

/// 60fps Isometric Wireframe Radar Canvas Overlay for Venue Blueprint
class _KineticRadarCanvas extends StatefulWidget {
  final List<RoomTelemetry> rooms;

  const _KineticRadarCanvas({required this.rooms});

  @override
  State<_KineticRadarCanvas> createState() => _KineticRadarCanvasState();
}

class _KineticRadarCanvasState extends State<_KineticRadarCanvas> with SingleTickerProviderStateMixin {
  late final AnimationController _controller;

  @override
  void initState() {
    super.initState();
    _controller = AnimationController(
      vsync: this,
      duration: const Duration(seconds: 4),
    )..repeat();
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return AnimatedBuilder(
      animation: _controller,
      builder: (context, _) {
        return CustomPaint(
          painter: _KineticRadarPainter(
            progress: _controller.value,
            rooms: widget.rooms,
          ),
        );
      },
    );
  }
}

class _KineticRadarPainter extends CustomPainter {
  final double progress;
  final List<RoomTelemetry> rooms;

  _KineticRadarPainter({required this.progress, required this.rooms});

  @override
  void paint(Canvas canvas, Size size) {
    if (size.isEmpty) return;
    final gridPaint = Paint()
      ..color = Colors.white.withValues(alpha: 0.05)
      ..strokeWidth = 1.0;

    // 1. Isometric wireframe grid
    const double stepX = 32.0;
    const double slope = 0.55;
    for (double x = -size.height / slope; x < size.width + size.height / slope; x += stepX) {
      canvas.drawLine(
        Offset(x, 0),
        Offset(x + size.height / slope, size.height),
        gridPaint,
      );
      canvas.drawLine(
        Offset(x, size.height),
        Offset(x + size.height / slope, 0),
        gridPaint,
      );
    }

    // Horizontal tactical scan line
    final scanY = (progress * size.height) % size.height;
    final scanPaint = Paint()
      ..shader = LinearGradient(
        begin: Alignment.topCenter,
        end: Alignment.bottomCenter,
        colors: [
          Colors.transparent,
          DeltaColors.voltLime.withValues(alpha: 0.14),
          Colors.transparent,
        ],
      ).createShader(Rect.fromLTWH(0, scanY - 18, size.width, 36));
    canvas.drawRect(Rect.fromLTWH(0, scanY - 18, size.width, 36), scanPaint);

    // 2. Pulsing zone indicators (#BEF264 nominal, #FF453A chokepoint)
    final anchors = <Offset>[
      Offset(size.width * 0.28, size.height * 0.42),
      Offset(size.width * 0.76, size.height * 0.42),
      Offset(size.width * 0.20, size.height * 0.78),
      Offset(size.width * 0.50, size.height * 0.78),
      Offset(size.width * 0.80, size.height * 0.78),
    ];

    for (int i = 0; i < anchors.length; i++) {
      final isCritical = i < rooms.length &&
          (rooms[i].currentDensity >= 80 || rooms[i].status.toUpperCase() == 'CRITICAL');
      final color = isCritical ? DeltaColors.critical : DeltaColors.voltLime;
      final pulsePhase = (progress + i * 0.2) % 1.0;
      final radius = 8.0 + pulsePhase * 22.0;
      final alpha = (1.0 - pulsePhase) * (isCritical ? 0.55 : 0.35);

      canvas.drawCircle(
        anchors[i],
        radius,
        Paint()
          ..color = color.withValues(alpha: alpha)
          ..style = PaintingStyle.stroke
          ..strokeWidth = 1.4,
      );
      canvas.drawCircle(
        anchors[i],
        3.0,
        Paint()..color = color.withValues(alpha: 0.75),
      );
    }

    // 3. Volt-lime directional swarm flow arrows between sectors
    final flowPaths = <List<Offset>>[
      [anchors[0], anchors[1]],
      [anchors[0], anchors[3]],
      [anchors[3], anchors[4]],
      [anchors[2], anchors[3]],
    ];

    final pathPaint = Paint()
      ..color = DeltaColors.voltLime.withValues(alpha: 0.26)
      ..strokeWidth = 1.2
      ..style = PaintingStyle.stroke;

    for (int pIdx = 0; pIdx < flowPaths.length; pIdx++) {
      final start = flowPaths[pIdx][0];
      final end = flowPaths[pIdx][1];
      canvas.drawLine(start, end, pathPaint);

      final t = (progress + pIdx * 0.25) % 1.0;
      final pos = Offset.lerp(start, end, t)!;
      final angle = math.atan2(end.dy - start.dy, end.dx - start.dx);
      _drawSwarmArrow(canvas, pos, angle, DeltaColors.voltLime.withValues(alpha: 0.85));
    }
  }

  void _drawSwarmArrow(Canvas canvas, Offset center, double angle, Color color) {
    const double len = 6.0;
    const double spread = 0.55;
    final p1 = Offset(
      center.dx - len * math.cos(angle - spread),
      center.dy - len * math.sin(angle - spread),
    );
    final p2 = Offset(
      center.dx - len * math.cos(angle + spread),
      center.dy - len * math.sin(angle + spread),
    );
    final arrowPaint = Paint()
      ..color = color
      ..strokeWidth = 1.8
      ..strokeCap = StrokeCap.round
      ..style = PaintingStyle.stroke;
    canvas.drawLine(p1, center, arrowPaint);
    canvas.drawLine(p2, center, arrowPaint);
  }

  @override
  bool shouldRepaint(covariant _KineticRadarPainter oldDelegate) {
    return oldDelegate.progress != progress || oldDelegate.rooms.length != rooms.length;
  }
}

/// 60fps Hexagonal Orbital Mesh Radar Canvas for Admin Operator Mesh Panel
class _KineticOrbitalMeshCanvas extends StatefulWidget {
  final int nodeCount;

  const _KineticOrbitalMeshCanvas({required this.nodeCount});

  @override
  State<_KineticOrbitalMeshCanvas> createState() => _KineticOrbitalMeshCanvasState();
}

class _KineticOrbitalMeshCanvasState extends State<_KineticOrbitalMeshCanvas> with SingleTickerProviderStateMixin {
  late final AnimationController _controller;

  @override
  void initState() {
    super.initState();
    _controller = AnimationController(
      vsync: this,
      duration: const Duration(seconds: 5),
    )..repeat();
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return AnimatedBuilder(
      animation: _controller,
      builder: (context, _) {
        return CustomPaint(
          painter: _KineticOrbitalMeshPainter(
            progress: _controller.value,
            nodeCount: widget.nodeCount,
          ),
        );
      },
    );
  }
}

class _KineticOrbitalMeshPainter extends CustomPainter {
  final double progress;
  final int nodeCount;

  _KineticOrbitalMeshPainter({required this.progress, required this.nodeCount});

  @override
  void paint(Canvas canvas, Size size) {
    if (size.isEmpty) return;
    final center = Offset(size.width * 0.5, size.height * 0.54);
    final maxRadius = math.min(size.width, size.height) * 0.40;

    final hexPaint = Paint()
      ..color = Colors.white.withValues(alpha: 0.07)
      ..strokeWidth = 1.0
      ..style = PaintingStyle.stroke;

    // 1. Concentric hexagonal orbital rings
    for (final factor in [0.42, 0.72, 1.0]) {
      _drawHexagon(canvas, center, maxRadius * factor, hexPaint);
    }

    // Subtle radar sweep beam
    final sweepAngle = progress * 2 * math.pi;
    final sweepPaint = Paint()
      ..shader = SweepGradient(
        startAngle: 0.0,
        endAngle: math.pi / 3,
        colors: [
          Colors.transparent,
          DeltaColors.voltLime.withValues(alpha: 0.14),
        ],
        transform: GradientRotation(sweepAngle),
      ).createShader(Rect.fromCircle(center: center, radius: maxRadius));
    canvas.drawCircle(center, maxRadius, sweepPaint);

    // 2. Orbital operator nodes + dashed links + animated packet pulses
    final count = nodeCount.clamp(3, 8);
    final dashPaint = Paint()
      ..color = Colors.white.withValues(alpha: 0.16)
      ..strokeWidth = 1.0
      ..style = PaintingStyle.stroke;

    for (int i = 0; i < count; i++) {
      final angle = -math.pi / 2 + (2 * math.pi * i / count);
      final orbitR = (i % 2 == 0) ? maxRadius : maxRadius * 0.74;
      final nodePos = Offset(
        center.dx + orbitR * math.cos(angle),
        center.dy + orbitR * math.sin(angle),
      );

      // Dashed link from DELTA CORE to satellite node
      _drawDashedLine(canvas, center, nodePos, dashPaint);

      // Animated packet pulse along link
      final packetT = (progress * 1.5 + i / count) % 1.0;
      final packetPos = Offset.lerp(center, nodePos, packetT)!;
      canvas.drawCircle(
        packetPos,
        4.2,
        Paint()..color = DeltaColors.voltLime.withValues(alpha: 0.25),
      );
      canvas.drawCircle(
        packetPos,
        2.0,
        Paint()..color = DeltaColors.voltLime,
      );

      // Satellite node ring + core
      canvas.drawCircle(
        nodePos,
        5.5,
        Paint()
          ..color = DeltaColors.nominal.withValues(alpha: 0.25)
          ..style = PaintingStyle.fill,
      );
      canvas.drawCircle(
        nodePos,
        3.0,
        Paint()..color = DeltaColors.nominal,
      );
    }

    // 3. Central #BEF264 DELTA CORE hexagonal node
    final corePulse = 0.5 + 0.5 * math.sin(progress * 2 * math.pi);
    _drawHexagon(
      canvas,
      center,
      20.0 + corePulse * 4.0,
      Paint()
        ..color = DeltaColors.voltLime.withValues(alpha: 0.22)
        ..style = PaintingStyle.stroke
        ..strokeWidth = 1.5,
    );
    _drawHexagon(
      canvas,
      center,
      15.0,
      Paint()
        ..color = DeltaColors.voltLime
        ..style = PaintingStyle.fill,
    );

    final textPainter = TextPainter(
      text: TextSpan(
        text: 'DELTA CORE',
        style: DeltaTypography.kvMono(
          fontSize: 8.5,
          fontWeight: FontWeight.w800,
          color: DeltaColors.voltLime,
          letterSpacing: 0.6,
        ),
      ),
      textDirection: TextDirection.ltr,
    )..layout();
    textPainter.paint(
      canvas,
      Offset(center.dx - textPainter.width / 2, center.dy + 20),
    );
  }

  void _drawHexagon(Canvas canvas, Offset center, double radius, Paint paint) {
    final path = Path();
    for (int i = 0; i < 6; i++) {
      final angle = -math.pi / 2 + (math.pi / 3) * i;
      final pt = Offset(
        center.dx + radius * math.cos(angle),
        center.dy + radius * math.sin(angle),
      );
      if (i == 0) {
        path.moveTo(pt.dx, pt.dy);
      } else {
        path.lineTo(pt.dx, pt.dy);
      }
    }
    path.close();
    canvas.drawPath(path, paint);
  }

  void _drawDashedLine(Canvas canvas, Offset start, Offset end, Paint paint) {
    const double dashLen = 4.0;
    const double gapLen = 4.0;
    final total = (end - start).distance;
    if (total <= 0) return;
    final dir = (end - start) / total;
    double dist = 0.0;
    while (dist < total) {
      final segEnd = math.min(dist + dashLen, total);
      canvas.drawLine(start + dir * dist, start + dir * segEnd, paint);
      dist += dashLen + gapLen;
    }
  }

  @override
  bool shouldRepaint(covariant _KineticOrbitalMeshPainter oldDelegate) {
    return oldDelegate.progress != progress || oldDelegate.nodeCount != nodeCount;
  }
}

/// 60fps Acoustic Particle & Expanding Shockwave Ring Canvas for PTT Container
class _KineticAcousticCanvas extends StatefulWidget {
  final bool isBroadcasting;

  const _KineticAcousticCanvas({required this.isBroadcasting});

  @override
  State<_KineticAcousticCanvas> createState() => _KineticAcousticCanvasState();
}

class _KineticAcousticCanvasState extends State<_KineticAcousticCanvas> with SingleTickerProviderStateMixin {
  late final AnimationController _controller;

  @override
  void initState() {
    super.initState();
    _controller = AnimationController(
      vsync: this,
      duration: const Duration(seconds: 4),
    )..repeat();
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return AnimatedBuilder(
      animation: _controller,
      builder: (context, _) {
        return CustomPaint(
          painter: _KineticAcousticPainter(
            progress: _controller.value,
            isBroadcasting: widget.isBroadcasting,
          ),
        );
      },
    );
  }
}

class _KineticAcousticPainter extends CustomPainter {
  final double progress;
  final bool isBroadcasting;

  _KineticAcousticPainter({required this.progress, required this.isBroadcasting});

  @override
  void paint(Canvas canvas, Size size) {
    if (size.isEmpty) return;
    final center = Offset(size.width * 0.5, size.height * 0.52);
    final maxR = math.min(size.width, size.height) * 0.48;

    // 1. Expanding #BEF264 shockwave rings around the mic button
    const int ringCount = 3;
    for (int i = 0; i < ringCount; i++) {
      final phase = (progress * (isBroadcasting ? 1.8 : 1.0) + i / ringCount) % 1.0;
      final r = 46.0 + phase * (maxR - 20.0);
      final alpha = (1.0 - phase) * (isBroadcasting ? 0.35 : 0.14);
      canvas.drawCircle(
        center,
        r,
        Paint()
          ..color = DeltaColors.voltLime.withValues(alpha: alpha)
          ..style = PaintingStyle.stroke
          ..strokeWidth = isBroadcasting ? 1.6 : 1.0,
      );
    }

    // 2. Orbiting #BEF264 acoustic particles
    const int particleCount = 14;
    for (int i = 0; i < particleCount; i++) {
      final speed = (i % 2 == 0) ? 1.0 : -0.75;
      final angle = (2 * math.pi * i / particleCount) + progress * 2 * math.pi * speed * (isBroadcasting ? 1.6 : 1.0);
      final orbitRadius = 62.0 + (i % 3) * 24.0 + (isBroadcasting ? 6.0 * math.sin(progress * 4 * math.pi + i) : 0.0);
      final pos = Offset(
        center.dx + orbitRadius * math.cos(angle),
        center.dy + orbitRadius * math.sin(angle) * 0.72,
      );
      final pAlpha = isBroadcasting ? 0.85 : 0.40;
      final pSize = (i % 3 == 0) ? 2.4 : 1.6;
      canvas.drawCircle(
        pos,
        pSize * 2.1,
        Paint()..color = DeltaColors.voltLime.withValues(alpha: pAlpha * 0.25),
      );
      canvas.drawCircle(
        pos,
        pSize,
        Paint()..color = DeltaColors.voltLime.withValues(alpha: pAlpha),
      );
    }
  }

  @override
  bool shouldRepaint(covariant _KineticAcousticPainter oldDelegate) {
    return oldDelegate.progress != progress || oldDelegate.isBroadcasting != isBroadcasting;
  }
}

/// Shared tactile press-scale wrapper (`active:scale-95 duration-100`) for nav tabs and SOS button
class _KineticPressScale extends StatefulWidget {
  final VoidCallback onTap;
  final Widget child;

  const _KineticPressScale({required this.onTap, required this.child});

  @override
  State<_KineticPressScale> createState() => _KineticPressScaleState();
}

class _KineticPressScaleState extends State<_KineticPressScale> {
  bool _pressed = false;

  @override
  Widget build(BuildContext context) {
    return GestureDetector(
      behavior: HitTestBehavior.opaque,
      onTapDown: (_) => setState(() => _pressed = true),
      onTapUp: (_) => setState(() => _pressed = false),
      onTapCancel: () => setState(() => _pressed = false),
      onTap: widget.onTap,
      child: AnimatedScale(
        scale: _pressed ? 0.95 : 1.0,
        duration: const Duration(milliseconds: 100),
        curve: Curves.easeOut,
        child: widget.child,
      ),
    );
  }
}

/// Zero-latency One-Tap Tactical Dispatch button with instant #BEF264 border flash, sweep highlight, and SENT ✓ badge
class _KineticTacticalDispatchCard extends StatefulWidget {
  final String title;
  final IconData icon;
  final Color accentColor;
  final int tapCount;
  final bool showWaterDropFill;
  final bool showSecurityShieldFill;
  final bool showOverflowCrowdFill;
  final bool showCoolingSnowFill;
  final VoidCallback onDispatch;

  const _KineticTacticalDispatchCard({
    required this.title,
    required this.icon,
    required this.accentColor,
    required this.tapCount,
    this.showWaterDropFill = false,
    this.showSecurityShieldFill = false,
    this.showOverflowCrowdFill = false,
    this.showCoolingSnowFill = false,
    required this.onDispatch,
  });

  @override
  State<_KineticTacticalDispatchCard> createState() => _KineticTacticalDispatchCardState();
}

class _KineticTacticalDispatchCardState extends State<_KineticTacticalDispatchCard>
    with SingleTickerProviderStateMixin {
  late final AnimationController _sweepCtrl;
  bool _pressed = false;
  bool _sent = false;
  Timer? _resetTimer;

  @override
  void initState() {
    super.initState();
    _sweepCtrl = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 200),
    );
  }

  @override
  void dispose() {
    _resetTimer?.cancel();
    _sweepCtrl.dispose();
    super.dispose();
  }

  void _triggerInstant() {
    HapticFeedback.lightImpact();
    _resetTimer?.cancel();
    setState(() {
      _pressed = false;
      _sent = true;
    });
    _sweepCtrl.forward(from: 0.0);
    widget.onDispatch();
    _resetTimer = Timer(const Duration(milliseconds: 950), () {
      if (mounted) {
        setState(() => _sent = false);
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    return GestureDetector(
      behavior: HitTestBehavior.opaque,
      onTapDown: (_) => setState(() => _pressed = true),
      onTapCancel: () => setState(() => _pressed = false),
      onTap: _triggerInstant,
      child: AnimatedScale(
        scale: _pressed ? 0.97 : 1.0,
        duration: const Duration(milliseconds: 80),
        curve: Curves.easeOut,
        child: ClipRRect(
          borderRadius: BorderRadius.circular(8),
          child: AnimatedBuilder(
            animation: _sweepCtrl,
            builder: (context, child) {
              final sweepActive = _sweepCtrl.isAnimating;
              final sweepX = -1.0 + 2.4 * _sweepCtrl.value;
              return Container(
                decoration: BoxDecoration(
                  color: DeltaColors.card,
                  borderRadius: BorderRadius.circular(8),
                  border: Border.all(
                    color: _sent ? DeltaColors.voltLime : DeltaColors.cardBorder,
                    width: _sent ? 1.4 : 1.0,
                  ),
                ),
                child: Stack(
                  children: [
                    if (widget.showWaterDropFill)
                      const Positioned.fill(
                        child: IgnorePointer(
                          child: RepaintBoundary(
                            child: _WaterDropFillOverlay(),
                          ),
                        ),
                      ),
                    if (widget.showSecurityShieldFill)
                      const Positioned.fill(
                        child: IgnorePointer(
                          child: RepaintBoundary(
                            child: _SecurityShieldFillOverlay(),
                          ),
                        ),
                      ),
                    if (widget.showOverflowCrowdFill)
                      const Positioned.fill(
                        child: IgnorePointer(
                          child: RepaintBoundary(
                            child: _OverflowCrowdFillOverlay(),
                          ),
                        ),
                      ),
                    if (widget.showCoolingSnowFill)
                      const Positioned.fill(
                        child: IgnorePointer(
                          child: RepaintBoundary(
                            child: _CoolingSnowfallOverlay(),
                          ),
                        ),
                      ),
                    if (sweepActive)
                      Positioned.fill(
                        child: IgnorePointer(
                          child: FractionallySizedBox(
                            alignment: Alignment(sweepX, 0),
                            widthFactor: 0.55,
                            child: DecoratedBox(
                              decoration: BoxDecoration(
                                gradient: LinearGradient(
                                  colors: [
                                    Colors.transparent,
                                    DeltaColors.voltLime.withValues(alpha: 0.22),
                                    Colors.transparent,
                                  ],
                                ),
                              ),
                            ),
                          ),
                        ),
                      ),
                    child!,
                  ],
                ),
              );
            },
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
              child: Row(
                children: [
                  Container(
                    padding: const EdgeInsets.all(6),
                    decoration: BoxDecoration(
                      color: _sent ? DeltaColors.voltLime : widget.accentColor,
                      borderRadius: BorderRadius.circular(6),
                      border: Border.all(color: DeltaColors.cardBorder, width: 1.0),
                    ),
                    child: Icon(
                      _sent ? Icons.check_rounded : widget.icon,
                      color: Colors.black,
                      size: 16,
                    ),
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Column(
                      mainAxisAlignment: MainAxisAlignment.center,
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          widget.title,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: DeltaTypography.kvMono(
                            fontSize: 10.5,
                            fontWeight: FontWeight.w800,
                            color: DeltaColors.textLight,
                          ),
                        ),
                        if (_sent || widget.tapCount > 0)
                          Row(
                            children: [
                              if (_sent) ...[
                                Text(
                                  'SENT ✓',
                                  style: DeltaTypography.kvMono(
                                    fontSize: 9.5,
                                    fontWeight: FontWeight.w800,
                                    color: DeltaColors.voltLime,
                                    letterSpacing: 0.4,
                                  ),
                                ),
                                const SizedBox(width: 5),
                              ],
                              if (widget.tapCount > 0)
                                Container(
                                  padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 1),
                                  decoration: BoxDecoration(
                                    color: DeltaColors.voltLime.withValues(alpha: 0.16),
                                    borderRadius: BorderRadius.circular(3),
                                  ),
                                  child: Text(
                                    '×${widget.tapCount}',
                                    style: DeltaTypography.kvMono(
                                      fontSize: 9,
                                      fontWeight: FontWeight.w800,
                                      color: DeltaColors.voltLime,
                                    ),
                                  ),
                                ),
                            ],
                          ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// 1-Tap Comms Radio Phrase tile with instant 100ms active #BEF264 border and scale feedback
class _KineticPhraseTile extends StatefulWidget {
  final String prefix;
  final String msg;
  final VoidCallback onTap;

  const _KineticPhraseTile({
    required this.prefix,
    required this.msg,
    required this.onTap,
  });

  @override
  State<_KineticPhraseTile> createState() => _KineticPhraseTileState();
}

class _KineticPhraseTileState extends State<_KineticPhraseTile> {
  bool _pressed = false;

  @override
  Widget build(BuildContext context) {
    return GestureDetector(
      behavior: HitTestBehavior.opaque,
      onTapDown: (_) => setState(() => _pressed = true),
      onTapUp: (_) => setState(() => _pressed = false),
      onTapCancel: () => setState(() => _pressed = false),
      onTap: widget.onTap,
      child: AnimatedScale(
        scale: _pressed ? 0.98 : 1.0,
        duration: const Duration(milliseconds: 100),
        curve: Curves.easeOut,
        child: Container(
          padding: const EdgeInsets.all(10),
          decoration: BoxDecoration(
            color: DeltaColors.subcard,
            borderRadius: BorderRadius.circular(6),
            border: Border.all(
              color: _pressed ? DeltaColors.voltLime : DeltaColors.cardBorder,
              width: 1.0,
            ),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceBetween,
                children: [
                  Text(
                    widget.prefix,
                    style: DeltaTypography.kvMono(
                      fontSize: 10.5,
                      fontWeight: FontWeight.w800,
                      color: DeltaColors.voltLime,
                    ),
                  ),
                  const Icon(Icons.north_east_rounded, color: DeltaColors.textDim, size: 12),
                ],
              ),
              const SizedBox(height: 5),
              Text(
                widget.msg,
                maxLines: 3,
                overflow: TextOverflow.ellipsis,
                style: GoogleFonts.inter(
                  fontSize: 11.5,
                  fontWeight: FontWeight.w600,
                  color: DeltaColors.textLight,
                  height: 1.3,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// Drop-by-drop water filling animation overlay for the RESTOCK WATER dispatch box
class _WaterDropFillOverlay extends StatefulWidget {
  const _WaterDropFillOverlay();

  @override
  State<_WaterDropFillOverlay> createState() => _WaterDropFillOverlayState();
}

class _WaterDropFillOverlayState extends State<_WaterDropFillOverlay> with SingleTickerProviderStateMixin {
  late final AnimationController _ctrl;

  static const _drops = <({double start, double end, double xFactor, double fillFrom, double fillTo})>[
    (start: 0.02, end: 0.28, xFactor: 0.56, fillFrom: 0.00, fillTo: 0.34),
    (start: 0.30, end: 0.56, xFactor: 0.76, fillFrom: 0.34, fillTo: 0.67),
    (start: 0.58, end: 0.84, xFactor: 0.40, fillFrom: 0.67, fillTo: 0.94),
  ];

  @override
  void initState() {
    super.initState();
    _ctrl = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 3600),
    )..repeat();
  }

  @override
  void dispose() {
    _ctrl.dispose();
    super.dispose();
  }

  double _waterLevel(double t) {
    if (t >= 0.93) {
      final drainT = ((t - 0.93) / 0.07).clamp(0.0, 1.0);
      return 0.94 * (1.0 - Curves.easeInOut.transform(drainT));
    }
    double level = 0.0;
    for (final d in _drops) {
      final impactStart = d.end - 0.03;
      final impactEnd = d.end + 0.06;
      if (t >= impactEnd) {
        level = d.fillTo;
      } else if (t >= impactStart) {
        final f = ((t - impactStart) / (impactEnd - impactStart)).clamp(0.0, 1.0);
        level = d.fillFrom + (d.fillTo - d.fillFrom) * Curves.easeOut.transform(f);
        break;
      } else {
        break;
      }
    }
    return level;
  }

  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(
      builder: (context, constraints) {
        final w = constraints.maxWidth;
        final h = constraints.maxHeight;
        if (w <= 0 || h <= 0) return const SizedBox.shrink();

        return AnimatedBuilder(
          animation: _ctrl,
          builder: (context, _) {
            final t = _ctrl.value;
            final fillRatio = _waterLevel(t);
            final surfaceY = h * (1.0 - fillRatio);

            return Stack(
              clipBehavior: Clip.hardEdge,
              children: [
                Positioned.fill(
                  child: CustomPaint(
                    painter: _WaterLevelPainter(
                      progress: t,
                      fillRatio: fillRatio,
                      drops: _drops,
                    ),
                  ),
                ),
                for (final d in _drops)
                  if (t >= d.start && t <= d.end)
                    _buildFallingDrop(w, h, surfaceY, t, d),
              ],
            );
          },
        );
      },
    );
  }

  Widget _buildFallingDrop(
    double w,
    double h,
    double surfaceY,
    double t,
    ({double start, double end, double xFactor, double fillFrom, double fillTo}) d,
  ) {
    final localT = ((t - d.start) / (d.end - d.start)).clamp(0.0, 1.0);
    final fallProgress = Curves.easeIn.transform(localT);
    const double dropW = 14.0;
    const double dropH = 18.0;
    final startY = -dropH;
    final targetY = (h * (1.0 - d.fillFrom) - dropH * 0.6).clamp(8.0, h - 6.0);
    final y = startY + (targetY - startY) * fallProgress;
    final opacity = localT > 0.88 ? ((1.0 - localT) / 0.12).clamp(0.0, 1.0) : 1.0;

    return Positioned(
      left: (w * d.xFactor) - (dropW * 0.5),
      top: y,
      child: Opacity(
        opacity: opacity,
        child: Image.asset(
          'assets/images/water_drop.png',
          width: dropW,
          height: dropH,
          fit: BoxFit.contain,
        ),
      ),
    );
  }
}

class _WaterLevelPainter extends CustomPainter {
  final double progress;
  final double fillRatio;
  final List<({double start, double end, double xFactor, double fillFrom, double fillTo})> drops;

  _WaterLevelPainter({
    required this.progress,
    required this.fillRatio,
    required this.drops,
  });

  @override
  void paint(Canvas canvas, Size size) {
    if (size.isEmpty) return;
    final w = size.width;
    final h = size.height;

    if (fillRatio > 0.005) {
      final baseY = h * (1.0 - fillRatio);
      final path = Path()..moveTo(0, h);
      const double amp = 2.6;
      final phase = progress * 6 * math.pi;

      for (double x = 0; x <= w; x += 6) {
        final waveY = baseY + amp * math.sin((x / w) * 2.5 * math.pi + phase);
        path.lineTo(x, waveY.clamp(0.0, h));
      }
      path.lineTo(w, baseY + amp * math.sin(2.5 * math.pi + phase));
      path.lineTo(w, h);
      path.close();

      final fillPaint = Paint()
        ..shader = LinearGradient(
          begin: Alignment.bottomCenter,
          end: Alignment.topCenter,
          colors: [
            const Color(0xFF0284C7).withValues(alpha: 0.34),
            const Color(0xFF38BDF8).withValues(alpha: 0.24),
          ],
        ).createShader(Rect.fromLTWH(0, baseY, w, h - baseY + 1));
      canvas.drawPath(path, fillPaint);

      // Subtle top water meniscus line
      final crestPath = Path();
      for (double x = 0; x <= w; x += 6) {
        final waveY = (baseY + amp * math.sin((x / w) * 2.5 * math.pi + phase)).clamp(0.0, h);
        if (x == 0) {
          crestPath.moveTo(x, waveY);
        } else {
          crestPath.lineTo(x, waveY);
        }
      }
      canvas.drawPath(
        crestPath,
        Paint()
          ..color = const Color(0xFF38BDF8).withValues(alpha: 0.65)
          ..style = PaintingStyle.stroke
          ..strokeWidth = 1.4,
      );
    }

    // Impact ripple ellipse when each drop lands on the water surface
    for (final d in drops) {
      final rippleStart = d.end - 0.02;
      final rippleEnd = d.end + 0.10;
      if (progress >= rippleStart && progress <= rippleEnd) {
        final rt = ((progress - rippleStart) / (rippleEnd - rippleStart)).clamp(0.0, 1.0);
        final cx = w * d.xFactor;
        final cy = (h * (1.0 - d.fillFrom)).clamp(10.0, h - 4.0);
        final rx = 4.0 + rt * 18.0;
        final ry = 1.5 + rt * 4.5;
        canvas.drawOval(
          Rect.fromCenter(center: Offset(cx, cy), width: rx * 2, height: ry * 2),
          Paint()
            ..color = const Color(0xFF7DD3FC).withValues(alpha: (1.0 - rt) * 0.75)
            ..style = PaintingStyle.stroke
            ..strokeWidth = 1.3,
        );
      }
    }
  }

  @override
  bool shouldRepaint(covariant _WaterLevelPainter oldDelegate) {
    return oldDelegate.progress != progress || oldDelegate.fillRatio != fillRatio;
  }
}

/// Protective expanding shield barrier overlay for the DEPLOY SECURITY dispatch box
class _SecurityShieldFillOverlay extends StatefulWidget {
  const _SecurityShieldFillOverlay();

  @override
  State<_SecurityShieldFillOverlay> createState() => _SecurityShieldFillOverlayState();
}

class _SecurityShieldFillOverlayState extends State<_SecurityShieldFillOverlay>
    with SingleTickerProviderStateMixin {
  late final AnimationController _ctrl;

  @override
  void initState() {
    super.initState();
    _ctrl = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 3600),
    )..repeat();
  }

  @override
  void dispose() {
    _ctrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(
      builder: (context, constraints) {
        final w = constraints.maxWidth;
        final h = constraints.maxHeight;
        if (w <= 0 || h <= 0) return const SizedBox.shrink();

        return AnimatedBuilder(
          animation: _ctrl,
          builder: (context, _) {
            final t = _ctrl.value;
            // 0.00..0.55 slowly expands shield over entire box; 0.55..0.85 holds; 0.85..1.00 smoothly fades
            final double coverProgress;
            final double opacity;
            if (t < 0.55) {
              coverProgress = Curves.easeInOutCubic.transform((t / 0.55).clamp(0.0, 1.0));
              opacity = (0.25 + 0.75 * coverProgress).clamp(0.0, 1.0);
            } else if (t < 0.85) {
              coverProgress = 1.0;
              opacity = 1.0;
            } else {
              coverProgress = 1.0;
              final fadeOut = ((t - 0.85) / 0.15).clamp(0.0, 1.0);
              opacity = 1.0 - Curves.easeInOut.transform(fadeOut);
            }

            final emblemSize = math.min(w, h) * (0.48 + 0.44 * coverProgress);

            return Opacity(
              opacity: opacity,
              child: Stack(
                alignment: Alignment.center,
                clipBehavior: Clip.hardEdge,
                children: [
                  Positioned.fill(
                    child: CustomPaint(
                      painter: _SecurityShieldBarrierPainter(
                        coverProgress: coverProgress,
                        pulsePhase: t,
                      ),
                    ),
                  ),
                  Center(
                    child: Opacity(
                      opacity: 0.14 + 0.24 * coverProgress,
                      child: Image.asset(
                        'assets/images/deploy_security.png',
                        width: emblemSize,
                        height: emblemSize,
                        fit: BoxFit.contain,
                      ),
                    ),
                  ),
                ],
              ),
            );
          },
        );
      },
    );
  }
}

class _SecurityShieldBarrierPainter extends CustomPainter {
  final double coverProgress;
  final double pulsePhase;

  _SecurityShieldBarrierPainter({
    required this.coverProgress,
    required this.pulsePhase,
  });

  @override
  void paint(Canvas canvas, Size size) {
    if (size.isEmpty) return;
    final w = size.width;
    final h = size.height;
    final center = Offset(w * 0.5, h * 0.5);
    final maxRadius = math.sqrt(w * w + h * h) * 0.55;
    final currentRadius = maxRadius * coverProgress;

    // 1. Expanding protective shield fill slowly covering the entire box
    if (currentRadius > 1.0) {
      final shieldGrad = Paint()
        ..shader = RadialGradient(
          colors: [
            const Color(0xFF60A5FA).withValues(alpha: 0.26 * coverProgress),
            DeltaColors.voltLime.withValues(alpha: 0.18 * coverProgress),
            const Color(0xFFFACC15).withValues(alpha: 0.12 * coverProgress),
          ],
          stops: const [0.0, 0.65, 1.0],
        ).createShader(Rect.fromCircle(center: center, radius: currentRadius));

      canvas.drawCircle(center, currentRadius, shieldGrad);

      // Leading edge shield barrier wave ring
      canvas.drawCircle(
        center,
        currentRadius,
        Paint()
          ..color = const Color(0xFF60A5FA).withValues(alpha: (1.0 - coverProgress * 0.45) * 0.65)
          ..style = PaintingStyle.stroke
          ..strokeWidth = 1.6,
      );
    }

    // 2. Perimeter security lock shimmer border once the shield covers the box
    if (coverProgress > 0.75) {
      final lockAlpha = ((coverProgress - 0.75) / 0.25).clamp(0.0, 1.0);
      final shimmer = 0.55 + 0.45 * math.sin(pulsePhase * 6 * math.pi);
      final lockRect = RRect.fromRectAndRadius(
        Rect.fromLTWH(1.5, 1.5, w - 3.0, h - 3.0),
        const Radius.circular(7.0),
      );
      canvas.drawRRect(
        lockRect,
        Paint()
          ..color = DeltaColors.voltLime.withValues(alpha: 0.48 * lockAlpha * shimmer)
          ..style = PaintingStyle.stroke
          ..strokeWidth = 1.4,
      );
    }
  }

  @override
  bool shouldRepaint(covariant _SecurityShieldBarrierPainter oldDelegate) {
    return oldDelegate.coverProgress != coverProgress || oldDelegate.pulsePhase != pulsePhase;
  }
}

/// Crowd overflow sweep animation overlay for the OPEN OVERFLOW dispatch box
class _OverflowCrowdFillOverlay extends StatefulWidget {
  const _OverflowCrowdFillOverlay();

  @override
  State<_OverflowCrowdFillOverlay> createState() => _OverflowCrowdFillOverlayState();
}

class _OverflowCrowdFillOverlayState extends State<_OverflowCrowdFillOverlay>
    with SingleTickerProviderStateMixin {
  late final AnimationController _ctrl;

  // Turns light-grey (#E5E5E5) image background transparent while tinting silhouettes glowing overflow orange (#FB923C)
  static const _crowdColorFilter = ColorFilter.matrix(<double>[
    0, 0, 0, 0, 251,
    0, 0, 0, 0, 146,
    0, 0, 0, 0, 60,
    -0.38, -0.38, -0.38, 0, 255,
  ]);

  @override
  void initState() {
    super.initState();
    _ctrl = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 3600),
    )..repeat();
  }

  @override
  void dispose() {
    _ctrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(
      builder: (context, constraints) {
        final w = constraints.maxWidth;
        final h = constraints.maxHeight;
        if (w <= 0 || h <= 0) return const SizedBox.shrink();

        return AnimatedBuilder(
          animation: _ctrl,
          builder: (context, _) {
            final t = _ctrl.value;
            final double coverProgress;
            final double opacity;
            if (t < 0.55) {
              coverProgress = Curves.easeInOutCubic.transform((t / 0.55).clamp(0.0, 1.0));
              opacity = (0.28 + 0.72 * coverProgress).clamp(0.0, 1.0);
            } else if (t < 0.85) {
              coverProgress = 1.0;
              opacity = 1.0;
            } else {
              coverProgress = 1.0;
              final fadeOut = ((t - 0.85) / 0.15).clamp(0.0, 1.0);
              opacity = 1.0 - Curves.easeInOut.transform(fadeOut);
            }

            return Opacity(
              opacity: opacity,
              child: Stack(
                fit: StackFit.expand,
                clipBehavior: Clip.hardEdge,
                children: [
                  Positioned.fill(
                    child: CustomPaint(
                      painter: _OverflowCrowdBarrierPainter(
                        coverProgress: coverProgress,
                        pulsePhase: t,
                      ),
                    ),
                  ),
                  ClipRect(
                    child: Align(
                      alignment: Alignment.centerLeft,
                      widthFactor: coverProgress.clamp(0.02, 1.0),
                      child: SizedBox(
                        width: w,
                        height: h,
                        child: Opacity(
                          opacity: 0.18 + 0.24 * coverProgress,
                          child: ColorFiltered(
                            colorFilter: _crowdColorFilter,
                            child: Image.asset(
                              'assets/images/open_overflow_crowd.png',
                              width: w,
                              height: h,
                              fit: BoxFit.cover,
                              alignment: const Alignment(0.0, -0.05),
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
                ],
              ),
            );
          },
        );
      },
    );
  }
}

class _OverflowCrowdBarrierPainter extends CustomPainter {
  final double coverProgress;
  final double pulsePhase;

  _OverflowCrowdBarrierPainter({
    required this.coverProgress,
    required this.pulsePhase,
  });

  @override
  void paint(Canvas canvas, Size size) {
    if (size.isEmpty) return;
    final w = size.width;
    final h = size.height;
    final sweepW = (w * coverProgress).clamp(0.0, w);

    // 1. Slowly advancing warm amber/orange overflow fill across the box
    if (sweepW > 1.0) {
      final fillRect = Rect.fromLTWH(0, 0, sweepW, h);
      final fillPaint = Paint()
        ..shader = LinearGradient(
          begin: Alignment.centerLeft,
          end: Alignment.centerRight,
          colors: [
            DeltaColors.deepSaffron.withValues(alpha: 0.22 * coverProgress),
            const Color(0xFFFB923C).withValues(alpha: 0.14 * coverProgress),
            DeltaColors.voltLime.withValues(alpha: 0.10 * coverProgress),
          ],
        ).createShader(fillRect);
      canvas.drawRect(fillRect, fillPaint);

      // Leading edge crowd sweep line
      if (coverProgress < 0.99) {
        canvas.drawLine(
          Offset(sweepW, 0),
          Offset(sweepW, h),
          Paint()
            ..color = DeltaColors.deepSaffron.withValues(alpha: 0.65)
            ..strokeWidth = 1.6,
        );
      }
    }

    // 2. Perimeter overflow-open glow shimmer once crowd covers the box
    if (coverProgress > 0.75) {
      final lockAlpha = ((coverProgress - 0.75) / 0.25).clamp(0.0, 1.0);
      final shimmer = 0.55 + 0.45 * math.sin(pulsePhase * 6 * math.pi);
      canvas.drawRRect(
        RRect.fromRectAndRadius(
          Rect.fromLTWH(1.5, 1.5, w - 3.0, h - 3.0),
          const Radius.circular(7.0),
        ),
        Paint()
          ..color = DeltaColors.deepSaffron.withValues(alpha: 0.52 * lockAlpha * shimmer)
          ..style = PaintingStyle.stroke
          ..strokeWidth = 1.4,
      );
    }
  }

  @override
  bool shouldRepaint(covariant _OverflowCrowdBarrierPainter oldDelegate) {
    return oldDelegate.coverProgress != coverProgress || oldDelegate.pulsePhase != pulsePhase;
  }
}

/// Snowfall & rising frost animation overlay for the COOLING BOOST dispatch box
class _CoolingSnowfallOverlay extends StatefulWidget {
  const _CoolingSnowfallOverlay();

  @override
  State<_CoolingSnowfallOverlay> createState() => _CoolingSnowfallOverlayState();
}

class _CoolingSnowfallOverlayState extends State<_CoolingSnowfallOverlay>
    with SingleTickerProviderStateMixin {
  late final AnimationController _ctrl;

  static const _flakes = <({double offset, double xFactor, double size, double driftAmp, double spinTurns})>[
    (offset: 0.00, xFactor: 0.14, size: 15.0, driftAmp: 5.0, spinTurns: 0.45),
    (offset: 0.14, xFactor: 0.36, size: 18.0, driftAmp: 7.0, spinTurns: -0.35),
    (offset: 0.28, xFactor: 0.58, size: 14.0, driftAmp: 6.0, spinTurns: 0.55),
    (offset: 0.42, xFactor: 0.78, size: 17.0, driftAmp: 5.5, spinTurns: -0.50),
    (offset: 0.56, xFactor: 0.25, size: 16.0, driftAmp: 6.5, spinTurns: 0.40),
    (offset: 0.70, xFactor: 0.50, size: 19.0, driftAmp: 7.5, spinTurns: -0.45),
    (offset: 0.84, xFactor: 0.88, size: 15.0, driftAmp: 5.0, spinTurns: 0.50),
  ];

  @override
  void initState() {
    super.initState();
    _ctrl = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 4200),
    )..repeat();
  }

  @override
  void dispose() {
    _ctrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(
      builder: (context, constraints) {
        final w = constraints.maxWidth;
        final h = constraints.maxHeight;
        if (w <= 0 || h <= 0) return const SizedBox.shrink();

        return AnimatedBuilder(
          animation: _ctrl,
          builder: (context, _) {
            final t = _ctrl.value;
            return Stack(
              fit: StackFit.expand,
              clipBehavior: Clip.hardEdge,
              children: [
                Positioned.fill(
                  child: CustomPaint(
                    painter: _CoolingFrostPainter(
                      pulsePhase: t,
                    ),
                  ),
                ),
                for (final f in _flakes) _buildSnowflake(w, h, t, f),
              ],
            );
          },
        );
      },
    );
  }

  Widget _buildSnowflake(
    double w,
    double h,
    double t,
    ({double offset, double xFactor, double size, double driftAmp, double spinTurns}) f,
  ) {
    final fallT = (t + f.offset) % 1.0;
    final y = -f.size + (h + f.size * 1.4) * fallT;
    final dx = math.sin(fallT * 2 * math.pi + f.offset * 8) * f.driftAmp;
    final x = (w * f.xFactor - f.size * 0.5 + dx).clamp(2.0, math.max(2.0, w - f.size - 2.0)).toDouble();
    final flakeAlpha = fallT < 0.12
        ? (fallT / 0.12)
        : (fallT > 0.86 ? ((1.0 - fallT) / 0.14) : 1.0);

    return Positioned(
      left: x,
      top: y,
      child: Opacity(
        opacity: (0.88 * flakeAlpha).clamp(0.0, 1.0),
        child: Transform.rotate(
          angle: fallT * 2 * math.pi * f.spinTurns,
          child: Image.asset(
            'assets/images/cooling_snowflake.png',
            width: f.size,
            height: f.size,
            fit: BoxFit.contain,
          ),
        ),
      ),
    );
  }
}

class _CoolingFrostPainter extends CustomPainter {
  final double pulsePhase;

  _CoolingFrostPainter({
    required this.pulsePhase,
  });

  static const _bgSnowSpecs = <({double xFactor, double offset, double radius, double drift, double alpha})>[
    (xFactor: 0.08, offset: 0.05, radius: 1.4, drift: 4.0, alpha: 0.45),
    (xFactor: 0.20, offset: 0.35, radius: 1.8, drift: 5.0, alpha: 0.55),
    (xFactor: 0.31, offset: 0.65, radius: 1.2, drift: 3.5, alpha: 0.40),
    (xFactor: 0.43, offset: 0.18, radius: 1.6, drift: 4.5, alpha: 0.50),
    (xFactor: 0.54, offset: 0.48, radius: 1.3, drift: 4.0, alpha: 0.42),
    (xFactor: 0.66, offset: 0.78, radius: 1.9, drift: 5.5, alpha: 0.55),
    (xFactor: 0.77, offset: 0.12, radius: 1.4, drift: 3.8, alpha: 0.45),
    (xFactor: 0.89, offset: 0.55, radius: 1.7, drift: 4.2, alpha: 0.50),
    (xFactor: 0.15, offset: 0.82, radius: 1.2, drift: 3.0, alpha: 0.38),
    (xFactor: 0.48, offset: 0.90, radius: 1.5, drift: 4.2, alpha: 0.48),
    (xFactor: 0.62, offset: 0.25, radius: 1.3, drift: 3.6, alpha: 0.44),
    (xFactor: 0.83, offset: 0.40, radius: 1.6, drift: 4.5, alpha: 0.52),
  ];

  @override
  void paint(Canvas canvas, Size size) {
    if (size.isEmpty) return;
    final w = size.width;
    final h = size.height;

    // Continuous background snowfall particles drifting down across the dark card
    for (final p in _bgSnowSpecs) {
      final fall = (pulsePhase * 1.0 + p.offset) % 1.0;
      final px = w * p.xFactor + math.sin(fall * 2 * math.pi + p.offset * 6) * p.drift;
      final py = -3.0 + (h + 6.0) * fall;
      canvas.drawCircle(
        Offset(px, py),
        p.radius,
        Paint()..color = const Color(0xFFE0F2FE).withValues(alpha: p.alpha),
      );
    }
  }

  @override
  bool shouldRepaint(covariant _CoolingFrostPainter oldDelegate) {
    return oldDelegate.pulsePhase != pulsePhase;
  }
}
