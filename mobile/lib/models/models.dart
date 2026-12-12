// Data models for DELTA Engine Mobile Coordinator

class RoomTelemetry {
  final String id;
  final String name;
  final double currentDensity; // percentage 0..100
  final int capacity;
  final int currentOccupancy;
  final String status; // OPTIMAL, ELEVATED, CRITICAL, OVERFLOW
  final double predictedRisk; // 0..1
  final String trend; // STABLE, RISING, FALLING
  final double? temperature; // Celsius (null unless physical env sensor connected)
  final int? co2; // ppm (null unless physical CO2 sensor connected)
  final int doorCountIn;
  final int doorCountOut;

  RoomTelemetry({
    required this.id,
    required this.name,
    required this.currentDensity,
    required this.capacity,
    required this.currentOccupancy,
    required this.status,
    required this.predictedRisk,
    this.trend = 'STABLE',
    this.temperature,
    this.co2,
    this.doorCountIn = 0,
    this.doorCountOut = 0,
  });

  factory RoomTelemetry.fromJson(Map<String, dynamic> json) {
    int cap = (json['capacity'] is num) ? (json['capacity'] as num).toInt() : 0;
    int occ = (json['currentOccupancy'] is num)
        ? (json['currentOccupancy'] as num).toInt()
        : (json['occupancy'] is num)
            ? (json['occupancy'] as num).toInt()
            : (json['peopleDetected'] is num)
                ? (json['peopleDetected'] as num).toInt()
                : 0;

    // Handle string format e.g. "200 / 250 Seats"
    if (json['seats'] != null && (cap == 0 || occ == 0)) {
      final seatsStr = json['seats'].toString().replaceAll(',', '');
      final match = RegExp(r'(\d+)\s*/\s*(\d+)').firstMatch(seatsStr);
      if (match != null) {
        occ = int.tryParse(match.group(1) ?? '') ?? occ;
        cap = int.tryParse(match.group(2) ?? '') ?? cap;
      }
    }

    final rawId = json['id']?.toString() ?? json['roomId']?.toString() ?? json['hallId']?.toString() ?? 'room-unknown';
    String id;
    switch (rawId.trim().toLowerCase()) {
      case 'hall-1':
      case 'hall1':
        id = 'room1';
        break;
      case 'hall-2':
      case 'hall2':
        id = 'room2';
        break;
      case 'hall-3':
      case 'hall3':
        id = 'room3';
        break;
      case 'hall-4':
      case 'hall4':
        id = 'room4';
        break;
      case 'hall-5':
      case 'hall5':
        id = 'room5';
        break;
      default:
        id = rawId;
    }

    // Set standard capacity fallback if not provided
    if (cap == 0) {
      switch (id.toLowerCase()) {
        case 'room1':
        case 'hall-1':
          cap = 250;
          break;
        case 'room2':
        case 'hall-2':
          cap = 120;
          break;
        case 'room3':
        case 'hall-3':
          cap = 60;
          break;
        case 'room4':
        case 'hall-4':
          cap = 500;
          break;
        case 'room5':
        case 'hall-5':
          cap = 1200;
          break;
        default:
          cap = 200;
      }
    }

    double density = 0.0;
    if (json['currentDensity'] is num) {
      density = (json['currentDensity'] as num).toDouble();
    } else if (json['percent'] is num) {
      density = (json['percent'] as num).toDouble();
    } else if (json['occupiedPercent'] is num) {
      density = (json['occupiedPercent'] as num).toDouble();
    } else if (json['density'] is num) {
      density = (json['density'] as num).toDouble();
    } else if (cap > 0 && occ > 0) {
      density = (occ / cap) * 100.0;
    }

    if (occ == 0 && density > 0 && cap > 0) {
      occ = ((density / 100.0) * cap).round();
    }

    String name = json['name']?.toString() ?? json['roomName']?.toString() ?? json['hallName']?.toString() ?? '';
    if (name.isEmpty || name.toUpperCase() == id.toUpperCase()) {
      switch (id.toLowerCase()) {
        case 'room1':
        case 'hall-1':
          name = 'Turing Grand Hall';
          break;
        case 'room2':
        case 'hall-2':
          name = 'Lovelace Auditorium';
          break;
        case 'room3':
        case 'hall-3':
          name = 'Von Neumann Hub';
          break;
        case 'room4':
        case 'hall-4':
          name = 'Shannon Workshop Suite';
          break;
        case 'room5':
        case 'hall-5':
          name = 'Hopper Tech Pavilion';
          break;
        default:
          name = id.toUpperCase();
      }
    }

    final rawStatus = json['status']?.toString().toUpperCase() ?? '';
    final status = (rawStatus == 'ROOM_FULL' || rawStatus == 'CRITICAL_SURGE' || rawStatus == 'ALERT' || rawStatus == 'CRITICAL')
        ? 'CRITICAL'
        : (rawStatus == 'NEAR_CAPACITY' || rawStatus == 'ELEVATED' || rawStatus == 'WARNING')
            ? 'ELEVATED'
            : (rawStatus == 'EMPTY' || rawStatus == 'NOMINAL' || rawStatus == 'OPTIMAL')
                ? (density >= 95 ? 'CRITICAL' : density >= 80 ? 'ELEVATED' : 'OPTIMAL')
                : (density >= 80 ? 'CRITICAL' : density >= 60 ? 'ELEVATED' : 'OPTIMAL');

    final inCount = (json['doorCountIn'] is num)
        ? (json['doorCountIn'] as num).toInt()
        : (json['entries'] is num ? (json['entries'] as num).toInt() : 0);
    final outCount = (json['doorCountOut'] is num)
        ? (json['doorCountOut'] as num).toInt()
        : (json['exits'] is num ? (json['exits'] as num).toInt() : 0);

    final double? temp = (json['temperature'] is num)
        ? double.parse((json['temperature'] as num).toDouble().toStringAsFixed(1))
        : null;
    final int? co2 = (json['co2'] is num)
        ? (json['co2'] as num).toInt()
        : null;

    return RoomTelemetry(
      id: id,
      name: name,
      currentDensity: density.clamp(0.0, 150.0),
      capacity: cap,
      currentOccupancy: occ,
      status: status,
      predictedRisk: (json['predictedRisk'] is num)
          ? (json['predictedRisk'] as num).toDouble()
          : (density >= 80 ? 0.85 : (density >= 60 ? 0.55 : 0.2)),
      trend: json['trend']?.toString() ?? (density > 75 ? 'RISING' : 'STABLE'),
      temperature: temp,
      co2: co2,
      doorCountIn: inCount,
      doorCountOut: outCount,
    );
  }

  bool get isCritical => status == 'CRITICAL' || currentDensity >= 80.0;

  Map<String, dynamic> toJson() {
    return {
      'id': id,
      'name': name,
      'currentDensity': currentDensity,
      'capacity': capacity,
      'currentOccupancy': currentOccupancy,
      'status': status,
      'predictedRisk': predictedRisk,
      'trend': trend,
      'temperature': temperature,
      'co2': co2,
      'doorCountIn': doorCountIn,
      'doorCountOut': doorCountOut,
    };
  }
}

class TaskItem {
  final String id;
  final String title;
  final String description;
  final String location;
  final String severity; // CRITICAL, HIGH, MEDIUM, LOW
  final String status; // PENDING, CLAIMED, RESOLVED
  final String? assignedTo;
  final DateTime createdAt;

  TaskItem({
    required this.id,
    required this.title,
    required this.description,
    required this.location,
    required this.severity,
    required this.status,
    this.assignedTo,
    required this.createdAt,
  });

  factory TaskItem.fromJson(Map<String, dynamic> json) {
    String pri = json['severity']?.toString().toUpperCase() ??
        json['priority']?.toString().toUpperCase() ??
        'MEDIUM';
    if (pri == 'URGENT') pri = 'CRITICAL';
    if (pri == 'NORMAL') pri = 'MEDIUM';
    if (pri == 'LOW') pri = 'LOW';

    String stat = json['status']?.toString().toUpperCase() ?? 'PENDING';
    if (stat == 'OPEN') stat = 'PENDING';

    return TaskItem(
      id: json['id']?.toString() ?? json['taskId']?.toString() ?? 'task-${DateTime.now().millisecondsSinceEpoch}',
      title: json['title']?.toString() ?? json['action']?.toString() ?? 'Automated Incident Task',
      description: json['description']?.toString() ?? json['details']?.toString() ?? '',
      location: json['location']?.toString() ?? json['zone']?.toString() ?? 'General Area',
      severity: pri,
      status: stat,
      assignedTo: json['assignedTo']?.toString() ?? json['claimedBy']?.toString(),
      createdAt: json['createdAt'] != null
          ? DateTime.tryParse(json['createdAt'].toString()) ?? DateTime.now()
          : json['timestamp'] != null
              ? DateTime.tryParse(json['timestamp'].toString()) ?? DateTime.now()
              : DateTime.now(),
    );
  }

  TaskItem copyWith({
    String? status,
    String? assignedTo,
  }) {
    return TaskItem(
      id: id,
      title: title,
      description: description,
      location: location,
      severity: severity,
      status: status != null ? status.toUpperCase() : this.status,
      assignedTo: assignedTo ?? this.assignedTo,
      createdAt: createdAt,
    );
  }

  bool get isClaimed => status.toUpperCase() == 'CLAIMED';
  bool get isResolved => status.toUpperCase() == 'RESOLVED';
  bool get isPending => status.toUpperCase() == 'PENDING' || status.toUpperCase() == 'OPEN';
  bool get isUrgent => severity.toUpperCase() == 'URGENT' || severity.toUpperCase() == 'CRITICAL';

  Map<String, dynamic> toJson() {
    return {
      'id': id,
      'title': title,
      'description': description,
      'location': location,
      'severity': severity,
      'status': status,
      'assignedTo': assignedTo,
      'createdAt': createdAt.toIso8601String(),
    };
  }
}

class OperatorSession {
  final String id;
  final String email;
  final String name;
  final String role; // coordinator, security, admin, medic, volunteer
  final String token;
  final String sessionId;
  final DateTime? expiresAt;
  final bool rememberMe;

  OperatorSession({
    required this.id,
    required this.email,
    required this.name,
    required this.role,
    required this.token,
    String? sessionId,
    this.expiresAt,
    this.rememberMe = false,
  }) : sessionId = sessionId ?? 'sess-${DateTime.now().millisecondsSinceEpoch}';

  factory OperatorSession.fromJson(Map<String, dynamic> json) {
    final user = json['user'] is Map<String, dynamic> ? json['user'] as Map<String, dynamic> : json;
    final expStr = json['expiresAt']?.toString() ?? user['expiresAt']?.toString();
    final expiresAt = expStr != null ? DateTime.tryParse(expStr) : null;
    final sessId = json['sessionId']?.toString() ??
        user['sessionId']?.toString() ??
        'sess-${DateTime.now().millisecondsSinceEpoch}';

    return OperatorSession(
      id: user['id']?.toString() ?? 'usr-${DateTime.now().millisecondsSinceEpoch}',
      email: user['email']?.toString() ?? 'operator@deltaengine.internal',
      name: user['name']?.toString() ?? user['user_metadata']?['full_name']?.toString() ?? 'Lead Coordinator',
      role: user['role']?.toString() ?? 'coordinator',
      token: json['token']?.toString() ?? json['access_token']?.toString() ?? 'token-offline-valid',
      sessionId: sessId,
      expiresAt: expiresAt,
      rememberMe: json['rememberMe'] == true || user['rememberMe'] == true,
    );
  }

  Map<String, dynamic> toJson() {
    return {
      'id': id,
      'email': email,
      'name': name,
      'role': role,
      'token': token,
      'sessionId': sessionId,
      'expiresAt': expiresAt?.toIso8601String(),
      'rememberMe': rememberMe,
    };
  }

  bool get isExpired => expiresAt != null && DateTime.now().isAfter(expiresAt!);

  Duration get remainingDuration {
    if (expiresAt == null) return const Duration(hours: 3);
    final diff = expiresAt!.difference(DateTime.now());
    return diff.isNegative ? Duration.zero : diff;
  }

  String get remainingDurationFormatted {
    final rem = remainingDuration;
    if (rem.inMinutes <= 0) return 'Expired';
    final hours = rem.inHours;
    final minutes = rem.inMinutes.remainder(60);
    if (hours > 0) {
      return '${hours}h ${minutes}m';
    }
    return '${minutes}m';
  }

  bool get isAdmin {
    final r = role.toUpperCase();
    return r == 'ADMIN' || r == 'SUPER_ADMIN';
  }

  bool get isCoordinator => role.toUpperCase() == 'COORDINATOR';
  bool get isSafety => role.toUpperCase() == 'SAFETY';
  bool get isVolunteer => role.toUpperCase() == 'VOLUNTEER';
}

class ActiveOperatorSession {
  final String sessionId;
  final String id;
  final String name;
  final String email;
  final String role;
  final String title;
  final String ip;
  final String deviceModel;
  final DateTime loginTime;
  final DateTime lastSeen;
  final String status;
  final bool rememberMe;
  final int durationMinutes;

  ActiveOperatorSession({
    required this.sessionId,
    required this.id,
    required this.name,
    required this.email,
    required this.role,
    required this.title,
    required this.ip,
    required this.deviceModel,
    required this.loginTime,
    required this.lastSeen,
    required this.status,
    required this.rememberMe,
    required this.durationMinutes,
  });

  factory ActiveOperatorSession.fromJson(Map<String, dynamic> json) {
    final rawName = json['name']?.toString().trim();
    final rawRole = json['role']?.toString().trim();
    final rawTitle = json['title']?.toString().trim();
    final rawIp = json['ip']?.toString().trim();
    final rawDevice = json['deviceModel']?.toString().trim();
    final rawStatus = json['status']?.toString().trim();

    return ActiveOperatorSession(
      sessionId: json['sessionId']?.toString() ?? '',
      id: json['id']?.toString() ?? '',
      name: (rawName != null && rawName.isNotEmpty) ? rawName : 'Unknown Operator',
      email: json['email']?.toString() ?? '',
      role: (rawRole != null && rawRole.isNotEmpty) ? rawRole.toUpperCase() : 'VOLUNTEER',
      title: (rawTitle != null && rawTitle.isNotEmpty) ? rawTitle : 'Field Operator',
      ip: (rawIp != null && rawIp.isNotEmpty) ? rawIp : '127.0.0.1',
      deviceModel: (rawDevice != null && rawDevice.isNotEmpty) ? rawDevice : 'Mobile Terminal',
      loginTime: json['loginTime'] != null
          ? DateTime.tryParse(json['loginTime'].toString()) ?? DateTime.now()
          : DateTime.now(),
      lastSeen: json['lastSeen'] != null
          ? DateTime.tryParse(json['lastSeen'].toString()) ?? DateTime.now()
          : DateTime.now(),
      status: (rawStatus != null && rawStatus.isNotEmpty) ? rawStatus.toUpperCase() : 'ACTIVE',
      rememberMe: json['rememberMe'] == true,
      durationMinutes: (json['durationMinutes'] is num) ? (json['durationMinutes'] as num).toInt() : 0,
    );
  }

  bool get isRevoked => status == 'REVOKED';
  bool get isExpired => status == 'EXPIRED';
  bool get isActive => status == 'ACTIVE';
}

class SecurityDiscrepancy {
  final String id;
  final String severity; // CRITICAL, WARNING, INFO
  final String type; // CONCURRENT_LOGIN, STALE_SESSION, INGRESS_DEFICIT
  final String title;
  final String description;
  final DateTime timestamp;
  final String? affectedUser;
  final String? roomId;
  final String? email;
  final List<String> sessionIds;

  SecurityDiscrepancy({
    required this.id,
    required this.severity,
    required this.type,
    required this.title,
    required this.description,
    required this.timestamp,
    this.affectedUser,
    this.roomId,
    this.email,
    this.sessionIds = const [],
  });

  factory SecurityDiscrepancy.fromJson(Map<String, dynamic> json) {
    final rawSessions = json['sessionIds'];
    final List<String> parsedSessions = (rawSessions is List)
        ? rawSessions.map((e) => e.toString()).toList()
        : (json['sessionId'] != null ? [json['sessionId'].toString()] : const []);

    return SecurityDiscrepancy(
      id: json['id']?.toString() ?? 'disc-${DateTime.now().millisecondsSinceEpoch}',
      severity: json['severity']?.toString() ?? 'WARNING',
      type: json['type']?.toString() ?? 'ANOMALY',
      title: json['title']?.toString() ?? 'Security Anomaly',
      description: json['description']?.toString() ?? '',
      timestamp: json['timestamp'] != null
          ? DateTime.tryParse(json['timestamp'].toString()) ?? DateTime.now()
          : DateTime.now(),
      affectedUser: json['affectedUser']?.toString(),
      roomId: json['roomId']?.toString(),
      email: json['email']?.toString(),
      sessionIds: parsedSessions,
    );
  }
}

class DynamicOperatorProfile {
  final String id;
  final String name;
  final String role;
  final String email;
  final String assignedHall;
  final String location;
  final String channel;
  final String status;

  DynamicOperatorProfile({
    required this.id,
    required this.name,
    required this.role,
    this.email = '',
    required this.assignedHall,
    required this.location,
    this.channel = '1',
    required this.status,
  });

  factory DynamicOperatorProfile.fromJson(Map<String, dynamic> json) {
    final roleStr = json['role']?.toString() ?? 'VOLUNTEER';
    final locStr = json['location']?.toString() ?? '';
    String resolvedCh = json['channel']?.toString().trim() ?? '';
    if (resolvedCh.isEmpty) {
      final combined = '$roleStr $locStr'.toLowerCase();
      if (combined.contains('safety') || combined.contains('security') || combined.contains('gate') || combined.contains('egress')) {
        resolvedCh = '2';
      } else if (combined.contains('med') || combined.contains('aid')) {
        resolvedCh = '3';
      } else if (combined.contains('stage') || combined.contains('av') || combined.contains('audio')) {
        resolvedCh = '4';
      } else {
        resolvedCh = '1';
      }
    }
    return DynamicOperatorProfile(
      id: json['id']?.toString() ?? '',
      name: json['name']?.toString() ?? 'Operator',
      role: roleStr,
      email: json['email']?.toString() ?? '',
      assignedHall: json['assignedHall']?.toString() ?? 'Unassigned',
      location: locStr.isNotEmpty ? locStr : 'On Station',
      channel: resolvedCh,
      status: json['status']?.toString() ?? 'ON_DUTY',
    );
  }
}

class ScheduleSession {
  final String id;
  final String hallId;
  final String hallName;
  final String title;
  final String speakerName;
  final String timeLabel;
  final bool isLive;
  final int remainingSeconds;
  final int durationMinutes;

  ScheduleSession({
    required this.id,
    required this.hallId,
    required this.hallName,
    required this.title,
    this.speakerName = '',
    this.timeLabel = '',
    this.isLive = false,
    this.remainingSeconds = 0,
    this.durationMinutes = 60,
  });

  factory ScheduleSession.fromJson(Map<String, dynamic> json) {
    return ScheduleSession(
      id: json['id']?.toString() ?? '',
      hallId: json['hallId']?.toString() ?? 'hall-1',
      hallName: json['hallName']?.toString() ?? json['hallId']?.toString() ?? 'Stage',
      title: json['title']?.toString() ?? 'Scheduled Session',
      speakerName: json['speakerName']?.toString() ?? '',
      timeLabel: json['timeLabel']?.toString() ?? '',
      isLive: json['isLive'] == true,
      remainingSeconds: (json['remainingSeconds'] is num) ? (json['remainingSeconds'] as num).toInt() : 0,
      durationMinutes: (json['durationMinutes'] is num) ? (json['durationMinutes'] as num).toInt() : 60,
    );
  }
}

class AttendeeBadgeResult {
  final bool valid;
  final String ticketId;
  final String name;
  final String tier; // VIP, SPEAKER, GENERAL, CREW
  final bool checkedIn;
  final DateTime? checkinTime;
  final List<String> allowedZones;
  final bool tamperCheckPassed;
  final String message;
  final int? totalCheckedIn;

  AttendeeBadgeResult({
    required this.valid,
    required this.ticketId,
    required this.name,
    required this.tier,
    required this.checkedIn,
    this.checkinTime,
    required this.allowedZones,
    required this.tamperCheckPassed,
    required this.message,
    this.totalCheckedIn,
  });

  factory AttendeeBadgeResult.fromJson(Map<String, dynamic> json) {
    final statusStr = json['status']?.toString().toLowerCase() ?? '';
    final isOk = json['valid'] == true || statusStr == 'valid' || statusStr == 'approved' || json['verified'] == true;
    final rawAccess = json['roomAccess']?.toString();
    final List<String> zones = (json['allowedZones'] is List)
        ? (json['allowedZones'] as List).map((e) => e.toString()).toList()
        : (rawAccess != null && rawAccess.isNotEmpty ? [rawAccess] : const []);
    return AttendeeBadgeResult(
      valid: isOk,
      ticketId: json['ticketId']?.toString() ?? json['code']?.toString() ?? json['id']?.toString() ?? '',
      name: json['name']?.toString() ?? json['attendeeName']?.toString() ?? 'Delegate',
      tier: (json['tier'] ?? json['passType'])?.toString().toUpperCase() ?? 'DELEGATE',
      checkedIn: json['checkedIn'] == true || isOk,
      checkinTime: json['checkinTime'] != null ? DateTime.tryParse(json['checkinTime'].toString()) : DateTime.now(),
      allowedZones: zones,
      tamperCheckPassed: json['tamperCheckPassed'] == true || isOk,
      message: json['message']?.toString() ?? (isOk ? 'Verified against server roster' : 'Verification pending'),
      totalCheckedIn: (json['totalCheckedIn'] is num) ? (json['totalCheckedIn'] as num).toInt() : null,
    );
  }

  Map<String, dynamic> toJson() {
    return {
      'valid': valid,
      'code': ticketId,
      'name': name,
      'passType': tier,
      'checkedIn': checkedIn,
      'checkinTime': checkinTime?.toIso8601String(),
      'allowedZones': allowedZones,
      'tamperCheckPassed': tamperCheckPassed,
      'message': message,
    };
  }
}

class CheckinStats {
  final int totalCheckedIn;
  final List<AttendeeBadgeResult> recent;

  CheckinStats({required this.totalCheckedIn, required this.recent});
}

class VoiceTransmission {
  final String channel;
  final String speaker;
  final String message;
  final DateTime timestamp;
  final List<double> waveform;

  VoiceTransmission({
    required this.channel,
    required this.speaker,
    required this.message,
    required this.timestamp,
    required this.waveform,
  });

  factory VoiceTransmission.fromJson(Map<String, dynamic> json) {
    return VoiceTransmission(
      channel: json['channel']?.toString() ?? 'OPS-GENERAL',
      speaker: json['speaker']?.toString() ?? 'Tactical Unit',
      message: json['message']?.toString() ?? json['transcript']?.toString() ?? 'Radio transmission received',
      timestamp: json['timestamp'] != null
          ? DateTime.tryParse(json['timestamp'].toString()) ?? DateTime.now()
          : DateTime.now(),
      waveform: (json['waveform'] is List)
          ? (json['waveform'] as List)
              .map((e) => (e is num) ? e.toDouble() : (double.tryParse(e.toString()) ?? 0.5))
              .toList()
          : [0.3, 0.7, 0.4, 0.9, 0.6, 0.2, 0.8, 0.5, 0.3],
    );
  }
}

class FloorplanVenue {
  final String id;
  final String name;
  final double x;
  final double y;
  final double width;
  final double height;
  final String colorHex;
  final int roomCount;
  final int totalCapacity;

  FloorplanVenue({
    required this.id,
    required this.name,
    required this.x,
    required this.y,
    required this.width,
    required this.height,
    this.colorHex = '#2563eb',
    this.roomCount = 1,
    this.totalCapacity = 250,
  });

  factory FloorplanVenue.fromJson(Map<String, dynamic> json) {
    return FloorplanVenue(
      id: json['id']?.toString() ?? 'venue-1',
      name: json['name']?.toString() ?? 'Venue',
      x: (json['x'] as num?)?.toDouble() ?? 24.0,
      y: (json['y'] as num?)?.toDouble() ?? 40.0,
      width: (json['width'] as num?)?.toDouble() ?? 460.0,
      height: (json['height'] as num?)?.toDouble() ?? 550.0,
      colorHex: json['color']?.toString() ?? '#2563eb',
      roomCount: (json['roomCount'] as num?)?.toInt() ?? 1,
      totalCapacity: (json['totalCapacity'] as num?)?.toInt() ?? 250,
    );
  }
}

class FloorplanDoor {
  final double x;
  final double y;
  final String edge;

  FloorplanDoor({required this.x, required this.y, this.edge = 'SOUTH'});

  factory FloorplanDoor.fromJson(Map<String, dynamic> json) {
    return FloorplanDoor(
      x: (json['x'] as num?)?.toDouble() ?? 0.0,
      y: (json['y'] as num?)?.toDouble() ?? 0.0,
      edge: json['edge']?.toString() ?? 'SOUTH',
    );
  }
}

class FloorplanRoom {
  final String id;
  final String venueId;
  final String venueName;
  final String name;
  final String zoneType;
  final double x;
  final double y;
  final double width;
  final double height;
  final int capacity;
  final int occupancy;
  final int occupiedPercent;
  final String status;
  final List<FloorplanDoor> doors;

  FloorplanRoom({
    required this.id,
    required this.venueId,
    required this.venueName,
    required this.name,
    this.zoneType = 'HALL',
    required this.x,
    required this.y,
    required this.width,
    required this.height,
    required this.capacity,
    required this.occupancy,
    required this.occupiedPercent,
    required this.status,
    this.doors = const [],
  });

  factory FloorplanRoom.fromJson(Map<String, dynamic> json) {
    final doorsList = <FloorplanDoor>[];
    if (json['doors'] is List) {
      for (final d in json['doors'] as List) {
        if (d is Map<String, dynamic>) doorsList.add(FloorplanDoor.fromJson(d));
      }
    }
    return FloorplanRoom(
      id: json['id']?.toString() ?? 'hall-1',
      venueId: json['venueId']?.toString() ?? 'venue-1',
      venueName: json['venueName']?.toString() ?? 'Main Venue',
      name: json['name']?.toString() ?? 'Hall',
      zoneType: json['zoneType']?.toString() ?? 'HALL',
      x: (json['x'] as num?)?.toDouble() ?? 40.0,
      y: (json['y'] as num?)?.toDouble() ?? 80.0,
      width: (json['width'] as num?)?.toDouble() ?? 160.0,
      height: (json['height'] as num?)?.toDouble() ?? 110.0,
      capacity: (json['capacity'] as num?)?.toInt() ?? 120,
      occupancy: (json['occupancy'] as num?)?.toInt() ?? 0,
      occupiedPercent: (json['occupiedPercent'] as num?)?.toInt() ?? 0,
      status: json['status']?.toString() ?? 'OPTIMAL',
      doors: doorsList,
    );
  }
}

class FloorplanCorridor {
  final String id;
  final String fromId;
  final String toId;
  final bool isCrossVenue;
  final int distanceMeters;
  final int transitTimeSeconds;
  final String corroborationStatus;
  final String congestionLevel;
  final List<List<double>> waypoints;

  FloorplanCorridor({
    required this.id,
    required this.fromId,
    required this.toId,
    required this.isCrossVenue,
    required this.distanceMeters,
    required this.transitTimeSeconds,
    required this.corroborationStatus,
    required this.congestionLevel,
    required this.waypoints,
  });

  factory FloorplanCorridor.fromJson(Map<String, dynamic> json) {
    final pts = <List<double>>[];
    if (json['waypoints'] is List) {
      for (final p in json['waypoints'] as List) {
        if (p is List && p.length >= 2) {
          pts.add([(p[0] as num).toDouble(), (p[1] as num).toDouble()]);
        }
      }
    }
    return FloorplanCorridor(
      id: json['id']?.toString() ?? 'route',
      fromId: json['fromId']?.toString() ?? '',
      toId: json['toId']?.toString() ?? '',
      isCrossVenue: json['isCrossVenue'] == true,
      distanceMeters: (json['distanceMeters'] as num?)?.toInt() ?? 25,
      transitTimeSeconds: (json['transitTimeSeconds'] as num?)?.toInt() ?? 20,
      corroborationStatus: json['corroborationStatus']?.toString() ?? 'MANUAL',
      congestionLevel: json['congestionLevel']?.toString() ?? 'CLEAR',
      waypoints: pts,
    );
  }
}

class FloorplanCamera {
  final String id;
  final String name;
  final String hallId;
  final double x;
  final double y;
  final double fovAngleDeg;
  final String status;

  FloorplanCamera({
    required this.id,
    required this.name,
    required this.hallId,
    required this.x,
    required this.y,
    required this.fovAngleDeg,
    required this.status,
  });

  factory FloorplanCamera.fromJson(Map<String, dynamic> json) {
    return FloorplanCamera(
      id: json['id']?.toString() ?? 'cam',
      name: json['name']?.toString() ?? 'Camera',
      hallId: json['hallId']?.toString() ?? 'hall-1',
      x: (json['x'] as num?)?.toDouble() ?? 0.0,
      y: (json['y'] as num?)?.toDouble() ?? 0.0,
      fovAngleDeg: (json['fovAngleDeg'] as num?)?.toDouble() ?? 270.0,
      status: json['status']?.toString() ?? 'STANDBY',
    );
  }
}

class CanonicalFloorplan {
  final double viewBoxWidth;
  final double viewBoxHeight;
  final String layoutHash;
  final List<FloorplanVenue> venues;
  final List<FloorplanRoom> rooms;
  final List<FloorplanCorridor> corridors;
  final List<FloorplanCamera> cameras;
  final Set<String> activeRouteCorridorIds;

  CanonicalFloorplan({
    this.viewBoxWidth = 1000.0,
    this.viewBoxHeight = 620.0,
    required this.layoutHash,
    required this.venues,
    required this.rooms,
    required this.corridors,
    this.cameras = const [],
    this.activeRouteCorridorIds = const {},
  });

  factory CanonicalFloorplan.fromJson(Map<String, dynamic> json) {
    final vb = json['viewBox'] as Map<String, dynamic>?;
    final venues = <FloorplanVenue>[];
    if (json['venues'] is List) {
      for (final v in json['venues'] as List) {
        if (v is Map<String, dynamic>) venues.add(FloorplanVenue.fromJson(v));
      }
    }
    final rooms = <FloorplanRoom>[];
    if (json['rooms'] is List) {
      for (final r in json['rooms'] as List) {
        if (r is Map<String, dynamic>) rooms.add(FloorplanRoom.fromJson(r));
      }
    }
    final corridors = <FloorplanCorridor>[];
    if (json['corridors'] is List) {
      for (final c in json['corridors'] as List) {
        if (c is Map<String, dynamic>) corridors.add(FloorplanCorridor.fromJson(c));
      }
    }
    final cameras = <FloorplanCamera>[];
    if (json['cameras'] is List) {
      for (final cam in json['cameras'] as List) {
        if (cam is Map<String, dynamic>) cameras.add(FloorplanCamera.fromJson(cam));
      }
    }
    final activeIds = <String>{};
    if (json['activeRoute'] is Map && (json['activeRoute']['corridorIds'] is List)) {
      for (final id in json['activeRoute']['corridorIds'] as List) {
        activeIds.add(id.toString());
      }
    }
    return CanonicalFloorplan(
      viewBoxWidth: (vb?['width'] as num?)?.toDouble() ?? 1000.0,
      viewBoxHeight: (vb?['height'] as num?)?.toDouble() ?? 620.0,
      layoutHash: json['layoutHash']?.toString() ?? '0',
      venues: venues,
      rooms: rooms,
      corridors: corridors,
      cameras: cameras,
      activeRouteCorridorIds: activeIds,
    );
  }
}
