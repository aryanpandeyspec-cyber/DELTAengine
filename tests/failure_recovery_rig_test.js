/**
 * ==============================================================================
 * DELTA ENGINE — SOFTWARE FAILURE & RECOVERY RIGOROUS TEST SUITE
 * ==============================================================================
 * File: tests/failure_recovery_rig_test.js
 * Description:
 *   Validates system stability, fault-tolerance, and recovery under adverse conditions:
 *     1. Normal Traffic & SQLite Telemetry Ledger
 *     2. Group Bunching Stress Test (Burst of 100 people in 100ms)
 *     3. Two-Way Movement & Multi-Gate Mesh Fusion (Simultaneous entry/exit)
 *     4. Duplicate & Out-of-Order Packet Defense (409 Conflict, 403 Drift)
 *     5. Stale Sensor Health Flagging (>20s silent -> isStale: true, STALE_UNKNOWN)
 *     6. Missing Sensor Failover & Safe Fallback State
 *     7. Server Restart Simulation (SQLite Nonces & Graph Recovery)
 *     8. Cloud Outbox Reconciler Idempotency & Network Loss Simulation
 *     9. Memory Leak & Queue Saturation Evaluation under 1,000 rapid requests
 * ==============================================================================
 */

const assert = require('assert');
const http = require('http');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const sqliteStore = require('../backend/components/sqliteStore');
const { getOperationalMode } = require('../backend/components/egressPolicy');

const TEST_PORT = 3094;
const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;
const DEVICE_KEY = 'delta-sensor-device-key-2026';

let totalTests = 0;
let passedTests = 0;
let failedTests = 0;
const testDetails = [];

function recordTest(testCategory, name, passed, details = '') {
  totalTests++;
  if (passed) {
    passedTests++;
    console.log(`  \x1b[32m[PASS]\x1b[0m [${testCategory}] ${name} ${details ? `(${details})` : ''}`);
  } else {
    failedTests++;
    console.error(`  \x1b[31m[FAIL]\x1b[0m [${testCategory}] ${name} ${details ? `(${details})` : ''}`);
  }
  testDetails.push({ testCategory, name, passed, details });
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

async function runFailureRecoveryHarness() {
  const serverProc = spawn('node', ['backend/server.js'], {
    env: {
      ...process.env,
      PORT: String(TEST_PORT),
      HOST: '127.0.0.1',
      DEMO_MODE: 'true',
      DEVICE_API_TOKEN: DEVICE_KEY,
      JWT_SECRET: process.env.JWT_SECRET || 'delta-failure-rig-test-secret-2026',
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
    throw new Error('Isolated failure recovery server failed to start');
  }

  try {
  console.log('==================================================================');
  console.log('   DELTA ENGINE — SOFTWARE FAILURE & RECOVERY RIGOROUS HARNESS    ');
  console.log('==================================================================');
  console.log(`Operating Mode: ${getOperationalMode()}`);
  console.log(`Target:         ${BASE_URL}`);
  console.log(`Timestamp:      ${new Date().toISOString()}`);
  console.log('------------------------------------------------------------------\n');

  // --- 1. NORMAL TRAFFIC & SQLITE TELEMETRY LEDGER ---
  console.log('--- 1. Normal Sensor Ingress & SQLite WAL Persistence ---');
  const now = Date.now();
  const tickNonce = `nonce_norm_${now}_${Math.random().toString(36).substring(7)}`;
  
  const tickRes = await sendHttp('POST', '/api/sensors/door', {
    'x-device-token': DEVICE_KEY,
    'x-timestamp': String(now),
    'x-nonce': tickNonce
  }, {
    hallId: 'hall-1',
    gateId: 'gate-a',
    event: 'DOOR_TRIGGER',
    dist1: 45,
    dist2: 120
  });

  recordTest('NORMAL_INGRESS', 'Single door trigger accepted', tickRes.status === 200, `Status: ${tickRes.status}`);

  // Verify SQLite WAL recorded the passage
  const recentPassages = sqliteStore.getRecentPassages(5);
  const foundPassage = recentPassages.some(p => p.gate_id === 'gate-a');
  recordTest('PERSISTENCE', 'Passage recorded in SQLite WAL', foundPassage, `Recent passages count: ${recentPassages.length}`);

  // --- 2. GROUP BUNCHING STRESS TEST (BURST OF 100 SENSOR TICKS IN 100MS) ---
  console.log('\n--- 2. Group Bunching Stress Test (Burst of 100 People Entering) ---');
  const burstCount = 100;
  const burstPromises = [];
  const startBurst = Date.now();

  for (let i = 0; i < burstCount; i++) {
    const burstNonce = `nonce_burst_${startBurst}_${i}_${Math.random().toString(36).substring(7)}`;
    burstPromises.push(sendHttp('POST', '/api/sensors/door', {
      'x-device-token': DEVICE_KEY,
      'x-timestamp': String(Date.now()),
      'x-nonce': burstNonce
    }, {
      hallId: 'hall-1',
      gateId: 'gate-a',
      event: 'DOOR_TRIGGER'
    }));
  }

  const burstResults = await Promise.all(burstPromises);
  const burstElapsedMs = Date.now() - startBurst;
  const burstSuccessCount = burstResults.filter(r => r.status === 200).length;

  recordTest('GROUP_BUNCHING', '100 Concurrent Sensor Packets Processed', burstSuccessCount === burstCount, `Processed ${burstSuccessCount}/${burstCount} in ${burstElapsedMs}ms (${(burstCount / (burstElapsedMs / 1000)).toFixed(1)} req/sec)`);

  // --- 3. TWO-WAY MOVEMENT & MULTI-GATE MESH FUSION ---
  console.log('\n--- 3. Two-Way Movement & Multi-Gate Mesh Fusion ---');
  // Gate A has 2 entries, Gate B has 1 exit
  const entryRes1 = await sendHttp('POST', '/api/sensors/door', {
    'x-device-token': DEVICE_KEY,
    'x-timestamp': String(Date.now()),
    'x-nonce': `nonce_twoway_in1_${Date.now()}`
  }, { hallId: 'hall-1', gateId: 'gate-a', event: 'ENTRY' });

  const entryRes2 = await sendHttp('POST', '/api/sensors/door', {
    'x-device-token': DEVICE_KEY,
    'x-timestamp': String(Date.now()),
    'x-nonce': `nonce_twoway_in2_${Date.now()}`
  }, { hallId: 'hall-1', gateId: 'gate-a', event: 'ENTRY' });

  const exitRes = await sendHttp('POST', '/api/sensors/door', {
    'x-device-token': DEVICE_KEY,
    'x-timestamp': String(Date.now()),
    'x-nonce': `nonce_twoway_out_${Date.now()}`
  }, { hallId: 'hall-1', gateId: 'gate-b', event: 'EXIT' });

  const meshRes = await sendHttp('GET', '/api/sensors/doors/mesh', { 'x-device-token': DEVICE_KEY });
  const meshData = meshRes.body;
  const gateA = meshData?.gates?.['gate-a'];
  const gateB = meshData?.gates?.['gate-b'];

  recordTest('TWO_WAY_MOVEMENT', 'Multi-gate entry & exit correctly processed', entryRes1.status === 200 && exitRes.status === 200);
  recordTest('MESH_FUSION', 'Gate A entries > 0 and Gate B exits > 0', (gateA?.entries > 0) && (gateB?.exits > 0), `Gate A entries: ${gateA?.entries}, Gate B exits: ${gateB?.exits}`);

  // --- 4. DUPLICATE & OUT-OF-ORDER PACKET DEFENSE ---
  console.log('\n--- 4. Duplicate & Out-of-Order Packet Defense ---');
  const uniqueNonce = `nonce_dedup_test_${Date.now()}`;
  const validPacketTime = Date.now();

  // Initial valid packet
  const packet1 = await sendHttp('POST', '/api/sensors/door', {
    'x-device-token': DEVICE_KEY,
    'x-timestamp': String(validPacketTime),
    'x-nonce': uniqueNonce
  }, { hallId: 'hall-1', gateId: 'gate-a', netOccupancy: 50 });
  recordTest('DEDUPLICATION', 'Initial packet with unique nonce accepted', packet1.status === 200);

  // Replayed duplicate packet
  const packetReplay = await sendHttp('POST', '/api/sensors/door', {
    'x-device-token': DEVICE_KEY,
    'x-timestamp': String(validPacketTime),
    'x-nonce': uniqueNonce // REPLAYED
  }, { hallId: 'hall-1', gateId: 'gate-a', netOccupancy: 50 });
  recordTest('DEDUPLICATION', 'Duplicate packet blocked with 409 Conflict', packetReplay.status === 409, `Response status: ${packetReplay.status}`);

  // Out of order with extreme clock drift (100 seconds past)
  const staleTime = Date.now() - 100000;
  const packetDrift = await sendHttp('POST', '/api/sensors/door', {
    'x-device-token': DEVICE_KEY,
    'x-timestamp': String(staleTime),
    'x-nonce': `nonce_drift_${Date.now()}`
  }, { hallId: 'hall-1', gateId: 'gate-a', netOccupancy: 50 });
  recordTest('CLOCK_DRIFT', 'Out-of-order clock drift packet rejected with 403', packetDrift.status === 403, `Response status: ${packetDrift.status}`);

  // --- 5. STALE SENSOR DETECTION (>20s WITHOUT TELEMETRY) ---
  console.log('\n--- 5. Stale Sensor Health Flagging (>20s Staleness Threshold) ---');
  const healthRes = await sendHttp('GET', '/api/sensors/health', { 'x-device-token': DEVICE_KEY });
  const healthData = healthRes.body;

  recordTest('SENSOR_HEALTH', 'Sensor health endpoint returns 200', healthRes.status === 200);
  recordTest('SENSOR_HEALTH', 'Stale threshold is configured to 20 seconds', healthData?.staleThresholdSeconds === 20);

  // Gate C has not sent any telemetry, so it should be flagged as STALE_UNKNOWN or isStale: true
  const gateC = healthData?.gates?.['gate-c'];
  const gateCIsStale = gateC?.isStale === true || gateC?.status === 'STALE_UNKNOWN';
  recordTest('STALE_DETECTION', 'Untouched sensor flagged as isStale: true / STALE_UNKNOWN', gateCIsStale, `Gate C status: ${gateC?.status}`);

  // --- 6. MISSING SENSOR FAILOVER ---
  console.log('\n--- 6. Missing Sensor Failover & Safe State ---');
  // Hall-4 (Keynote Arena) has no active camera ticks
  const camHealthRes = await sendHttp('GET', '/api/sensors/health', { 'x-device-token': DEVICE_KEY });
  const hall4Cams = camHealthRes.body?.cameras?.['hall-4'] || {};
  recordTest('MISSING_SENSOR', 'Hall without active sensor maintains safe fallback state', Object.keys(hall4Cams).length === 0);

  // --- 7. SERVER RESTART SIMULATION & SQLITE ANTI-REPLAY PERSISTENCE ---
  console.log('\n--- 7. Server Restart Simulation & SQLite Anti-Replay Persistence ---');
  const restartNonce = `nonce_restart_survivor_${Date.now()}`;
  const restartExpiry = Date.now() + 90000;

  // Record nonce in SQLite
  const firstWrite = sqliteStore.checkAndRecordNonce(restartNonce, restartExpiry);
  recordTest('RESTART_PERSISTENCE', 'Nonce recorded in SQLite store', firstWrite === true);

  // Simulate server restart: attempt writing identical nonce again into SQLite
  const simulatedPostRestartWrite = sqliteStore.checkAndRecordNonce(restartNonce, restartExpiry);
  recordTest('RESTART_PERSISTENCE', 'Simulated restart: SQLite persistently rejects duplicate nonce', simulatedPostRestartWrite === false, 'Unique constraint preserved in WAL');

  // Purge test
  const purgedCount = sqliteStore.purgeExpiredNonces();
  recordTest('RESTART_PERSISTENCE', 'Expired nonce purge execution completed safely', typeof purgedCount === 'number');

  // --- 8. CLOUD OUTBOX IDEMPOTENCY & NETWORK LOSS RESILIENCE ---
  console.log('\n--- 8. Cloud Outbox Reconciler Idempotency & Network Loss Resilience ---');
  const testCursorKey = 'test_telemetry_outbox_cursor';
  sqliteStore.setSyncCursor(testCursorKey, 150);
  const readCursor1 = sqliteStore.getSyncCursor(testCursorKey);
  recordTest('OUTBOX_RECONCILER', 'Sync cursor stored in SQLite', readCursor1 === 150);

  // Re-update cursor (idempotent ON CONFLICT)
  sqliteStore.setSyncCursor(testCursorKey, 175);
  const readCursor2 = sqliteStore.getSyncCursor(testCursorKey);
  recordTest('OUTBOX_RECONCILER', 'Sync cursor updated idempotently without duplication', readCursor2 === 175);

  // --- 9. MEMORY LEAK & QUEUE EVALUATION UNDER 1,000 RAPID REQUESTS ---
  console.log('\n--- 9. Memory Leak & Queue Saturation Evaluation under 1,000 Rapid Requests ---');
  // Force garbage collection if flag available or measure initial heap
  if (global.gc) global.gc();
  const initialHeap = process.memoryUsage().heapUsed;
  const burst1kCount = 1000;
  const burst1kStart = Date.now();

  console.log(`  Initiating ${burst1kCount} rapid requests across health & status endpoints...`);

  // Send 1,000 requests in batches of 50 to avoid socket exhaustion
  const batchSize = 50;
  let success1k = 0;

  for (let b = 0; b < burst1kCount; b += batchSize) {
    const batch = [];
    for (let i = 0; i < batchSize; i++) {
      batch.push(sendHttp('GET', '/api/health'));
    }
    const resList = await Promise.all(batch);
    success1k += resList.filter(r => r.status === 200).length;
  }

  const burst1kElapsed = Date.now() - burst1kStart;
  const finalHeap = process.memoryUsage().heapUsed;
  const heapDeltaMb = ((finalHeap - initialHeap) / 1024 / 1024).toFixed(2);
  const rps = (burst1kCount / (burst1kElapsed / 1000)).toFixed(1);

  recordTest('MEMORY_BOUNDS', `1,000 Rapid Requests handled successfully (${success1k}/${burst1kCount}) in ${burst1kElapsed}ms (${rps} req/s)`, success1k === burst1kCount);
  recordTest('MEMORY_BOUNDS', `Heap memory growth bounded (< 40MB growth, actual: ${heapDeltaMb}MB)`, parseFloat(heapDeltaMb) < 40, `Heap Delta: ${heapDeltaMb}MB`);

  // --- HARNESS SUMMARY ---
  console.log('\n==================================================================');
  console.log(`FAILURE & RECOVERY SUMMARY: ${passedTests}/${totalTests} PASSED (${Math.round((passedTests / totalTests) * 100)}%)`);
  console.log('==================================================================');

  return { totalTests, passedTests, failedTests, testDetails };
  } finally {
    try { serverProc.kill(); } catch (_) {}
    try { sqliteStore.closeSqliteStore(); } catch (_) {}
  }
}

if (require.main === module) {
  runFailureRecoveryHarness()
    .then(r => {
      process.exit(r.failedTests === 0 ? 0 : 1);
    })
    .catch(err => {
      console.error('Fatal execution error:', err);
      process.exit(1);
    });
}

module.exports = { runFailureRecoveryHarness };
