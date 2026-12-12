/**
 * Live Connectivity, Per-Hall Isolation & Perception Accuracy Integration Test
 * File: tests/live_connectivity_accuracy_test.js
 *
 * Verifies:
 * 1. LAN WebSocket Origin allowlist accepts 192.168.x, 10.x, 172.16-31.x and rejects external origins.
 * 2. POST /api/sensors/camera pushes immediate CCTV_OCCUPANCY_UPDATE on 1-pax deltas (0 -> 1 -> 2 -> 0)
 *    with downward count (zero sticky high-watermark) and syncs /api/rooms & /api/state.
 * 3. Exact percentage / overflow telemetry and dynamic fire-marshal densityM2Pax calculations.
 * 4. POST /api/sensors/door isolates per-hall door totals (hall-1 vs hall-2) and clamps net occupancy at 0.
 * 5. Live Python OpenCV 5.0 + YuNet webcam pipeline (hardware/cctv_occupancy_vision.py --camera 0 --headless --frames 5)
 *    ingests live frames cleanly against the server without crashing.
 */

const assert = require('assert');
const http = require('http');
const { spawn, spawnSync } = require('child_process');
const WebSocket = require('ws');

const TEST_PORT = 3097;
const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;
const WS_URL = `ws://127.0.0.1:${TEST_PORT}`;
const TEST_ADMIN_PASSWORD = 'test-admin-secret-2026!';
const DEVICE_TOKEN = 'delta-sensor-device-key-2026';

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function makeRequest(options, postData = null) {
  return new Promise((resolve, reject) => {
    // Avoid stale keep-alive sockets across blocking synchronous child-process checks in Test 5
    const req = http.request({ agent: false, ...options }, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        let parsed = data;
        try { parsed = JSON.parse(data); } catch (_) {}
        resolve({ status: res.statusCode, headers: res.headers, body: parsed });
      });
    });
    req.on('error', reject);
    if (postData) {
      req.write(typeof postData === 'string' ? postData : JSON.stringify(postData));
    }
    req.end();
  });
}

async function waitForServer(port, maxAttempts = 40) {
  for (let i = 0; i < maxAttempts; i++) {
    try {
      const res = await makeRequest({ hostname: '127.0.0.1', port, path: '/api/health', method: 'GET', timeout: 1000 });
      if (res.status === 200) return;
    } catch (_) {}
    await delay(250);
  }
  throw new Error(`Server on port ${port} failed to start`);
}

function sensorHeaders() {
  return {
    'Content-Type': 'application/json',
    'x-device-token': DEVICE_TOKEN,
    'x-timestamp': String(Date.now()),
    'x-nonce': `live-acc-${Date.now()}-${Math.random().toString(36).slice(2)}`
  };
}

function connectWsWithOrigin(origin, token = null) {
  return new Promise((resolve) => {
    const headers = {};
    if (origin) headers.Origin = origin;
    if (token) headers.Authorization = `Bearer ${token}`;
    const ws = new WebSocket(WS_URL, { headers });
    let settled = false;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        try { ws.terminate(); } catch (_) {}
        resolve({ opened: false, reason: 'timeout' });
      }
    }, 3000);

    ws.on('open', () => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        ws.close();
        resolve({ opened: true });
      }
    });

    ws.on('unexpected-response', (_req, res) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve({ opened: false, statusCode: res.statusCode, reason: 'unexpected-response' });
      }
    });

    ws.on('error', (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve({ opened: false, reason: err.message });
      }
    });
  });
}

async function runTests() {
  console.log('🧪 Starting Live Connectivity & Perception Accuracy Integration Suite...');

  const serverLogs = [];
  const serverProc = spawn('node', ['backend/server.js'], {
    env: {
      ...process.env,
      HOST: '127.0.0.1',
      PORT: String(TEST_PORT),
      DEMO_MODE: 'true',
      ADMIN_PASSWORD: TEST_ADMIN_PASSWORD,
      OPERATOR_PASSWORD: 'test-operator-secret-2026!',
      DEVICE_API_TOKEN: DEVICE_TOKEN
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  serverProc.stdout.on('data', (d) => serverLogs.push(d.toString()));
  serverProc.stderr.on('data', (d) => serverLogs.push(d.toString()));

  try {
    await waitForServer(TEST_PORT);
    console.log('✅ Test server ready on port', TEST_PORT);

    // Authenticate as ADMIN
    const loginRes = await makeRequest({
      hostname: '127.0.0.1',
      port: TEST_PORT,
      path: '/api/auth/login',
      method: 'POST',
      headers: { 'Content-Type': 'application/json' }
    }, { email: 'admin@delta-engine.in', password: TEST_ADMIN_PASSWORD });
    assert.strictEqual(loginRes.status, 200, 'Admin login must return 200');
    const adminToken = loginRes.body.token;
    assert.ok(adminToken, 'Admin JWT token must be issued');

    // --- TEST 1: LAN & Hotspot WebSocket Origin Policy ---
    console.log('\n--- Test 1: LAN WebSocket Origin Policy ---');
    const lan192 = await connectWsWithOrigin('http://192.168.1.42:3000', adminToken);
    const lan10 = await connectWsWithOrigin('http://10.42.0.15:3000', adminToken);
    const lan172 = await connectWsWithOrigin('http://172.20.10.2:3000', adminToken);
    const evilOrigin = await connectWsWithOrigin('https://evil-attacker.example', adminToken);
    assert.strictEqual(lan192.opened, true, `192.168.x origin must be allowed (${JSON.stringify(lan192)})`);
    assert.strictEqual(lan10.opened, true, `10.x origin must be allowed (${JSON.stringify(lan10)})`);
    assert.strictEqual(lan172.opened, true, `172.20.x cellular hotspot origin must be allowed (${JSON.stringify(lan172)})`);
    assert.strictEqual(evilOrigin.opened, false, 'External origin must be rejected from WebSocket');
    console.log('✅ PASS: LAN/Hotspot origins accepted and external origin rejected.');

    // --- TEST 2: Immediate 1-Pax Camera WS Push + Downward Reset + Room Sync ---
    console.log('\n--- Test 2: Camera 1-Pax Precision, Downward Count & Room Sync ---');
    const receivedCctvEvents = [];
    const ws = new WebSocket(WS_URL, { headers: { Authorization: `Bearer ${adminToken}` } });
    await new Promise((resolve, reject) => {
      ws.on('open', resolve);
      ws.on('error', reject);
    });
    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString());
        if (msg.type === 'CCTV_OCCUPANCY_UPDATE') {
          receivedCctvEvents.push(msg.data);
        }
      } catch (_) {}
    });

    const sequence = [0, 1, 2, 0];
    for (const pax of sequence) {
      const camRes = await makeRequest({
        hostname: '127.0.0.1',
        port: TEST_PORT,
        path: '/api/sensors/camera',
        method: 'POST',
        headers: sensorHeaders()
      }, {
        hallId: 'hall-1',
        cameraId: 'webcam-accuracy-test',
        peopleDetected: pax,
        capacity: 250,
        status: pax === 0 ? 'EMPTY' : 'OPTIMAL',
        engine: 'YuNet-Live-Test'
      });
      assert.strictEqual(camRes.status, 200, `Camera update for ${pax} pax must return 200`);
      assert.strictEqual(camRes.body.data.peopleDetected, pax, `Echoed peopleDetected must equal ${pax}`);
      assert.strictEqual(camRes.body.data.exactOccupiedPercent, Number(((pax / 250) * 100).toFixed(2)), 'exactOccupiedPercent must be unrounded to 2 decimals');
      assert.strictEqual(camRes.body.data.overflowCount, 0, 'overflowCount must be 0 below capacity');
      await delay(80);
    }

    // Give WS frames a moment to flush
    await delay(200);
    const seenCounts = receivedCctvEvents.map((e) => e.peopleDetected);
    assert.ok(seenCounts.includes(1) && seenCounts.includes(2) && seenCounts[seenCounts.length - 1] === 0,
      `Expected immediate WS updates including 1, 2, and downward reset to 0; got ${JSON.stringify(seenCounts)}`);

    // Verify /api/rooms & /api/state reflect downward return to 0 (no sticky high-watermark!)
    const roomsAfterZero = await makeRequest({
      hostname: '127.0.0.1',
      port: TEST_PORT,
      path: '/api/rooms',
      method: 'GET',
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.strictEqual(roomsAfterZero.status, 200);
    const room1ZeroSeats = String(roomsAfterZero.body.rooms.room1.seats || '');
    assert.ok(room1ZeroSeats.startsWith('0 /'),
      `room1 seats gauge must drop back to 0 without sticky latch (got "${room1ZeroSeats}")`);

    const stateAfterZero = await makeRequest({
      hostname: '127.0.0.1',
      port: TEST_PORT,
      path: '/api/state',
      method: 'GET',
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.strictEqual(stateAfterZero.status, 200);
    assert.strictEqual(stateAfterZero.body.cctvState['hall-1'].peopleDetected, 0,
      `state.cctvState['hall-1'].peopleDetected must drop back to 0 (got ${stateAfterZero.body.cctvState?.['hall-1']?.peopleDetected})`);
    assert.strictEqual(roomsAfterZero.body.rooms.room1.percent, 0,
      `room1 percent gauge must drop back to 0 (got ${roomsAfterZero.body.rooms.room1.percent})`);

    // Overflow & exactOccupiedPercent check above 100%
    const overflowRes = await makeRequest({
      hostname: '127.0.0.1',
      port: TEST_PORT,
      path: '/api/sensors/camera',
      method: 'POST',
      headers: sensorHeaders()
    }, {
      hallId: 'hall-1',
      cameraId: 'webcam-accuracy-test',
      peopleDetected: 265,
      capacity: 250,
      engine: 'YuNet-Live-Test'
    });
    assert.strictEqual(overflowRes.status, 200);
    assert.strictEqual(overflowRes.body.data.overflowCount, 15, 'overflowCount must be 265 - 250 = 15');
    assert.strictEqual(overflowRes.body.data.exactOccupiedPercent, 106, 'exactOccupiedPercent must preserve >100% overflow percentage (106%)');

    // --- TEST 3: Dynamic Fire Marshal Audit m2/pax ---
    console.log('\n--- Test 3: Dynamic Fire Marshal Audit m2/pax ---');
    const auditHigh = await makeRequest({
      hostname: '127.0.0.1',
      port: TEST_PORT,
      path: '/api/compliance/fire-marshal-audit',
      method: 'GET',
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.strictEqual(auditHigh.status, 200);
    const hall1High = (auditHigh.body.hallBreakdown || auditHigh.body.audit || auditHigh.body.halls || []).find((h) => h.hallId === 'hall-1');
    assert.ok(hall1High, 'Fire marshal audit must include hall-1');
    const densityAt265 = hall1High.densityM2Pax;

    await makeRequest({
      hostname: '127.0.0.1',
      port: TEST_PORT,
      path: '/api/sensors/camera',
      method: 'POST',
      headers: sensorHeaders()
    }, {
      hallId: 'hall-1',
      cameraId: 'webcam-accuracy-test',
      peopleDetected: 50,
      capacity: 250,
      engine: 'YuNet-Live-Test'
    });
    const auditLow = await makeRequest({
      hostname: '127.0.0.1',
      port: TEST_PORT,
      path: '/api/compliance/fire-marshal-audit',
      method: 'GET',
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    const hall1Low = (auditLow.body.hallBreakdown || auditLow.body.audit || auditLow.body.halls || []).find((h) => h.hallId === 'hall-1');
    assert.ok(hall1Low && hall1Low.densityM2Pax !== densityAt265 && hall1Low.densityM2Pax > densityAt265,
      `densityM2Pax must scale dynamically with occupancy (265 pax -> ${densityAt265}, 50 pax -> ${hall1Low && hall1Low.densityM2Pax})`);
    // Clear synthetic test camera feed before door & live hardware webcam tests
    await makeRequest({
      hostname: '127.0.0.1',
      port: TEST_PORT,
      path: '/api/sensors/camera',
      method: 'POST',
      headers: sensorHeaders()
    }, {
      hallId: 'hall-1',
      cameraId: 'webcam-accuracy-test',
      peopleDetected: 0,
      capacity: 250,
      engine: 'YuNet-Live-Test'
    });
    ws.close();
    console.log('✅ PASS: Camera 1-pax delta push, downward zeroing, overflowCount, and dynamic m2/pax verified.');

    // --- TEST 4: Per-Hall Door Counter Isolation & Zero Clamping ---
    console.log('\n--- Test 4: Per-Hall Door Counter Isolation & Zero Clamp ---');
    let lastH1Entry = null;
    for (let i = 0; i < 3; i++) {
      lastH1Entry = await makeRequest({
        hostname: '127.0.0.1',
        port: TEST_PORT,
        path: '/api/sensors/door',
        method: 'POST',
        headers: sensorHeaders()
      }, { event: 'ENTRY', hallId: 'hall-1', gateId: 'gate-a', count: 1, dist1: 60, dist2: 75 });
      assert.strictEqual(lastH1Entry.status, 200);
    }
    const hall1ExpectedOcc = lastH1Entry.body.occupancy;
    assert.ok(hall1ExpectedOcc >= 3, `hall-1 door net entries must be >= 3 (got ${hall1ExpectedOcc})`);

    const h2Entry = await makeRequest({
      hostname: '127.0.0.1',
      port: TEST_PORT,
      path: '/api/sensors/door',
      method: 'POST',
      headers: sensorHeaders()
    }, { event: 'ENTRY', hallId: 'hall-2', gateId: 'gate-c', count: 1, dist1: 65, dist2: 80 });
    assert.strictEqual(h2Entry.status, 200);

    // Send 5 EXIT events on hall-2; net occupancy on hall-2 must clamp at 0 and must NOT touch hall-1
    let lastH2Exit = null;
    for (let i = 0; i < 5; i++) {
      lastH2Exit = await makeRequest({
        hostname: '127.0.0.1',
        port: TEST_PORT,
        path: '/api/sensors/door',
        method: 'POST',
        headers: sensorHeaders()
      }, { event: 'EXIT', hallId: 'hall-2', gateId: 'gate-c', count: 1, dist1: 75, dist2: 60 });
      assert.strictEqual(lastH2Exit.status, 200);
      assert.ok(lastH2Exit.body.occupancy >= 0, 'hall-2 occupancy must never drop below 0');
    }

    const roomsAfterDoor = await makeRequest({
      hostname: '127.0.0.1',
      port: TEST_PORT,
      path: '/api/rooms',
      method: 'GET',
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.strictEqual(roomsAfterDoor.status, 200);
    const parseSeatsCount = (room) => {
      const m = String(room?.seats || '').match(/(\d+)\s*\//);
      return m ? parseInt(m[1], 10) : -1;
    };
    const room1CountAfter = parseSeatsCount(roomsAfterDoor.body.rooms.room1);
    const room2CountAfter = parseSeatsCount(roomsAfterDoor.body.rooms.room2);
    assert.strictEqual(room1CountAfter, hall1ExpectedOcc,
      `hall-1 door total (${hall1ExpectedOcc}) must remain completely isolated when hall-2 exits occur (got room1=${room1CountAfter})`);
    assert.strictEqual(room2CountAfter, lastH2Exit.body.occupancy,
      `hall-2 room2 gauge must match clamped hall-2 occupancy (${lastH2Exit.body.occupancy}), got ${room2CountAfter}`);
    console.log(`✅ PASS: Per-hall door isolation verified (room1=${room1CountAfter}, room2=${room2CountAfter}).`);

    // --- TEST 5: Real PC Webcam + OpenCV 5.0 YuNet Headless Execution ---
    console.log('\n--- Test 5: Live PC Webcam / OpenCV 5.0 YuNet Pipeline ---');
    const stateBeforeCam = await makeRequest({
      hostname: '127.0.0.1',
      port: TEST_PORT,
      path: '/api/state',
      method: 'GET',
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    const pyResult = spawnSync('python', [
      'hardware/cctv_occupancy_vision.py',
      '--camera', '0',
      '--capacity', '250',
      '--headless',
      '--frames', '5',
      '--api', `${BASE_URL}/api/sensors/camera`
    ], {
      env: { ...process.env, DEVICE_API_TOKEN: DEVICE_TOKEN },
      encoding: 'utf-8',
      timeout: 30000
    });

    if (pyResult.status !== 0 && (pyResult.stderr || pyResult.stdout || '').includes('Unable to access camera')) {
      console.warn('⚠️ Physical webcam unavailable in current host context; running --demo fallback verification.');
      const pyDemoResult = spawnSync('python', [
        'hardware/cctv_occupancy_vision.py',
        '--demo',
        '--capacity', '250',
        '--headless',
        '--frames', '5',
        '--api', `${BASE_URL}/api/sensors/camera`
      ], {
        env: { ...process.env, DEVICE_API_TOKEN: DEVICE_TOKEN },
        encoding: 'utf-8',
        timeout: 20000
      });
      assert.strictEqual(pyDemoResult.status, 0, `cctv_occupancy_vision.py --demo failed: ${pyDemoResult.stderr || pyDemoResult.stdout}`);
    } else {
      assert.strictEqual(pyResult.status, 0,
        `cctv_occupancy_vision.py live webcam failed (exit=${pyResult.status}):\nSTDOUT:\n${pyResult.stdout}\nSTDERR:\n${pyResult.stderr}`);
      const out = pyResult.stdout || '';
      const countMatch = out.match(/Count:\s*(\d+)\s*\/\s*250/);
      assert.ok(/yunet/i.test(out) && countMatch, `Expected YuNet webcam telemetry output with Count: X/250, got:\n${out}`);
      assert.ok(!out.includes('401') && !out.includes('403') && !out.includes('Traceback'), `Unexpected HTTP error or traceback in webcam output:\n${out}`);
      const detectedByCam = parseInt(countMatch[1], 10);
      const stateAfterCam = await makeRequest({
        hostname: '127.0.0.1',
        port: TEST_PORT,
        path: '/api/state',
        method: 'GET',
        headers: { Authorization: `Bearer ${adminToken}` }
      });
      assert.strictEqual(stateAfterCam.status, 200);
      assert.strictEqual(stateAfterCam.body.cctvState?.['hall-1']?.peopleDetected, detectedByCam,
        `Backend cctvState peopleDetected must match live webcam Count (${detectedByCam}), got ${JSON.stringify(stateAfterCam.body.cctvState?.['hall-1'])} (before=${JSON.stringify(stateBeforeCam.body.cctvState?.['hall-1'])})`);
      console.log(`✅ PASS: Live PC webcam YuNet pipeline captured & ingested 5 frames cleanly (${detectedByCam}/250 synced).`);
    }

    console.log('\n🎉 ALL LIVE CONNECTIVITY & PERCEPTION ACCURACY TESTS PASSED!');
  } finally {
    try { serverProc.kill(); } catch (_) {}
  }
}

runTests().catch((err) => {
  console.error('❌ Test suite failed:', err);
  process.exit(1);
});
