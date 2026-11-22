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
 * 5. Operational broadcasts (ROOMS_UPDATE, TASK_CREATED, MESH_MESSAGE, etc.) are suppressed for UNASSIGNED clients.
 * 6. Authorized COORDINATOR / ADMIN accounts receive full operational data.
 * 7. Authorized VOLUNTEER accounts receive room/task data, but sensitive graph, CCTV, contacts,
 *    and limiter data are strictly masked/null.
 * 8. Session revocation terminates active WebSockets immediately with SESSION_REVOKED.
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

    // 2. Generate tokens for each role
    const unassignedToken = generateJwt({
      uid: 'user_unassigned_ws',
      email: 'unassigned@delta-engine.in',
      name: 'Unassigned User',
      role: 'UNASSIGNED',
      sessionId: 'sess_unassigned_ws_01'
    });

    const coordinatorToken = generateJwt({
      uid: 'usr_coord',
      email: 'coordinator@delta-engine.in',
      name: 'Operations Coordinator',
      role: 'COORDINATOR',
      sessionId: 'sess_coord_ws_01'
    });

    const volunteerToken = generateJwt({
      uid: 'usr_field',
      email: 'volunteer@delta-engine.in',
      name: 'Field Marshal',
      role: 'VOLUNTEER',
      sessionId: 'sess_vol_ws_01'
    });

    const adminToken = generateJwt({
      uid: 'usr_admin',
      email: 'admin@delta-engine.in',
      name: 'Super Administrator',
      role: 'ADMIN',
      sessionId: 'sess_admin_ws_01'
    });

    // =========================================================================
    // TEST 1: UNASSIGNED Token Initial Connection Data Sanitization
    // =========================================================================
    console.log('\n--- Test 1: UNASSIGNED Connection Telemetry Suppression ---');
    const unassignedWs = await connectWs(`${WS_URL}?token=${unassignedToken}`);
    const unassignedInitMsg = await waitForWsMessage(unassignedWs, m => m.type === 'INIT_STATE');

    assert.strictEqual(unassignedInitMsg.type, 'INIT_STATE');
    const initData = unassignedInitMsg.data;

    // Verify public viewer flags
    assert.strictEqual(initData.isPublicView, true, 'Unassigned user must receive isPublicView: true');
    assert.ok(initData.schedule, 'Public schedule is available');
    assert.ok(initData.halls, 'Public halls array is available');

    // CRITICAL: Assert all operational fields are completely ABSENT / UNDEFINED
    assert.strictEqual(initData.graph, undefined, 'CRITICAL: Operational graph MUST NOT be sent to UNASSIGNED account');
    assert.strictEqual(initData.rooms, undefined, 'CRITICAL: Room states MUST NOT be sent to UNASSIGNED account');
    assert.strictEqual(initData.cctvState, undefined, 'CRITICAL: CCTV telemetry MUST NOT be sent to UNASSIGNED account');
    assert.strictEqual(initData.tasks, undefined, 'CRITICAL: Incident tasks MUST NOT be sent to UNASSIGNED account');
    assert.strictEqual(initData.messages, undefined, 'CRITICAL: Mesh messages MUST NOT be sent to UNASSIGNED account');
    assert.strictEqual(initData.contacts, undefined, 'CRITICAL: Staff contacts MUST NOT be sent to UNASSIGNED account');
    assert.strictEqual(initData.volunteers, undefined, 'CRITICAL: Volunteer list MUST NOT be sent to UNASSIGNED account');
    assert.strictEqual(initData.whatsappLogs, undefined, 'CRITICAL: WhatsApp logs MUST NOT be sent to UNASSIGNED account');
    assert.strictEqual(initData.limiters, undefined, 'CRITICAL: Limiters MUST NOT be sent to UNASSIGNED account');
    assert.strictEqual(initData.autopilotEnabled, undefined, 'CRITICAL: Autopilot state MUST NOT be sent to UNASSIGNED account');

    // Verify UNASSIGNED_NOTICE received
    const noticeMsg = await waitForWsMessage(unassignedWs, m => m.type === 'UNASSIGNED_NOTICE');
    assert.strictEqual(noticeMsg.error, 'ACCESS_DENIED_UNASSIGNED_ROLE');
    console.log('✅ PASS: UNASSIGNED account received zero operational telemetry (graph, rooms, CCTV, tasks, messages withheld).');

    // =========================================================================
    // TEST 2: GET_STATE from UNASSIGNED Account
    // =========================================================================
    console.log('\n--- Test 2: GET_STATE / REQUEST_STATE Enforces Role Policy ---');
    unassignedWs.send({ type: 'GET_STATE' });
    const getStateMsg = await waitForWsMessage(unassignedWs, m => m.type === 'INIT_STATE');

    assert.strictEqual(getStateMsg.data.isPublicView, true);
    assert.strictEqual(getStateMsg.data.graph, undefined);
    assert.strictEqual(getStateMsg.data.cctvState, undefined);
    assert.strictEqual(getStateMsg.data.rooms, undefined);
    assert.strictEqual(getStateMsg.data.tasks, undefined);
    console.log('✅ PASS: GET_STATE response to UNASSIGNED client strictly preserves public viewer restrictions.');

    // =========================================================================
    // TEST 3: In-band AUTH with UNASSIGNED Token
    // =========================================================================
    console.log('\n--- Test 3: In-Band AUTH Rejection for UNASSIGNED Role ---');
    // Connect an anonymous client
    const anonWs = await connectWs(WS_URL);
    const anonInit = await waitForWsMessage(anonWs, m => m.type === 'INIT_STATE');
    assert.strictEqual(anonInit.data.isPublicView, true);

    // Send in-band AUTH with UNASSIGNED token
    anonWs.send({ type: 'AUTH', token: unassignedToken });
    const authRestrictedMsg = await waitForWsMessage(anonWs, m => m.type === 'AUTH_RESTRICTED');
    assert.strictEqual(authRestrictedMsg.error, 'ACCESS_DENIED_UNASSIGNED_ROLE');
    assert.strictEqual(authRestrictedMsg.user.role, 'UNASSIGNED');

    // Confirm subsequent state message sent to this socket is public only
    const postAuthInit = await waitForWsMessage(anonWs, m => m.type === 'INIT_STATE');
    assert.strictEqual(postAuthInit.data.isPublicView, true);
    assert.strictEqual(postAuthInit.data.graph, undefined);
    assert.strictEqual(postAuthInit.data.cctvState, undefined);
    console.log('✅ PASS: In-band AUTH with UNASSIGNED token receives AUTH_RESTRICTED and zero operational state.');
    anonWs.close();

    // =========================================================================
    // TEST 4: UNASSIGNED Client Action Invocation Forbidden
    // =========================================================================
    console.log('\n--- Test 4: Operational Action Protection Against UNASSIGNED Clients ---');
    const actionsToTest = [
      { type: 'CHAT_MESSAGE', data: { text: 'Unauthorized chat attempt' } },
      { type: 'VOICE_BROADCAST', data: { text: 'Unauthorized broadcast' } },
      { type: 'VOLUNTEER_SOS', data: { note: 'Unauthorized SOS' } },
      { type: 'GATE_RELEASE_PULSE', data: { gateId: 'gate-1' } },
      { type: 'QUICK_ACTION_DISPATCH', data: { action: 'DISPATCH' } },
      { type: 'SET_AUTOPILOT', enabled: true }
    ];

    for (const action of actionsToTest) {
      unassignedWs.send(action);
      const response = await waitForWsMessage(unassignedWs, m => 
        m.type === 'FORBIDDEN_ACTION' || m.type === 'UNAUTHORIZED_ACTION'
      );
      assert.ok(
        response.type === 'FORBIDDEN_ACTION' || response.type === 'UNAUTHORIZED_ACTION',
        `Action ${action.type} must be rejected for UNASSIGNED account`
      );
    }
    console.log('✅ PASS: All operational actions strictly forbidden for UNASSIGNED client.');

    // =========================================================================
    // TEST 5: Operational Broadcast Suppression for UNASSIGNED Client
    // =========================================================================
    console.log('\n--- Test 5: Operational Broadcast Filtering ---');
    // Connect Coordinator client
    const coordWs = await connectWs(`${WS_URL}?token=${coordinatorToken}`);
    const coordInit = await waitForWsMessage(coordWs, m => m.type === 'INIT_STATE');
    assert.strictEqual(coordInit.data.isPublicView, false);

    let unassignedReceivedOperationalEvent = false;
    const unassignedListener = (raw) => {
      try {
        const m = JSON.parse(raw);
        if (m.type === 'CHAT_MESSAGE' || m.type === 'ROOMS_UPDATE' || m.type === 'TASK_CREATED') {
          unassignedReceivedOperationalEvent = true;
        }
      } catch (_) {}
    };
    unassignedWs.ws.on('message', unassignedListener);

    // Coordinator sends a chat message
    coordWs.send({
      type: 'CHAT_MESSAGE',
      data: { text: 'Secret Coordinator Field Update' }
    });

    // Wait for coordinator to receive the broadcast
    const coordReceivedChat = await waitForWsMessage(coordWs, m => m.type === 'CHAT_MESSAGE');
    assert.strictEqual(coordReceivedChat.data.text, 'Secret Coordinator Field Update');

    // Give 500ms to confirm UNASSIGNED client did not receive it
    await delay(500);
    assert.strictEqual(
      unassignedReceivedOperationalEvent, 
      false, 
      'CRITICAL: UNASSIGNED client MUST NOT receive operational CHAT_MESSAGE broadcast'
    );
    unassignedWs.ws.off('message', unassignedListener);
    console.log('✅ PASS: Operational broadcasts strictly filtered; UNASSIGNED client received zero internal events.');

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
    const volWs = await connectWs(`${WS_URL}?token=${volunteerToken}`);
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
      sessionId: 'sess_coord_ws_01',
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

    // Cleanup open websockets
    try { unassignedWs.close(); } catch (_) {}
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

  console.log('\n🎉 ALL WEBSOCKET AUTHORIZATION SECURITY TESTS PASSED!\n');
  process.exit(0);
}

runTests().catch(err => {
  console.error('❌ WebSocket Authorization Test Failed:', err);
  process.exit(1);
});
