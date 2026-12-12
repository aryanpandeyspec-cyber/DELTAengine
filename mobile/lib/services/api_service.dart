import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';
import '../models/models.dart';

class AuthException implements Exception {
  final String message;
  final int statusCode;
  AuthException(this.message, {this.statusCode = 401});
  @override
  String toString() => message;
}

class ApiService {
  static final ApiService _instance = ApiService._internal();
  factory ApiService() => _instance;
  ApiService._internal();

  static const Duration _defaultTimeout = Duration(milliseconds: 3000);

  // Configurable base URL for testing on Desktop, Android Emulator (10.0.2.2), or physical device
  String _baseUrl = 'http://127.0.0.1:3000';
  String? _authToken;
  List<RoomTelemetry> _cachedRooms = [];
  List<TaskItem> _cachedTasks = [];
  List<DynamicOperatorProfile> _cachedOperators = [];
  List<ScheduleSession> _cachedSchedule = [];
  final Map<String, AttendeeBadgeResult> _cachedBadges = {};
  int _cachedTotalCheckins = 0;

  String get baseUrl => _baseUrl;
  String? get authToken => _authToken;

  List<RoomTelemetry> getCachedRooms() => List<RoomTelemetry>.from(_cachedRooms);
  List<TaskItem> getCachedTasks() => List<TaskItem>.from(_cachedTasks);
  List<DynamicOperatorProfile> getCachedOperators() => List<DynamicOperatorProfile>.from(_cachedOperators);
  List<ScheduleSession> getCachedSchedule() => List<ScheduleSession>.from(_cachedSchedule);
  int get cachedTotalCheckins => _cachedTotalCheckins;
  List<AttendeeBadgeResult> getCachedRecentBadges() => _cachedBadges.values.toList();

  Future<void> init() async {
    final prefs = await SharedPreferences.getInstance();
    final savedUrl = prefs.getString('delta_base_url');
    _authToken = prefs.getString('delta_auth_token');

    // Restore cached telemetry for 0ms initial render
    final rawRooms = prefs.getString('delta_cached_rooms');
    if (rawRooms != null && rawRooms.isNotEmpty) {
      try {
        final list = jsonDecode(rawRooms) as List<dynamic>;
        _cachedRooms = list.map((r) => RoomTelemetry.fromJson(r as Map<String, dynamic>)).toList();
      } catch (_) {}
    }

    final rawTasks = prefs.getString('delta_cached_tasks');
    if (rawTasks != null && rawTasks.isNotEmpty) {
      try {
        final list = jsonDecode(rawTasks) as List<dynamic>;
        _cachedTasks = list.map((t) => TaskItem.fromJson(t as Map<String, dynamic>)).toList();
      } catch (_) {}
    }

    final rawBadges = prefs.getString('delta_cached_badges');
    if (rawBadges != null && rawBadges.isNotEmpty) {
      try {
        final list = jsonDecode(rawBadges) as List<dynamic>;
        for (final b in list) {
          if (b is Map<String, dynamic>) {
            final parsed = AttendeeBadgeResult.fromJson(b);
            if (parsed.ticketId.isNotEmpty) {
              _cachedBadges[parsed.ticketId.toUpperCase()] = parsed;
            }
          }
        }
      } catch (_) {}
    }
    _cachedTotalCheckins = prefs.getInt('delta_cached_total_checkins') ?? 0;

    // Restore queued offline actions from local storage
    final rawQueue = prefs.getString('delta_mesh_queue');
    if (rawQueue != null && rawQueue.isNotEmpty) {
      try {
        final list = jsonDecode(rawQueue) as List<dynamic>;
        _offlineQueue.clear();
        for (final item in list) {
          if (item is Map<String, dynamic>) {
            _offlineQueue.add(item);
          } else if (item is Map) {
            _offlineQueue.add(Map<String, dynamic>.from(item));
          }
        }
      } catch (_) {}
    }

    if (savedUrl != null && savedUrl.isNotEmpty) {
      _baseUrl = savedUrl;
      // Fast background health verification (<450ms)
      try {
        final res = await http.get(Uri.parse('$_baseUrl/api/health')).timeout(const Duration(milliseconds: 450));
        if (res.statusCode == 200) return;
      } catch (_) {}
    } else {
      _baseUrl = 'http://192.168.1.5:3000';
    }

    if (Platform.isAndroid || Platform.isIOS) {
      await _autoDetectEdgeGateway();
    }
  }

  Future<void> _autoDetectEdgeGateway() async {
    final candidateSet = <String>{
      'http://127.0.0.1:3000',
      'http://localhost:3000',
      'http://10.10.213.8:3000',
      'http://10.0.2.2:3000',
      'http://192.168.1.5:3000',
      'http://192.168.1.6:3000',
      'http://192.168.1.2:3000',
      'http://192.168.1.3:3000',
      'http://192.168.1.4:3000',
      'http://172.20.10.2:3000',
      'http://172.20.10.3:3000',
    };

    // Dynamically detect local subnet from active network interfaces
    try {
      final interfaces = await NetworkInterface.list(
        type: InternetAddressType.IPv4,
        includeLinkLocal: false,
      );
      for (final iface in interfaces) {
        for (final addr in iface.addresses) {
          if (!addr.isLoopback && addr.address.contains('.')) {
            final parts = addr.address.split('.');
            if (parts.length == 4) {
              final prefix = '${parts[0]}.${parts[1]}.${parts[2]}';
              for (int i = 1; i <= 30; i++) {
                candidateSet.add('http://$prefix.$i:3000');
              }
              for (int i = 100; i <= 115; i++) {
                candidateSet.add('http://$prefix.$i:3000');
              }
            }
          }
        }
      }
    } catch (_) {}

    final candidates = candidateSet.toList();
    final completer = Completer<String?>();
    int pending = candidates.length;

    // Parallel concurrent health probing across all candidate endpoints (<500ms max)
    for (final candidate in candidates) {
      http.get(Uri.parse('$candidate/api/health'))
          .timeout(const Duration(milliseconds: 450))
          .then((res) {
        if (res.statusCode == 200 && !completer.isCompleted) {
          completer.complete(candidate);
        } else {
          pending--;
          if (pending <= 0 && !completer.isCompleted) {
            completer.complete(null);
          }
        }
      }).catchError((_) {
        pending--;
        if (pending <= 0 && !completer.isCompleted) {
          completer.complete(null);
        }
      });
    }

    try {
      final winner = await completer.future.timeout(const Duration(milliseconds: 550), onTimeout: () => null);
      if (winner != null) {
        _baseUrl = winner;
        final prefs = await SharedPreferences.getInstance();
        await prefs.setString('delta_base_url', _baseUrl);
      }
    } catch (_) {}
  }

  Future<void> setBaseUrl(String newUrl) async {
    var clean = newUrl.trim().replaceAll(RegExp(r'/+$'), '');
    if (clean.isNotEmpty && !clean.startsWith('http://') && !clean.startsWith('https://')) {
      clean = 'http://$clean';
    }
    if (clean.isNotEmpty) {
      _baseUrl = clean;
    }
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString('delta_base_url', _baseUrl);
  }

  void setAuthToken(String? token) {
    _authToken = token;
  }

  Map<String, String> _headers() {
    final map = {'Content-Type': 'application/json'};
    if (_authToken != null) {
      map['Authorization'] = 'Bearer $_authToken';
    }
    return map;
  }

  dynamic _safeJsonDecode(String body) {
    try {
      return jsonDecode(body);
    } catch (_) {
      return {'error': 'Malformed response from server'};
    }
  }

  /// Session Persistence & Auto-Login Management (4-Hour Window)
  Future<void> saveSessionToStorage(OperatorSession session) async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString('delta_stored_session', jsonEncode(session.toJson()));
    await prefs.setString('delta_auth_token', session.token);
    await prefs.setString('delta_session_id', session.sessionId);
    await prefs.setString('delta_user_role', session.role);
    await prefs.setString('delta_user_name', session.name);
    _authToken = session.token;
  }

  Future<OperatorSession?> restoreSessionFromStorage() async {
    final prefs = await SharedPreferences.getInstance();
    final raw = prefs.getString('delta_stored_session');
    if (raw == null || raw.isEmpty) return null;

    try {
      final json = jsonDecode(raw);
      if (json is Map<String, dynamic>) {
        final session = OperatorSession.fromJson(json);
        if (session.isExpired) {
          await clearStoredSession();
          return null;
        }
        _authToken = session.token;
        return session;
      }
    } catch (_) {
      await clearStoredSession();
    }
    return null;
  }

  Future<void> clearStoredSession() async {
    _authToken = null;
    final prefs = await SharedPreferences.getInstance();
    await prefs.remove('delta_stored_session');
    await prefs.remove('delta_auth_token');
    await prefs.remove('delta_session_id');
    await prefs.remove('delta_user_role');
    await prefs.remove('delta_user_name');
  }

  /// Secure Logout: Calls server-side cryptographic session revocation endpoint,
  /// then purges local session storage and credentials. Returns true if server confirmed.
  Future<bool> logout() async {
    bool serverConfirmed = false;
    final token = _authToken;
    if (token != null && token.isNotEmpty) {
      final uri = Uri.parse('$_baseUrl/api/auth/logout');
      try {
        final response = await http.post(
          uri,
          headers: {
            'Content-Type': 'application/json',
            'Authorization': 'Bearer $token',
          },
        ).timeout(const Duration(seconds: 3));
        if (response.statusCode == 200) {
          serverConfirmed = true;
        }
      } catch (_) {
        // Offline during logout
        serverConfirmed = false;
      }
    }
    await clearStoredSession();
    return serverConfirmed;
  }

  /// Validate Session against Backend & check for Admin revocation
  Future<bool> validateSession() async {
    if (_authToken == null || _authToken!.isEmpty) return false;
    final uri = Uri.parse('$_baseUrl/api/auth/validate-session');
    try {
      final response = await http.get(uri, headers: _headers()).timeout(const Duration(seconds: 4));
      if (response.statusCode == 200) {
        return true;
      }
      if (response.statusCode == 401 || response.statusCode == 403) {
        await clearStoredSession();
        return false;
      }
    } catch (_) {
      // In offline scenario, trust non-expired local session token
      return true;
    }
    return true;
  }

  /// Admin: Fetch Live Operator Sessions & Security Discrepancies
  Future<Map<String, dynamic>> fetchAdminSessions() async {
    final uri = Uri.parse('$_baseUrl/api/admin/sessions');
    try {
      final response = await http.get(uri, headers: _headers()).timeout(_defaultTimeout);
      if (response.statusCode == 200) {
        final data = _safeJsonDecode(response.body);
        if (data is Map<String, dynamic>) {
          final sessionsRaw = (data['sessions'] is List) ? (data['sessions'] as List) : [];
          final discrepanciesRaw = (data['discrepancies'] is List) ? (data['discrepancies'] as List) : [];

          return {
            'sessions': sessionsRaw.map((s) => ActiveOperatorSession.fromJson(s as Map<String, dynamic>)).toList(),
            'discrepancies': discrepanciesRaw.map((d) => SecurityDiscrepancy.fromJson(d as Map<String, dynamic>)).toList(),
            'totalActive': data['totalActive'] ?? sessionsRaw.length,
          };
        }
      }
    } catch (_) {}
    return {
      'sessions': <ActiveOperatorSession>[],
      'discrepancies': <SecurityDiscrepancy>[],
      'totalActive': 0,
    };
  }

  /// Admin: Remotely Revoke / Force Logout an Operator Terminal Session
  Future<bool> revokeSession({
    required String sessionId,
    String reason = 'Revoked by Administrative Command',
  }) async {
    final uri = Uri.parse('$_baseUrl/api/admin/sessions/revoke');
    try {
      final response = await http.post(
        uri,
        headers: _headers(),
        body: jsonEncode({
          'sessionId': sessionId,
          'reason': reason,
        }),
      ).timeout(_defaultTimeout);
      return response.statusCode == 200;
    } catch (_) {
      return false;
    }
  }

  /// Fetch Dynamic Live Personnel & Operators (Zero Hardcoding)
  Future<List<DynamicOperatorProfile>> fetchDynamicOperators() async {
    final uri = Uri.parse('$_baseUrl/api/operators');
    try {
      final response = await http.get(uri, headers: _headers()).timeout(_defaultTimeout);
      if (response.statusCode == 200) {
        final data = _safeJsonDecode(response.body);
        if (data is Map && data['operators'] is List) {
          final parsed = (data['operators'] as List)
              .map((o) => DynamicOperatorProfile.fromJson(o as Map<String, dynamic>))
              .toList();
          _cachedOperators = parsed;
          return parsed;
        }
      }
    } catch (_) {}
    return List<DynamicOperatorProfile>.from(_cachedOperators);
  }

  /// Fetch Live Server Event Schedule & Current Stage Timing (Zero Hardcoded Stages)
  Future<List<ScheduleSession>> fetchSchedule() async {
    final uri = Uri.parse('$_baseUrl/api/schedule');
    try {
      final response = await http.get(uri, headers: _headers()).timeout(_defaultTimeout);
      if (response.statusCode == 200) {
        final data = _safeJsonDecode(response.body);
        if (data is Map && data['sessions'] is List) {
          final list = (data['sessions'] as List)
              .whereType<Map<String, dynamic>>()
              .map(ScheduleSession.fromJson)
              .toList();
          _cachedSchedule = list;
          return list;
        }
      }
    } catch (_) {}
    return List<ScheduleSession>.from(_cachedSchedule);
  }

  /// Fetch Authoritative Gate Check-in Totals & Recent Server-Verified Badges
  Future<CheckinStats> fetchCheckinStats() async {
    final uri = Uri.parse('$_baseUrl/api/attendees/checkin-stats');
    try {
      final response = await http.get(uri, headers: _headers()).timeout(_defaultTimeout);
      if (response.statusCode == 200) {
        final data = _safeJsonDecode(response.body);
        if (data is Map<String, dynamic>) {
          final total = (data['totalCheckedIn'] is num) ? (data['totalCheckedIn'] as num).toInt() : 0;
          final rawRecent = (data['recent'] is List) ? (data['recent'] as List) : const [];
          final parsedRecent = rawRecent
              .whereType<Map<String, dynamic>>()
              .map((a) => AttendeeBadgeResult.fromJson({
                    ...a,
                    'valid': a['status'] == 'valid',
                    'tamperCheckPassed': a['status'] == 'valid',
                  }))
              .toList();
          for (final b in parsedRecent) {
            if (b.ticketId.isNotEmpty) _cachedBadges[b.ticketId.toUpperCase()] = b;
          }
          _cachedTotalCheckins = total;
          SharedPreferences.getInstance().then((prefs) {
            prefs.setInt('delta_cached_total_checkins', total);
            prefs.setString('delta_cached_badges', jsonEncode(_cachedBadges.values.map((b) => b.toJson()).toList()));
          }).catchError((_) {});
          return CheckinStats(totalCheckedIn: total, recent: parsedRecent);
        }
      }
    } catch (_) {}
    return CheckinStats(totalCheckedIn: _cachedTotalCheckins, recent: getCachedRecentBadges());
  }

  /// Enterprise Identity & Coordinator Authentication
  Future<OperatorSession> login({
    required String email,
    required String password,
    String role = 'COORDINATOR',
    bool rememberMe = true,
    String? deviceModel,
  }) async {
    final uri = Uri.parse('$_baseUrl/api/auth/login');
    try {
      final response = await http.post(
        uri,
        headers: {
          'Content-Type': 'application/json',
          'x-client-type': 'mobile',
        },
        body: jsonEncode({
          'email': email.trim(),
          'password': password.trim(),
          'role': role,
          'rememberMe': rememberMe,
          'deviceModel': deviceModel ?? (Platform.isAndroid ? 'Android Terminal (SM-E156B)' : 'Mobile Terminal'),
        }),
      ).timeout(_defaultTimeout);

      if (response.statusCode >= 200 && response.statusCode < 300) {
        final data = _safeJsonDecode(response.body);
        if (data is! Map<String, dynamic>) {
          throw Exception('Invalid server payload structure');
        }
        final session = OperatorSession.fromJson(data);
        _authToken = session.token;

        if (rememberMe) {
          await saveSessionToStorage(session);
        } else {
          final prefs = await SharedPreferences.getInstance();
          await prefs.setString('delta_auth_token', session.token);
          await prefs.setString('delta_session_id', session.sessionId);
          await prefs.setString('delta_user_name', session.name);
          await prefs.setString('delta_user_role', session.role);
          await prefs.remove('delta_stored_session');
        }

        return session;
      } else if (response.statusCode == 401 || response.statusCode == 403) {
        final err = _safeJsonDecode(response.body);
        final msg = (err is Map) ? (err['error'] ?? err['message']) : null;
        throw AuthException(msg ?? 'Invalid email or password (${response.statusCode})', statusCode: response.statusCode);
      } else {
        final err = _safeJsonDecode(response.body);
        final msg = (err is Map) ? (err['error'] ?? err['message']) : null;
        throw AuthException(msg ?? 'Authentication failed (${response.statusCode})', statusCode: response.statusCode);
      }
    } on AuthException {
      rethrow;
    } catch (e) {
      throw AuthException('Unable to reach authentication server: ${e.toString().replaceAll('Exception:', '').trim()}');
    }
  }

  /// Fetch Monitored Zone Density & Room Telemetry
  Future<List<RoomTelemetry>> fetchRooms() async {
    try {
      final uri = Uri.parse('$_baseUrl/api/rooms');
      final response = await http.get(uri, headers: _headers()).timeout(_defaultTimeout);

      if (response.statusCode == 200) {
        final data = _safeJsonDecode(response.body);
        final roomsMap = (data is Map && data['rooms'] is Map) ? (data['rooms'] as Map<String, dynamic>) : <String, dynamic>{};
        final list = <RoomTelemetry>[];

        roomsMap.forEach((key, val) {
          if (val is Map<String, dynamic>) {
            final copy = Map<String, dynamic>.from(val);
            copy['id'] = key;
            final serverName = copy['name']?.toString().trim();
            copy['name'] = (serverName != null && serverName.isNotEmpty)
                ? serverName
                : _formatRoomName(key);
            list.add(RoomTelemetry.fromJson(copy));
          }
        });
        if (list.isNotEmpty) {
          _cachedRooms = list;
          SharedPreferences.getInstance().then((prefs) {
            prefs.setString('delta_cached_rooms', jsonEncode(list.map((r) => r.toJson()).toList()));
          }).catchError((_) {});
          return list;
        }
      }
    } catch (_) {}
    return List<RoomTelemetry>.from(_cachedRooms);
  }

  String _formatRoomName(String key) {
    switch (key.toLowerCase()) {
      case 'foyer-1':
        return 'Main Entrance Foyer';
      case 'room1':
      case 'hall-1':
        return 'Turing Grand Hall';
      case 'room2':
      case 'hall-2':
        return 'Lovelace Auditorium';
      case 'room3':
      case 'hall-3':
        return 'Von Neumann Hub';
      case 'room4':
      case 'hall-4':
        return 'Keynote Arena';
      case 'room5':
        return 'Hopper Tech Pavilion';
      default:
        return key.toUpperCase();
    }
  }

  /// Fetch All Incident Tasks
  Future<List<TaskItem>> fetchTasks() async {
    try {
      final uri = Uri.parse('$_baseUrl/api/tasks');
      final response = await http.get(uri, headers: _headers()).timeout(_defaultTimeout);

      if (response.statusCode == 200) {
        final data = _safeJsonDecode(response.body);
        final rawTasks = (data is Map && data['tasks'] is List) ? (data['tasks'] as List<dynamic>) : [];
        final list = rawTasks.map((t) => TaskItem.fromJson(t as Map<String, dynamic>)).toList();
        _cachedTasks = list;
        SharedPreferences.getInstance().then((prefs) {
          prefs.setString('delta_cached_tasks', jsonEncode(list.map((t) => t.toJson()).toList()));
        }).catchError((_) {});
        return list;
      }
    } catch (_) {}
    return List<TaskItem>.from(_cachedTasks);
  }

  /// Dispatch New Incident Task
  Future<TaskItem> createTask({
    required String title,
    required String location,
    String priority = 'normal',
    required String creator,
  }) async {
    final uri = Uri.parse('$_baseUrl/api/tasks/create');
    try {
      final response = await http.post(
        uri,
        headers: _headers(),
        body: jsonEncode({
          'title': title,
          'location': location,
          'priority': priority,
          'creator': creator,
        }),
      ).timeout(_defaultTimeout);

      if (response.statusCode == 200) {
        final data = _safeJsonDecode(response.body);
        if (data is Map && data['task'] is Map) {
          return TaskItem.fromJson(data['task'] as Map<String, dynamic>);
        }
      }
      throw Exception('Failed to create task: ${response.statusCode}');
    } on TimeoutException {
      throw Exception('Task dispatch timed out. Please retry.');
    }
  }

  /// Claim Task by Field Marshal / Volunteer
  Future<bool> claimTask({
    required String taskId,
    required String claimedBy,
  }) async {
    final uri = Uri.parse('$_baseUrl/api/tasks/claim');
    try {
      final response = await http.post(
        uri,
        headers: _headers(),
        body: jsonEncode({
          'taskId': taskId,
          'claimedBy': claimedBy,
        }),
      ).timeout(_defaultTimeout);
      return response.statusCode == 200;
    } catch (_) {
      return false;
    }
  }

  /// Resolve Task
  Future<bool> resolveTask({
    required String taskId,
    required String resolvedBy,
  }) async {
    final uri = Uri.parse('$_baseUrl/api/tasks/resolve');
    try {
      final response = await http.post(
        uri,
        headers: _headers(),
        body: jsonEncode({
          'taskId': taskId,
          'resolvedBy': resolvedBy,
        }),
      ).timeout(_defaultTimeout);
      return response.statusCode == 200;
    } catch (_) {
      return false;
    }
  }

  /// Walkie-Talkie Mesh Audio & Voice Broadcast
  Future<VoiceTransmission> broadcastVoice({
    required String sender,
    required String channel,
    required String text,
    String? audioData,
  }) async {
    final uri = Uri.parse('$_baseUrl/api/voice/broadcast');
    try {
      final response = await http.post(
        uri,
        headers: _headers(),
        body: jsonEncode({
          'sender': sender,
          'channel': channel,
          'text': text,
          'audioData': audioData,
          'target': 'Mesh Channel $channel',
        }),
      ).timeout(_defaultTimeout);

      if (response.statusCode == 200) {
        final data = _safeJsonDecode(response.body);
        if (data is Map && data['voice'] is Map) {
          return VoiceTransmission.fromJson(data['voice'] as Map<String, dynamic>);
        }
      }
      throw Exception('Failed to broadcast voice: ${response.statusCode}');
    } on TimeoutException {
      throw Exception('Voice broadcast timed out');
    }
  }

  /// 1-Tap Quick Action Dispatch Grid
  Future<bool> dispatchQuickAction({
    required String action,
    required String label,
    required String sender,
  }) async {
    final uri = Uri.parse('$_baseUrl/api/action/dispatch');
    try {
      final response = await http.post(
        uri,
        headers: _headers(),
        body: jsonEncode({
          'action': action,
          'label': label,
          'sender': sender,
        }),
      ).timeout(_defaultTimeout);
      return response.statusCode == 200;
    } catch (_) {
      return false;
    }
  }

  /// Tactical Steering & Flow Action Trigger
  Future<bool> triggerTacticalAction(String action, {String? label, String? sender}) async {
    return dispatchQuickAction(
      action: action,
      label: label ?? 'Autonomous Gate/Corridor Steering',
      sender: sender ?? 'Coordinator Cockpit Live Steering',
    );
  }

  /// Attendee QR Badge Verification & Anti-Tamper Check
  Future<AttendeeBadgeResult> verifyBadge({
    required String code,
    required String scannedBy,
  }) async {
    final cleanCode = code.trim().toUpperCase();
    final ts = DateTime.now().millisecondsSinceEpoch;
    final nonce = 'mob-badge-$ts-${cleanCode.replaceAll(RegExp(r"[^A-Z0-9_-]"), "")}';
    final uri = Uri.parse('$_baseUrl/api/attendees/verify-badge');
    try {
      final response = await http.post(
        uri,
        headers: {
          ..._headers(),
          'x-timestamp': ts.toString(),
          'x-nonce': nonce,
        },
        body: jsonEncode({
          'code': cleanCode,
          'scannedBy': scannedBy,
          'timestamp': ts,
          'nonce': nonce,
        }),
      ).timeout(_defaultTimeout);

      if (response.statusCode == 200) {
        final data = _safeJsonDecode(response.body);
        final att = (data is Map && data['attendee'] is Map) ? (data['attendee'] as Map<String, dynamic>) : <String, dynamic>{};
        final total = (data is Map && data['totalCheckedIn'] is num) ? (data['totalCheckedIn'] as num).toInt() : null;
        final result = AttendeeBadgeResult(
          valid: att['status'] == 'valid' || (data is Map && data['success'] == true),
          ticketId: att['code']?.toString() ?? cleanCode,
          name: att['name']?.toString() ?? 'Verified Delegate',
          tier: att['passType']?.toString() ?? 'DELEGATE',
          checkedIn: true,
          checkinTime: DateTime.now(),
          allowedZones: [att['roomAccess']?.toString() ?? 'Assigned Access'],
          tamperCheckPassed: true,
          totalCheckedIn: total,
          message: 'Verified & checked in on server',
        );
        if (result.valid) {
          _cachedBadges[cleanCode] = result;
          if (total != null) _cachedTotalCheckins = total;
          SharedPreferences.getInstance().then((prefs) {
            if (total != null) prefs.setInt('delta_cached_total_checkins', total);
            prefs.setString('delta_cached_badges', jsonEncode(_cachedBadges.values.map((b) => b.toJson()).toList()));
          }).catchError((_) {});
        }
        return result;
      }
      if (response.statusCode >= 400 && response.statusCode < 500) {
        final errData = _safeJsonDecode(response.body);
        final errMsg = (errData is Map) ? (errData['message'] ?? errData['error'])?.toString() : null;
        return AttendeeBadgeResult(
          valid: false,
          ticketId: cleanCode,
          name: 'Rejected Credential',
          tier: 'DENIED (${response.statusCode})',
          checkedIn: false,
          checkinTime: null,
          allowedZones: const [],
          tamperCheckPassed: false,
          message: errMsg ?? 'Server denied badge (${response.statusCode})',
        );
      }
      throw Exception('Failed to verify badge: ${response.statusCode}');
    } catch (_) {
      final cachedMatch = _cachedBadges[cleanCode];
      final payload = {
        'code': cleanCode,
        'scannedBy': scannedBy,
        'timestamp': ts,
        'nonce': nonce,
      };
      await enqueueOfflineAction(endpoint: '/api/attendees/verify-badge', payload: payload);
      if (cachedMatch != null && cachedMatch.valid) {
        return AttendeeBadgeResult(
          valid: true,
          ticketId: cachedMatch.ticketId,
          name: cachedMatch.name,
          tier: '${cachedMatch.tier} (CACHED)',
          checkedIn: true,
          checkinTime: cachedMatch.checkinTime ?? DateTime.now(),
          allowedZones: cachedMatch.allowedZones,
          tamperCheckPassed: false,
          message: 'Matched previously server-verified badge while offline; re-check queued',
        );
      }
      return AttendeeBadgeResult(
        valid: false,
        ticketId: cleanCode,
        name: 'Unverified Offline Scan',
        tier: 'QUEUED OFFLINE',
        checkedIn: false,
        checkinTime: null,
        allowedZones: const [],
        tamperCheckPassed: false,
        message: 'Server unreachable — queued in outbox; cannot approve unknown code offline',
      );
    }
  }

  /// Volunteer Emergency SOS Alert Trigger
  Future<bool> triggerEmergencySos({
    required String volunteerName,
    required String hallId,
    required String note,
    String crowdSeverity = 'CRITICAL',
  }) async {
    final payload = {
      'volunteerName': volunteerName,
      'hallId': hallId,
      'note': note,
      'crowdSeverity': crowdSeverity,
    };
    final uri = Uri.parse('$_baseUrl/api/volunteer/sos');
    try {
      final response = await http.post(
        uri,
        headers: _headers(),
        body: jsonEncode(payload),
      ).timeout(_defaultTimeout);
      if (response.statusCode >= 200 && response.statusCode < 300) {
        return true;
      }
      await enqueueOfflineAction(endpoint: '/api/volunteer/sos', payload: payload);
      return false;
    } catch (_) {
      await enqueueOfflineAction(endpoint: '/api/volunteer/sos', payload: payload);
      return false;
    }
  }

  String _normalizeHallId(String rawId) {
    final lower = rawId.trim().toLowerCase();
    switch (lower) {
      case 'room1':
      case 'room-1':
      case 'room 1':
        return 'hall-1';
      case 'room2':
      case 'room-2':
      case 'room 2':
        return 'hall-2';
      case 'room3':
      case 'room-3':
      case 'room 3':
        return 'hall-3';
      case 'room4':
      case 'room-4':
      case 'room 4':
        return 'hall-4';
      default:
        return rawId.trim().isEmpty ? 'hall-1' : rawId.trim();
    }
  }

  /// Record Door Headcount Tally (Entry / Exit) with Store-and-Forward Mesh Fallback
  Future<bool> recordDoorTally({
    required String hallId,
    required String type,
    int count = 1,
  }) async {
    final upperType = type.trim().toUpperCase();
    final canonicalEvent = (upperType == 'IN' || upperType == 'ENTRY' || upperType == 'ENTER')
        ? 'ENTRY'
        : ((upperType == 'OUT' || upperType == 'EXIT' || upperType == 'LEAVE') ? 'EXIT' : upperType);
    final ts = DateTime.now().millisecondsSinceEpoch;
    final payload = {
      'hallId': _normalizeHallId(hallId),
      'event': canonicalEvent,
      'type': canonicalEvent,
      'count': count,
      'timestamp': ts,
      'nonce': 'mob-door-$ts-$canonicalEvent',
      'source': 'flutter_field_clicker',
    };
    try {
      final uri = Uri.parse('$_baseUrl/api/sensors/door');
      final response = await http.post(
        uri,
        headers: _headers(),
        body: jsonEncode(payload),
      ).timeout(_defaultTimeout);
      if (response.statusCode >= 200 && response.statusCode < 300) {
        return true;
      }
      await enqueueOfflineAction(endpoint: '/api/sensors/door', payload: payload);
      return false;
    } catch (_) {
      await enqueueOfflineAction(endpoint: '/api/sensors/door', payload: payload);
      return false;
    }
  }

  // ===============================================================
  // STORE-AND-FORWARD MESH RELAY ENGINE (ENTERPRISE)
  // ===============================================================
  final List<Map<String, dynamic>> _offlineQueue = [];
  int get offlineQueueCount => _offlineQueue.length;

  Future<void> enqueueOfflineAction({
    required String endpoint,
    required Map<String, dynamic> payload,
  }) async {
    _offlineQueue.add({
      'endpoint': endpoint,
      'payload': payload,
      'enqueuedAt': DateTime.now().toIso8601String(),
    });
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString('delta_mesh_queue', jsonEncode(_offlineQueue));
  }

  Future<int> flushOfflineQueue() async {
    if (_offlineQueue.isEmpty) return 0;
    int flushed = 0;
    final failedItems = <Map<String, dynamic>>[];

    for (final item in _offlineQueue) {
      try {
        final endpoint = item['endpoint']?.toString() ?? '';
        final payload = item['payload'] as Map<String, dynamic>? ?? {};
        final uri = Uri.parse('$_baseUrl$endpoint');
        final res = await http.post(uri, headers: _headers(), body: jsonEncode(payload)).timeout(_defaultTimeout);
        if (res.statusCode >= 200 && res.statusCode < 300) {
          flushed++;
        } else {
          failedItems.add(item);
        }
      } catch (_) {
        failedItems.add(item);
      }
    }

    _offlineQueue.clear();
    _offlineQueue.addAll(failedItems);
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString('delta_mesh_queue', jsonEncode(_offlineQueue));
    return flushed;
  }

  // ===============================================================
  // IDENTICAL CANONICAL FLOORPLAN & CAMERA PATH API (OFFLINE CACHED)
  // ===============================================================
  CanonicalFloorplan? _cachedFloorplan;
  CanonicalFloorplan? getCachedFloorplan() => _cachedFloorplan;

  Future<CanonicalFloorplan?> fetchCanonicalFloorplan({String? fromId, String? toId}) async {
    try {
      final qs = (fromId != null && toId != null)
          ? '?from=${Uri.encodeComponent(fromId)}&to=${Uri.encodeComponent(toId)}'
          : '';
      final uri = Uri.parse('$_baseUrl/api/spatial/floorplan$qs');
      final response = await http.get(uri, headers: _headers()).timeout(_defaultTimeout);
      if (response.statusCode == 200) {
        final data = _safeJsonDecode(response.body);
        if (data is Map && data['floorplan'] is Map<String, dynamic>) {
          final fp = CanonicalFloorplan.fromJson(data['floorplan'] as Map<String, dynamic>);
          _cachedFloorplan = fp;
          SharedPreferences.getInstance().then((prefs) {
            prefs.setString('delta_cached_floorplan', jsonEncode(data['floorplan']));
          }).catchError((_) {});
          return fp;
        }
      }
    } catch (_) {}

    if (_cachedFloorplan != null) return _cachedFloorplan;
    try {
      final prefs = await SharedPreferences.getInstance();
      final raw = prefs.getString('delta_cached_floorplan');
      if (raw != null && raw.isNotEmpty) {
        final decoded = _safeJsonDecode(raw);
        if (decoded is Map<String, dynamic>) {
          _cachedFloorplan = CanonicalFloorplan.fromJson(decoded);
          return _cachedFloorplan;
        }
      }
    } catch (_) {}
    return null;
  }

  Future<CanonicalFloorplan?> assignRoom({
    required String name,
    required String venueId,
    int capacity = 150,
  }) async {
    final uri = Uri.parse('$_baseUrl/api/spatial/rooms/assign');
    try {
      final response = await http.post(
        uri,
        headers: _headers(),
        body: jsonEncode({
          'name': name,
          'venueId': venueId,
          'capacity': capacity,
          'attachCamera': true,
        }),
      ).timeout(_defaultTimeout);
      if (response.statusCode == 200) {
        final data = _safeJsonDecode(response.body);
        if (data is Map && data['floorplan'] is Map<String, dynamic>) {
          _cachedFloorplan = CanonicalFloorplan.fromJson(data['floorplan'] as Map<String, dynamic>);
          SharedPreferences.getInstance().then((prefs) {
            prefs.setString('delta_cached_floorplan', jsonEncode(data['floorplan']));
          }).catchError((_) {});
          return _cachedFloorplan;
        }
      }
    } catch (_) {}
    return null;
  }

  Future<CanonicalFloorplan?> corroboratePath({
    required String fromId,
    required String toId,
    int distanceMeters = 35,
  }) async {
    final uri = Uri.parse('$_baseUrl/api/spatial/paths/corroborate');
    try {
      final response = await http.post(
        uri,
        headers: _headers(),
        body: jsonEncode({
          'fromId': fromId,
          'toId': toId,
          'distanceMeters': distanceMeters,
          'corroborate': true,
        }),
      ).timeout(_defaultTimeout);
      if (response.statusCode == 200) {
        final data = _safeJsonDecode(response.body);
        if (data is Map && data['floorplan'] is Map<String, dynamic>) {
          _cachedFloorplan = CanonicalFloorplan.fromJson(data['floorplan'] as Map<String, dynamic>);
          SharedPreferences.getInstance().then((prefs) {
            prefs.setString('delta_cached_floorplan', jsonEncode(data['floorplan']));
          }).catchError((_) {});
          return _cachedFloorplan;
        }
      }
    } catch (_) {}
    return null;
  }
}
