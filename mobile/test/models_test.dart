import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:delta_mobile/models/models.dart';
import 'package:delta_mobile/services/api_service.dart';

void main() {
  group('AuthException & Security Tests', () {
    test('AuthException stores message and status code correctly', () {
      final exc401 = AuthException('Invalid email or password', statusCode: 401);
      expect(exc401.statusCode, equals(401));
      expect(exc401.toString(), equals('Invalid email or password'));

      final exc403 = AuthException('Access Denied: Super Admin required', statusCode: 403);
      expect(exc403.statusCode, equals(403));
      expect(exc403.message, contains('Access Denied'));
    });
  });
  group('TaskItem Model Tests', () {
    test('Handles case-insensitive status and priority correctly', () {
      final task = TaskItem.fromJson({
        'id': 't1',
        'title': 'Test Bottleneck',
        'severity': 'critical',
        'status': 'claimed',
        'claimedBy': 'Aryan',
      });

      expect(task.isUrgent, isTrue);
      expect(task.isClaimed, isTrue);
      expect(task.isResolved, isFalse);
      expect(task.isPending, isFalse);
      expect(task.assignedTo, equals('Aryan'));

      final resolved = task.copyWith(status: 'resolved');
      expect(resolved.isResolved, isTrue);
      expect(resolved.isClaimed, isFalse);
    });

    test('Pending and Open status normalization', () {
      final taskOpen = TaskItem.fromJson({'id': 't2', 'status': 'open'});
      expect(taskOpen.isPending, isTrue);
      expect(taskOpen.status, equals('PENDING'));
    });
  });

  group('RoomTelemetry Model Tests', () {
    test('Correctly parses seats string format and calculates density', () {
      final room = RoomTelemetry.fromJson({
        'id': 'room1',
        'seats': '200 / 250 Seats',
        'status': 'nominal',
      });

      expect(room.capacity, equals(250));
      expect(room.currentOccupancy, equals(200));
      expect(room.currentDensity, equals(80.0));
      expect(room.name, equals('Turing Grand Hall'));
      expect(room.isCritical, isTrue);
    });

    test('Normalizes hall-1..5 IDs and backend operational statuses consistently', () {
      final hallFull = RoomTelemetry.fromJson({
        'hallId': 'hall-1',
        'peopleDetected': 12,
        'capacity': 250,
        'status': 'ROOM_FULL',
      });
      expect(hallFull.id, equals('room1'));
      expect(hallFull.name, equals('Turing Grand Hall'));
      expect(hallFull.currentOccupancy, equals(12));
      expect(hallFull.currentDensity, closeTo(4.8, 0.01));
      expect(hallFull.status, equals('CRITICAL'));

      final hallNear = RoomTelemetry.fromJson({
        'hallId': 'hall-2',
        'occupiedPercent': 84.5,
        'status': 'NEAR_CAPACITY',
      });
      expect(hallNear.id, equals('room2'));
      expect(hallNear.status, equals('ELEVATED'));

      final hallSurge = RoomTelemetry.fromJson({
        'hallId': 'hall-3',
        'peopleDetected': 65,
        'capacity': 60,
        'status': 'CRITICAL_SURGE',
      });
      expect(hallSurge.id, equals('room3'));
      expect(hallSurge.status, equals('CRITICAL'));

      final hallEmpty = RoomTelemetry.fromJson({
        'hallId': 'hall-4',
        'peopleDetected': 0,
        'capacity': 500,
        'status': 'EMPTY',
      });
      expect(hallEmpty.id, equals('room4'));
      expect(hallEmpty.currentOccupancy, equals(0));
      expect(hallEmpty.status, equals('OPTIMAL'));
    });
  });

  group('VoiceTransmission Model Tests', () {
    test('Safely handles numeric and string waveforms without exceptions', () {
      final voice = VoiceTransmission.fromJson({
        'channel': '1',
        'speaker': 'Suryansh',
        'message': 'Clear path',
        'waveform': [0.1, '0.5', 0.9, null],
      });

      expect(voice.waveform.length, equals(4));
      expect(voice.waveform[0], equals(0.1));
      expect(voice.waveform[1], equals(0.5));
      expect(voice.waveform[2], equals(0.9));
      expect(voice.waveform[3], equals(0.5));
    });

    test('Direct constructor creates valid offline VoiceTransmission', () {
      final voice = VoiceTransmission(
        channel: '2',
        speaker: 'Aryan',
        message: 'Gate bottleneck cleared',
        timestamp: DateTime(2026, 11, 1, 10, 30),
        waveform: [0.2, 0.4, 0.6],
      );
      expect(voice.channel, equals('2'));
      expect(voice.speaker, equals('Aryan'));
      expect(voice.message, equals('Gate bottleneck cleared'));
      expect(voice.waveform.length, equals(3));
    });
  });

  group('ApiService URL Normalization Tests', () {
    test('setBaseUrl normalizes raw IP addresses and strips trailing slashes', () async {
      TestWidgetsFlutterBinding.ensureInitialized();
      SharedPreferences.setMockInitialValues({});
      final api = ApiService();
      await api.setBaseUrl('192.168.1.5:3000/');
      expect(api.baseUrl, equals('http://192.168.1.5:3000'));

      await api.setBaseUrl('https://deltaengine.vercel.app///');
      expect(api.baseUrl, equals('https://deltaengine.vercel.app'));

      await api.setBaseUrl('127.0.0.1:3000');
      expect(api.baseUrl, equals('http://127.0.0.1:3000'));
    });
  });

  group('ActiveOperatorSession Model Tests', () {
    test('Correctly handles empty strings and null fallbacks', () {
      final session = ActiveOperatorSession.fromJson({
        'sessionId': 'sess_123',
        'name': '',
        'role': '   ',
        'title': '',
        'ip': '   ',
        'deviceModel': '',
        'status': '',
      });

      expect(session.name, equals('Unknown Operator'));
      expect(session.role, equals('VOLUNTEER'));
      expect(session.title, equals('Field Operator'));
      expect(session.ip, equals('127.0.0.1'));
      expect(session.deviceModel, equals('Mobile Terminal'));
      expect(session.status, equals('ACTIVE'));
      expect(session.isActive, isTrue);
      expect(session.isRevoked, isFalse);
    });
  });

  group('AttendeeBadgeResult & Offline Verification Tests', () {
    test('Rejects unverified credential on server error or test binding HTTP 400 without fake approval', () async {
      TestWidgetsFlutterBinding.ensureInitialized();
      SharedPreferences.setMockInitialValues({});
      final api = ApiService();
      api.setBaseUrl('http://127.0.0.1:59999');

      final res = await api.verifyBadge(code: 'VIP-9941', scannedBy: 'Gate Marshal');
      expect(res.valid, isFalse);
      expect(res.tamperCheckPassed, isFalse);
      expect(res.checkedIn, isFalse);
      expect(res.ticketId, equals('VIP-9941'));
      expect(res.tier, anyOf(equals('DENIED (400)'), equals('QUEUED OFFLINE')));
    });

    test('Parses RoomTelemetry nullable env metrics and ScheduleSession cleanly', () {
      final noEnv = RoomTelemetry.fromJson({'hallId': 'hall-1', 'peopleDetected': 10, 'capacity': 250});
      expect(noEnv.temperature, isNull);
      expect(noEnv.co2, isNull);

      final withEnv = RoomTelemetry.fromJson({'hallId': 'hall-1', 'peopleDetected': 10, 'capacity': 250, 'temperature': 23.4, 'co2': 610});
      expect(withEnv.temperature, equals(23.4));
      expect(withEnv.co2, equals(610));

      final sched = ScheduleSession.fromJson({
        'id': 'hall-1_slot-1',
        'hallId': 'hall-1',
        'hallName': 'Turing Hall',
        'title': 'Opening Keynote',
        'speakerName': 'Dr. Aditi',
        'timeLabel': '10:00 AM',
        'isLive': true,
        'remainingSeconds': 900,
      });
      expect(sched.hallName, equals('Turing Hall'));
      expect(sched.isLive, isTrue);
      expect(sched.remainingSeconds, equals(900));
    });
  });

  group('Store-and-Forward Mesh Queue Tests', () {
    test('enqueueOfflineAction records and counts queued actions', () async {
      TestWidgetsFlutterBinding.ensureInitialized();
      SharedPreferences.setMockInitialValues({});
      final api = ApiService();
      final initialCount = api.offlineQueueCount;

      await api.enqueueOfflineAction(
        endpoint: '/api/sensors/door',
        payload: {'hallId': 'hall-1', 'type': 'in', 'count': 1},
      );

      expect(api.offlineQueueCount, equals(initialCount + 1));
    });

    test('triggerEmergencySos enqueues to mesh queue when network fails', () async {
      TestWidgetsFlutterBinding.ensureInitialized();
      SharedPreferences.setMockInitialValues({});
      final api = ApiService();
      api.setBaseUrl('http://127.0.0.1:59999');
      final beforeCount = api.offlineQueueCount;

      final res = await api.triggerEmergencySos(
        volunteerName: 'Aryan Pandey',
        hallId: 'hall-1',
        note: 'Stairwell crowd surge',
      );

      expect(res, isFalse);
      expect(api.offlineQueueCount, equals(beforeCount + 1));
    });
  });

  group('SecurityDiscrepancy Model Tests', () {
    test('Correctly parses discrepancy and defaults missing fields', () {
      final disc = SecurityDiscrepancy.fromJson({
        'id': 'disc_1',
        'severity': 'HIGH',
        'type': 'DUAL_SESSION_ANOMALY',
        'title': 'Concurrent Sign-in Anomaly',
        'description': 'Dual login from 2 IP addresses',
      });

      expect(disc.id, equals('disc_1'));
      expect(disc.severity, equals('HIGH'));
      expect(disc.type, equals('DUAL_SESSION_ANOMALY'));
      expect(disc.title, contains('Concurrent Sign-in'));
      expect(disc.description, contains('Dual login'));
      expect(disc.sessionIds, isEmpty);
    });

    test('Correctly parses email and sessionIds in forensic discrepancies', () {
      final disc = SecurityDiscrepancy.fromJson({
        'id': 'disc_2',
        'severity': 'CRITICAL',
        'type': 'DUAL_SESSION_ANOMALY',
        'title': 'Concurrent Sign-in Anomaly (test@delta.in)',
        'description': 'Dual login detected',
        'email': 'test@delta.in',
        'sessionIds': ['sess_1', 'sess_2'],
      });

      expect(disc.email, equals('test@delta.in'));
      expect(disc.sessionIds.length, equals(2));
      expect(disc.sessionIds.first, equals('sess_1'));
    });
  });

  group('CanonicalFloorplan Model Tests', () {
    test('Parses multi-venue rooms, corridors, and camera coordinates identically', () {
      final fp = CanonicalFloorplan.fromJson({
        'viewBox': {'width': 1000, 'height': 620},
        'layoutHash': 'abc123def456',
        'venues': [
          {'id': 'venue-1', 'name': 'Main Convention Center', 'x': 24, 'y': 40, 'width': 460, 'height': 550, 'roomCount': 2, 'totalCapacity': 370}
        ],
        'rooms': [
          {'id': 'hall-1', 'venueId': 'venue-1', 'venueName': 'Main Convention Center', 'name': 'Turing Hall', 'x': 48, 'y': 84, 'width': 180, 'height': 140, 'capacity': 250, 'occupancy': 50, 'occupiedPercent': 20, 'status': 'OPTIMAL'}
        ],
        'corridors': [
          {'id': 'route-1', 'fromId': 'hall-1', 'toId': 'hall-2', 'isCrossVenue': true, 'distanceMeters': 45, 'transitTimeSeconds': 34, 'corroborationStatus': 'CORROBORATED', 'congestionLevel': 'CLEAR', 'waypoints': [[228, 154], [320, 154]]}
        ],
        'cameras': [
          {'id': 'cam-1', 'name': 'CAM-01', 'hallId': 'hall-1', 'x': 138, 'y': 216, 'fovAngleDeg': 270, 'status': 'STREAMING'}
        ]
      });

      expect(fp.viewBoxWidth, equals(1000.0));
      expect(fp.viewBoxHeight, equals(620.0));
      expect(fp.layoutHash, equals('abc123def456'));
      expect(fp.venues.length, equals(1));
      expect(fp.rooms.first.name, equals('Turing Hall'));
      expect(fp.corridors.first.isCrossVenue, isTrue);
      expect(fp.corridors.first.waypoints.length, equals(2));
      expect(fp.cameras.first.status, equals('STREAMING'));
    });
  });
}

