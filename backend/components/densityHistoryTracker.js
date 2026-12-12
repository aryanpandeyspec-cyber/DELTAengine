/**
 * DELTA ENGINE — Multi-Venue Population Density Time-Series & Low-Strain Matrix
 *
 * Maintains a bounded O(1) circular ring buffer (36 points max per room, <12KB RAM)
 * of room population density percentages so multi-screen command walls can monitor
 * unlimited venues with zero extra video/WebRTC decoders on client machines.
 */

const MAX_HISTORY_POINTS = 36;
const SAMPLE_MIN_INTERVAL_MS = 2000;

const historyStore = new Map(); // roomId -> { lastSampleTs, lastOcc, points: [{ t, occ, cap, pct, status }] }

function normalizeRoomState(db, roomId, roomMeta = {}) {
  const rsMap = { 'hall-1': 'room1', 'hall-2': 'room2', 'hall-3': 'room3', 'hall-4': 'room4', 'hall-5': 'room5' };
  const rs = db?.roomsState?.[rsMap[roomId] || roomId] || db?.roomsState?.[roomId] || null;
  const cctv = db?.cctvState?.[roomId] || null;
  const hall = db?.graph?.halls?.[roomId] || {};
  const zone = db?.graph?.zones?.[roomId] || {};

  const cap = Math.max(1, Number(hall.capacity ?? zone.capacity ?? roomMeta.capacity ?? 120) || 120);
  let occ = 0;
  let feedType = 'MESH_VECTOR';
  if (cctv && Number.isFinite(Number(cctv.peopleDetected))) {
    occ = Math.max(0, Math.round(Number(cctv.peopleDetected)));
    feedType = cctv.source || 'CCTV_HEADCOUNT';
  } else if (hall && Number.isFinite(Number(hall.currentOccupancy))) {
    occ = Math.max(0, Math.round(Number(hall.currentOccupancy)));
  } else if (rs && Number.isFinite(Number(rs.percent))) {
    occ = Math.round((Number(rs.percent) / 100) * cap);
  }
  if (roomId === 'hall-2' && db?.doorSensors && Number.isFinite(Number(db.doorSensors.netOccupancy))) {
    if (!cctv || (Date.now() - (Number(db.doorSensors.lastEventEpoch) || 0)) < 15000) {
      occ = Math.max(occ, Math.max(0, Math.round(Number(db.doorSensors.netOccupancy))));
      feedType = 'TOF_DOOR_MESH';
    }
  }

  const pct = Math.min(100, Math.max(0, Math.round((occ / cap) * 100)));
  const status = pct >= 85 ? 'CRITICAL' : (pct >= 60 ? 'ELEVATED' : 'OPTIMAL');
  const defaultAreaM2 = Math.max(40, Math.round(cap * 1.8));
  const areaM2 = Number(hall?.spatialModel?.dimensions?.areaM2 || hall?.cadBlueprint?.dimensions?.areaM2 || zone.areaM2 || defaultAreaM2) || defaultAreaM2;
  const paxPerSqm = Number((occ / Math.max(1, areaM2)).toFixed(2));

  return { occ, cap, pct, status, areaM2, paxPerSqm, feedType };
}

function recordDensitySample(hallId, sample = {}) {
  if (!hallId) return;
  const now = Number(sample.ts) || Date.now();
  const occ = Math.max(0, Math.round(Number(sample.occupancy) || 0));
  const cap = Math.max(1, Math.round(Number(sample.capacity) || 120));
  const pct = Math.min(100, Math.max(0, Math.round((occ / cap) * 100)));
  const status = pct >= 85 ? 'CRITICAL' : (pct >= 60 ? 'ELEVATED' : 'OPTIMAL');

  let entry = historyStore.get(hallId);
  if (!entry) {
    entry = { lastSampleTs: 0, lastOcc: -1, points: [] };
    historyStore.set(hallId, entry);
  }

  const changed = entry.lastOcc !== occ;
  if (!changed && (now - entry.lastSampleTs) < SAMPLE_MIN_INTERVAL_MS) {
    return;
  }

  entry.lastSampleTs = now;
  entry.lastOcc = occ;
  entry.points.push({ t: now, occ, cap, pct, status });
  while (entry.points.length > MAX_HISTORY_POINTS) {
    entry.points.shift();
  }
}

function getRoomHistory(roomId, currentLive) {
  let entry = historyStore.get(roomId);
  if (!entry || entry.points.length === 0) {
    recordDensitySample(roomId, { occupancy: currentLive.occ, capacity: currentLive.cap });
    entry = historyStore.get(roomId);
  }
  const pts = entry ? entry.points : [];
  let trendDelta = 0;
  if (pts.length >= 2) {
    const compareIdx = Math.max(0, pts.length - 4);
    trendDelta = currentLive.occ - pts[compareIdx].occ;
  }
  const trend = trendDelta > 1 ? 'RISING' : (trendDelta < -1 ? 'FALLING' : 'STABLE');
  return { points: pts, trendDelta, trend };
}

function buildDensityMatrix(db, opts = {}) {
  const rawVenues = db?.graph?.venues || {};
  const rawZones = db?.graph?.zones || {};
  const rawHalls = db?.graph?.halls || {};
  const macroIds = new Set(['hall-kumbh', 'hall-rally', 'hall-stadium']);

  const venuesList = Object.values(rawVenues);
  const defaultVenueId = venuesList[0]?.id || 'venue-1';

  const roomsMap = {};
  for (const [id, z] of Object.entries(rawZones)) {
    roomsMap[id] = {
      id,
      name: z.name || rawHalls[id]?.name || id,
      venueId: z.venueId && rawVenues[z.venueId] ? z.venueId : defaultVenueId,
      venueName: rawVenues[z.venueId]?.name || rawVenues[defaultVenueId]?.name || 'Main Venue',
      zoneType: z.zoneType || 'HALL',
      capacity: z.capacity
    };
  }
  for (const [id, h] of Object.entries(rawHalls)) {
    if (roomsMap[id]) continue;
    if (macroIds.has(id) && !h.venueId && !h.forceVisible) continue;
    const vId = h.venueId && rawVenues[h.venueId] ? h.venueId : defaultVenueId;
    roomsMap[id] = {
      id,
      name: h.name || id,
      venueId: vId,
      venueName: rawVenues[vId]?.name || 'Main Venue',
      zoneType: h.zoneType || 'HALL',
      capacity: h.capacity
    };
  }

  const rooms = [];
  let totalOccupancy = 0;
  let totalCapacity = 0;
  let criticalRooms = 0;
  let elevatedRooms = 0;

  for (const roomMeta of Object.values(roomsMap)) {
    if (opts.venueId && roomMeta.venueId !== opts.venueId) continue;
    const live = normalizeRoomState(db, roomMeta.id, roomMeta);
    recordDensitySample(roomMeta.id, { occupancy: live.occ, capacity: live.cap });
    const hist = getRoomHistory(roomMeta.id, live);

    totalOccupancy += live.occ;
    totalCapacity += live.cap;
    if (live.status === 'CRITICAL') criticalRooms++;
    else if (live.status === 'ELEVATED') elevatedRooms++;

    const camCount = Object.values(db?.graph?.cameras || {}).filter(c => c.hallId === roomMeta.id).length;
    rooms.push({
      id: roomMeta.id,
      name: roomMeta.name,
      venueId: roomMeta.venueId,
      venueName: roomMeta.venueName,
      zoneType: roomMeta.zoneType,
      occupancy: live.occ,
      capacity: live.cap,
      occupiedPercent: live.pct,
      areaM2: live.areaM2,
      paxPerSqm: live.paxPerSqm,
      status: live.status,
      trend: hist.trend,
      trendDelta: hist.trendDelta,
      feedType: opts.isPublic ? 'PUBLIC_AGGREGATE' : live.feedType,
      cameraCount: opts.isPublic ? undefined : camCount,
      history: hist.points.map(p => ({ t: p.t, pct: p.pct, occ: p.occ }))
    });
  }

  const venues = venuesList.map(v => {
    const vRooms = rooms.filter(r => r.venueId === v.id);
    const vOcc = vRooms.reduce((s, r) => s + r.occupancy, 0);
    const vCap = vRooms.reduce((s, r) => s + r.capacity, 0) || Number(v.totalCapacity || 250);
    return {
      id: v.id,
      name: v.name,
      color: v.color || '#2563eb',
      roomCount: vRooms.length,
      occupancy: vOcc,
      capacity: vCap,
      occupiedPercent: vCap > 0 ? Math.min(100, Math.round((vOcc / vCap) * 100)) : 0
    };
  });

  return {
    generatedAt: new Date().toISOString(),
    isPublicView: Boolean(opts.isPublic),
    lowStrainMode: 'TELEMETRY_VECTOR_STREAM',
    extraVideoDecoders: 0,
    summary: {
      venuesCount: venues.length,
      roomsCount: rooms.length,
      totalOccupancy,
      totalCapacity,
      overallPercent: totalCapacity > 0 ? Math.min(100, Math.round((totalOccupancy / totalCapacity) * 100)) : 0,
      criticalRooms,
      elevatedRooms
    },
    venues,
    rooms
  };
}

function getPublicDensityMatrix(db, opts = {}) {
  return buildDensityMatrix(db, { ...opts, isPublic: true });
}

module.exports = {
  recordDensitySample,
  buildDensityMatrix,
  getPublicDensityMatrix
};
