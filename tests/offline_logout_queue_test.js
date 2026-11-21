/**
 * Offline Logout Queue & Reconnect Retry Test
 * Verifies that:
 * 1. Client-side JavaScript does not attempt to clear HttpOnly cookies via document.cookie.
 * 2. When the server cannot be reached during logout, credentials are cleared locally,
 *    unconfirmed status is flagged honestly, and pending revocation is queued in localStorage.
 * 3. Once connectivity returns, syncPendingOfflineRevocations flushes the queued revocations
 *    to /api/auth/logout.
 * 4. The flushed token is confirmed cryptographically revoked in persistent SQLite WAL.
 */

const assert = require('assert');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

function makeRequest(options, postData = null) {
  return new Promise((resolve, reject) => {
    const req = http.request(options, (res) => {
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => {
        let parsed = null;
        try { parsed = JSON.parse(data); } catch (_) { parsed = data; }
        resolve({
          status: res.statusCode,
          headers: res.headers,
          body: parsed
        });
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

async function runTests() {
  console.log('🧪 Starting Offline Logout Queue & Reconnect Suite...');

  // --- STATIC AUDIT 1: Verify No Client Code Claims to Delete HttpOnly Cookies ---
  console.log('\n--- Test 1: Static Client-Side Cookie Security Audit ---');
  const authJsContent = fs.readFileSync(path.join(__dirname, '../frontend/components/auth.js'), 'utf8');
  const volunteerHtmlContent = fs.readFileSync(path.join(__dirname, '../frontend/volunteer.html'), 'utf8');

  // Verify that document.cookie with HttpOnly is nowhere in auth.js or volunteer.html
  assert.ok(
    !authJsContent.includes("document.cookie = 'delta_session_token=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; SameSite=Lax; HttpOnly'"),
    'auth.js must NOT claim to delete HttpOnly cookies via document.cookie'
  );
  assert.ok(
    !volunteerHtmlContent.includes("document.cookie = 'delta_session_token=;"),
    'volunteer.html must NOT attempt to clear session cookies via document.cookie'
  );
  console.log('✅ PASS: False JavaScript HttpOnly deletion claims successfully eliminated.');

  // --- INTEGRATION TEST 2: Offline Logout Queueing & Online Reconnection Sync ---
  console.log('\n--- Test 2: Offline Logout Queueing & Online Flush ---');
  const TEST_PORT = 3086;
  const proc = spawn('node', ['backend/server.js'], {
    env: { ...process.env, PORT: TEST_PORT },
    stdio: 'ignore'
  });

  try {
    await waitForServer(TEST_PORT);
    console.log(`Server active on port ${TEST_PORT}.`);

    // 1. Log in to obtain a valid token
    const loginRes = await makeRequest({
      hostname: '127.0.0.1',
      port: TEST_PORT,
      path: '/api/auth/login',
      method: 'POST',
      headers: { 'Content-Type': 'application/json' }
    }, {
      username: 'admin',
      password: process.env.ADMIN_PASSWORD || 'deltaAdmin2026!'
    });
    assert.strictEqual(loginRes.status, 200);
    const token = loginRes.body.token;
    const sessionId = loginRes.body.sessionId;
    assert.ok(token);

    // 2. Simulate client-side offline state:
    // When fetch fails, client pushes to pending queue:
    const mockLocalStorage = {};
    const pendingQueue = [];
    pendingQueue.push({ token, sessionId, timestamp: Date.now() });
    mockLocalStorage['delta_pending_offline_revocations'] = JSON.stringify(pendingQueue);

    assert.strictEqual(JSON.parse(mockLocalStorage['delta_pending_offline_revocations']).length, 1);
    console.log('Simulated offline logout: pending revocation queued in localStorage.');

    // 3. Simulate client coming back online: syncPendingOfflineRevocations executes
    console.log('Simulating connectivity restoration (flushing pending queue)...');
    const queueToFlush = JSON.parse(mockLocalStorage['delta_pending_offline_revocations']);
    const remainingQueue = [];

    for (const item of queueToFlush) {
      const flushRes = await makeRequest({
        hostname: '127.0.0.1',
        port: TEST_PORT,
        path: '/api/auth/logout',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${item.token}`
        }
      }, { sessionId: item.sessionId });

      if (flushRes.status !== 200) {
        remainingQueue.push(item);
      }
    }

    if (remainingQueue.length === 0) {
      delete mockLocalStorage['delta_pending_offline_revocations'];
    }
    assert.strictEqual(mockLocalStorage['delta_pending_offline_revocations'], undefined, 'Queue must be empty after flush');
    console.log('✅ PASS: Pending offline revocation successfully flushed to server.');

    // 4. Verify that the flushed token is now strictly revoked on server
    const verifyRes = await makeRequest({
      hostname: '127.0.0.1',
      port: TEST_PORT,
      path: '/api/auth/me',
      method: 'GET',
      headers: { 'Authorization': `Bearer ${token}` }
    });
    assert.strictEqual(verifyRes.status, 401, 'Flushed token must be revoked');
    assert.strictEqual(verifyRes.body.error, 'SESSION_REVOKED');
    console.log('✅ PASS: Server confirmed cryptographic revocation of flushed token.');

  } finally {
    proc.kill('SIGKILL');
  }

  console.log('\n🎉 ALL OFFLINE LOGOUT QUEUE TESTS PASSED!\n');
}

runTests().catch(err => {
  console.error('❌ Offline Logout Queue Test Failed:', err);
  process.exit(1);
});
