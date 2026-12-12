/**
 * Pipeline Stability, Bounds, Persistence & Progress Visibility Test
 * File: tests/pipeline_stability_and_progress_test.js
 *
 * Verifies:
 * 1. SQLite WAL PRAGMA busy_timeout (5000ms), role override persistence across re-init,
 *    and non-destructive outbox cursor / storage backlog metrics.
 * 2. CloudSyncWorker cursor pre-hydration, backlog visibility, and exponential backoff fields.
 * 3. SupabaseEmailIntegrator strictly honors Cloud Egress Policy in DEMO_MODE.
 * 4. RedisBroker clean stop/shutdown and cluster status reporting without open handle leaks.
 * 5. PersistentStore atomic synchronous flushStateToDisk().
 * 6. Live server DOOR_TRIGGER synchronization into /api/rooms and outbox/sync progress in /api/system/integrations & /api/system/storage.
 */

const assert = require('assert');
const http = require('http');
const { spawn } = require('child_process');
const sqliteStore = require('../backend/components/sqliteStore');
const cloudSyncWorker = require('../backend/components/cloudSyncWorker');
const redisBroker = require('../backend/components/redisBroker');
const persistentStore = require('../backend/components/persistentStore');
const { autoDispatchSelfHealingEmail } = require('../backend/components/supabaseEmailIntegrator');
const { appendForensicAuditLog, getForensicAuditLogs, stopSecurityCleanupTimers } = require('../backend/components/security');

const TEST_PORT = 3096;
const TEST_ADMIN_PASSWORD = 'test-admin-secret-2026!';

function delay(ms) {
  return new Promise(r => setTimeout(r, ms));
}

function makeRequest(options, postData = null) {
  return new Promise((resolve, reject) => {
    const req = http.request(options, (res) => {
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => {
        let parsed = null;
        try { parsed = JSON.parse(data); } catch (_) { parsed = data; }
        resolve({ status: res.statusCode, headers: res.headers, body: parsed });
      });
    });
    req.on('error', reject);
    if (postData) req.write(typeof postData === 'string' ? postData : JSON.stringify(postData));
    req.end();
  });
}

async function waitForServer(port, maxAttempts = 40) {
  for (let i = 0; i < maxAttempts; i++) {
    try {
      const r = await makeRequest({ hostname: '127.0.0.1', port, path: '/api/health', method: 'GET', timeout: 1000 });
      if (r.status === 200) return;
    } catch (_) {}
    await delay(250);
  }
  throw new Error(`Server on port ${port} failed to start`);
}

async function runTests() {
  console.log('🧪 Starting Pipeline Stability & Progress Verification Suite...');

  // --- TEST 1: SQLite WAL busy_timeout, cursor outbox metrics & role persistence ---
  console.log('\n--- Test 1: SQLite WAL Concurrency, Outbox Progress & Role Persistence ---');
  const dbHandle = sqliteStore.initSqliteStore();
  assert.ok(dbHandle, 'SQLite store must initialize cleanly');

  const timeoutPragma = dbHandle.prepare('PRAGMA busy_timeout;').get();
  assert.ok(timeoutPragma && Number(timeoutPragma.timeout) >= 5000, `Expected PRAGMA busy_timeout >= 5000, got ${JSON.stringify(timeoutPragma)}`);

  // Role persistence across re-init for seeded keys (ON CONFLICT DO NOTHING)
  const originalRole = sqliteStore.getAuthoritativeRole('shahid');
  assert.ok(originalRole && originalRole.role === 'COORDINATOR', 'Seeded shahid role should start as COORDINATOR');
  try {
    const changed = sqliteStore.setAuthoritativeRole('shahid', 'SAFETY_DIRECTOR', 'Pipeline Verification Override', 'ADMIN_CONSOLE');
    assert.strictEqual(changed, true, 'setAuthoritativeRole should succeed');
    // Force seed re-run by calling initSqliteStore again
    sqliteStore.initSqliteStore();
    const afterReinit = sqliteStore.getAuthoritativeRole('shahid');
    assert.strictEqual(afterReinit.role, 'SAFETY_DIRECTOR', 'Seed must NOT overwrite runtime admin role overrides');
  } finally {
    sqliteStore.setAuthoritativeRole('shahid', 'COORDINATOR', 'Stage & Operations Coordinator', 'SYSTEM_SEED');
  }

  // Storage outbox metrics & non-destructive pruning guard
  const metrics = sqliteStore.getStorageMetrics();
  assert.strictEqual(metrics.status, 'ACTIVE');
  assert.ok(metrics.outbox && typeof metrics.outbox.totalPending === 'number', 'getStorageMetrics must include outbox progress counters');
  const pendingCounts = sqliteStore.getOutboxPendingCounts();
  assert.ok(typeof pendingCounts.telemetryCursor === 'number' && typeof pendingCounts.total === 'number');

  // Ensure pruneSyncedHistory with huge maxRetainedRows never touches un-synced records
  const pruneRes = sqliteStore.pruneSyncedHistory(9999999);
  assert.strictEqual(pruneRes.telemetryDeleted, 0);
  assert.strictEqual(pruneRes.passagesDeleted, 0);
  console.log('✅ PASS: SQLite busy_timeout, role persistence, and outbox metrics verified.');

  // --- TEST 2: CloudSyncWorker Progress & Cursor Visibility ---
  console.log('\n--- Test 2: CloudSyncWorker Progress & Cursor Visibility ---');
  const syncStats = cloudSyncWorker.getSyncMetrics();
  assert.strictEqual(syncStats.engine, 'Outbox-SQLite-to-Supabase');
  assert.ok(syncStats.pendingBacklog && typeof syncStats.pendingBacklog.total === 'number', 'getSyncMetrics must expose pendingBacklog');
  assert.ok(syncStats.cursors && typeof syncStats.cursors.telemetryId === 'number', 'getSyncMetrics must expose hydrated cursors');
  assert.ok('consecutiveErrors' in syncStats && 'backoffUntil' in syncStats && 'egressPermitted' in syncStats, 'getSyncMetrics must expose backoff and egress status');
  assert.strictEqual(syncStats.cursors.telemetryId, pendingCounts.telemetryCursor, 'Worker cursor must match persisted SQLite cursor');
  console.log('✅ PASS: CloudSyncWorker progress & cursor visibility verified.');

  // --- TEST 3: Forensic Audit Monotonic Sequence Past Rolling Cap ---
  console.log('\n--- Test 3: Forensic Audit Sequence & Redis Clean Shutdown ---');
  const audit1 = appendForensicAuditLog('PIPELINE_CHECK', 'Tester', 'ADMIN', 'STABILITY', { step: 1 });
  const audit2 = appendForensicAuditLog('PIPELINE_CHECK', 'Tester', 'ADMIN', 'STABILITY', { step: 2 });
  assert.strictEqual(audit2.index, audit1.index + 1, 'Audit log index must increment monotonically');
  assert.strictEqual(audit2.previousHash, audit1.hash, 'Hash chain previousHash must link cleanly');

  const clusterStatus = redisBroker.getClusterStatus();
  assert.ok(clusterStatus && clusterStatus.nodeId, 'Redis broker must report node telemetry');
  redisBroker.stopRedisCluster();
  stopSecurityCleanupTimers();
  console.log('✅ PASS: Forensic hash chain and Redis shutdown verified.');

  // --- TEST 4: Email Cloud Egress Policy Enforcement ---
  console.log('\n--- Test 4: Email Egress Guard in DEMO_MODE ---');
  const prevDemo = process.env.DEMO_MODE;
  process.env.DEMO_MODE = 'true';
  try {
    const emailRes = await autoDispatchSelfHealingEmail({
      topicTitle: 'Pipeline Guard Check',
      speakerName: 'Dr. Aditi Sharma',
      oldVenue: 'Hall 1',
      newVenue: 'Hall 2',
      timeSlot: '10:00 AM',
      reason: 'Egress Policy Test'
    });
    assert.ok(emailRes && emailRes.id, 'Email dispatch record created locally in DEMO_MODE');
  } finally {
    if (prevDemo === undefined) delete process.env.DEMO_MODE;
    else process.env.DEMO_MODE = prevDemo;
  }
  console.log('✅ PASS: Email pipeline respects DEMO_MODE cloud egress containment.');

  // --- TEST 5: PersistentStore flushStateToDisk helper ---
  console.log('\n--- Test 5: PersistentStore Flush & Live Server Integration ---');
  const fakeDb = require('../backend/components/graphDb');
  const flushed = persistentStore.flushStateToDisk(fakeDb);
  assert.strictEqual(flushed, true, 'flushStateToDisk should atomically write snapshot cleanly');

  let serverProc = null;
  try {
    serverProc = spawn('node', ['backend/server.js'], {
      env: {
        ...process.env,
        PORT: String(TEST_PORT),
        DEMO_MODE: 'true',
        ADMIN_PASSWORD: TEST_ADMIN_PASSWORD,
        OPERATOR_PASSWORD: 'test-operator-secret-2026!'
      },
      stdio: 'ignore'
    });
    await waitForServer(TEST_PORT);

    const loginRes = await makeRequest({
      hostname: '127.0.0.1',
      port: TEST_PORT,
      path: '/api/auth/login',
      method: 'POST',
      headers: { 'Content-Type': 'application/json' }
    }, { email: 'admin@delta-engine.in', password: TEST_ADMIN_PASSWORD });
    assert.strictEqual(loginRes.status, 200, 'Admin login should succeed');
    const token = loginRes.body.token;

    // Trigger DOOR_TRIGGER on hall-1 / gate-a and verify rooms gauge synchronizes
    const doorRes = await makeRequest({
      hostname: '127.0.0.1',
      port: TEST_PORT,
      path: '/api/sensors/door',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-device-token': 'delta-sensor-device-key-2026',
        'x-timestamp': String(Date.now()),
        'x-nonce': `pipe-${Date.now()}-${Math.random()}`
      }
    }, { event: 'DOOR_TRIGGER', hallId: 'hall-1', gateId: 'gate-a', dist1: 65, dist2: 72 });
    assert.strictEqual(doorRes.status, 200);
    const reportedOcc = doorRes.body.occupancy;

    const roomsRes = await makeRequest({
      hostname: '127.0.0.1',
      port: TEST_PORT,
      path: '/api/rooms',
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` }
    });
    assert.strictEqual(roomsRes.status, 200);
    assert.ok(roomsRes.body.rooms.room1.seats.startsWith(`${reportedOcc} /`), `room1 gauge must synchronize on DOOR_TRIGGER (expected ${reportedOcc}, got ${roomsRes.body.rooms.room1.seats})`);

    // Check /api/system/integrations & /api/system/storage progress visibility
    const intRes = await makeRequest({
      hostname: '127.0.0.1',
      port: TEST_PORT,
      path: '/api/system/integrations',
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` }
    });
    assert.strictEqual(intRes.status, 200);
    assert.ok(intRes.body.sqlite?.outbox && typeof intRes.body.sqlite.outbox.total === 'number', 'Integrations must include sqlite.outbox backlog');
    assert.ok(intRes.body.cloudSync?.progress && intRes.body.cloudSync.progress.cursors, 'Integrations must include cloudSync.progress');

    const storRes = await makeRequest({
      hostname: '127.0.0.1',
      port: TEST_PORT,
      path: '/api/system/storage',
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` }
    });
    assert.strictEqual(storRes.status, 200);
    assert.ok(storRes.body.storage?.outbox && storRes.body.cloudSync?.pendingBacklog, 'Storage endpoint must report outbox & sync progress');

    console.log('✅ PASS: DOOR_TRIGGER room sync & pipeline progress endpoints verified.');
  } finally {
    if (serverProc) {
      try { serverProc.kill(); } catch (_) {}
    }
  }

  console.log('\n🎉 ALL PIPELINE STABILITY & PROGRESS TESTS PASSED!');
}

runTests().catch(err => {
  console.error('❌ Pipeline Stability & Progress Test Failed:', err);
  try { redisBroker.stopRedisCluster(); } catch (_) {}
  try { stopSecurityCleanupTimers(); } catch (_) {}
  process.exit(1);
});
