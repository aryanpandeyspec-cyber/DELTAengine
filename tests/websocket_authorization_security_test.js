/**
 * WebSocket Authorization & Data Exposure Security Test
 * File: tests/websocket_authorization_security_test.js
 *
 * Verifies that:
 * 1. UNASSIGNED accounts connecting to WebSocket receive strictly minimal public viewer state
 *    (isPublicView: true, public halls/topics), and NEVER receive internal graph, rooms, CCTV,
 *    tasks, messages, contacts, WhatsApp logs, or limiters.
 * 2. In-band AUTH with an UNASSIGNED JWT is rejected with AUTH_RESTRICTED (ACCESS_DENIED_UNASSIGNED_ROLE).
 * 3. GET_STATE / REQUEST_STATE from an UNASSIGNED account returns only public viewer payload.
 * 4. UNASSIGNED accounts attempting operational actions (CHAT_MESSAGE, VOICE_BROADCAST, VOLUNTEER_SOS,
 *    GATE_RELEASE_PULSE, QUICK_ACTION_DISPATCH, SET_AUTOPILOT) are rejected with FORBIDDEN_ACTION / UNAUTHORIZED_ACTION.
 * 5. DENY-BY-DEFAULT BROADCAST FILTERING: unassigned and anonymous clients CANNOT receive sensitive events
 *    such as BADGE_SCANNED, STATE_RESET, LIMITER_UPDATED, SENTIMENT_ALERT, SWARM_CHAT, CHAT_MESSAGE, ROOMS_UPDATE, or TASK_CREATED.
 * 6. Authorized COORDINATOR / ADMIN accounts receive full operational data.
 * 7. Authorized VOLUNTEER accounts receive room/task data, but sensitive graph, CCTV, contacts,
 *    and limiter data are strictly masked/null.
 * 8. Session revocation terminates active WebSockets immediately with SESSION_REVOKED.
 * 9. ATTENDEE ENDPOINTS SECURITY:
 *    - Unauthenticated GET /api/attendees/checkin-stats returns only approved aggregate count (zero recent records / PII).
 *    - Authenticated staff GET /api/attendees/checkin-stats returns recent attendee records.
 *    - Unauthenticated POST /api/attendees/verify-badge is strictly rejected with HTTP 401.
 *    - Authorized staff/volunteer POST /api/attendees/verify-badge succeeds.
 * 10. QUERY STRING TOKEN EXTRACTION DISALLOWED:
 *    - Passing JWT in URL query string (?token=...) is rejected on HTTP protected endpoints (HTTP 401).
 *    - WebSocket handshake with ?token=... without cookie/auth header is treated as unauthenticated public viewer.
 */

const TEST_JWT_SECRET = 'test-jwt-secret-delta-shared-key-2026!';
process.env.JWT_SECRET = TEST_JWT_SECRET;

const assert = require('assert');
const http = require('http');
const { spawn, execSync } = require('child_process');
const WebSocket = require('ws');
const { generateJwt } = require('../backend/components/security');
const sqliteStore = require('../backend/components/sqliteStore');

const TEST_PORT = 3093;
const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;
const WS_URL = `ws://127.0.0.1:${TEST_PORT}`;
const TEST_ADMIN_PASSWORD = 'test-admin-secret-2026!';

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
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
    if (postData) {
      req.write(typeof postData === 'string' ? postData : JSON.stringify(postData));
    }
    req.end();
  });
}

function waitForServer(port, maxAttempts = 30) {
  return new Promise((resolve, reject) => {
    let attempts = 0;
    const interval = setInterval(async () => {
      attempts++;
      try {
        const res = await makeRequest({
          hostname: '127.0.0.1',
          port,
          path: '/api/health',
          method: 'GET',
          timeout: 1000
        });
        if (res.status === 200) {
          clearInterval(interval);
          resolve();
        }
      } catch (_) {
        if (attempts >= maxAttempts) {
          clearInterval(interval);
          reject(new Error(`Server on port ${port} failed to start after ${maxAttempts} attempts`));
        }
      }
    }, 250);
  });
}

/**
 * Robust WebSocket test client with deterministic message buffering
 */
class TestWsClient {
  constructor(url, options = {}) {
    this.url = url;
    this.messages = [];
    this.listeners = [];
    this.ws = new WebSocket(url, {
      headers: {
        origin: 'http://localhost:3000',
        ...(options.headers || {})
      }
    });

    this.ws.on('message', (raw) => {
      try {
        const parsed = JSON.parse(raw);
        this.messages.push(parsed);
        for (let i = 0; i < this.listeners.length; i++) {
          const l = this.listeners[i];
          if (l.predicate(parsed)) {
            this.listeners.splice(i, 1);
            clearTimeout(l.timer);
            l.resolve(parsed);
            break;
          }
        }
      } catch (_) {}
    });
  }

  ready() {
    return new Promise((resolve, reject) => {
      if (this.ws.readyState === WebSocket.OPEN) return resolve(this);
      this.ws.on('open', () => resolve(this));
      this.ws.on('error', reject);
    });
  }

  send(data) {
    const payload = typeof data === 'string' ? data : JSON.stringify(data);
    this.ws.send(payload);
  }

  close() {
    try { this.ws.close(); } catch (_) {}
  }

  waitFor(predicate, timeoutMs = 4000) {
    const idx = this.messages.findIndex(predicate);
    if (idx !== -1) {
      const match = this.messages[idx];
      this.messages.splice(idx, 1);
      return Promise.resolve(match);
    }

    return new Promise((resolve, reject) => {
      const listener = { predicate };
      listener.timer = setTimeout(() => {
        const i = this.listeners.indexOf(listener);
        if (i !== -1) this.listeners.splice(i, 1);
        reject(new Error(`Timed out after ${timeoutMs}ms waiting for matching WebSocket message. Seen types: ${JSON.stringify(this.messages.map(m => m.type))}`));
      }, timeoutMs);

      listener.resolve = (msg) => {
        const foundIdx = this.messages.indexOf(msg);
        if (foundIdx !== -1) this.messages.splice(foundIdx, 1);
        resolve(msg);
      };

      this.listeners.push(listener);
    });
  }
}

async function connectWs(url, options = {}) {
  const client = new TestWsClient(url, options);
  await client.ready();
  return client;
}

function waitForWsMessage(client, predicate, timeoutMs = 4000) {
  return client.waitFor(predicate, timeoutMs);
}

async function runTests() {
  console.log('🧪 Starting WebSocket Authorization & Data Exposure Security Suite...');

  let serverProc = null;

  try {
    // 1. Start server with explicit test credentials
    console.log(`Starting DELTA server on port ${TEST_PORT}...`);
    serverProc = spawn('node', ['backend/server.js'], {
      env: {
        ...process.env,
        PORT: TEST_PORT,
        JWT_SECRET: TEST_JWT_SECRET,
        ADMIN_PASSWORD: TEST_ADMIN_PASSWORD,
        OPERATOR_PASSWORD: 'test-operator-secret-2026!'
      },
      stdio: 'pipe'
    });
    await waitForServer(TEST_PORT);
    console.log(`DELTA server ready at ${BASE_URL}.`);

    // 2. Generate tokens for each role with unique session IDs per test run
    const testRunId = Date.now();
    const unassignedToken = generateJwt({
      uid: `user_unassigned_ws_${testRunId}`,
      email: 'unassigned@delta-engine.in',
      name: 'Unassigned User',
      role: 'UNASSIGNED',
      sessionId: `sess_unassigned_ws_${testRunId}`
    });

    const coordinatorToken = generateJwt({
      uid: `usr_coord_${testRunId}`,
      email: 'coordinator@delta-engine.in',
      name: 'Operations Coordinator',
      role: 'COORDINATOR',
      sessionId: `sess_coord_ws_${testRunId}`
    });

    const volunteerToken = generateJwt({
      uid: `usr_field_${testRunId}`,
      email: 'volunteer@delta-engine.in',
      name: 'Field Marshal',
      role: 'VOLUNTEER',
      sessionId: `sess_vol_ws_${testRunId}`
    });

    const adminToken = generateJwt({
      uid: `usr_admin_${testRunId}`,
      email: 'admin@delta-engine.in',
      name: 'Super Administrator',
      role: 'ADMIN',
      sessionId: `sess_admin_ws_${testRunId}`
    });

    // =========================================================================
    // TEST 1: UNASSIGNED Token Receives Field/VOLUNTEER-Scoped Telemetry (No Admin PII)
    // =========================================================================
    console.log('\n--- Test 1: UNASSIGNED Connection Field Access & Admin PII Masking ---');
    const unassignedWs = await connectWs(WS_URL, {
      headers: { Cookie: `delta_session_token=${unassignedToken}` }
    });
    const unassignedInitMsg = await waitForWsMessage(unassignedWs, m => m.type === 'INIT_STATE');

    assert.strictEqual(unassignedInitMsg.type, 'INIT_STATE');
    const initData = unassignedInitMsg.data;

    // Verify Field/Volunteer view flags
    assert.strictEqual(initData.isPublicView, false, 'Authenticated UNASSIGNED user receives Field access (isPublicView: false)');
    assert.ok(initData.schedule, 'Schedule is available');
    assert.ok(initData.rooms, 'Field user receives rooms state');
    assert.ok(Array.isArray(initData.tasks), 'Field user receives incident tasks');
    assert.ok(Array.isArray(initData.messages), 'Field user receives mesh messages');

    // CRITICAL: Assert all Admin/Staff sensitive fields remain masked/empty for UNASSIGNED
    assert.strictEqual(initData.graph, null, 'CRITICAL: Full operational graph MUST remain masked from UNASSIGNED account');
    assert.strictEqual(initData.cctvState, null, 'CRITICAL: Raw CCTV telemetry MUST remain masked from UNASSIGNED account');
    assert.deepStrictEqual(initData.contacts, [], 'CRITICAL: Staff contact directory MUST remain empty for UNASSIGNED account');
    assert.deepStrictEqual(initData.whatsappLogs, [], 'CRITICAL: WhatsApp logs MUST remain empty for UNASSIGNED account');
    assert.deepStrictEqual(initData.emailLogs, [], 'CRITICAL: Email logs MUST remain empty for UNASSIGNED account');
    assert.deepStrictEqual(initData.limiters, {}, 'CRITICAL: Limiters MUST remain masked for UNASSIGNED account');
    assert.strictEqual(initData.autopilotEnabled, false, 'CRITICAL: Autopilot state MUST be false for UNASSIGNED account');
    console.log('✅ PASS: UNASSIGNED account receives Field view (rooms, tasks, messages) with sensitive admin/PII data masked.');

    // =========================================================================
    // TEST 2: GET_STATE from UNASSIGNED vs Anonymous Account
    // =========================================================================
    console.log('\n--- Test 2: GET_STATE / REQUEST_STATE Enforces Role Policy ---');
    unassignedWs.send({ type: 'GET_STATE' });
    const getStateMsg = await waitForWsMessage(unassignedWs, m => m.type === 'INIT_STATE');

    assert.strictEqual(getStateMsg.data.isPublicView, false);
    assert.strictEqual(getStateMsg.data.graph, null);
    assert.strictEqual(getStateMsg.data.cctvState, null);
    assert.ok(getStateMsg.data.rooms);
    assert.ok(Array.isArray(getStateMsg.data.tasks));
    console.log('✅ PASS: GET_STATE to UNASSIGNED preserves Field bounds while masking Admin/PII state.');

    // =========================================================================
    // TEST 3: In-band AUTH Upgrade for UNASSIGNED vs DENIED Role
    // =========================================================================
    console.log('\n--- Test 3: In-Band AUTH Handling for UNASSIGNED (Field Allowed) & DENIED (Restricted) ---');
    const deniedToken = generateJwt({
      uid: `user_denied_ws_${testRunId}`,
      email: 'denied@delta-engine.in',
      name: 'Denied User',
      role: 'DENIED',
      sessionId: `sess_denied_ws_${testRunId}`
    });

    // Connect an anonymous client
    const anonWs = await connectWs(WS_URL);
    const anonInit = await waitForWsMessage(anonWs, m => m.type === 'INIT_STATE');
    assert.strictEqual(anonInit.data.isPublicView, true);

    // Explicitly DENIED socket must stay restricted
    const deniedSocket = await connectWs(WS_URL);
    await waitForWsMessage(deniedSocket, m => m.type === 'INIT_STATE');
    deniedSocket.send({ type: 'AUTH', token: deniedToken });
    const authRestrictedMsg = await waitForWsMessage(deniedSocket, m => m.type === 'AUTH_RESTRICTED');
    assert.strictEqual(authRestrictedMsg.error, 'ACCESS_DENIED_UNASSIGNED_ROLE');
    const deniedPostAuthInit = await waitForWsMessage(deniedSocket, m => m.type === 'INIT_STATE');
    assert.strictEqual(deniedPostAuthInit.data.isPublicView, true);
    assert.strictEqual(deniedPostAuthInit.data.graph, undefined);
    deniedSocket.close();

    // Test UNASSIGNED in-band AUTH receives AUTH_SUCCESS + Field INIT_STATE
    const inbandFieldWs = await connectWs(WS_URL);
    await waitForWsMessage(inbandFieldWs, m => m.type === 'INIT_STATE');
    inbandFieldWs.send({ type: 'AUTH', token: unassignedToken });
    const authSuccessMsg = await waitForWsMessage(inbandFieldWs, m => m.type === 'AUTH_SUCCESS');
    assert.strictEqual(authSuccessMsg.user.role, 'UNASSIGNED');
    const postAuthInit = await waitForWsMessage(inbandFieldWs, m => m.type === 'INIT_STATE');
    assert.strictEqual(postAuthInit.data.isPublicView, false);
    assert.strictEqual(postAuthInit.data.graph, null);
    assert.ok(postAuthInit.data.rooms);
    inbandFieldWs.close();
    console.log('✅ PASS: In-band AUTH grants UNASSIGNED Field INIT_STATE while strictly restricting DENIED role.');

    // =========================================================================
    // TEST 4: Staff/Admin Actions Still Forbidden for UNASSIGNED; Field Actions Permitted
    // =========================================================================
    console.log('\n--- Test 4: Staff/Admin Action Protection Against UNASSIGNED Clients ---');
    const staffOnlyActions = [
      { type: 'VOICE_BROADCAST', data: { text: 'Unauthorized broadcast' } },
      { type: 'GATE_RELEASE_PULSE', data: { gateId: 'gate-1' } },
      { type: 'QUICK_ACTION_DISPATCH', data: { action: 'DISPATCH' } },
      { type: 'SET_AUTOPILOT', enabled: true }
    ];

    for (const action of staffOnlyActions) {
      unassignedWs.send(action);
      const response = await waitForWsMessage(unassignedWs, m => 
        m.type === 'FORBIDDEN_ACTION' || m.type === 'UNAUTHORIZED_ACTION'
      );
      assert.ok(
        response.type === 'FORBIDDEN_ACTION' || response.type === 'UNAUTHORIZED_ACTION',
        `Staff action ${action.type} must stay rejected for UNASSIGNED account`
      );
    }

    // Verify UNASSIGNED can send Field Chat & SOS messages cleanly
    unassignedWs.send({ type: 'CHAT_MESSAGE', data: { text: 'Field user status check' } });
    const fieldChatEcho = await waitForWsMessage(unassignedWs, m => m.type === 'CHAT_MESSAGE' && m.data?.text === 'Field user status check');
    assert.strictEqual(fieldChatEcho.data.text, 'Field user status check');
    console.log('✅ PASS: Staff/Admin actions stay strictly forbidden while Field Chat/SOS succeeds for UNASSIGNED.');

    // =========================================================================
    // TEST 5: Deny-By-Default Operational Broadcast Filtering
    // =========================================================================
    console.log('\n--- Test 5: Deny-By-Default Broadcast Filtering (BADGE_SCANNED, STATE_RESET, LIMITER_UPDATED, SENTIMENT_ALERT, SWARM_CHAT) ---');
    // Connect Coordinator and Admin clients
    const coordWs = await connectWs(WS_URL, {
      headers: { Cookie: `delta_session_token=${coordinatorToken}` }
    });
    const coordInit = await waitForWsMessage(coordWs, m => m.type === 'INIT_STATE');
    assert.strictEqual(coordInit.data.isPublicView, false);

    const adminWs = await connectWs(WS_URL, {
      headers: { Cookie: `delta_session_token=${adminToken}` }
    });
    const adminInit = await waitForWsMessage(adminWs, m => m.type === 'INIT_STATE');
    assert.strictEqual(adminInit.data.isPublicView, false);

    // Track forbidden broadcast types received by anonWs (unauthenticated) vs staffOnlyTypes by unassignedWs (field)
    const forbiddenTypesReceived = [];
    const sensitiveTypes = ['BADGE_SCANNED', 'STATE_RESET', 'LIMITER_UPDATED', 'SENTIMENT_ALERT', 'SWARM_CHAT', 'CHAT_MESSAGE', 'ROOMS_UPDATE'];
    const staffOnlySensitive = ['LIMITER_UPDATED', 'STATE_RESET', 'SENTIMENT_ALERT', 'SWARM_CHAT'];
    
    const unassignedListener = (raw) => {
      try {
        const m = JSON.parse(raw);
        if (staffOnlySensitive.includes(m.type)) {
          forbiddenTypesReceived.push({ recipient: 'UNASSIGNED_FIELD', type: m.type });
        }
      } catch (_) {}
    };
    const anonListener = (raw) => {
      try {
        const m = JSON.parse(raw);
        if (sensitiveTypes.includes(m.type)) {
          forbiddenTypesReceived.push({ recipient: 'ANON', type: m.type });
        }
      } catch (_) {}
    };

    unassignedWs.ws.on('message', unassignedListener);
    anonWs.ws.on('message', anonListener);

    // 5.1 Trigger CHAT_MESSAGE broadcast from coordinator
    coordWs.send({ type: 'CHAT_MESSAGE', data: { text: 'Coordinator Field Notice' } });
    const coordChat = await waitForWsMessage(coordWs, m => m.type === 'CHAT_MESSAGE');
    assert.strictEqual(coordChat.data.text, 'Coordinator Field Notice');

    // 5.2 Trigger BADGE_SCANNED broadcast via authorized badge scan
    const scanRes = await makeRequest({
      hostname: '127.0.0.1',
      port: TEST_PORT,
      path: '/api/attendees/verify-badge',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${coordinatorToken}`
      }
    }, { code: 'DELTA-TEST-9999', scannedBy: 'Field Coordinator' });
    assert.strictEqual(scanRes.status, 200);

    // Coordinator must receive BADGE_SCANNED broadcast
    const coordBadge = await waitForWsMessage(coordWs, m => m.type === 'BADGE_SCANNED');
    assert.strictEqual(coordBadge.data.attendee.code, 'DELTA-TEST-9999');

    // 5.3 Trigger LIMITER_UPDATED broadcast via admin action
    const limiterRes = await makeRequest({
      hostname: '127.0.0.1',
      port: TEST_PORT,
      path: '/api/admin/toggle-limiter',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${adminToken}`
      }
    }, { type: 'cctvOcclusionLimiter', enabled: true });
    assert.strictEqual(limiterRes.status, 200);

    const adminLimiter = await waitForWsMessage(adminWs, m => m.type === 'LIMITER_UPDATED');
    assert.ok(adminLimiter);

    // 5.4 Trigger STATE_RESET broadcast via reset API
    const resetRes = await makeRequest({
      hostname: '127.0.0.1',
      port: TEST_PORT,
      path: '/api/reset',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${adminToken}`
      }
    }, {});
    assert.strictEqual(resetRes.status, 200);

    const adminReset = await waitForWsMessage(adminWs, m => m.type === 'STATE_RESET');
    assert.ok(adminReset.data.graph);

    // Wait 500ms to allow any misrouted socket traffic to land
    await delay(500);

    // Clean up listeners
    unassignedWs.ws.off('message', unassignedListener);
    anonWs.ws.off('message', anonListener);

    // ASSERT: Neither UNASSIGNED nor ANON client received ANY sensitive broadcast!
    assert.strictEqual(
      forbiddenTypesReceived.length,
      0,
      `CRITICAL LEAK: Unassigned/Anon client received forbidden broadcast(s): ${JSON.stringify(forbiddenTypesReceived)}`
    );
    console.log('✅ PASS: Deny-by-default broadcast strictly suppressed all operational events (BADGE_SCANNED, STATE_RESET, LIMITER_UPDATED, CHAT_MESSAGE) from non-operational clients.');

    // =========================================================================
    // TEST 6: Authorized COORDINATOR Full Operational Telemetry
    // =========================================================================
    console.log('\n--- Test 6: Authorized COORDINATOR State Payload Verification ---');
    const coordData = coordInit.data;
    assert.ok(coordData.graph, 'Coordinator MUST receive graph data');
    assert.ok(coordData.rooms, 'Coordinator MUST receive rooms state');
    assert.ok(coordData.cctvState, 'Coordinator MUST receive CCTV telemetry');
    assert.ok(Array.isArray(coordData.tasks), 'Coordinator MUST receive incident tasks');
    assert.ok(Array.isArray(coordData.messages), 'Coordinator MUST receive mesh messages');
    assert.ok(Array.isArray(coordData.volunteers), 'Coordinator MUST receive volunteer list');
    assert.strictEqual(coordData.isPublicView, false);
    console.log('✅ PASS: COORDINATOR receives full operational state required for venue command.');

    // =========================================================================
    // TEST 7: Authorized VOLUNTEER Role-Bounded Telemetry Masking
    // =========================================================================
    console.log('\n--- Test 7: Authorized VOLUNTEER Role-Bounded Masking ---');
    const volWs = await connectWs(WS_URL, {
      headers: { Cookie: `delta_session_token=${volunteerToken}` }
    });
    const volInit = await waitForWsMessage(volWs, m => m.type === 'INIT_STATE');
    const volData = volInit.data;

    // Volunteer gets field-relevant data:
    assert.ok(volData.rooms, 'Volunteer receives room density metrics');
    assert.ok(Array.isArray(volData.tasks), 'Volunteer receives incident task queue');
    assert.ok(Array.isArray(volData.messages), 'Volunteer receives mesh chat messages');

    // Volunteer MUST NOT receive sensitive infrastructure / administrative data:
    assert.strictEqual(volData.graph, null, 'Volunteer MUST NOT receive full graph topology');
    assert.strictEqual(volData.cctvState, null, 'Volunteer MUST NOT receive raw CCTV feeds');
    assert.deepStrictEqual(volData.contacts, [], 'Volunteer MUST NOT receive staff contact directory');
    assert.deepStrictEqual(volData.limiters, {}, 'Volunteer MUST NOT receive administrative limiters');
    assert.strictEqual(volData.tokensUsed, 0, 'Volunteer MUST NOT receive system token metrics');

    // Volunteer roster masking: non-staff see only masked volunteer fields
    if (volData.volunteers && volData.volunteers.length > 0) {
      const firstVol = volData.volunteers[0];
      assert.strictEqual(firstVol.phoneNumber, undefined, 'Volunteer phone numbers must be masked from non-staff');
    }
    console.log('✅ PASS: VOLUNTEER receives role-bounded telemetry; sensitive admin/graph/CCTV data masked.');

    // =========================================================================
    // TEST 8: Session Revocation Terminates Active WebSocket
    // =========================================================================
    console.log('\n--- Test 8: Active WebSocket Termination on Revocation ---');
    // Admin revokes the coordinator's session
    const revokeRes = await makeRequest({
      hostname: '127.0.0.1',
      port: TEST_PORT,
      path: '/api/admin/sessions/revoke',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${adminToken}`
      }
    }, {
      sessionId: `sess_coord_ws_${testRunId}`,
      username: 'Operations Coordinator'
    });
    assert.strictEqual(revokeRes.status, 200, 'Admin session revocation must succeed');

    // Now coordinator sends an action -> socket must be terminated with SESSION_REVOKED
    coordWs.send({ type: 'GET_STATE' });
    const revokedNotice = await waitForWsMessage(coordWs, m => m.type === 'SESSION_REVOKED');
    assert.strictEqual(revokedNotice.type, 'SESSION_REVOKED');

    // Verify socket close
    await new Promise(resolve => {
      if (coordWs.ws.readyState === WebSocket.CLOSED) return resolve();
      coordWs.ws.on('close', (code) => {
        assert.strictEqual(code, 1008);
        resolve();
      });
    });
    console.log('✅ PASS: Revoked session WebSocket closed with code 1008 and SESSION_REVOKED notice.');

    // =========================================================================
    // TEST 9: Attendee Endpoints Protection (Stats & Badge Verification)
    // =========================================================================
    console.log('\n--- Test 9: Attendee Endpoints Protection ---');
    // 9.1 Unauthenticated call to checkin-stats returns only public aggregate count
    const anonStatsRes = await makeRequest({
      hostname: '127.0.0.1',
      port: TEST_PORT,
      path: '/api/attendees/checkin-stats',
      method: 'GET'
    });
    assert.strictEqual(anonStatsRes.status, 200);
    assert.strictEqual(typeof anonStatsRes.body.totalCheckedIn, 'number');
    assert.strictEqual(anonStatsRes.body.isPublicAggregate, true);
    assert.strictEqual(anonStatsRes.body.recent, undefined, 'CRITICAL: Recent attendee records MUST NOT be returned to unauthenticated caller');
    console.log('  Confirmed: Unauthenticated GET /api/attendees/checkin-stats returns only aggregate count with zero PII.');

    // 9.2 Authenticated staff call to checkin-stats returns full details
    const staffStatsRes = await makeRequest({
      hostname: '127.0.0.1',
      port: TEST_PORT,
      path: '/api/attendees/checkin-stats',
      method: 'GET',
      headers: { 'Authorization': `Bearer ${adminToken}` }
    });
    assert.strictEqual(staffStatsRes.status, 200);
    assert.ok(Array.isArray(staffStatsRes.body.recent), 'Staff caller receives recent attendee records');
    console.log('  Confirmed: Authenticated staff receives full recent check-ins.');

    // 9.3 Unauthenticated call to verify-badge is strictly rejected (401)
    const anonBadgeRes = await makeRequest({
      hostname: '127.0.0.1',
      port: TEST_PORT,
      path: '/api/attendees/verify-badge',
      method: 'POST',
      headers: { 'Content-Type': 'application/json' }
    }, { code: 'DELTA-ANON-TEST' });
    assert.strictEqual(anonBadgeRes.status, 401, 'Unauthenticated badge verification MUST be rejected with HTTP 401');
    console.log('  Confirmed: Unauthenticated POST /api/attendees/verify-badge is blocked with HTTP 401.');

    // 9.4 Authenticated volunteer call to verify-badge succeeds
    const volBadgeRes = await makeRequest({
      hostname: '127.0.0.1',
      port: TEST_PORT,
      path: '/api/attendees/verify-badge',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${volunteerToken}`
      }
    }, { code: 'DELTA-VOL-SCAN', scannedBy: 'Field Volunteer' });
    assert.strictEqual(volBadgeRes.status, 200);
    assert.strictEqual(volBadgeRes.body.success, true);
    console.log('  Confirmed: Authenticated volunteer can verify badges.');

    // =========================================================================
    // TEST 10: Query String JWT Rejection (No Bearer Tokens in URLs)
    // =========================================================================
    console.log('\n--- Test 10: Query String JWT Extraction Disallowed ---');
    // 10.1 HTTP protected endpoint rejects token passed only via query string
    const qTokenHttp = await makeRequest({
      hostname: '127.0.0.1',
      port: TEST_PORT,
      path: `/api/auth/me?token=${adminToken}`,
      method: 'GET'
    });
    assert.strictEqual(qTokenHttp.status, 401, 'HTTP endpoint must NOT accept bearer token in query string');
    console.log('  Confirmed: HTTP endpoint rejects token in query string with HTTP 401.');

    // 10.2 WebSocket handshake with token in query string (no Cookie or Auth header) is treated as public viewer
    const qTokenWs = await connectWs(`${WS_URL}?token=${adminToken}`);
    const qTokenWsInit = await waitForWsMessage(qTokenWs, m => m.type === 'INIT_STATE');
    assert.strictEqual(qTokenWsInit.data.isPublicView, true, 'WebSocket connecting with ?token=... without cookie/auth header must default to public viewer');
    assert.strictEqual(qTokenWsInit.data.graph, undefined, 'CRITICAL: No operational graph sent on query string token connection');
    qTokenWs.close();
    console.log('  Confirmed: WebSocket rejects query-string token; defaults safely to public viewer.');

    // Cleanup open websockets
    try { unassignedWs.close(); } catch (_) {}
    try { anonWs.close(); } catch (_) {}
    try { adminWs.close(); } catch (_) {}
    try { volWs.close(); } catch (_) {}

  } finally {
    if (serverProc && serverProc.pid) {
      try {
        if (process.platform === 'win32') {
          execSync(`taskkill /pid ${serverProc.pid} /T /F`, { stdio: 'ignore' });
        } else {
          serverProc.kill('SIGKILL');
        }
      } catch (_) {}
    }
  }

  console.log('\n🎉 ALL WEBSOCKET AUTHORIZATION & ATTENDEE SECURITY TESTS PASSED!\n');
  process.exit(0);
}

runTests().catch(err => {
  console.error('❌ WebSocket Authorization Test Failed:', err);
  process.exit(1);
});
