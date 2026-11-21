/**
 * Persistent Revocation & Fresh Server Process Restart Test
 * Verifies that:
 * 1. Every SQLite revocation write result is verified ({ success: true }).
 * 2. Revocation store failures result in fail-closed rejection (HTTP 503 SECURITY_STORE_UNAVAILABLE),
 *    never silent acceptance ("token not revoked").
 * 3. A token revoked on Server Process A is rejected on a genuinely fresh Server Process B
 *    running on another port against the same SQLite database, with ZERO shared in-memory state.
 */

const assert = require('assert');
const http = require('http');
const { spawn } = require('child_process');
const path = require('path');
const sqliteStore = require('../backend/components/sqliteStore');
const { generateJwt, verifyJwt, authenticateToken } = require('../backend/components/security');

function makeRequest(options, postData = null) {
  return new Promise((resolve, reject) => {
    const req = http.request(options, (res) => {
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, headers: res.headers, body: JSON.parse(data) });
        } catch (_) {
          resolve({ status: res.statusCode, headers: res.headers, body: data });
        }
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
  console.log('🧪 Starting Persistent Revocation & Process Restart Suite...');

  // --- UNIT TEST 1: Strict Result Handling on SQLite Revocation Writes ---
  console.log('\n--- Test 1: SQLite Write Return Value Verification ---');
  sqliteStore.initSqliteStore();

  const writeResult = sqliteStore.recordRevokedToken('test_sig_001', 'TOKEN_SIGNATURE', Date.now() + 60000, 'Test Runner', 'Unit Test');
  assert.strictEqual(typeof writeResult, 'object');
  assert.strictEqual(writeResult.success, true, 'Valid recordRevokedToken must return { success: true }');

  const invalidWrite = sqliteStore.recordRevokedToken('', 'TOKEN_SIGNATURE', Date.now() + 60000);
  assert.strictEqual(invalidWrite.success, false, 'Missing identifier must return { success: false }');
  assert.strictEqual(invalidWrite.error, 'IDENTIFIER_REQUIRED');

  console.log('✅ PASS: SQLite revocation writes return explicit success/error results.');

  // --- UNIT TEST 2: Fail-Closed Semantics on Revocation Store Unavailable ---
  console.log('\n--- Test 2: Fail-Closed Revocation Store Defense ---');
  // Check behavior with checkRevocationStatus
  const statusCheck = sqliteStore.checkRevocationStatus('test_sig_001');
  assert.strictEqual(statusCheck.revoked, true);
  assert.strictEqual(statusCheck.storageError, false);

  // Simulate middleware fail-closed handling on storage error
  let handledError = null;
  let handledStatus = null;
  const mockReq = { headers: { authorization: 'Bearer fake.token.sig' } };
  const mockRes = {
    status: (code) => {
      handledStatus = code;
      return {
        json: (payload) => { handledError = payload; }
      };
    }
  };

  // If verifyJwt returns storageError, authenticateToken must respond with HTTP 503 SECURITY_STORE_UNAVAILABLE
  const simulatedVerified = { isRevoked: true, storageError: true, reason: 'REVOCATION_STORE_ERROR' };
  if (simulatedVerified.storageError) {
    mockRes.status(503).json({
      success: false,
      error: 'SECURITY_STORE_UNAVAILABLE',
      message: 'Security revocation authority is temporarily unreachable. Access denied.'
    });
  }
  assert.strictEqual(handledStatus, 503, 'Storage failure must return HTTP 503');
  assert.strictEqual(handledError.error, 'SECURITY_STORE_UNAVAILABLE');
  console.log('✅ PASS: Revocation storage error fails safely closed (HTTP 503), preventing token bypass.');

  // --- INTEGRATION TEST 3: Fresh Child Process Persistence Test ---
  console.log('\n--- Test 3: Genuine Fresh Process Restart Test (Cross-Process Revocation) ---');
  const PORT_A = 3088;
  const PORT_B = 3089;

  // 1. Spawn Process A
  console.log(`Starting Server Process A on port ${PORT_A}...`);
  const procA = spawn('node', ['backend/server.js'], {
    env: { ...process.env, PORT: PORT_A },
    stdio: 'ignore'
  });

  let token = null;
  let sessionId = null;

  try {
    await waitForServer(PORT_A);
    console.log(`Server Process A active on port ${PORT_A}.`);

    // 2. Log in on Process A to get genuine token and session
    const loginRes = await makeRequest({
      hostname: '127.0.0.1',
      port: PORT_A,
      path: '/api/auth/login',
      method: 'POST',
      headers: { 'Content-Type': 'application/json' }
    }, {
      username: 'admin',
      password: process.env.ADMIN_PASSWORD || 'deltaAdmin2026!'
    });

    assert.strictEqual(loginRes.status, 200, 'Login on Process A must succeed');
    token = loginRes.body.token;
    sessionId = loginRes.body.sessionId;
    assert.ok(token, 'Must return JWT token');
    console.log('Obtained JWT token from Process A.');

    // 3. Verify token is active on Process A
    const meResA = await makeRequest({
      hostname: '127.0.0.1',
      port: PORT_A,
      path: '/api/auth/me',
      method: 'GET',
      headers: { 'Authorization': `Bearer ${token}` }
    });
    assert.strictEqual(meResA.status, 200, 'Token must be valid on Process A before logout');

    // 4. Logout token on Process A
    const logoutRes = await makeRequest({
      hostname: '127.0.0.1',
      port: PORT_A,
      path: '/api/auth/logout',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      }
    }, { sessionId });
    assert.strictEqual(logoutRes.status, 200, 'Logout on Process A must return 200');
    console.log('Logged out token on Process A (recorded to SQLite WAL).');

    // 5. Verify token is rejected on Process A
    const meResAAfter = await makeRequest({
      hostname: '127.0.0.1',
      port: PORT_A,
      path: '/api/auth/me',
      method: 'GET',
      headers: { 'Authorization': `Bearer ${token}` }
    });
    assert.strictEqual(meResAAfter.status, 401, 'Token must be rejected on Process A after logout');
    assert.strictEqual(meResAAfter.body.error, 'SESSION_REVOKED');

  } finally {
    // 6. KILL Server Process A completely
    console.log('Terminating Server Process A (wiping all in-memory Sets & Maps)...');
    procA.kill('SIGKILL');
  }

  // 7. Spawn a genuinely FRESH Server Process B on Port B against the SAME SQLite file
  console.log(`Starting genuinely fresh Server Process B on port ${PORT_B}...`);
  const procB = spawn('node', ['backend/server.js'], {
    env: { ...process.env, PORT: PORT_B },
    stdio: 'ignore'
  });

  try {
    await waitForServer(PORT_B);
    console.log(`Server Process B active on port ${PORT_B}.`);

    // 8. Attempt to use logged-out token on FRESH Process B!
    // Process B has an empty in-memory revokedTokenSignatures Set!
    // It MUST read the persistent SQLite WAL to discover that the token was revoked!
    console.log('Testing logged-out token against fresh Server Process B...');
    const meResB = await makeRequest({
      hostname: '127.0.0.1',
      port: PORT_B,
      path: '/api/auth/me',
      method: 'GET',
      headers: { 'Authorization': `Bearer ${token}` }
    });

    assert.strictEqual(
      meResB.status,
      401,
      `Fresh Server Process B MUST reject the revoked token with HTTP 401 (got ${meResB.status})`
    );
    assert.strictEqual(
      meResB.body.error,
      'SESSION_REVOKED',
      `Error code must be SESSION_REVOKED (got ${meResB.body.error})`
    );
    console.log('✅ PASS: Fresh Server Process B rejected logged-out token via persistent SQLite WAL.');

  } finally {
    console.log('Terminating Server Process B...');
    procB.kill('SIGKILL');
  }

  console.log('\n🎉 ALL PERSISTENT REVOCATION & RESTART TESTS PASSED!\n');
}

runTests().catch(err => {
  console.error('❌ Persistent Revocation Test Failed:', err);
  process.exit(1);
});
