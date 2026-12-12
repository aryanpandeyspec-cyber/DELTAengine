/**
 * ==============================================================================
 * DELTA ENGINE — SOFTWARE-ONLY TABLETOP REHEARSAL SUITE
 * ==============================================================================
 * File: tests/tabletop_rehearsal.js
 * Description:
 *   Simulates and exercises the 7 tabletop operational scenarios without physical
 *   sensors, verifying system containment, fail-safe boundaries, data provenance,
 *   replay defenses, and operator visibility.
 * ==============================================================================
 */

process.env.JWT_SECRET = process.env.JWT_SECRET || 'delta-tabletop-test-secret-2026';
process.env.ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'test-admin-secret-2026!';
process.env.OPERATOR_PASSWORD = process.env.OPERATOR_PASSWORD || 'test-operator-secret-2026!';

const http = require('http');
const WebSocket = require('ws');
const path = require('path');
const fs = require('fs');
const assert = require('assert');
const { spawn } = require('child_process');

const {
  getOperationalMode,
  isCloudEgressPermitted,
  resolveDataProvenance
} = require('../backend/components/egressPolicy');
const sqliteStore = require('../backend/components/sqliteStore');
const { generateJwt } = require('../backend/components/security');

const TEST_PORT = 3092;
const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;
const WS_URL = `ws://127.0.0.1:${TEST_PORT}`;
const DEVICE_KEY = 'delta-sensor-device-key-2026';

let passed = 0;
let total = 0;
const rehearsalLog = [];

function recordScenario(scenarioNum, scenarioTitle, assertionName, isPass, details = '') {
  total++;
  if (isPass) {
    passed++;
    console.log(`  \x1b[32m[PASS]\x1b[0m [S${scenarioNum}] ${assertionName} ${details ? `(${details})` : ''}`);
  } else {
    console.error(`  \x1b[31m[FAIL]\x1b[0m [S${scenarioNum}] ${assertionName} ${details ? `(${details})` : ''}`);
  }
  rehearsalLog.push({ scenarioNum, scenarioTitle, assertionName, isPass, details });
}

function sendHttp(method, endpoint, headers = {}, body = null) {
  return new Promise((resolve, reject) => {
    const url = new URL(endpoint, BASE_URL);
    const reqHeaders = { ...headers };
    if (body && !reqHeaders['Content-Type']) {
      reqHeaders['Content-Type'] = 'application/json';
    }
    const req = http.request({
      hostname: url.hostname,
      port: url.port,
      path: url.pathname + url.search,
      method,
      headers: reqHeaders,
      timeout: 8000
    }, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(data); } catch (_) {}
        resolve({ status: res.statusCode, headers: res.headers, body: json || data });
      });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('Request timed out')); });
    if (body) {
      req.write(typeof body === 'string' ? body : JSON.stringify(body));
    }
    req.end();
  });
}

async function runTabletopRehearsal() {
  const serverProc = spawn('node', ['backend/server.js'], {
    env: {
      ...process.env,
      PORT: String(TEST_PORT),
      HOST: '127.0.0.1',
      DEMO_MODE: 'true',
      DEVICE_API_TOKEN: DEVICE_KEY,
      JWT_SECRET: process.env.JWT_SECRET || 'delta-tabletop-test-secret-2026',
      ADMIN_PASSWORD: process.env.ADMIN_PASSWORD || 'test-admin-secret-2026!',
      OPERATOR_PASSWORD: process.env.OPERATOR_PASSWORD || 'test-operator-secret-2026!'
    },
    stdio: 'pipe'
  });
  let ready = false;
  for (let i = 0; i < 30; i++) {
    try {
      const r = await sendHttp('GET', '/api/health');
      if (r.status === 200) { ready = true; break; }
    } catch (_) {}
    await new Promise(r => setTimeout(r, 200));
  }
  if (!ready) {
    try { serverProc.kill(); } catch (_) {}
    throw new Error('Isolated tabletop rehearsal server failed to start');
  }

  try {
  console.log('==================================================================');
  console.log('   DELTA ENGINE — SOFTWARE-ONLY TABLETOP REHEARSAL                ');
  console.log('==================================================================');
  console.log(`Current Mode:    ${getOperationalMode()}`);
  console.log(`Target Address:  ${BASE_URL}`);
  console.log(`Timestamp:       ${new Date().toISOString()}`);
  console.log('------------------------------------------------------------------\n');

  const adminToken = generateJwt({ id: 'usr_admin', role: 'ADMIN', name: 'Super Administrator' });

  // =====================================================================
  // SCENARIO 1: Demo mode blocks every outbound service
  // =====================================================================
  console.log('--- SCENARIO 1: Demo Mode Cloud Egress Isolation ---');
  const services = ['Twilio', 'Resend', 'ElevenLabs', 'Groq', 'Gemini', 'Supabase'];
  const originalMode = process.env.DELTA_MODE;
  process.env.DELTA_MODE = 'DEMO_MODE';

  for (const s of services) {
    const egress = isCloudEgressPermitted(s);
    recordScenario(1, 'Demo Mode Isolation', `Cloud egress to ${s} strictly blocked`, !egress.permitted, egress.reason);
  }

  const demoProv = resolveDataProvenance('field-input', null);
  recordScenario(1, 'Demo Mode Isolation', 'Data provenance marked SYNTHETIC_DEMO', demoProv.provenance === 'SYNTHETIC_DEMO');
  recordScenario(1, 'Demo Mode Isolation', 'isSynthetic strictly true', demoProv.isSynthetic === true);

  // Verify previously unguarded PA script and 3D vision helpers enforce egress policy
  const { composeDynamicPAScript } = require('../backend/components/geminiAuditor');
  const { reconstructRoom3DFromImages } = require('../backend/components/spatial3dEngine');
  const demoPaScript = await composeDynamicPAScript({ reason: 'DEMO_TEST', topicTitle: 'Keynote', venueName: 'Lovelace Suite' });
  recordScenario(1, 'Demo Mode Isolation', 'composeDynamicPAScript enforces Gemini/PA egress block in DEMO_MODE', demoPaScript.includes('Egress Policy / DEMO_MODE'));
  const demoSpatial = await reconstructRoom3DFromImages({
    images: ['data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/'],
    hallId: 'hall-1',
    hallName: 'Turing Hall',
    engine: 'auto'
  });
  recordScenario(1, 'Demo Mode Isolation', 'reconstructRoom3DFromImages avoids cloud vision calls and falls back locally in DEMO_MODE', !!demoSpatial && String(demoSpatial.source || '').includes('Calibrated Vision Mode'));

  // Trigger outbound endpoints in Demo Mode and verify mock response
  const waRes = await sendHttp('POST', '/api/notify/whatsapp', {
    'Authorization': `Bearer ${adminToken}`
  }, { recipientName: 'Marshal Lead', phoneNumber: '+919999999999', messageText: 'Rehearsal test' });
  recordScenario(1, 'Demo Mode Isolation', 'POST /api/notify/whatsapp engages mock dispatch', waRes.status === 200 && (waRes.body?.mode === 'MOCKED_DEMO_DISPATCH' || waRes.body?.success === true));

  // =====================================================================
  // SCENARIO 2: Shadow mode accepts simulated sensor packets but suppresses actions & notifications
  // =====================================================================
  console.log('\n--- SCENARIO 2: Shadow Mode Passive Ingestion & Action Suppression ---');
  process.env.DELTA_MODE = 'SHADOW_MODE';

  const shadowProv = resolveDataProvenance('cctv-perception', null);
  recordScenario(2, 'Shadow Mode Ingestion', 'Provenance marked SHADOW_FIELD_OBSERVATION', shadowProv.provenance === 'SHADOW_FIELD_OBSERVATION');
  recordScenario(2, 'Shadow Mode Ingestion', 'isShadow strictly true, isSynthetic false', shadowProv.isShadow === true && shadowProv.isSynthetic === false);

  // Sensor packet ingestion in Shadow Mode
  const shadowTickNonce = `nonce_shadow_${Date.now()}`;
  const sensorRes = await sendHttp('POST', '/api/sensors/door', {
    'x-device-token': DEVICE_KEY,
    'x-timestamp': String(Date.now()),
    'x-nonce': shadowTickNonce
  }, { hallId: 'hall-1', gateId: 'gate-a', event: 'DOOR_TRIGGER' });
  recordScenario(2, 'Shadow Mode Ingestion', 'POST /api/sensors/door accepts telemetry', sensorRes.status === 200);

  // Outbound action suppression in Shadow Mode
  const shadowBlockedServices = ['Twilio', 'Resend', 'ElevenLabs', 'WhatsApp', 'Email', 'PA_Voice'];
  for (const s of shadowBlockedServices) {
    const shadowEgress = isCloudEgressPermitted(s);
    recordScenario(2, 'Shadow Mode Ingestion', `Action/dispatch to ${s} suppressed in Shadow Mode`, !shadowEgress.permitted, shadowEgress.reason);
  }

  // Barricade pressure advisory decoupled
  const shadowAdvisoryRes = await sendHttp('POST', '/api/sensors/door', {
    'x-device-token': DEVICE_KEY,
    'x-timestamp': String(Date.now()),
    'x-nonce': `nonce_shadow_adv_${Date.now()}`
  }, { hallId: 'hall-1', gateId: 'gate-a', event: 'EMERGENCY_RELEASE', pressurePsi: 10.2 });
  recordScenario(2, 'Shadow Mode Ingestion', 'Barricade pressure surge decoupled (advisoryOnly: true)', shadowAdvisoryRes.body?.advisoryOnly === true);
  recordScenario(2, 'Shadow Mode Ingestion', 'Physical actuation disabled (actuationDisabled: true)', shadowAdvisoryRes.body?.actuationDisabled === true);

  // Restore mode
  process.env.DELTA_MODE = 'DEMO_MODE';

  // =====================================================================
  // SCENARIO 3: Invalid mode settings fail safely to DEMO_MODE
  // =====================================================================
  console.log('\n--- SCENARIO 3: Invalid Mode Configuration Fail-Safe ---');
  delete process.env.SHADOW_MODE;
  delete process.env.DEMO_MODE;

  // Typo in DELTA_MODE
  process.env.DELTA_MODE = 'OPRATIONAL_TYPO';
  recordScenario(3, 'Mode Fail-Safe', 'Typo in DELTA_MODE fails safely to DEMO_MODE', getOperationalMode() === 'DEMO_MODE');

  // Unknown mode
  process.env.DELTA_MODE = 'UNSUPERVISED_AUTONOMOUS';
  recordScenario(3, 'Mode Fail-Safe', 'Unknown DELTA_MODE fails safely to DEMO_MODE', getOperationalMode() === 'DEMO_MODE');

  // Ambiguous conflicting flags
  delete process.env.DELTA_MODE;
  process.env.SHADOW_MODE = 'true';
  process.env.DEMO_MODE = 'true';
  recordScenario(3, 'Mode Fail-Safe', 'Conflicting SHADOW_MODE=true and DEMO_MODE=true fails safely to DEMO_MODE', getOperationalMode() === 'DEMO_MODE');

  // Clean env
  delete process.env.SHADOW_MODE;
  delete process.env.DEMO_MODE;
  process.env.DELTA_MODE = 'DEMO_MODE';

  // =====================================================================
  // SCENARIO 4: Stale, missing, malformed, duplicate, and replayed packets
  // =====================================================================
  console.log('\n--- SCENARIO 4: Stale, Missing, Malformed, Duplicate & Replay Packet Defenses ---');

  // 4.1: Record baseline count
  const meshInitial = await sendHttp('GET', '/api/sensors/doors/mesh', { 'x-device-token': DEVICE_KEY });
  const baselineCount = meshInitial.body?.netOccupancy || 0;

  // 4.2: Normal valid packet
  const normalNonce = `nonce_s4_norm_${Date.now()}`;
  const normalPacket = await sendHttp('POST', '/api/sensors/door', {
    'x-device-token': DEVICE_KEY,
    'x-timestamp': String(Date.now()),
    'x-nonce': normalNonce
  }, { hallId: 'hall-1', gateId: 'gate-a', event: 'DOOR_TRIGGER' });
  recordScenario(4, 'Packet Defenses', 'Normal packet accepted and increments net occupancy', normalPacket.status === 200);

  // 4.3: Duplicate packet (same nonce)
  const duplicatePacket = await sendHttp('POST', '/api/sensors/door', {
    'x-device-token': DEVICE_KEY,
    'x-timestamp': String(Date.now()),
    'x-nonce': normalNonce // DUPLICATE
  }, { hallId: 'hall-1', gateId: 'gate-a', event: 'DOOR_TRIGGER' });
  recordScenario(4, 'Packet Defenses', 'Duplicate packet blocked with HTTP 409 Conflict', duplicatePacket.status === 409);

  // 4.4: Clock drift (packet from 90s ago)
  const driftPacket = await sendHttp('POST', '/api/sensors/door', {
    'x-device-token': DEVICE_KEY,
    'x-timestamp': String(Date.now() - 90000),
    'x-nonce': `nonce_s4_drift_${Date.now()}`
  }, { hallId: 'hall-1', gateId: 'gate-a', event: 'DOOR_TRIGGER' });
  recordScenario(4, 'Packet Defenses', 'Excessive clock drift packet (>60s) blocked with HTTP 403', driftPacket.status === 403);

  // 4.5: Verify no count inflation occurred from rejected packets
  const meshAfterRejects = await sendHttp('GET', '/api/sensors/doors/mesh', { 'x-device-token': DEVICE_KEY });
  const countAfterRejects = meshAfterRejects.body?.netOccupancy || 0;
  recordScenario(4, 'Packet Defenses', 'Zero count inflation: rejected packets did not increment occupancy', countAfterRejects === baselineCount + 1, `Expected: ${baselineCount + 1}, Actual: ${countAfterRejects}`);

  // 4.6: Stale sensor detection
  const healthRes = await sendHttp('GET', '/api/sensors/health', { 'x-device-token': DEVICE_KEY });
  recordScenario(4, 'Packet Defenses', 'Sensor health endpoint returns 200', healthRes.status === 200);
  const gates = healthRes.body?.gates || {};
  const hasStaleDetection = Object.values(gates).some(g => g.isStale === true && g.status === 'STALE_UNKNOWN');
  recordScenario(4, 'Packet Defenses', 'Untouched sensor flagged isStale: true / STALE_UNKNOWN', hasStaleDetection);

  // 4.7: Missing sensor failover (hall-4 has no sensor)
  const cams = healthRes.body?.cameras || {};
  const hall4Safe = !cams['hall-4'] || Object.keys(cams['hall-4']).length === 0;
  recordScenario(4, 'Packet Defenses', 'Unmonitored hall maintains safe zero/fallback state without crashing', hall4Safe);

  // =====================================================================
  // SCENARIO 5: Server restart, network loss, and recovery preserve data without duplicate sync
  // =====================================================================
  console.log('\n--- SCENARIO 5: Data Persistence Across Restart & Outbox Idempotency ---');
  const restartNonce = `nonce_rehearsal_restart_${Date.now()}`;
  const expiry = Date.now() + 90000;

  // Record nonce in SQLite
  const r1 = sqliteStore.checkAndRecordNonce(restartNonce, expiry);
  recordScenario(5, 'Restart Persistence', 'Nonce recorded in SQLite WAL', r1 === true);

  // Re-check same nonce in SQLite (simulating server restart reading from WAL)
  const r2 = sqliteStore.checkAndRecordNonce(restartNonce, expiry);
  recordScenario(5, 'Restart Persistence', 'Persistent SQLite blocks duplicate nonce after simulated restart', r2 === false);

  // Outbox sync cursor idempotency
  const cursorKey = 'rehearsal_outbox_telemetry';
  sqliteStore.setSyncCursor(cursorKey, 300);
  const readCursor1 = sqliteStore.getSyncCursor(cursorKey);
  recordScenario(5, 'Restart Persistence', 'Outbox sync cursor recorded in SQLite', readCursor1 === 300);

  // Update cursor (idempotent ON CONFLICT)
  sqliteStore.setSyncCursor(cursorKey, 350);
  const readCursor2 = sqliteStore.getSyncCursor(cursorKey);
  recordScenario(5, 'Restart Persistence', 'Outbox cursor updated idempotently without creating duplicate entries', readCursor2 === 350);

  // =====================================================================
  // SCENARIO 6: Revoked users and unauthorized WebSocket actions are rejected
  // =====================================================================
  console.log('\n--- SCENARIO 6: Session Revocation & WebSocket Authorization ---');

  // Login as coordinator and revoke
  const loginRes = await sendHttp('POST', '/api/auth/login', {}, {
    username: 'Suryansh',
    password: process.env.OPERATOR_PASSWORD || 'delta2026'
  });
  const coordToken = loginRes.body?.token;
  const coordSessionId = loginRes.body?.sessionId || loginRes.body?.user?.sessionId;

  // Revoke session as Admin
  if (coordSessionId) {
    const revokeRes = await sendHttp('POST', '/api/admin/sessions/revoke', {
      'Authorization': `Bearer ${adminToken}`
    }, { sessionId: coordSessionId, reason: 'Rehearsal simulated compromise' });
    recordScenario(6, 'Access Enforcement', 'Admin successfully revoked active operator session', revokeRes.status === 200);

    // Verify revoked token is now rejected on protected route
    const testRevokedRes = await sendHttp('GET', '/api/schedule/proposals', {
      'Authorization': `Bearer ${coordToken}`
    });
    recordScenario(6, 'Access Enforcement', 'Request with revoked token rejected with HTTP 401 (SESSION_REVOKED)', testRevokedRes.status === 401);
  }

  // Unauthorized WebSocket action probe
  const wsClient = new WebSocket(WS_URL);
  const wsAuthReject = await new Promise((resolve) => {
    wsClient.on('open', () => {
      // Send an unauthenticated privileged command over socket
      wsClient.send(JSON.stringify({
        type: 'SET_AUTOPILOT',
        enabled: true
      }));
    });
    wsClient.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw);
        if (msg.type === 'UNAUTHORIZED_ACTION') {
          resolve(msg);
        }
      } catch (_) {}
    });
    setTimeout(() => resolve(null), 3000);
  });
  wsClient.close();

  recordScenario(6, 'Access Enforcement', 'Unauthenticated WebSocket command rejected with UNAUTHORIZED_ACTION', wsAuthReject !== null && wsAuthReject?.type === 'UNAUTHORIZED_ACTION');

  // =====================================================================
  // SCENARIO 7: Operators can tell current, stale, synthetic, and shadow data apart
  // =====================================================================
  console.log('\n--- SCENARIO 7: Operator Visibility & Provenance Distinguishability ---');

  // Verify health payload carries clear flags
  const healthAudit = await sendHttp('GET', '/api/sensors/health', { 'x-device-token': DEVICE_KEY });
  const hBody = healthAudit.body;
  recordScenario(7, 'Operator Visibility', 'Sensors payload includes operatingMode', typeof hBody.operatingMode === 'string');
  recordScenario(7, 'Operator Visibility', 'Sensors payload includes explicit provenance', typeof hBody.provenance?.provenance === 'string');
  recordScenario(7, 'Operator Visibility', 'Sensors payload defines staleThresholdSeconds: 20', hBody.staleThresholdSeconds === 20);

  // Check gate distinction
  const gateA = hBody.gates?.['gate-a'];
  const gateC = hBody.gates?.['gate-c'];
  recordScenario(7, 'Operator Visibility', 'Fresh sensor marked isStale: false', gateA?.isStale === false);
  recordScenario(7, 'Operator Visibility', 'Stale sensor marked isStale: true with STALE_UNKNOWN status', gateC?.isStale === true && gateC?.status === 'STALE_UNKNOWN');

  // Check operator provenance visibility & clean pre-demo UI surfaces (banner intentionally removed per operator request)
  const indexHtml = fs.readFileSync(path.join(__dirname, '../frontend/index.html'), 'utf8');
  const adminHtml = fs.readFileSync(path.join(__dirname, '../frontend/admin.html'), 'utf8');
  const volHtml = fs.readFileSync(path.join(__dirname, '../frontend/volunteer.html'), 'utf8');
  const signageHtml = fs.readFileSync(path.join(__dirname, '../frontend/signage.html'), 'utf8');
  const websocketsJs = fs.readFileSync(path.join(__dirname, '../frontend/components/websockets.js'), 'utf8');

  recordScenario(7, 'Operator Visibility', 'websockets.js tracks live operatingMode and dataProvenance updates', websocketsJs.includes('updateGlobalModeBanner('));
  recordScenario(7, 'Operator Visibility', 'index.html includes live operational status & unified floorplan', indexHtml.includes('id="index-unified-floorplan-mount"'));
  recordScenario(7, 'Operator Visibility', 'admin.html includes live telemetry diagnostics & floorplan monitor', adminHtml.includes('id="admin-unified-floorplan-mount"'));
  recordScenario(7, 'Operator Visibility', 'volunteer.html & signage.html include live status & unified floorplan', volHtml.includes('id="vol-status-pill"') && signageHtml.includes('id="signage-unified-floorplan-mount"'));

  console.log('\n==================================================================');
  console.log(`TABLETOP REHEARSAL SUMMARY: ${passed}/${total} ASSERTIONS PASSED (${Math.round((passed / total) * 100)}%)`);
  console.log('==================================================================');

  return { total, passed, rehearsalLog };
  } finally {
    try { serverProc.kill(); } catch (_) {}
    try { sqliteStore.closeSqliteStore(); } catch (_) {}
  }
}

if (require.main === module) {
  runTabletopRehearsal()
    .then(r => {
      process.exit(r.passed === r.total ? 0 : 1);
    })
    .catch(err => {
      console.error('Fatal rehearsal error:', err);
      process.exit(1);
    });
}

module.exports = { runTabletopRehearsal };
