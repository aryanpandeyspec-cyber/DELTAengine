/**
 * DELTA ENGINE — Canonical Multi-Venue Floorplan & Shortest-Route Compiler
 *
 * Single source of truth for spatial geometry across Dashboard, Admin, Signage,
 * Volunteer PWA, and Flutter Mobile Canvas. Runs 100% offline with deterministic
 * architectural layout and incremental geometry hashing.
 */

const crypto = require('crypto');

const CANONICAL_VIEWBOX = Object.freeze({ width: 1000, height: 620, unit: 'px' });
const VENUE_PALETTE = ['#2563eb', '#7c3aed', '#0d9488', '#d97706', '#db2777', '#059669'];
const MACRO_SCENARIO_HALLS = new Set(['hall-kumbh', 'hall-rally', 'hall-stadium']);

function safeNum(val, fallback) {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function getRoomLiveOccupancy(db, roomId, defaultCap = 120) {
  const roomStateKeyMap = {
    'hall-1': 'room1',
    'hall-2': 'room2',
    'hall-3': 'room3',
    'hall-4': 'room4',
    'hall-5': 'room5'
  };
  const rsKey = roomStateKeyMap[roomId] || roomId;
  const rs = db?.roomsState?.[rsKey] || db?.roomsState?.[roomId] || null;
  const cctv = db?.cctvState?.[roomId] || null;
  const hall = db?.graph?.halls?.[roomId] || null;
  const zone = db?.graph?.zones?.[roomId] || null;

  const cap = Math.max(
    1,
    safeNum(hall?.capacity, safeNum(zone?.capacity, defaultCap))
  );

  let occ = 0;
  let source = 'GRAPH_DEFAULT';
  if (cctv && Number.isFinite(Number(cctv.peopleDetected))) {
    occ = Math.max(0, Math.round(Number(cctv.peopleDetected)));
    source = cctv.source || 'CCTV';
  } else if (hall && Number.isFinite(Number(hall.currentOccupancy))) {
    occ = Math.max(0, Math.round(Number(hall.currentOccupancy)));
    source = 'HALL_STATE';
  } else if (rs && Number.isFinite(Number(rs.percent))) {
    occ = Math.round((Number(rs.percent) / 100) * cap);
    source = 'ROOM_STATE';
  }

  // Merge door mesh occupancy on hall-2 if no fresher higher reading exists
  if (roomId === 'hall-2' && db?.doorSensors && Number.isFinite(Number(db.doorSensors.netOccupancy))) {
    if (!cctv || (Date.now() - safeNum(db.doorSensors.lastEventEpoch, 0)) < 15000) {
      occ = Math.max(occ, Math.max(0, Math.round(Number(db.doorSensors.netOccupancy))));
    }
  }

  const occupiedPercent = Math.min(100, Math.max(0, Math.round((occ / cap) * 100)));
  let status = 'OPTIMAL';
  if (occupiedPercent >= 85) status = 'CRITICAL';
  else if (occupiedPercent >= 60) status = 'ELEVATED';

  return { occupancy: occ, capacity: cap, occupiedPercent, status, telemetrySource: source };
}

function resolveFacingDoorAnchors(roomA, roomB) {
  const acx = roomA.x + roomA.width / 2;
  const acy = roomA.y + roomA.height / 2;
  const bcx = roomB.x + roomB.width / 2;
  const bcy = roomB.y + roomB.height / 2;
  const dx = bcx - acx;
  const dy = bcy - acy;

  let ax, ay, bx, by, faceA, faceB;
  if (Math.abs(dx) >= Math.abs(dy)) {
    if (dx >= 0) {
      faceA = 'EAST'; faceB = 'WEST';
      ax = roomA.x + roomA.width; ay = acy;
      bx = roomB.x; by = bcy;
    } else {
      faceA = 'WEST'; faceB = 'EAST';
      ax = roomA.x; ay = acy;
      bx = roomB.x + roomB.width; by = bcy;
    }
  } else {
    if (dy >= 0) {
      faceA = 'SOUTH'; faceB = 'NORTH';
      ax = acx; ay = roomA.y + roomA.height;
      bx = bcx; by = roomB.y;
    } else {
      faceA = 'NORTH'; faceB = 'SOUTH';
      ax = acx; ay = roomA.y;
      bx = bcx; by = roomB.y + roomB.height;
    }
  }
  return { ax: Math.round(ax), ay: Math.round(ay), bx: Math.round(bx), by: Math.round(by), faceA, faceB };
}

function buildOrthogonalWaypoints(roomA, roomB, offsetIdx = 0) {
  const anchors = resolveFacingDoorAnchors(roomA, roomB);
  const { ax, ay, bx, by, faceA } = anchors;
  const laneShift = ((offsetIdx % 3) - 1) * 10;

  if (Math.abs(ax - bx) <= 8 || Math.abs(ay - by) <= 8) {
    return {
      anchors,
      waypoints: [[ax, ay], [bx, by]]
    };
  }

  if (faceA === 'EAST' || faceA === 'WEST') {
    const midX = Math.round((ax + bx) / 2 + laneShift);
    return {
      anchors,
      waypoints: [[ax, ay], [midX, ay], [midX, by], [bx, by]]
    };
  }

  const midY = Math.round((ay + by) / 2 + laneShift);
  return {
    anchors,
    waypoints: [[ax, ay], [ax, midY], [bx, midY], [bx, by]]
  };
}

function placeWallAnchor(room, edgeZone = 'SOUTH', offsetRatio = 0.5) {
  const edge = String(edgeZone || 'SOUTH').toUpperCase();
  const r = Math.max(0.15, Math.min(0.85, offsetRatio));
  switch (edge) {
    case 'NORTH': return { x: Math.round(room.x + room.width * r), y: room.y + 8, angleDeg: 90 };
    case 'EAST': return { x: room.x + room.width - 8, y: Math.round(room.y + room.height * r), angleDeg: 180 };
    case 'WEST': return { x: room.x + 8, y: Math.round(room.y + room.height * r), angleDeg: 0 };
    case 'CENTER': return { x: Math.round(room.x + room.width * 0.5), y: Math.round(room.y + room.height * 0.5), angleDeg: 270 };
    case 'SOUTH':
    default: return { x: Math.round(room.x + room.width * r), y: room.y + room.height - 8, angleDeg: 270 };
  }
}

function buildRoomsAndVenues(db) {
  const rawVenues = db?.graph?.venues || {};
  const rawZones = db?.graph?.zones || {};
  const rawHalls = db?.graph?.halls || {};

  // Ensure default venue exists
  const venuesMap = { ...rawVenues };
  if (Object.keys(venuesMap).length === 0) {
    venuesMap['venue-1'] = {
      id: 'venue-1',
      name: 'Main Convention Center',
      type: 'CONVENTION_CENTER',
      color: VENUE_PALETTE[0]
    };
  }
  const defaultVenueId = Object.keys(venuesMap)[0];

  // Merge zones + halls cleanly (exclude unmapped macro scenario halls unless currently referenced in schedule)
  const roomEntries = {};
  for (const [zId, z] of Object.entries(rawZones)) {
    roomEntries[zId] = {
      id: zId,
      name: z.name || rawHalls[zId]?.name || zId,
      venueId: z.venueId && venuesMap[z.venueId] ? z.venueId : defaultVenueId,
      zoneType: z.zoneType || (zId.startsWith('foyer') ? 'FOYER' : 'HALL'),
      floor: safeNum(z.floor, 1),
      capacity: safeNum(rawHalls[zId]?.capacity, safeNum(z.capacity, 120)),
      bounds: z.bounds || null,
      dimensions: rawHalls[zId]?.spatialModel?.dimensions || rawHalls[zId]?.cadBlueprint?.dimensions || z.dimensions || null
    };
  }
  for (const [hId, h] of Object.entries(rawHalls)) {
    if (roomEntries[hId]) continue;
    if (MACRO_SCENARIO_HALLS.has(hId) && !h.venueId && !h.forceVisible) continue;
    roomEntries[hId] = {
      id: hId,
      name: h.name || hId,
      venueId: h.venueId && venuesMap[h.venueId] ? h.venueId : defaultVenueId,
      zoneType: h.zoneType || 'HALL',
      floor: safeNum(h.floor, 1),
      capacity: safeNum(h.capacity, 150),
      bounds: h.bounds || null,
      dimensions: h.spatialModel?.dimensions || h.cadBlueprint?.dimensions || null
    };
  }

  // Group rooms by venueId
  const venueList = Object.values(venuesMap);
  const roomsByVenue = {};
  venueList.forEach(v => { roomsByVenue[v.id] = []; });
  Object.values(roomEntries).forEach(r => {
    if (!roomsByVenue[r.venueId]) roomsByVenue[r.venueId] = [];
    roomsByVenue[r.venueId].push(r);
  });

  // Compute proportional horizontal venue clusters inside 1000 x 620
  const padOuter = 24;
  const headerTop = 40;
  const availW = CANONICAL_VIEWBOX.width - padOuter * 2;
  const availH = CANONICAL_VIEWBOX.height - headerTop - padOuter;
  const venueCount = Math.max(1, venueList.length);
  const venueGap = venueCount > 1 ? 26 : 0;

  // Compute multi-row grid if >3 venues so cards remain readable
  const vCols = venueCount <= 2 ? venueCount : Math.min(3, Math.ceil(Math.sqrt(venueCount)));
  const vRows = Math.ceil(venueCount / vCols);
  const cellW = Math.floor((availW - venueGap * (vCols - 1)) / vCols);
  const cellH = Math.floor((availH - venueGap * (vRows - 1)) / vRows);

  const compiledVenues = [];
  const compiledRooms = [];
  const roomById = {};

  venueList.forEach((v, idx) => {
    const col = idx % vCols;
    const row = Math.floor(idx / vCols);

    const vx = safeNum(v.bounds?.x, padOuter + col * (cellW + venueGap));
    const vy = safeNum(v.bounds?.y, headerTop + row * (cellH + venueGap));
    const vw = safeNum(v.bounds?.width, cellW);
    const vh = safeNum(v.bounds?.height, cellH);

    const vRooms = roomsByVenue[v.id] || [];
    const totalCap = vRooms.reduce((sum, r) => sum + (r.capacity || 0), 0) || safeNum(v.totalCapacity, 250);
    const venueColor = v.color || VENUE_PALETTE[idx % VENUE_PALETTE.length];

    compiledVenues.push({
      id: v.id,
      name: v.name || v.id,
      type: v.type || 'VENUE',
      color: venueColor,
      x: vx,
      y: vy,
      width: vw,
      height: vh,
      roomCount: vRooms.length,
      totalCapacity: totalCap
    });

    // Place rooms deterministically inside venue inner box
    const innerPadX = 24;
    const innerTop = 44;
    const innerPadBottom = 22;
    const innerW = Math.max(140, vw - innerPadX * 2);
    const innerH = Math.max(120, vh - innerTop - innerPadBottom);
    const count = vRooms.length;
    if (count === 0) return;

    const rCols = count === 1 ? 1 : (count === 2 && vw >= vh ? 2 : Math.ceil(Math.sqrt(count)));
    const rRows = Math.ceil(count / rCols);
    const rGapX = Math.max(24, Math.min(44, Math.floor(innerW * 0.08)));
    const rGapY = Math.max(28, Math.min(48, Math.floor(innerH * 0.12)));
    const boxW = Math.max(96, Math.floor((innerW - rGapX * (rCols - 1)) / rCols));
    const boxH = Math.max(76, Math.floor((innerH - rGapY * (rRows - 1)) / rRows));

    vRooms.forEach((r, rIdx) => {
      const rc = rIdx % rCols;
      const rr = Math.floor(rIdx / rCols);
      const rx = safeNum(r.bounds?.x, vx + innerPadX + rc * (boxW + rGapX));
      const ry = safeNum(r.bounds?.y, vy + innerTop + rr * (boxH + rGapY));
      const rw = safeNum(r.bounds?.width, boxW);
      const rh = safeNum(r.bounds?.height, boxH);

      const live = getRoomLiveOccupancy(db, r.id, r.capacity);
      const compiledRoom = {
        id: r.id,
        venueId: v.id,
        venueName: v.name || v.id,
        name: r.name,
        zoneType: r.zoneType,
        floor: r.floor,
        x: Math.round(rx),
        y: Math.round(ry),
        width: Math.round(rw),
        height: Math.round(rh),
        cx: Math.round(rx + rw / 2),
        cy: Math.round(ry + rh / 2),
        capacity: live.capacity,
        occupancy: live.occupancy,
        occupiedPercent: live.occupiedPercent,
        status: live.status,
        telemetrySource: live.telemetrySource,
        dimensions: r.dimensions || null,
        doors: [],
        cameraIds: []
      };
      compiledRooms.push(compiledRoom);
      roomById[compiledRoom.id] = compiledRoom;
    });
  });

  return { compiledVenues, compiledRooms, roomById };
}

function compileCanonicalFloorplan(db, opts = {}) {
  const { compiledVenues, compiledRooms, roomById } = buildRoomsAndVenues(db);
  const rawRoutes = Array.isArray(db?.graph?.routes) ? db.graph.routes : [];
  const rawCameras = db?.graph?.cameras || {};
  const rawGates = db?.graph?.entryExits || {};

  // Compile corridors and snap door portals cleanly onto facing walls
  const corridors = [];
  const doorSeen = new Set();

  rawRoutes.forEach((route, idx) => {
    const roomA = roomById[route.from];
    const roomB = roomById[route.to];
    if (!roomA || !roomB || roomA.id === roomB.id) return;

    const customWaypoints = Array.isArray(route.waypoints) && route.waypoints.length >= 2
      ? route.waypoints.map(p => [Math.round(Number(p[0])), Math.round(Number(p[1]))])
      : null;

    const routed = customWaypoints
      ? { anchors: resolveFacingDoorAnchors(roomA, roomB), waypoints: customWaypoints }
      : buildOrthogonalWaypoints(roomA, roomB, idx);

    const maxPct = Math.max(roomA.occupiedPercent, roomB.occupiedPercent);
    const congestionLevel = maxPct >= 85 ? 'CONGESTED' : (maxPct >= 60 ? 'MODERATE' : 'CLEAR');

    const corridorObj = {
      id: route.id || `route_${route.from}_${route.to}`,
      fromId: roomA.id,
      toId: roomB.id,
      fromName: roomA.name,
      toName: roomB.name,
      fromVenueId: roomA.venueId,
      toVenueId: roomB.venueId,
      isCrossVenue: Boolean(route.isCrossVenue || roomA.venueId !== roomB.venueId),
      distanceMeters: safeNum(route.distanceMeters, 25),
      transitTimeSeconds: safeNum(route.transitTimeSeconds, 24),
      clearWidthM: safeNum(route.clearWidthM, 2.4),
      bidirectional: route.bidirectional !== false,
      waypoints: routed.waypoints,
      corroborationStatus: route.corroborationStatus || 'MANUAL',
      corroborationScore: safeNum(route.corroborationScore, 0.8),
      observedTransitions: safeNum(route.observedTransitions, 0),
      avgObservedTransitSec: route.avgObservedTransitSec ?? route.transitTimeSeconds ?? null,
      supportingCameras: Array.isArray(route.supportingCameras) ? route.supportingCameras : [],
      lastObservedAt: route.lastObservedAt || null,
      congestionLevel
    };
    corridors.push(corridorObj);

    const doorKeyA = `${roomA.id}:${routed.anchors.faceA}:${routed.anchors.ax}:${routed.anchors.ay}`;
    if (!doorSeen.has(doorKeyA)) {
      doorSeen.add(doorKeyA);
      roomA.doors.push({
        id: `door_${roomA.id}_${roomB.id}`,
        edge: routed.anchors.faceA,
        x: routed.anchors.ax,
        y: routed.anchors.ay,
        type: 'LINK',
        connectedTo: roomB.id
      });
    }
    const doorKeyB = `${roomB.id}:${routed.anchors.faceB}:${routed.anchors.bx}:${routed.anchors.by}`;
    if (!doorSeen.has(doorKeyB)) {
      doorSeen.add(doorKeyB);
      roomB.doors.push({
        id: `door_${roomB.id}_${roomA.id}`,
        edge: routed.anchors.faceB,
        x: routed.anchors.bx,
        y: routed.anchors.by,
        type: 'LINK',
        connectedTo: roomA.id
      });
    }
  });

  // Compile external entry/exit gates
  const gates = [];
  Object.values(rawGates).forEach((gate, idx) => {
    const targetRoom = roomById[gate.targetZone];
    if (!targetRoom) return;
    const anchor = placeWallAnchor(targetRoom, gate.edgeZone || (gate.direction === 'OUT' ? 'EAST' : 'WEST'), 0.35 + (idx % 2) * 0.3);
    gates.push({
      id: gate.id,
      name: gate.name || gate.id,
      hallId: targetRoom.id,
      direction: gate.direction || 'BIDIRECTIONAL',
      x: anchor.x,
      y: anchor.y,
      edge: gate.edgeZone || 'WEST',
      pressurePsi: safeNum(db?.doorSensors?.gatesMesh?.[gate.id]?.pressurePsi, 0)
    });
  });

  // Compile camera markers with active telemetry state
  const cameras = [];
  const camCountersByRoom = {};
  Object.values(rawCameras).forEach((cam) => {
    const room = roomById[cam.hallId];
    if (!room) return;
    const roomIdx = camCountersByRoom[room.id] || 0;
    camCountersByRoom[room.id] = roomIdx + 1;

    const anchor = placeWallAnchor(room, cam.edgeZone || 'SOUTH', 0.25 + (roomIdx % 3) * 0.25);
    const liveCamEntry = db?.cctvMultiCam?.[room.id]?.[cam.id] || null;
    const isRecentlySeen = liveCamEntry && (Date.now() - safeNum(liveCamEntry.timestamp, 0)) < 30000;
    const isOnline = isRecentlySeen || cam.status === 'ONLINE' || Boolean(db?.cctvState?.[room.id] && room.telemetrySource !== 'GRAPH_DEFAULT');

    room.cameraIds.push(cam.id);
    cameras.push({
      id: cam.id,
      name: cam.name || cam.id,
      hallId: room.id,
      venueId: room.venueId,
      edgeZone: cam.edgeZone || 'SOUTH',
      x: safeNum(cam.x, anchor.x),
      y: safeNum(cam.y, anchor.y),
      fovAngleDeg: safeNum(cam.fovAngleDeg, anchor.angleDeg),
      status: isRecentlySeen ? 'STREAMING' : (isOnline ? 'ONLINE' : 'STANDBY'),
      lastCount: liveCamEntry ? liveCamEntry.count : room.occupancy,
      reidActive: Boolean(cam.reidActive)
    });
  });

  // Stable structural hash (geometry + corridors + cameras + doors, excluding transient people counts)
  const hashBasis = JSON.stringify({
    v: compiledVenues.map(v => [v.id, v.name, v.x, v.y, v.width, v.height]),
    r: compiledRooms.map(r => [r.id, r.venueId, r.name, r.x, r.y, r.width, r.height, r.capacity]),
    c: corridors.map(c => [c.id, c.fromId, c.toId, c.waypoints, c.corroborationStatus, c.distanceMeters]),
    cams: cameras.map(cam => [cam.id, cam.hallId, cam.x, cam.y, cam.fovAngleDeg])
  });
  const layoutHash = crypto.createHash('sha256').update(hashBasis).digest('hex').slice(0, 16);

  const compiled = {
    viewBox: CANONICAL_VIEWBOX,
    layoutHash,
    generatedAt: new Date().toISOString(),
    venues: compiledVenues,
    rooms: compiledRooms,
    corridors,
    gates,
    cameras,
    activeRoute: null,
    summary: {
      venuesCount: compiledVenues.length,
      roomsCount: compiledRooms.length,
      corridorsCount: corridors.length,
      corroboratedCount: corridors.filter(c => c.corroborationStatus === 'CORROBORATED').length,
      cameraObservedCount: corridors.filter(c => c.corroborationStatus === 'CAMERA_OBSERVED').length,
      camerasCount: cameras.length
    }
  };

  if (opts.fromId && opts.toId) {
    compiled.activeRoute = findShortestSafeRoute(compiled, opts.fromId, opts.toId);
  }

  return compiled;
}

function findShortestSafeRoute(floorplan, fromId, toId) {
  if (!floorplan || !fromId || !toId || fromId === toId) return null;
  const roomMap = new Map(floorplan.rooms.map(r => [r.id, r]));
  if (!roomMap.has(fromId) || !roomMap.has(toId)) return null;

  const adj = new Map();
  for (const r of floorplan.rooms) adj.set(r.id, []);

  for (const edge of floorplan.corridors) {
    const destB = roomMap.get(edge.toId);
    const destA = roomMap.get(edge.fromId);
    const penaltyB = 1 + ((destB?.occupiedPercent || 0) / 100) * 1.4;
    const penaltyA = 1 + ((destA?.occupiedPercent || 0) / 100) * 1.4;
    const baseWeight = Math.max(1, safeNum(edge.transitTimeSeconds, 20));

    adj.get(edge.fromId)?.push({ to: edge.toId, weight: baseWeight * penaltyB, corridor: edge });
    if (edge.bidirectional !== false) {
      adj.get(edge.toId)?.push({ to: edge.fromId, weight: baseWeight * penaltyA, corridor: edge });
    }
  }

  const dist = new Map();
  const prev = new Map();
  const visited = new Set();
  for (const r of floorplan.rooms) dist.set(r.id, Infinity);
  dist.set(fromId, 0);

  while (visited.size < floorplan.rooms.length) {
    let u = null;
    let best = Infinity;
    for (const [nodeId, d] of dist.entries()) {
      if (!visited.has(nodeId) && d < best) {
        best = d;
        u = nodeId;
      }
    }
    if (!u || best === Infinity || u === toId) break;
    visited.add(u);

    for (const edge of (adj.get(u) || [])) {
      if (visited.has(edge.to)) continue;
      const alt = best + edge.weight;
      if (alt < dist.get(edge.to)) {
        dist.set(edge.to, alt);
        prev.set(edge.to, { from: u, corridor: edge.corridor });
      }
    }
  }

  if (!prev.has(toId)) {
    return { reachable: false, fromId, toId, steps: [], corridorIds: [], totalDistanceMeters: 0, totalTransitSeconds: 0 };
  }

  const pathRooms = [toId];
  const corridorIds = [];
  let totalDistanceMeters = 0;
  let totalTransitSeconds = 0;
  let cur = toId;
  while (prev.has(cur)) {
    const step = prev.get(cur);
    corridorIds.unshift(step.corridor.id);
    totalDistanceMeters += safeNum(step.corridor.distanceMeters, 0);
    totalTransitSeconds += safeNum(step.corridor.transitTimeSeconds, 0);
    pathRooms.unshift(step.from);
    cur = step.from;
  }

  return {
    reachable: true,
    fromId,
    toId,
    pathRooms,
    corridorIds,
    totalDistanceMeters: Math.round(totalDistanceMeters),
    totalTransitSeconds: Math.round(totalTransitSeconds)
  };
}

function getSanitizedPublicFloorplan(db, opts = {}) {
  const full = compileCanonicalFloorplan(db, opts);
  return {
    viewBox: full.viewBox,
    layoutHash: full.layoutHash,
    generatedAt: full.generatedAt,
    isPublicView: true,
    venues: full.venues,
    rooms: full.rooms.map(r => ({
      id: r.id,
      venueId: r.venueId,
      venueName: r.venueName,
      name: r.name,
      zoneType: r.zoneType,
      floor: r.floor,
      x: r.x,
      y: r.y,
      width: r.width,
      height: r.height,
      cx: r.cx,
      cy: r.cy,
      capacity: r.capacity,
      occupancy: r.occupancy,
      occupiedPercent: r.occupiedPercent,
      status: r.status,
      doors: r.doors
    })),
    corridors: full.corridors.map(c => ({
      id: c.id,
      fromId: c.fromId,
      toId: c.toId,
      fromName: c.fromName,
      toName: c.toName,
      fromVenueId: c.fromVenueId,
      toVenueId: c.toVenueId,
      isCrossVenue: c.isCrossVenue,
      distanceMeters: c.distanceMeters,
      transitTimeSeconds: c.transitTimeSeconds,
      clearWidthM: c.clearWidthM,
      bidirectional: c.bidirectional,
      waypoints: c.waypoints,
      corroborationStatus: c.corroborationStatus,
      congestionLevel: c.congestionLevel
    })),
    gates: full.gates.map(g => ({
      id: g.id,
      name: g.name,
      hallId: g.hallId,
      direction: g.direction,
      x: g.x,
      y: g.y,
      edge: g.edge
    })),
    cameras: [], // Stripped from unauthenticated/unassigned public view
    activeRoute: full.activeRoute,
    summary: {
      venuesCount: full.summary.venuesCount,
      roomsCount: full.summary.roomsCount,
      corridorsCount: full.summary.corridorsCount,
      corroboratedCount: full.summary.corroboratedCount,
      cameraObservedCount: full.summary.cameraObservedCount
    }
  };
}

function syncRoomOperationalStructures(db, roomObj) {
  if (!db || !roomObj || !roomObj.id) return;
  const hallId = roomObj.id;
  if (!db.graph.halls) db.graph.halls = {};
  db.graph.halls[hallId] = {
    ...(db.graph.halls[hallId] || {}),
    id: hallId,
    name: roomObj.name,
    capacity: roomObj.capacity,
    venueId: roomObj.venueId,
    zoneType: roomObj.zoneType,
    floor: roomObj.floor,
    bounds: roomObj.bounds || null,
    forceVisible: true
  };

  if (!db.roomsState) db.roomsState = {};
  if (!db.roomsState[hallId]) {
    db.roomsState[hallId] = {
      percent: 0,
      status: 'OPTIMAL',
      label: `${roomObj.name} (Assigned)`,
      seats: `0 / ${roomObj.capacity} Pax`,
      note: 'Newly assigned venue room'
    };
  }

  // Ensure schedule slots initialize key cleanly
  const activeSched = db.schedulesByDate?.[db.activeDate];
  if (activeSched) {
    for (const sId of Object.keys(activeSched)) {
      if (!(hallId in activeSched[sId])) {
        activeSched[sId][hallId] = null;
      }
    }
  }
}

module.exports = {
  CANONICAL_VIEWBOX,
  compileCanonicalFloorplan,
  findShortestSafeRoute,
  getSanitizedPublicFloorplan,
  syncRoomOperationalStructures
};
