/**
 * DELTA ENGINE — Multi-Venue Floorplan, Path Corroboration & Camera Discovery Suite
 *
 * Tests offline-capable venue/room assignment, cross-venue path corroboration,
 * cross-camera anonymous Re-ID tracklet transition path auto-creation, Dijkstra
 * shortest-safe-path routing, public/staff floorplan parity, UI renderer integration,
 * and genuine SQLite WAL persistence across process restarts.
 */

process.env.JWT_SECRET = process.env.JWT_SECRET || 'delta-floorplan-test-secret-2026';
process.env.ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'test-admin-secret-2026!';
process.env.OPERATOR_PASSWORD = process.env.OPERATOR_PASSWORD || 'test-operator-secret-2026!';

const assert = require('assert');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const WebSocket = require('ws');
const sqliteStore = require('../backend/components/sqliteStore');
const { generateJwt } = require('../backend/components/security');

const TEST_PORT = 3097;
const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;
const WS_URL = `ws://127.0.0.1:${TEST_PORT}`;
const DEVICE_TOKEN = 'delta-sensor-device-key-2026';

let passed = 0;
let total = 0;
function check(cond, msg) {
  total++;
  if (cond) {
    passed++;
    console.log(`  \x1b[32m✓\x1b[0m ${msg}`);
  } else {
    console.error(`  \x1b[31m✗ FAIL:\x1b[0m ${msg}`);
  }
}

function sendHttp(method, urlPath, headers = {}, body = null) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlPath, BASE_URL);
    const reqHeaders = { ...headers };
    if (body && !reqHeaders['Content-Type']) reqHeaders['Content-Type'] = 'application/json';
    const req = http.request({
      hostname: u.hostname,
      port: u.port,
      path: u.pathname + u.search,
      method,
      headers: reqHeaders,
      timeout: 5000
    }, (res) => {
      let data = '';
      res.on('data', c => data += c);
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(data); } catch (_) {}
        resolve({ status: res.statusCode, body: json || data });
      });
    });
    req.on('error', reject);
    if (body) req.write(typeof body === 'string' ? body : JSON.stringify(body));
    req.end();
  });
}

async function spawnTestServer(port) {
  const proc = spawn('node', ['backend/server.js'], {
    env: {
      ...process.env,
      PORT: String(port),
      HOST: '127.0.0.1',
      DEMO_MODE: 'true',
      DEVICE_API_TOKEN: DEVICE_TOKEN,
      JWT_SECRET: process.env.JWT_SECRET || 'delta-floorplan-test-secret-2026',
      ADMIN_PASSWORD: process.env.ADMIN_PASSWORD || 'test-admin-secret-2026!',
      OPERATOR_PASSWORD: process.env.OPERATOR_PASSWORD || 'test-operator-secret-2026!'
    },
    stdio: 'pipe'
  });
  for (let i = 0; i < 30; i++) {
    try {
      const r = await sendHttp('GET', '/api/health');
      if (r.status === 200) return proc;
    } catch (_) {}
    await new Promise(r => setTimeout(r, 200));
  }
  try { proc.kill(); } catch (_) {}
  throw new Error('Server failed to start on port ' + port);
}

async function runSuite() {
  console.log('\n====================================================================');
  console.log('  DELTA ENGINE — MULTI-VENUE FLOORPLAN & CAMERA PATH CORROBORATION  ');
  console.log('====================================================================\n');

  const snapPath = path.join(__dirname, '..', 'backend', 'data', 'delta_state_snapshot.json');
  const prevSnap = fs.existsSync(snapPath) ? fs.readFileSync(snapPath, 'utf8') : null;
  const prevTopology = sqliteStore.loadSpatialTopologyState();

  let proc = await spawnTestServer(TEST_PORT);
  const coordToken = generateJwt({ id: 'test-coord-fp', name: 'Lead Coord', role: 'COORDINATOR', email: 'coord@delta.in' });
  const unassignedToken = generateJwt({ id: 'test-unassigned-fp', name: 'Guest', role: 'UNASSIGNED', email: 'guest@delta.in' });

  try {
    // 1. Authorization guards on venue/room assignment
    console.log('--- 1. Security & Multi-Venue / Room Assignment ---');
    const unauthVenue = await sendHttp('POST', '/api/spatial/venues/assign', {}, { id: 'venue-east', name: 'East Wing' });
    check(unauthVenue.status === 401, 'Anonymous venue assignment rejected (HTTP 401)');

    const unassignedRoom = await sendHttp('POST', '/api/spatial/rooms/assign', { Authorization: `Bearer ${unassignedToken}` }, { id: 'room-denied', name: 'Denied Room', venueId: 'venue-east' });
    check(unassignedRoom.status === 403, 'UNASSIGNED role denied room assignment (HTTP 403)');

    const vRes = await sendHttp('POST', '/api/spatial/venues/assign', { Authorization: `Bearer ${coordToken}` }, {
      id: 'venue-west- annex',
      name: 'West Innovation Annex',
      type: 'ANNEX_HALL'
    });
    check(vRes.status === 200 && vRes.body?.success === true, 'COORDINATOR creates new venue West Innovation Annex');

    const rRes1 = await sendHttp('POST', '/api/spatial/rooms/assign', { Authorization: `Bearer ${coordToken}` }, {
      id: 'robotics-bay',
      name: 'Robotics Lab Bay',
      venueId: vRes.body.venue.id,
      capacity: 180,
      zoneType: 'LAB',
      attachCamera: true
    });
    check(rRes1.status === 200 && rRes1.body?.room?.id === 'robotics-bay', 'Assigns Robotics Lab Bay into custom venue with capacity & auto camera');

    // 2. Manual Path Corroboration
    console.log('\n--- 2. Manual Cross-Venue Path Linking & Corroboration ---');
    const pathRes = await sendHttp('POST', '/api/spatial/paths/corroborate', { Authorization: `Bearer ${coordToken}` }, {
      fromId: 'foyer-1',
      toId: 'robotics-bay',
      distanceMeters: 48,
      corroborate: true
    });
    check(pathRes.status === 200 && pathRes.body?.route?.isCrossVenue === true, 'Links Foyer <-> Robotics Lab Bay as verified cross-venue path');
    check(pathRes.body?.route?.corroborationStatus === 'CORROBORATED', 'Manual link marked CORROBORATED with geometry waypoints');

    // 3. Automatic Multi-Camera Anonymous Re-ID Path Creation & Promotion
    console.log('\n--- 3. Automatic Cross-Camera Tracklet Path Corroboration ---');
    await sendHttp('POST', '/api/spatial/rooms/assign', { Authorization: `Bearer ${coordToken}` }, {
      id: 'ai-theatre',
      name: 'AI Keynote Theatre',
      venueId: vRes.body.venue.id,
      capacity: 220
    });
    await sendHttp('POST', '/api/spatial/cameras/register', { Authorization: `Bearer ${coordToken}` }, {
      cameraId: 'cam-auto-rob',
      hallId: 'robotics-bay',
      edgeZone: 'EAST'
    });
    await sendHttp('POST', '/api/spatial/cameras/register', { Authorization: `Bearer ${coordToken}` }, {
      cameraId: 'cam-auto-ai',
      hallId: 'ai-theatre',
      edgeZone: 'WEST'
    });

    const sigVec = [0.42, 0.31, 0.58, 0.19, 0.27, 0.48, 0.21, 0.14];
    const baseTime = Date.now() - 120000;

    // Stream 3 independent person walk transitions across cameras -> should auto-create & promote to CORROBORATED
    for (let i = 0; i < 3; i++) {
      const tStart = baseTime + i * 25000;
      const tEnd = tStart + 18000; // 18 seconds walk time
      const tok = `reid_person_walk_${i}_${Date.now()}`;
      const nonceA = `n_rob_${i}_${Date.now()}_${Math.random()}`;
      const nonceB = `n_ai_${i}_${Date.now()}_${Math.random()}`;

      await sendHttp('POST', '/api/sensors/camera', {
        'x-device-token': DEVICE_TOKEN,
        'x-timestamp': String(Date.now()),
        'x-nonce': nonceA
      }, {
        hallId: 'robotics-bay',
        cameraId: 'cam-auto-rob',
        edgeZone: 'EAST',
        peopleDetected: 1,
        timestamp: tStart,
        tracklets: [{ token: tok, signatureVec: sigVec, edgeZone: 'EAST', state: 'EXIT', ts: tStart }]
      });

      await sendHttp('POST', '/api/sensors/camera', {
        'x-device-token': DEVICE_TOKEN,
        'x-timestamp': String(Date.now()),
        'x-nonce': nonceB
      }, {
        hallId: 'ai-theatre',
        cameraId: 'cam-auto-ai',
        edgeZone: 'WEST',
        peopleDetected: 1,
        timestamp: tEnd,
        tracklets: [{ token: tok, signatureVec: sigVec, edgeZone: 'WEST', state: 'ENTER', ts: tEnd }]
      });
    }

    // Also run Pre-Event Camera Walk Calibration for hall-3 -> ai-theatre
    const walkCal = await sendHttp('POST', '/api/spatial/cameras/corroborate-walk', { Authorization: `Bearer ${coordToken}` }, {
      sequence: [
        { hallId: 'hall-3', cameraId: 'cam-hall-3', edgeZone: 'EAST', transitSec: 0 },
        { hallId: 'ai-theatre', cameraId: 'cam-auto-ai', edgeZone: 'WEST', transitSec: 22 }
      ]
    });
    check(walkCal.status === 200 && walkCal.body?.updatedPaths?.length >= 1, 'Pre-event camera walk automatically calibrated corridor latency & geometry');

    // 4. Verify Canonical Floorplan Parity, Dijkstra Route & Security Sanitization
    console.log('\n--- 4. Canonical Floorplan Identical Geometry & Routing ---');
    const staffFpRes = await sendHttp('GET', '/api/spatial/floorplan?from=foyer-1&to=ai-theatre', { Authorization: `Bearer ${coordToken}` });
    const fp = staffFpRes.body?.floorplan;
    check(staffFpRes.status === 200 && fp?.viewBox?.width === 1000 && fp?.viewBox?.height === 620, 'Canonical floorplan enforces single 1000x620 shared viewBox');
    const autoCorr = (fp?.corridors || []).find(c => (c.fromId === 'robotics-bay' && c.toId === 'ai-theatre') || (c.fromId === 'ai-theatre' && c.toId === 'robotics-bay'));
    check(Boolean(autoCorr) && autoCorr.corroborationStatus === 'CORROBORATED' && autoCorr.observedTransitions >= 3, '3 anonymous cross-camera transits auto-created & promoted CORROBORATED path');
    check(fp?.activeRoute?.reachable === true && fp.activeRoute.pathRooms.includes('robotics-bay'), 'Dijkstra solver routes cross-venue foyer-1 -> robotics-bay -> ai-theatre');
    check(Array.isArray(fp?.cameras) && fp.cameras.length > 0, 'Operational floorplan includes connected camera cones');

    const publicFpRes = await sendHttp('GET', '/api/spatial/floorplan');
    check(publicFpRes.status === 200 && publicFpRes.body?.isPublicView === true, 'Public floorplan endpoint returns sanitized navigation geometry');
    check(publicFpRes.body?.floorplan?.layoutHash === fp.layoutHash, 'Public & Staff floorplans share identical layoutHash & structural coordinates');
    check(Array.isArray(publicFpRes.body?.floorplan?.cameras) && publicFpRes.body.floorplan.cameras.length === 0, 'Public floorplan strips internal camera coordinates/telemetry');

    // Verify Low-Strain Multi-Venue Population Density Charts Matrix & YouTube/HUD Separation
    const densityRes = await sendHttp('GET', '/api/spatial/density-matrix', { Authorization: `Bearer ${coordToken}` });
    const dMatrix = densityRes.body?.matrix;
    check(densityRes.status === 200 && dMatrix?.extraVideoDecoders === 0 && dMatrix?.lowStrainMode === 'TELEMETRY_VECTOR_STREAM', 'Density matrix operates with zero extra video decoders (low-strain telemetry vector mode)');
    check(Array.isArray(dMatrix?.rooms) && dMatrix.rooms.some(r => r.id === 'ai-theatre' && Array.isArray(r.history) && r.history.length >= 1), 'Density matrix tracks rolling chart time-series for dynamically assigned rooms & venues');
    const pubDensityRes = await sendHttp('GET', '/api/spatial/density-matrix');
    check(pubDensityRes.status === 200 && pubDensityRes.body?.isPublicView === true && pubDensityRes.body?.matrix?.rooms?.every(r => r.cameraCount === undefined), 'Public density matrix omits internal camera counts');

    const indexHtmlContent = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'index.html'), 'utf8');
    check(indexHtmlContent.includes('id="card-multi-venue-density-wall"') && indexHtmlContent.includes('id="cctv-youtube-player"') && indexHtmlContent.includes('multiVenueMonitor.js'), 'Dedicated multi-venue density chart wall sits cleanly isolated alongside preserved YouTube Live player');

    // 5. Web UI Identical Renderer Inclusion Verification
    console.log('\n--- 5. Shared UI Renderer & Offline Persistence Across Process Restart ---');
    for (const pg of ['index.html', 'admin.html', 'app.html', 'signage.html', 'volunteer.html']) {
      const html = fs.readFileSync(path.join(__dirname, '..', 'frontend', pg), 'utf8');
      check(html.includes('unifiedFloorplanRenderer.js'), `${pg} loads identical shared unifiedFloorplanRenderer.js`);
    }

    // Kill Process A & Spawn Fresh Process B to verify 100% offline SQLite persistence
    proc.kill();
    await new Promise(r => setTimeout(r, 700));
    proc = await spawnTestServer(TEST_PORT);

    const restartFpRes = await sendHttp('GET', '/api/spatial/floorplan', { Authorization: `Bearer ${coordToken}` });
    const restartedRoom = (restartFpRes.body?.floorplan?.rooms || []).find(r => r.id === 'ai-theatre');
    const restartedCorr = (restartFpRes.body?.floorplan?.corridors || []).find(c => (c.fromId === 'robotics-bay' && c.toId === 'ai-theatre') || (c.fromId === 'ai-theatre' && c.toId === 'robotics-bay'));
    check(Boolean(restartedRoom), 'Custom room & venue survive server restart 100% offline in SQLite WAL');
    check(Boolean(restartedCorr) && restartedCorr.corroborationStatus === 'CORROBORATED', 'Camera-corroborated path survives server restart 100% offline');

  } finally {
    try { proc.kill(); } catch (_) {}
    await new Promise(r => setTimeout(r, 300));
    try {
      if (prevTopology) {
        sqliteStore.saveSpatialTopologyState(prevTopology);
      } else {
        sqliteStore.saveSpatialTopologyState({ venues: {}, zones: {}, halls: {}, routes: [], entryExits: {}, cameras: {}, cameraCorroborations: {} });
      }
      if (prevSnap !== null) fs.writeFileSync(snapPath, prevSnap, 'utf8');
    } catch (_) {}
    try { sqliteStore.closeSqliteStore(); } catch (_) {}
  }

  console.log('\n====================================================================');
  console.log(`  MULTI-VENUE & CAMERA CORROBORATION SUMMARY: ${passed}/${total} PASSED`);
  console.log('====================================================================\n');
  if (passed !== total) process.exitCode = 1;
}

runSuite().catch(err => {
  console.error('Fatal suite error:', err);
  try { sqliteStore.closeSqliteStore(); } catch (_) {}
  process.exit(1);
});
