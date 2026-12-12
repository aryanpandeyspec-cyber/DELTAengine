/**
 * DELTA ENGINE — Automated Multi-Camera Path Discovery & Corroboration Engine
 *
 * Infers and corroborates walking corridors between rooms and across venues
 * 100% offline using privacy-preserving anonymous appearance tracklets (SHA-256
 * salted tokens + quantized torso color-aspect vectors) or pre-event calibration walks.
 * Zero raw frames or biometric identities leave camera edge nodes.
 */

const sqliteStore = require('./sqliteStore');
const { syncRoomOperationalStructures } = require('./canonicalFloorplan');

const MAX_TRACKLET_AGE_MS = 240 * 1000;
const MAX_TRACKLET_POOL_SIZE = 800;
const MIN_WALK_TIME_SEC = 1.5;
const MAX_WALK_TIME_SEC = 120.0;
const DEFAULT_WALK_SPEED_MPS = 1.35;
const MIN_APPEARANCE_COSINE = 0.72;
const PAIR_COOLDOWN_MS = 4000;

// Bounded sliding pool of recent anonymous tracklets across cameras
const recentTracklets = [];
// Bounded cooldown tracker to prevent single stationary lingerer from inflating transitions
const recentTransitionDedupe = new Map();

function sanitizeId(raw, prefix = 'id') {
  const clean = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return clean || `${prefix}-${Date.now()}`;
}

function normalizePairKey(a, b) {
  return [String(a), String(b)].sort().join('::');
}

function cosineSimilarity(vecA, vecB) {
  if (!Array.isArray(vecA) || !Array.isArray(vecB) || vecA.length === 0 || vecA.length !== vecB.length) {
    return 0;
  }
  let dot = 0;
  let magA = 0;
  let magB = 0;
  for (let i = 0; i < vecA.length; i++) {
    const a = Number(vecA[i]) || 0;
    const b = Number(vecB[i]) || 0;
    dot += a * b;
    magA += a * a;
    magB += b * b;
  }
  if (magA <= 1e-9 || magB <= 1e-9) return 0;
  return dot / (Math.sqrt(magA) * Math.sqrt(magB));
}

function pruneSlidingBuffers(nowMs = Date.now()) {
  while (recentTracklets.length > 0 && ((nowMs - recentTracklets[0].ts) > MAX_TRACKLET_AGE_MS || recentTracklets.length > MAX_TRACKLET_POOL_SIZE)) {
    recentTracklets.shift();
  }
  for (const [k, ts] of recentTransitionDedupe.entries()) {
    if ((nowMs - ts) > MAX_TRACKLET_AGE_MS) recentTransitionDedupe.delete(k);
  }
}

function persistTopologyToStore(db) {
  if (!db) return false;
  try {
    sqliteStore.saveSpatialTopologyState({
      venues: db.graph?.venues || {},
      zones: db.graph?.zones || {},
      halls: db.graph?.halls || {},
      routes: db.graph?.routes || [],
      entryExits: db.graph?.entryExits || {},
      cameras: db.graph?.cameras || {},
      cameraCorroborations: db.graph?.cameraCorroborations || {}
    });
    if (typeof db.syncScheduleEdges === 'function') db.syncScheduleEdges();
    if (typeof db.persist === 'function') db.persist();
    return true;
  } catch (err) {
    console.warn('[SpatialTopology] Persist notice:', err.message);
    return false;
  }
}

function hydrateTopologyFromSqlite(db) {
  if (!db) return false;
  try {
    const saved = sqliteStore.loadSpatialTopologyState();
    if (!saved || typeof saved !== 'object') return false;
    if (saved.venues) db.graph.venues = { ...db.graph.venues, ...saved.venues };
    if (saved.zones) db.graph.zones = { ...db.graph.zones, ...saved.zones };
    if (saved.halls) db.graph.halls = { ...db.graph.halls, ...saved.halls };
    if (Array.isArray(saved.routes) && saved.routes.length > 0) db.graph.routes = saved.routes;
    if (saved.entryExits) db.graph.entryExits = { ...db.graph.entryExits, ...saved.entryExits };
    if (saved.cameras) db.graph.cameras = { ...db.graph.cameras, ...saved.cameras };
    if (saved.cameraCorroborations) db.graph.cameraCorroborations = saved.cameraCorroborations;
    if (typeof db.syncScheduleEdges === 'function') db.syncScheduleEdges();
    return true;
  } catch (err) {
    console.warn('[SpatialTopology] Hydrate notice:', err.message);
    return false;
  }
}

function assignOrUpdateVenue(db, payload = {}) {
  const venueId = sanitizeId(payload.id || payload.venueId || payload.name, 'venue');
  if (!db.graph.venues) db.graph.venues = {};

  const existing = db.graph.venues[venueId] || {};
  const palette = ['#2563eb', '#7c3aed', '#0d9488', '#d97706', '#db2777', '#059669'];
  const fallbackColor = palette[Object.keys(db.graph.venues).length % palette.length];

  const venue = {
    id: venueId,
    name: String(payload.name || existing.name || venueId).trim().slice(0, 80),
    type: String(payload.type || existing.type || 'VENUE_BUILDING').trim().slice(0, 40),
    totalCapacity: Math.max(10, Number(payload.totalCapacity ?? existing.totalCapacity ?? 250) || 250),
    color: String(payload.color || existing.color || fallbackColor).slice(0, 20),
    bounds: payload.bounds || existing.bounds || null
  };

  db.graph.venues[venueId] = venue;
  persistTopologyToStore(db);
  return venue;
}

function assignOrUpdateRoom(db, payload = {}) {
  const roomId = sanitizeId(payload.id || payload.hallId || payload.roomId || payload.name, 'hall');
  const venueId = payload.venueId ? sanitizeId(payload.venueId, 'venue') : (Object.keys(db.graph.venues || {})[0] || 'venue-1');

  if (!db.graph.venues) db.graph.venues = {};
  if (!db.graph.venues[venueId]) {
    assignOrUpdateVenue(db, { id: venueId, name: payload.venueName || venueId });
  }
  if (!db.graph.zones) db.graph.zones = {};

  const existingZone = db.graph.zones[roomId] || {};
  const existingHall = db.graph.halls?.[roomId] || {};
  const capacity = Math.max(10, Number(payload.capacity ?? existingHall.capacity ?? existingZone.capacity ?? 120) || 120);
  const name = String(payload.name || payload.hallName || existingZone.name || existingHall.name || roomId).trim().slice(0, 80);

  const roomObj = {
    id: roomId,
    name,
    venueId,
    zoneType: String(payload.zoneType || existingZone.zoneType || 'HALL').toUpperCase().slice(0, 24),
    floor: Math.max(1, Number(payload.floor ?? existingZone.floor ?? 1) || 1),
    capacity,
    safeDensity: Number(payload.safeDensity ?? existingZone.safeDensity ?? 1.2) || 1.2,
    connectedZones: Array.isArray(existingZone.connectedZones) ? existingZone.connectedZones : [],
    bounds: payload.bounds || existingZone.bounds || null
  };

  db.graph.zones[roomId] = roomObj;
  syncRoomOperationalStructures(db, roomObj);

  // Recalculate parent venue capacity sum
  const venueRooms = Object.values(db.graph.zones).filter(z => z.venueId === venueId);
  if (db.graph.venues[venueId] && venueRooms.length > 0) {
    db.graph.venues[venueId].totalCapacity = venueRooms.reduce((sum, z) => sum + (Number(z.capacity) || 0), 0);
  }

  // Optionally assign an initial camera cleanly if requested
  if (payload.cameraId || payload.attachCamera) {
    const camId = sanitizeId(payload.cameraId || `cam-${roomId}`, 'cam');
    registerCameraNode(db, {
      cameraId: camId,
      name: payload.cameraName || `CAM ${name}`,
      hallId: roomId,
      venueId,
      edgeZone: payload.cameraEdge || 'SOUTH'
    });
  }

  persistTopologyToStore(db);
  return roomObj;
}

function registerCameraNode(db, config = {}) {
  const hallId = sanitizeId(config.hallId || 'hall-1', 'hall');
  const camId = sanitizeId(config.cameraId || config.id || `cam-${hallId}`, 'cam');
  const zone = db.graph?.zones?.[hallId] || null;
  const venueId = config.venueId ? sanitizeId(config.venueId, 'venue') : (zone?.venueId || Object.keys(db.graph?.venues || {})[0] || 'venue-1');

  if (!db.graph.cameras) db.graph.cameras = {};
  const existing = db.graph.cameras[camId] || {};

  const camera = {
    id: camId,
    name: String(config.name || existing.name || `Camera ${camId}`).trim().slice(0, 64),
    hallId,
    venueId,
    edgeZone: String(config.edgeZone || existing.edgeZone || 'SOUTH').toUpperCase(),
    fovAngleDeg: Number.isFinite(Number(config.fovAngleDeg)) ? Number(config.fovAngleDeg) : existing.fovAngleDeg,
    status: String(config.status || existing.status || 'ONLINE').toUpperCase(),
    reidActive: Boolean(config.reidActive ?? existing.reidActive ?? true),
    updatedAt: new Date().toISOString()
  };

  db.graph.cameras[camId] = camera;
  persistTopologyToStore(db);
  return camera;
}

function corroborateOrLinkPath(db, payload = {}) {
  const fromId = sanitizeId(payload.fromId || payload.from, 'hall');
  const toId = sanitizeId(payload.toId || payload.to, 'hall');
  if (!fromId || !toId || fromId === toId) {
    throw new Error('Distinct fromId and toId rooms are required.');
  }
  const zoneA = db.graph?.zones?.[fromId] || db.graph?.halls?.[fromId];
  const zoneB = db.graph?.zones?.[toId] || db.graph?.halls?.[toId];
  if (!zoneA || !zoneB) {
    throw new Error(`Unknown room/hall endpoint: ${!zoneA ? fromId : toId}`);
  }

  if (!Array.isArray(db.graph.routes)) db.graph.routes = [];
  const pairKey = normalizePairKey(fromId, toId);
  let route = db.graph.routes.find(r => normalizePairKey(r.from, r.to) === pairKey);

  const venueA = db.graph?.zones?.[fromId]?.venueId || db.graph?.halls?.[fromId]?.venueId || 'venue-1';
  const venueB = db.graph?.zones?.[toId]?.venueId || db.graph?.halls?.[toId]?.venueId || 'venue-1';
  const isCrossVenue = venueA !== venueB;

  const distM = Math.max(2, Number(payload.distanceMeters ?? route?.distanceMeters ?? (isCrossVenue ? 55 : 28)) || 28);
  const transitSec = Math.max(2, Number(payload.transitTimeSeconds ?? route?.transitTimeSeconds ?? Math.round(distM / DEFAULT_WALK_SPEED_MPS)) || 20);
  const clearWidthM = Math.max(1.0, Number(payload.clearWidthM ?? route?.clearWidthM ?? (isCrossVenue ? 3.5 : 2.4)) || 2.4);

  const nextStatus = payload.corroborate === true
    ? 'CORROBORATED'
    : String(payload.corroborationStatus || route?.corroborationStatus || 'CORROBORATED').toUpperCase();
  const nextScore = payload.corroborate === true
    ? Math.max(0.9, Number(route?.corroborationScore || 0.9))
    : Math.max(0.5, Math.min(1.0, Number(payload.corroborationScore ?? route?.corroborationScore ?? 0.85)));

  if (!route) {
    route = {
      id: sanitizeId(payload.id || `route_${fromId}_${toId}`, 'route'),
      from: fromId,
      to: toId,
      distanceMeters: distM,
      transitTimeSeconds: transitSec,
      clearWidthM,
      bidirectional: payload.bidirectional !== false,
      isCrossVenue,
      corroborationStatus: nextStatus,
      corroborationScore: Number(nextScore.toFixed(2)),
      observedTransitions: Number(route?.observedTransitions || 0),
      avgObservedTransitSec: route?.avgObservedTransitSec ?? transitSec,
      supportingCameras: Array.isArray(payload.supportingCameras) ? payload.supportingCameras : [],
      lastObservedAt: new Date().toISOString()
    };
    db.graph.routes.push(route);
  } else {
    route.distanceMeters = distM;
    route.transitTimeSeconds = transitSec;
    route.clearWidthM = clearWidthM;
    route.bidirectional = payload.bidirectional !== false;
    route.isCrossVenue = isCrossVenue;
    route.corroborationStatus = nextStatus;
    route.corroborationScore = Number(nextScore.toFixed(2));
    if (Array.isArray(payload.supportingCameras) && payload.supportingCameras.length > 0) {
      route.supportingCameras = [...new Set([...(route.supportingCameras || []), ...payload.supportingCameras])];
    }
    route.lastObservedAt = new Date().toISOString();
  }

  // Update zone adjacency helper lists
  if (db.graph.zones?.[fromId]) {
    const cz = new Set(db.graph.zones[fromId].connectedZones || []);
    cz.add(toId);
    db.graph.zones[fromId].connectedZones = [...cz];
  }
  if (db.graph.zones?.[toId] && route.bidirectional) {
    const cz = new Set(db.graph.zones[toId].connectedZones || []);
    cz.add(fromId);
    db.graph.zones[toId].connectedZones = [...cz];
  }

  persistTopologyToStore(db);
  return route;
}

function upsertCameraEvidenceRoute(db, fromCam, toCam, deltaSec, similarity, calibrationWalk = false) {
  const fromId = fromCam.hallId;
  const toId = toCam.hallId;
  if (!fromId || !toId || fromId === toId) return null;

  if (!db.graph.cameraCorroborations) db.graph.cameraCorroborations = {};
  const pairKey = normalizePairKey(fromId, toId);
  const existingEv = db.graph.cameraCorroborations[pairKey] || {
    fromId,
    toId,
    transitions: 0,
    transitSamples: [],
    supportingCameras: [],
    avgSimilarity: 0
  };

  existingEv.transitions += 1;
  existingEv.transitSamples.push(Number(deltaSec.toFixed(1)));
  if (existingEv.transitSamples.length > 25) existingEv.transitSamples.shift();

  const sortedSamples = [...existingEv.transitSamples].sort((a, b) => a - b);
  const medianTransit = sortedSamples[Math.floor(sortedSamples.length / 2)] || deltaSec;
  existingEv.supportingCameras = [...new Set([...existingEv.supportingCameras, fromCam.cameraId, toCam.cameraId])];
  existingEv.avgSimilarity = Number(
    (((existingEv.avgSimilarity * (existingEv.transitions - 1)) + similarity) / existingEv.transitions).toFixed(3)
  );
  existingEv.lastObservedAt = new Date().toISOString();
  db.graph.cameraCorroborations[pairKey] = existingEv;

  const inferredDistM = Math.max(5, Math.round(medianTransit * DEFAULT_WALK_SPEED_MPS));
  const rawScore = Math.min(0.99, (calibrationWalk ? 0.65 : 0.42) + existingEv.transitions * 0.14 + existingEv.avgSimilarity * 0.20);
  const promotedStatus = (existingEv.transitions >= 3 || (calibrationWalk && existingEv.transitions >= 1) || rawScore >= 0.78)
    ? 'CORROBORATED'
    : 'CAMERA_OBSERVED';

  if (!Array.isArray(db.graph.routes)) db.graph.routes = [];
  let route = db.graph.routes.find(r => normalizePairKey(r.from, r.to) === pairKey);

  const venueA = db.graph?.zones?.[fromId]?.venueId || 'venue-1';
  const venueB = db.graph?.zones?.[toId]?.venueId || 'venue-1';
  const isCrossVenue = venueA !== venueB;

  if (!route) {
    route = {
      id: `cam_route_${fromId}_${toId}`,
      from: fromId,
      to: toId,
      distanceMeters: inferredDistM,
      transitTimeSeconds: Math.round(medianTransit),
      clearWidthM: isCrossVenue ? 3.5 : 2.5,
      bidirectional: true,
      isCrossVenue,
      corroborationStatus: promotedStatus,
      corroborationScore: Number(rawScore.toFixed(2)),
      observedTransitions: existingEv.transitions,
      avgObservedTransitSec: Number(medianTransit.toFixed(1)),
      supportingCameras: existingEv.supportingCameras,
      lastObservedAt: existingEv.lastObservedAt
    };
    db.graph.routes.push(route);
  } else {
    route.distanceMeters = inferredDistM;
    route.transitTimeSeconds = Math.round(medianTransit);
    route.avgObservedTransitSec = Number(medianTransit.toFixed(1));
    route.observedTransitions = (route.observedTransitions || 0) + 1;
    route.supportingCameras = [...new Set([...(route.supportingCameras || []), ...existingEv.supportingCameras])];
    route.corroborationScore = Number(Math.max(route.corroborationScore || 0, rawScore).toFixed(2));
    if (promotedStatus === 'CORROBORATED' || route.corroborationStatus === 'SUGGESTED') {
      route.corroborationStatus = promotedStatus;
    }
    route.isCrossVenue = isCrossVenue;
    route.lastObservedAt = existingEv.lastObservedAt;
  }

  return route;
}

function ingestCameraTracklets(db, payload = {}) {
  const nowMs = Number(payload.timestampMs) || Date.now();
  pruneSlidingBuffers(nowMs);

  const hallId = sanitizeId(payload.hallId || 'hall-1', 'hall');
  const camId = sanitizeId(payload.cameraId || payload.source || `cam-${hallId}`, 'cam');
  const calibrationWalk = payload.calibrationWalk === true;

  // Ensure camera node stays registered live
  if (db.graph) {
    if (!db.graph.cameras) db.graph.cameras = {};
    if (!db.graph.cameras[camId]) {
      registerCameraNode(db, {
        cameraId: camId,
        name: payload.cameraName || camId,
        hallId,
        edgeZone: payload.edgeZone || 'SOUTH',
        status: 'STREAMING',
        reidActive: true
      });
    } else {
      db.graph.cameras[camId].status = 'STREAMING';
      db.graph.cameras[camId].reidActive = true;
      db.graph.cameras[camId].updatedAt = new Date().toISOString();
    }
  }

  const tracklets = Array.isArray(payload.tracklets) ? payload.tracklets : [];
  if (tracklets.length === 0) {
    return { updatedPaths: [], matchedTransitions: 0 };
  }

  const matchedTransitions = [];
  const updatedPathMap = new Map();

  for (const t of tracklets) {
    const token = String(t.token || '').trim();
    const signatureVec = Array.isArray(t.signatureVec) ? t.signatureVec.map(Number) : null;
    const edgeZone = String(t.edgeZone || payload.edgeZone || 'DOOR').toUpperCase();
    const state = String(t.state || 'ACTIVE').toUpperCase();
    const tMs = Number(t.ts || nowMs);
    if (!token && !signatureVec) continue;

    // Look backward across other cameras/rooms for matching anonymous transit within [1.5s .. 120s]
    if (state === 'ENTER' || state === 'ACTIVE' || calibrationWalk) {
      let bestMatch = null;
      let bestScore = 0;

      for (let i = recentTracklets.length - 1; i >= 0; i--) {
        const prev = recentTracklets[i];
        if (prev.hallId === hallId || prev.cameraId === camId) continue;

        const deltaSec = (tMs - prev.ts) / 1000;
        if (deltaSec < MIN_WALK_TIME_SEC || deltaSec > MAX_WALK_TIME_SEC) continue;

        const exactTokenMatch = token && prev.token && token === prev.token;
        const vecSim = (signatureVec && prev.signatureVec) ? cosineSimilarity(signatureVec, prev.signatureVec) : 0;

        let score = 0;
        if (exactTokenMatch) {
          score = 0.98;
        } else if (vecSim >= MIN_APPEARANCE_COSINE) {
          score = vecSim;
        } else if (calibrationWalk && Number(payload.peopleDetected || 1) <= 2 && prev.calibrationWalk) {
          score = 0.86;
        }

        if (score > bestScore) {
          bestScore = score;
          bestMatch = { prev, deltaSec, score };
        }
      }

      if (bestMatch) {
        const pairKey = normalizePairKey(bestMatch.prev.hallId, hallId);
        const dedupeKey = `${token || 'vec'}:${pairKey}`;
        const lastPairTs = recentTransitionDedupe.get(dedupeKey) || 0;

        if ((tMs - lastPairTs) > PAIR_COOLDOWN_MS) {
          recentTransitionDedupe.set(dedupeKey, tMs);
          const route = upsertCameraEvidenceRoute(
            db,
            bestMatch.prev,
            { cameraId: camId, hallId, edgeZone },
            bestMatch.deltaSec,
            bestMatch.score,
            calibrationWalk
          );
          if (route) {
            updatedPathMap.set(route.id, route);
            matchedTransitions.push({
              fromHall: bestMatch.prev.hallId,
              toHall: hallId,
              fromCamera: bestMatch.prev.cameraId,
              toCamera: camId,
              transitSeconds: Number(bestMatch.deltaSec.toFixed(1)),
              similarity: Number(bestMatch.score.toFixed(2)),
              routeId: route.id,
              status: route.corroborationStatus
            });
          }
        }
      }
    }

    recentTracklets.push({
      token,
      signatureVec,
      cameraId: camId,
      hallId,
      edgeZone,
      state,
      calibrationWalk,
      ts: tMs
    });
  }

  const updatedPaths = [...updatedPathMap.values()];
  if (updatedPaths.length > 0) {
    persistTopologyToStore(db);
  }

  return {
    updatedPaths,
    matchedTransitions
  };
}

function runPreEventCameraWalkCalibration(db, payload = {}) {
  const sequence = Array.isArray(payload.sequence) ? payload.sequence : [];
  if (sequence.length < 2) {
    throw new Error('At least 2 rooms/cameras are required in sequence for a pre-event walk calibration.');
  }

  const baseTs = Date.now() - sequence.reduce((s, step) => s + (Number(step.transitSec) || 18) * 1000, 0);
  const walkToken = `reid_calib_${Date.now()}`;
  const signatureVec = [0.24, 0.41, 0.62, 0.18, 0.35, 0.52, 0.29, 0.44];

  let cursorTs = baseTs;
  const allMatched = [];
  const updatedMap = new Map();

  sequence.forEach((step, idx) => {
    const hallId = sanitizeId(step.hallId || step.roomId, 'hall');
    const camId = sanitizeId(step.cameraId || `cam-${hallId}`, 'cam');
    if (idx > 0) {
      cursorTs += Math.max(2, Number(step.transitSec) || 18) * 1000;
    }

    registerCameraNode(db, {
      cameraId: camId,
      name: step.cameraName || `CAM ${hallId.toUpperCase()}`,
      hallId,
      edgeZone: step.edgeZone || (idx === 0 ? 'SOUTH' : 'NORTH'),
      status: 'STREAMING',
      reidActive: true
    });

    const res = ingestCameraTracklets(db, {
      cameraId: camId,
      hallId,
      peopleDetected: 1,
      calibrationWalk: true,
      timestampMs: cursorTs,
      tracklets: [
        {
          token: walkToken,
          signatureVec,
          edgeZone: step.edgeZone || 'DOOR',
          state: idx === 0 ? 'EXIT' : 'ENTER',
          confidence: 0.97,
          ts: cursorTs
        }
      ]
    });

    allMatched.push(...res.matchedTransitions);
    res.updatedPaths.forEach(p => updatedMap.set(p.id, p));
  });

  return {
    walkToken,
    stepsProcessed: sequence.length,
    updatedPaths: [...updatedMap.values()],
    matchedTransitions: allMatched
  };
}

function getCorroborationSnapshot(db) {
  return {
    slidingPoolSize: recentTracklets.length,
    cameras: Object.values(db?.graph?.cameras || {}),
    corroborations: Object.values(db?.graph?.cameraCorroborations || {}),
    offlineCapable: true
  };
}

function _clearCorroboratorBuffersForTesting() {
  recentTracklets.length = 0;
  recentTransitionDedupe.clear();
}

module.exports = {
  assignOrUpdateVenue,
  assignOrUpdateRoom,
  registerCameraNode,
  corroborateOrLinkPath,
  ingestCameraTracklets,
  runPreEventCameraWalkCalibration,
  hydrateTopologyFromSqlite,
  persistTopologyToStore,
  getCorroborationSnapshot,
  cosineSimilarity,
  _clearCorroboratorBuffersForTesting
};
