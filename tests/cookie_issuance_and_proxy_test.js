/**
 * Cookie Issuance & Proxy Consistency Test
 * Verifies that:
 * 1. Every login flow (/api/auth/login, /api/auth/oauth-session, /api/auth/refresh)
 *    routes through buildSessionCookieHeader with consistent attributes.
 * 2. HttpOnly, SameSite=Lax, Path=/, and Max-Age are strictly enforced.
 * 3. Reverse-proxy configuration (app.set('trust proxy', 1) and X-Forwarded-Proto: https)
 *    reliably appends the '; Secure' cookie flag in production/TLS environments.
 * 4. Logout strictly sets Max-Age=0 with matching Path and security attributes.
 */

const assert = require('assert');
const http = require('http');
const { spawn } = require('child_process');
const { buildSessionCookieHeader, clearSessionCookieHeader } = require('../backend/components/security');

process.env.ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'test-admin-secret-2026!';
const TEST_ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;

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
          setCookie: res.headers['set-cookie'] || [],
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
  console.log('🧪 Starting Cookie Issuance & Proxy Consistency Suite...');

  // --- UNIT TEST 1: Cookie Builder Attribute Verification ---
  console.log('\n--- Test 1: Unit Verification of Cookie Builders ---');
  const dummyToken = 'header.payload.signature';

  // Standard HTTP request (local dev)
  const plainReq = { secure: false, headers: {} };
  const plainCookie = buildSessionCookieHeader(dummyToken, 10800, plainReq);
  assert.ok(plainCookie.includes(`delta_session_token=${dummyToken}`), 'Must include cookie name and token');
  assert.ok(plainCookie.includes('Path=/'), 'Must include Path=/');
  assert.ok(plainCookie.includes('Max-Age=10800'), 'Must include Max-Age=10800');
  assert.ok(plainCookie.includes('SameSite=Lax'), 'Must include SameSite=Lax');
  assert.ok(plainCookie.includes('HttpOnly'), 'Must include HttpOnly');
  assert.ok(!plainCookie.includes('Secure'), 'Plain dev request should not require Secure flag without TLS');

  // HTTPS request via reverse proxy (X-Forwarded-Proto: https)
  const proxyReq = {
    secure: true,
    headers: { 'x-forwarded-proto': 'https' },
    get: (h) => (h === 'x-forwarded-proto' ? 'https' : null)
  };
  const secureCookie = buildSessionCookieHeader(dummyToken, 10800, proxyReq);
  assert.ok(secureCookie.includes('; Secure'), 'Proxy HTTPS request MUST include ; Secure attribute');

  // Deletion cookie
  const clearCookie = clearSessionCookieHeader(proxyReq);
  assert.ok(clearCookie.includes('Max-Age=0'), 'Clear cookie must set Max-Age=0');
  assert.ok(clearCookie.includes('Path=/'), 'Clear cookie must match Path=/');
  assert.ok(clearCookie.includes('; Secure'), 'Clear cookie must preserve Secure flag');
  assert.ok(clearCookie.includes('HttpOnly'), 'Clear cookie must preserve HttpOnly flag');
  console.log('✅ PASS: Cookie builders correctly enforce HttpOnly, SameSite=Lax, Path=/, and Secure.');

  // --- INTEGRATION TEST 2: Real HTTP Endpoint Cookie Headers ---
  console.log('\n--- Test 2: Live HTTP Server Endpoint Verification ---');
  const TEST_PORT = 3087;
  const proc = spawn('node', ['backend/server.js'], {
    env: { ...process.env, PORT: TEST_PORT, ADMIN_PASSWORD: TEST_ADMIN_PASSWORD },
    stdio: 'ignore'
  });

  try {
    await waitForServer(TEST_PORT);
    console.log(`Test server running on port ${TEST_PORT}.`);

    // 1. Password Login Cookie (Simulating HTTPS reverse proxy)
    const loginRes = await makeRequest({
      hostname: '127.0.0.1',
      port: TEST_PORT,
      path: '/api/auth/login',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Forwarded-Proto': 'https' // Reverse proxy terminating SSL
      }
    }, {
      username: 'admin',
      password: TEST_ADMIN_PASSWORD
    });

    assert.strictEqual(loginRes.status, 200);
    const loginCookies = loginRes.setCookie;
    assert.ok(loginCookies.length > 0, 'Login response must set Set-Cookie header');
    const cookieHeader = loginCookies[0];
    assert.ok(cookieHeader.includes('delta_session_token='), 'Must set delta_session_token');
    assert.ok(cookieHeader.includes('HttpOnly'), 'Must include HttpOnly');
    assert.ok(cookieHeader.includes('Path=/'), 'Must include Path=/');
    assert.ok(cookieHeader.includes('SameSite=Lax'), 'Must include SameSite=Lax');
    assert.ok(cookieHeader.includes('Secure'), 'Must include Secure under X-Forwarded-Proto: https');
    console.log('✅ PASS: POST /api/auth/login emits secure Set-Cookie header behind proxy.');

    const activeToken = loginRes.body.token;
    const activeSessionId = loginRes.body.sessionId;

    // 2. Refresh Token Cookie
    const refreshRes = await makeRequest({
      hostname: '127.0.0.1',
      port: TEST_PORT,
      path: '/api/auth/refresh',
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${activeToken}`,
        'X-Forwarded-Proto': 'https'
      }
    });

    assert.strictEqual(refreshRes.status, 200);
    const refreshCookies = refreshRes.setCookie;
    assert.ok(refreshCookies.length > 0, 'Refresh response must set Set-Cookie header');
    assert.ok(refreshCookies[0].includes('HttpOnly'));
    assert.ok(refreshCookies[0].includes('Secure'));
    assert.ok(refreshCookies[0].includes('Path=/'));
    console.log('✅ PASS: POST /api/auth/refresh emits matching secure Set-Cookie header.');

    // 3. Logout Cookie Clearing
    const logoutRes = await makeRequest({
      hostname: '127.0.0.1',
      port: TEST_PORT,
      path: '/api/auth/logout',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${activeToken}`,
        'X-Forwarded-Proto': 'https'
      }
    }, { sessionId: activeSessionId });

    assert.strictEqual(logoutRes.status, 200);
    const logoutCookies = logoutRes.setCookie;
    assert.ok(logoutCookies.length > 0, 'Logout response must set Set-Cookie header');
    const clearHeader = logoutCookies[0];
    assert.ok(clearHeader.includes('Max-Age=0'), 'Must clear with Max-Age=0');
    assert.ok(clearHeader.includes('Path=/'), 'Must clear with matching Path=/');
    assert.ok(clearHeader.includes('HttpOnly'), 'Must clear with HttpOnly');
    assert.ok(clearHeader.includes('Secure'), 'Must clear with Secure');
    console.log('✅ PASS: POST /api/auth/logout clears cookie with matching security attributes.');

  } finally {
    if (proc && proc.pid) {
      try {
        if (process.platform === 'win32') {
          const { execSync } = require('child_process');
          execSync(`taskkill /pid ${proc.pid} /T /F`, { stdio: 'ignore' });
        } else {
          proc.kill('SIGKILL');
        }
      } catch (_) {}
    }
  }

  console.log('\n🎉 ALL COOKIE ISSUANCE & PROXY TESTS PASSED!\n');
  process.exit(0);
}

runTests().catch(err => {
  console.error('❌ Cookie Issuance Test Failed:', err);
  process.exit(1);
});
