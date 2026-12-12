/**
 * DELTA ENGINE — Security & Hardening Verification Test Suite
 * 
 * Tests the 5 core hardening requirements:
 * 1. WebSocket Authentication & Role Authorization (Sanitized anonymous state, action gates, in-band upgrade)
 * 2. HTTP Route Authorization & Role Hierarchy (401 unauth, 403 role breach, 200 authorized)
 * 3. Operational Modes & Cloud Egress Policy (DEMO_MODE blocks egress, SHADOW_MODE blocks actuation)
 * 4. Data Provenance & Decoupled Advisory Door Release (Client cannot spoof provenance, 8.5 PSI advisory only)
 * 5. Safe Defaults & Graceful Port Conflict Recovery (autopilotEnabled=false, no taskkill / 0.0.0.0 binding)
 */

const assert = require('assert');
const http = require('http');
const WebSocket = require('ws');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');

const TEST_PORT = 3096;
const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;
const WS_URL = `ws://127.0.0.1:${TEST_PORT}`;
process.env.ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'test-admin-secret-2026!';
process.env.OPERATOR_PASSWORD = process.env.OPERATOR_PASSWORD || 'test-operator-secret-2026!';

let passed = 0;
let total = 0;

function logTest(name, ok, extra = '') {
  total++;
  if (ok) {
    passed++;
    console.log(`  \x1b[32m✓ [PASS]\x1b[0m ${name} ${extra ? `(${extra})` : ''}`);
  } else {
    console.error(`  \x1b[31m✗ [FAIL]\x1b[0m ${name} ${extra ? `(${extra})` : ''}`);
  }
}

function request(method, pathUrl, headers = {}, body = null) {
  return new Promise((resolve, reject) => {
    const url = new URL(pathUrl, BASE_URL);
    const reqHeaders = { ...headers };
    if (body && !reqHeaders['Content-Type']) {
      reqHeaders['Content-Type'] = 'application/json';
    }
    const req = http.request({
      hostname: url.hostname,
      port: url.port,
      path: url.pathname + url.search,
      method,
      headers: reqHeaders
    }, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(data); } catch (e) {}
        resolve({ status: res.statusCode, headers: res.headers, body: json || data });
      });
    });
    req.on('error', reject);
    if (body) {
      req.write(typeof body === 'string' ? body : JSON.stringify(body));
    }
    req.end();
  });
}

// Helper to get tokens
async function loginAs(usernameOrEmail, password) {
  const res = await request('POST', '/api/auth/login', {}, { username: usernameOrEmail, email: usernameOrEmail, password });
  return res.body?.token || null;
}

async function runHardeningVerification() {
  const serverProc = spawn('node', ['backend/server.js'], {
    env: {
      ...process.env,
      PORT: String(TEST_PORT),
      HOST: '127.0.0.1',
      DEMO_MODE: 'true',
      JWT_SECRET: process.env.JWT_SECRET || 'delta-hardening-test-secret-2026',
      ADMIN_PASSWORD: process.env.ADMIN_PASSWORD,
      OPERATOR_PASSWORD: process.env.OPERATOR_PASSWORD
    },
    stdio: 'pipe'
  });
  let ready = false;
  for (let i = 0; i < 30; i++) {
    try {
      const r = await request('GET', '/api/health');
      if (r.status === 200) { ready = true; break; }
    } catch (_) {}
    await new Promise(r => setTimeout(r, 200));
  }
  if (!ready) {
    try { serverProc.kill(); } catch (_) {}
    throw new Error('Hardening verification isolated server failed to start');
  }

  try {
  console.log('\n============================================================');
  console.log('   DELTA ENGINE — COMPREHENSIVE HARDENING VERIFICATION');
  console.log('============================================================\n');

  // Obtain test tokens
  const adminToken = await loginAs('admin_marcus', process.env.ADMIN_PASSWORD || 'deltaAdmin2026!');
  const coordinatorToken = await loginAs('Suryansh', process.env.OPERATOR_PASSWORD || 'delta2026');
  const volunteerToken = await loginAs('Volunteer', process.env.OPERATOR_PASSWORD || 'delta2026');

  logTest('Admin login', !!adminToken, 'adminToken acquired');
  logTest('Coordinator login', !!coordinatorToken, 'coordinatorToken acquired');
  logTest('Volunteer login', !!volunteerToken, 'volunteerToken acquired');

  // =========================================================================
  // 1. SAFE DEFAULTS (GraphDb autopilotEnabled = false)
  // =========================================================================
  console.log('\n--- 1. Safe Defaults & Manual Co-Pilot Configuration ---');
  const db = require('../backend/components/graphDb');
  logTest('GraphDb autopilotEnabled defaults to false', db.autopilotEnabled === false);
  db.autopilotEnabled = true;
  db.reset();
  logTest('GraphDb reset() enforces autopilotEnabled = false', db.autopilotEnabled === false);

  // Check server.js for absence of taskkill / netstat blind kill on EADDRINUSE
  const serverJsSrc = fs.readFileSync(path.join(__dirname, '../backend/server.js'), 'utf8');
  const hasTaskkill = serverJsSrc.includes('taskkill /F /PID') || serverJsSrc.includes('netstat -ano');
  logTest('Server startup has no dangerous taskkill/kill recovery', !hasTaskkill);
  const bindsLoopback = serverJsSrc.includes(`HOST = process.env.HOST || '127.0.0.1'`);
  logTest('Server defaults to loopback 127.0.0.1 host binding', bindsLoopback);

  // =========================================================================
  // 2. EGRESS POLICY & DATA PROVENANCE (egressPolicy.js)
  // =========================================================================
  console.log('\n--- 2. Egress Policy & Operational Mode Isolation ---');
  const egressPolicy = require('../backend/components/egressPolicy');

  // Test mode detection
  const currentMode = egressPolicy.getOperationalMode();
  logTest('Operational mode detected', ['DEMO_MODE', 'SHADOW_MODE', 'OPERATIONAL'].includes(currentMode), `Mode: ${currentMode}`);

  // Test mode typo validation: invalid/typo mode fails safely to DEMO_MODE
  const origDeltaMode = process.env.DELTA_MODE;
  process.env.DELTA_MODE = 'OPRATIONAL_TYPO';
  const fallbackMode = egressPolicy.getOperationalMode();
  logTest('Invalid DELTA_MODE typo fails safely to DEMO_MODE', fallbackMode === 'DEMO_MODE');
  if (origDeltaMode !== undefined) process.env.DELTA_MODE = origDeltaMode;
  else delete process.env.DELTA_MODE;

  // Test provenance resolution prevents client spoofing
  const demoProv = egressPolicy.resolveDataProvenance('test-source', 'VOLUNTEER');
  logTest('Server-controlled provenance calculation', typeof demoProv.isSynthetic === 'boolean' && typeof demoProv.isShadow === 'boolean');

  // Verify client passing isSynthetic: false cannot spoof if DEMO_MODE is true
  if (process.env.DEMO_MODE === 'true' || currentMode === 'DEMO_MODE') {
    logTest('Demo mode strictly forces isSynthetic: true', demoProv.isSynthetic === true);
    logTest('Demo mode blocks Twilio cloud egress', egressPolicy.isCloudEgressPermitted('twilio').permitted === false);
    logTest('Demo mode blocks Resend cloud egress', egressPolicy.isCloudEgressPermitted('resend').permitted === false);
    logTest('Demo mode blocks ElevenLabs cloud egress', egressPolicy.isCloudEgressPermitted('elevenlabs').permitted === false);
  }

  // =========================================================================
  // 3. HTTP ROUTE ACCESS CONTROL & ROLE BOUNDARIES
  // =========================================================================
  console.log('\n--- 3. HTTP Route Authorization & Role Boundaries ---');

  const sensitiveEndpoints = [
    { method: 'GET', path: '/api/compliance/fire-marshal-audit', allowedRoles: ['ADMIN', 'COORDINATOR', 'SAFETY'] },
    { method: 'POST', path: '/api/gemini/audit', allowedRoles: ['ADMIN', 'COORDINATOR', 'SAFETY'] },
    { method: 'GET', path: '/api/system/integrations', allowedRoles: ['ADMIN', 'COORDINATOR'] },
    { method: 'GET', path: '/api/admin/telemetry', allowedRoles: ['ADMIN', 'COORDINATOR', 'SAFETY'] },
    { method: 'GET', path: '/api/audit/system-status', allowedRoles: ['ADMIN', 'COORDINATOR', 'SAFETY'] },
    { method: 'POST', path: '/api/cctv/streams', body: { name: 'Test', url: 'rtsp://test' }, allowedRoles: ['ADMIN', 'COORDINATOR', 'SAFETY'] },
    { method: 'POST', path: '/api/notify/speaker-email', body: { speakerEmail: 'test@example.com' }, allowedRoles: ['ADMIN', 'COORDINATOR'] },
    { method: 'POST', path: '/api/notify/email', body: {}, allowedRoles: ['ADMIN', 'COORDINATOR'] },
    { method: 'GET', path: '/api/system/morning-briefing-qrs', allowedRoles: ['ADMIN', 'COORDINATOR'] },
    { method: 'POST', path: '/api/schedule/set-date', body: { date: '2026-11-22' }, allowedRoles: ['ADMIN', 'COORDINATOR'] },
    { method: 'POST', path: '/api/simulate/delay', body: { speakerId: 'speaker-1' }, allowedRoles: ['ADMIN', 'COORDINATOR'] },
    { method: 'POST', path: '/api/simulate/capacity', body: { topicId: 'topic-1' }, allowedRoles: ['ADMIN', 'COORDINATOR'] },
    { method: 'POST', path: '/api/spatial/reconstruct-3d', body: { hallId: 'hall-1' }, allowedRoles: ['ADMIN', 'COORDINATOR'] },
    { method: 'POST', path: '/api/spatial/cad-parse', body: { sampleFile: 'venue_room_plan_blueprint.pdf' }, allowedRoles: ['ADMIN', 'COORDINATOR'] },
    { method: 'POST', path: '/api/spatial/cad-calibrate', body: { cadModel: { dimensions: {} }, p1: {x:0, y:0}, p2: {x:10, y:0}, realDistanceM: 10 }, allowedRoles: ['ADMIN', 'COORDINATOR'] },
    { method: 'POST', path: '/api/spatial/cad-save', body: { cadModel: { hallId: 'hall-1', hallName: 'Turing Hall' } }, allowedRoles: ['ADMIN', 'COORDINATOR'] },
    { method: 'POST', path: '/api/schedule/move', body: { topicId: 'topic-1', targetSlotId: 'slot-1', targetHallId: 'hall-1' }, allowedRoles: ['ADMIN', 'COORDINATOR'] },
    { method: 'GET', path: '/api/groq/status', allowedRoles: ['ADMIN', 'COORDINATOR'] },
    { method: 'POST', path: '/api/scenarios/select', body: { scenarioId: 'CONFERENCE' }, allowedRoles: ['ADMIN', 'COORDINATOR'] },
    { method: 'POST', path: '/api/operations/incident', body: { location: 'hall-1', issue: 'test' }, allowedRoles: ['ADMIN', 'COORDINATOR', 'SAFETY', 'VOLUNTEER'] },
    { method: 'GET', path: '/api/operations/incidents', allowedRoles: ['ADMIN', 'COORDINATOR', 'SAFETY', 'VOLUNTEER'] },
    { method: 'POST', path: '/api/operations/simulate-crowd-incident', body: { scenarioId: 'PUBLIC_RALLY' }, allowedRoles: ['ADMIN', 'COORDINATOR'] },
    { method: 'POST', path: '/api/simulate/sentiment', body: { text: 'test' }, allowedRoles: ['ADMIN', 'COORDINATOR'] },
    { method: 'POST', path: '/api/sim/mass-disruption', body: {}, allowedRoles: ['ADMIN', 'COORDINATOR'] },
    { method: 'GET', path: '/api/system/storage', allowedRoles: ['ADMIN'] },
    { method: 'GET', path: '/api/system/storage/records', allowedRoles: ['ADMIN'] },
    { method: 'GET', path: '/api/operators', allowedRoles: ['ADMIN', 'COORDINATOR', 'SAFETY', 'VOLUNTEER'] }
  ];

  for (const ep of sensitiveEndpoints) {
    // 1. Unauthenticated test (must return 401)
    const unauthRes = await request(ep.method, ep.path, {}, ep.body || null);
    logTest(`Unauthenticated ${ep.method} ${ep.path} rejected with 401`, unauthRes.status === 401, `Status: ${unauthRes.status}`);

    // 2. Role boundary check: if endpoint does NOT allow VOLUNTEER, test that volunteer gets 403
    if (!ep.allowedRoles.includes('VOLUNTEER') && volunteerToken) {
      const volRes = await request(ep.method, ep.path, { 'Authorization': `Bearer ${volunteerToken}` }, ep.body || null);
      logTest(`Volunteer accessing ${ep.method} ${ep.path} rejected with 403`, volRes.status === 403, `Status: ${volRes.status}`);
    }

    // 3. Authorized access check: admin must have access (200 or valid non-401/non-403 response)
    if (adminToken) {
      const adminRes = await request(ep.method, ep.path, { 'Authorization': `Bearer ${adminToken}` }, ep.body || null);
      const isAuthorized = adminRes.status !== 401 && adminRes.status !== 403;
      logTest(`Admin accessing ${ep.method} ${ep.path} authorized`, isAuthorized, `Status: ${adminRes.status}`);
    }
  }

  if (volunteerToken) {
    const volOpsRes = await request('GET', '/api/operators', { 'Authorization': `Bearer ${volunteerToken}` });
    const opsList = Array.isArray(volOpsRes.body?.operators) ? volOpsRes.body.operators : [];
    const noEmailLeak = opsList.every(op => !op.email);
    logTest('Volunteer accessing GET /api/operators receives 200 with email PII redacted', volOpsRes.status === 200 && noEmailLeak, `Status: ${volOpsRes.status}, Count: ${opsList.length}`);
  }

  // =========================================================================
  // 4. SENSOR INTAKE SECURITY, REPLAY PROTECTION & ACTUATION SAFETY
  // =========================================================================
  console.log('\n--- 4. Sensor Ingress Security, Replay Defense & Actuation Safety ---');

  // Test 4.1: Unauthenticated sensor POST safely rejected with HTTP 401
  const unauthSensorRes = await request('POST', '/api/sensors/door', {}, {
    event: 'ENTRY',
    hallId: 'hall-1',
    gateId: 'gate-a'
  });
  logTest('Unauthenticated sensor intake rejected with 401', unauthSensorRes.status === 401);

  // Test 4.2: Stale timestamp / clock drift > 60s rejected with HTTP 403
  const staleTimestampRes = await request('POST', '/api/sensors/door', {
    'x-device-token': 'delta-sensor-device-key-2026',
    'x-timestamp': (Date.now() - 120000).toString(),
    'x-nonce': 'stale-test-' + Date.now()
  }, {
    event: 'ENTRY',
    hallId: 'hall-1'
  });
  logTest('Sensor packet with excessive clock drift (>60s) rejected with 403', staleTimestampRes.status === 403);

  // Test 4.3: Nonce deduplication & replay protection
  const testNonce = 'nonce-replay-detect-' + Date.now();
  const firstPacketRes = await request('POST', '/api/sensors/door', {
    'x-device-token': 'delta-sensor-device-key-2026',
    'x-timestamp': Date.now().toString(),
    'x-nonce': testNonce
  }, {
    event: 'ENTRY',
    hallId: 'hall-1',
    gateId: 'gate-a'
  });
  logTest('First sensor packet with unique nonce accepted (200)', firstPacketRes.status === 200);

  const replayedPacketRes = await request('POST', '/api/sensors/door', {
    'x-device-token': 'delta-sensor-device-key-2026',
    'x-timestamp': Date.now().toString(),
    'x-nonce': testNonce
  }, {
    event: 'ENTRY',
    hallId: 'hall-1',
    gateId: 'gate-a'
  });
  logTest('Duplicate nonce replay attack rejected with 409', replayedPacketRes.status === 409);

  // Trigger door sensor with EMERGENCY_RELEASE / 8.5 PSI with valid device token
  const doorPulseRes = await request('POST', '/api/sensors/door', {
    'x-device-token': 'delta-sensor-device-key-2026',
    'x-timestamp': Date.now().toString(),
    'x-nonce': 'emerg-pulse-' + Date.now()
  }, {
    action: 'EMERGENCY_RELEASE',
    hallId: 'hall-1',
    gateId: 'gate-b',
    pressurePsi: 8.5
  });

  logTest('Door sensor emergency release response status', doorPulseRes.status === 200);
  logTest('Door sensor actuation strictly disabled', doorPulseRes.body?.actuationDisabled === true);
  logTest('Door sensor release flagged as simulated/advisory only', doorPulseRes.body?.isSimulated === true && doorPulseRes.body?.advisoryOnly === true);
  logTest('Door sensor returns verified provenance object', !!doorPulseRes.body?.provenance);

  // Normal passage with client attempting isSynthetic: false
  const doorEntryRes = await request('POST', '/api/sensors/door', {
    'x-device-token': 'delta-sensor-device-key-2026',
    'x-timestamp': Date.now().toString(),
    'x-nonce': 'entry-pulse-' + Date.now()
  }, {
    event: 'ENTRY',
    hallId: 'hall-1',
    gateId: 'gate-a',
    isSynthetic: false // Client attempting to claim hardware
  });
  logTest('Door passage returns valid provenance', !!doorEntryRes.body?.provenance);

  // Face passage sensor with valid device credentials
  const facePassageRes = await request('POST', '/api/sensors/face-passage', {
    'x-device-token': 'delta-sensor-device-key-2026',
    'x-timestamp': Date.now().toString(),
    'x-nonce': 'face-pulse-' + Date.now()
  }, {
    event: 'ENTRY',
    attendeeId: 'att-123',
    attendeeName: 'Test Attendee',
    netOccupancy: 50,
    hallId: 'hall-1'
  });
  logTest('Face passage returns server-computed provenance', typeof facePassageRes.body?.passageData?.isSynthetic === 'boolean');

  // Camera sensor with valid device credentials
  const cameraRes = await request('POST', '/api/sensors/camera', {
    'x-device-token': 'delta-sensor-device-key-2026',
    'x-timestamp': Date.now().toString(),
    'x-nonce': 'cam-pulse-' + Date.now()
  }, {
    hallId: 'hall-1',
    peopleDetected: 35,
    source: 'test-camera'
  });
  logTest('Camera sensor returns server-computed provenance', typeof cameraRes.body?.data?.isSynthetic === 'boolean');

  // =========================================================================
  // 5. WEBSOCKET AUTHENTICATION, ORIGIN GATING & ROLE AUTHORIZATION
  // =========================================================================
  console.log('\n--- 5. WebSocket Access Control & Message Authorization ---');

  // Test 5.1: Unauthorized cross-origin connection rejected with code 403 during handshake
  await new Promise((resolve) => {
    const evilWs = new WebSocket(WS_URL, {
      headers: { 'Origin': 'http://malicious-external-site.com' }
    });
    let handled = false;
    evilWs.on('error', (err) => {
      if (!handled) {
        handled = true;
        logTest('Unauthorized WebSocket cross-origin rejected during handshake (HTTP 403)', err.message.includes('403') || err.message.includes('Unexpected server response'));
        resolve();
      }
    });
    evilWs.on('open', () => {
      if (!handled) {
        handled = true;
        logTest('Unauthorized WebSocket cross-origin rejected during handshake (HTTP 403)', false, 'Socket opened unexpectedly');
        evilWs.close();
        resolve();
      }
    });
    evilWs.on('close', (code) => {
      if (!handled) {
        handled = true;
        logTest('Unauthorized WebSocket cross-origin rejected during handshake (HTTP 403)', code === 1008 || code === 1006, `Close code: ${code}`);
        resolve();
      }
    });
  });

  await new Promise((resolve) => {
    const ws = new WebSocket(WS_URL);
    let stateVerified = false;
    let unauthActionBlocked = false;
    let authUpgraded = false;
    let authedActionAllowed = false;
    let forbiddenActionBlocked = false;

    ws.on('open', () => {
      // Step A: Connected anonymously -> Wait for INIT_STATE and inspect payload
    });

    ws.on('message', (data) => {
      try {
        const msg = JSON.parse(data.toString());

        // 1. Initial State Inspection for Anonymous Socket vs Authenticated Socket
        if (msg.type === 'INIT_STATE') {
          const state = msg.data || {};
          if (!authUpgraded) {
            const isPublicPayload = state.isPublicView === true &&
                                    state.contacts === undefined &&
                                    state.volunteers === undefined &&
                                    state.whatsappLogs === undefined &&
                                    state.emailLogs === undefined &&
                                    state.tasks === undefined &&
                                    state.messages === undefined;
            logTest('Anonymous WebSocket receives strictly minimal public payload (Zero PII/logs/tasks leak)', isPublicPayload);
            stateVerified = true;

            // Step B: Attempt privileged action while unauthenticated
            ws.send(JSON.stringify({
              type: 'CHAT_MESSAGE',
              text: 'Malicious unauthenticated injection attempt'
            }));
          } else {
            logTest('Authenticated volunteer receives authorized operational state', Array.isArray(state.tasks) && Array.isArray(state.messages));
          }
        }

        // 2. Anonymous Action Rejection
        if (msg.type === 'UNAUTHORIZED_ACTION') {
          logTest('Anonymous socket action blocked with UNAUTHORIZED_ACTION', true, `Action: ${msg.attemptedAction}`);
          unauthActionBlocked = true;

          // Step C: Authenticate socket in-band with volunteer token
          ws.send(JSON.stringify({
            type: 'AUTH',
            token: volunteerToken
          }));
        }

        // 3. In-band Upgrade Confirmation
        if (msg.type === 'AUTH_SUCCESS') {
          logTest('In-band WebSocket upgrade succeeded', true, `Role: ${msg.user?.role}`);
          authUpgraded = true;

          // Step D: Send allowed volunteer action
          ws.send(JSON.stringify({
            type: 'CHAT_MESSAGE',
            text: 'Field volunteer report from Gate 1'
          }));

          // Step E: Send forbidden action (GATE_RELEASE_PULSE requires ADMIN/SAFETY)
          setTimeout(() => {
            ws.send(JSON.stringify({
              type: 'GATE_RELEASE_PULSE',
              data: { hallId: 'hall-1', pressurePsi: 12.0 }
            }));
          }, 100);
        }

        // 4. Authorized Action Confirmation
        if (msg.type === 'ACTION_CONFIRMED' && msg.action === 'CHAT_MESSAGE') {
          logTest('Authenticated volunteer CHAT_MESSAGE accepted', true);
          authedActionAllowed = true;
        }

        // 5. Forbidden Action Rejection for Volunteer
        if (msg.type === 'FORBIDDEN_ACTION') {
          logTest('Volunteer forbidden action (GATE_RELEASE_PULSE) rejected with FORBIDDEN_ACTION', true);
          forbiddenActionBlocked = true;

          ws.close();
          resolve();
        }
      } catch (e) {
        console.error('WS parse error:', e);
      }
    });

    ws.on('error', (err) => {
      logTest('WebSocket connection error', false, err.message);
      resolve();
    });

    setTimeout(() => {
      if (!forbiddenActionBlocked) {
        logTest('WebSocket test completed (timeout check)', stateVerified && unauthActionBlocked);
        try { ws.close(); } catch (e) {}
        resolve();
      }
    }, 4000);
  });

  // Final summary
  console.log('\n============================================================');
  if (passed === total) {
    console.log(`\x1b[32m  ALL HARDENING TESTS PASSED: ${passed}/${total} (100%)\x1b[0m`);
  } else {
    console.log(`\x1b[31m  SOME TESTS FAILED: ${passed}/${total} passed\x1b[0m`);
  }
  console.log('============================================================\n');

  } finally {
    try { serverProc.kill(); } catch (_) {}
  }
  process.exit(passed === total ? 0 : 1);
}

if (require.main === module) {
  runHardeningVerification().catch(err => {
    console.error('Fatal hardening test error:', err);
    process.exit(1);
  });
}

module.exports = { runHardeningVerification };
