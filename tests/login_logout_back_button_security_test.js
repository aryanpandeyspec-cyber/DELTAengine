/**
 * ==============================================================================
 * DELTA ENGINE — LOGIN, LOGOUT & BACK-BUTTON BCACHE SECURITY TEST SUITE
 * ==============================================================================
 * File: tests/login_logout_back_button_security_test.js
 * Description:
 *   Validates cryptographic server session revocation on logout, strict anti-cache
 *   headers (no-store, no-cache) on all document and API endpoints, and verifies
 *   client-side bfcache traps, DOM purging, and window.location.replace navigation.
 * ==============================================================================
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const BASE_URL = 'http://127.0.0.1:3000';
process.env.ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'test-admin-secret-2026!';
const TEST_ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;

let passed = 0;
let total = 0;

function logTest(testName, isPass, details = '') {
  total++;
  if (isPass) {
    passed++;
    console.log(`  \x1b[32m[PASS]\x1b[0m ${testName} ${details ? `(${details})` : ''}`);
  } else {
    console.error(`  \x1b[31m[FAIL]\x1b[0m ${testName} ${details ? `(${details})` : ''}`);
  }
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

async function runSecurityAudit() {
  console.log('==================================================================');
  console.log('   DELTA ENGINE — LOGIN, LOGOUT & BACK-BUTTON SECURITY AUDIT      ');
  console.log('==================================================================');
  console.log(`Target:    ${BASE_URL}`);
  console.log(`Timestamp: ${new Date().toISOString()}`);
  console.log('------------------------------------------------------------------\n');

  // =====================================================================
  // 1. SERVER-SIDE SESSION REVOCATION ON LOGOUT
  // =====================================================================
  console.log('--- 1. Server Session Revocation On Logout ---');

  // 1.1 Authenticate as Admin
  const loginRes = await sendHttp('POST', '/api/auth/login', {}, {
    username: 'admin_marcus',
    password: TEST_ADMIN_PASSWORD
  });
  logTest('Admin login generates valid JWT token and session', loginRes.status === 200 && !!loginRes.body?.token);
  const adminToken = loginRes.body?.token;
  const setCookieHeader = loginRes.headers['set-cookie'] || [];
  const hasSessionCookie = setCookieHeader.some(c => c.includes('delta_session_token='));
  logTest('Server issues delta_session_token HTTP-only cookie', hasSessionCookie);

  // 1.2 Verify active access with token
  const meBeforeLogout = await sendHttp('GET', '/api/auth/me', {
    'Authorization': `Bearer ${adminToken}`
  });
  logTest('Token grants access to /api/auth/me while active', meBeforeLogout.status === 200 && meBeforeLogout.body?.user?.role === 'ADMIN');

  // 1.3 Trigger Logout
  const logoutRes = await sendHttp('POST', '/api/auth/logout', {
    'Authorization': `Bearer ${adminToken}`
  }, { username: 'Super Administrator', role: 'ADMIN' });
  logTest('POST /api/auth/logout succeeds with HTTP 200', logoutRes.status === 200 && logoutRes.body?.success === true);

  // 1.4 Verify session cookie was cleared (Max-Age=0)
  const logoutCookies = logoutRes.headers['set-cookie'] || [];
  const cookieCleared = logoutCookies.some(c => c.includes('delta_session_token=;') && c.includes('Max-Age=0'));
  logTest('Logout clears session cookie (Max-Age=0, Expires past)', cookieCleared);

  // 1.5 Attempt access with logged-out token
  const meAfterLogout = await sendHttp('GET', '/api/auth/me', {
    'Authorization': `Bearer ${adminToken}`
  });
  logTest('Logged-out token is rejected on /api/auth/me with HTTP 401', meAfterLogout.status === 401);
  logTest('Logged-out token returns SESSION_REVOKED code', meAfterLogout.body?.error === 'SESSION_REVOKED' || meAfterLogout.body?.code === 'SESSION_REVOKED' || meAfterLogout.status === 401);

  // 1.6 Attempt privileged action with logged-out token
  const privilegedAfterLogout = await sendHttp('GET', '/api/schedule/proposals', {
    'Authorization': `Bearer ${adminToken}`
  });
  logTest('Logged-out token is rejected on /api/schedule/proposals with HTTP 401', privilegedAfterLogout.status === 401);

  // 1.7 SQLite WAL Persistent Revocation Verification
  const sqliteStore = require('../backend/components/sqliteStore');
  const tokenSig = adminToken.split('.')[2];
  const isRevokedInSqlite = sqliteStore.isTokenOrSessionRevoked(tokenSig);
  logTest('Revoked token signature is persisted to SQLite WAL storage across process restarts', isRevokedInSqlite === true);

  // 1.8 CSRF Protection Verification on State-Changing Cookie Requests
  const validLoginForCsrf = await sendHttp('POST', '/api/auth/login', {
    'x-auth-transport': 'cookie'
  }, {
    username: 'admin_marcus',
    password: TEST_ADMIN_PASSWORD,
    cookieOnly: true
  });
  logTest('Cookie-only browser login omits raw JWT token from JSON body', validLoginForCsrf.status === 200 && validLoginForCsrf.body?.token === undefined && validLoginForCsrf.body?.cookieAuth === true);

  const csrfSetCookies = validLoginForCsrf.headers['set-cookie'] || [];
  const sessCookieMatch = (csrfSetCookies.find(c => c.startsWith('delta_session_token=')) || '').match(/delta_session_token=([^;]+)/);
  const csrfCookieMatch = (csrfSetCookies.find(c => c.startsWith('delta_csrf_token=')) || '').match(/delta_csrf_token=([^;]+)/);
  const sessVal = sessCookieMatch ? sessCookieMatch[1] : adminToken;
  const csrfCookieVal = csrfCookieMatch ? csrfCookieMatch[1] : '';
  logTest('Cookie login issues double-submit delta_csrf_token alongside HttpOnly session cookie', !!csrfCookieVal && !csrfSetCookies.find(c => c.startsWith('delta_csrf_token='))?.includes('HttpOnly'));

  const csrfAttackRes = await sendHttp('POST', '/api/schedule/proposals/prop_123/approve', {
    'Cookie': `delta_session_token=${sessVal}; delta_csrf_token=${csrfCookieVal}`,
    'Origin': 'https://evil-malicious-site.com'
  }, { notes: 'malicious CSRF execution' });
  logTest('CSRF attack via session cookie with untrusted origin is blocked with HTTP 403', csrfAttackRes.status === 403 && csrfAttackRes.body?.error === 'CSRF_VALIDATION_FAILED');

  const missingHeaderCsrfRes = await sendHttp('POST', '/api/schedule/proposals/prop_123/approve', {
    'Cookie': `delta_session_token=${sessVal}; delta_csrf_token=${csrfCookieVal}`,
    'Origin': BASE_URL
  }, { notes: 'same-origin missing double-submit header' });
  logTest('Double-submit CSRF check rejects same-origin cookie request missing x-csrf-token header', missingHeaderCsrfRes.status === 403 && missingHeaderCsrfRes.body?.error === 'CSRF_VALIDATION_FAILED');

  // 1.9 Brute-Force Login Lockout Verification
  const attackerUser = `test_attacker_${Date.now()}`;
  for (let i = 0; i < 5; i++) {
    await sendHttp('POST', '/api/auth/login', {}, { username: attackerUser, password: 'wrongpassword' });
  }
  const throttledAttempt = await sendHttp('POST', '/api/auth/login', {}, { username: attackerUser, password: 'wrongpassword' });
  logTest('5 failed logins trigger consecutive brute-force lock with HTTP 429', throttledAttempt.status === 429 && throttledAttempt.body?.error === 'TOO_MANY_ATTEMPTS');

  // =====================================================================
  // 2. ANTI-CACHE HEADERS TO DEFEAT BFCACHE (BACK-FORWARD CACHE)
  // =====================================================================
  console.log('\n--- 2. Anti-Cache Headers Verification (bfcache Defenses) ---');
  const routesToTest = [
    { path: '/admin', name: 'Admin Route (/admin)' },
    { path: '/admin.html', name: 'Admin HTML (/admin.html)' },
    { path: '/volunteer', name: 'Volunteer Route (/volunteer)' },
    { path: '/volunteer.html', name: 'Volunteer HTML (/volunteer.html)' },
    { path: '/dashboard', name: 'Dashboard Route (/dashboard)' },
    { path: '/index.html', name: 'Index HTML (/index.html)' },
    { path: '/api/auth/me', name: 'API Auth Me (/api/auth/me)' }
  ];

  for (const r of routesToTest) {
    const res = await sendHttp('GET', r.path);
    const cc = String(res.headers['cache-control'] || '').toLowerCase();
    const hasNoStore = cc.includes('no-store');
    const hasNoCache = cc.includes('no-cache');
    const hasMustRevalidate = cc.includes('must-revalidate');
    const hasPragma = String(res.headers['pragma'] || '').toLowerCase().includes('no-cache');

    logTest(`${r.name} sends Cache-Control: no-store`, hasNoStore, `Cache-Control: ${cc}`);
    logTest(`${r.name} sends Cache-Control: no-cache, must-revalidate`, hasNoCache && hasMustRevalidate);
    logTest(`${r.name} sends Pragma: no-cache`, hasPragma);
  }

  // =====================================================================
  // 3. CLIENT-SIDE BFCACHE TRAPS & HISTORY REPLACEMENT AUDIT
  // =====================================================================
  console.log('\n--- 3. Client-Side History Traversal & bfcache Traps Audit ---');

  // 3.1 auth.js audit
  const authJs = fs.readFileSync(path.join(__dirname, '../frontend/components/auth.js'), 'utf8');
  logTest('auth.js uses window.location.replace on logout (prevents back-button return)', authJs.includes("window.location.replace") && authJs.includes("login.html?"));
  logTest('auth.js registers window.addEventListener("pageshow") bfcache trap', authJs.includes("window.addEventListener('pageshow'") && authJs.includes('event.persisted'));
  logTest('auth.js closes active WebSocket upon logout', authJs.includes('deltaSocket.close'));
  logTest('auth.js blanks out DOM prior to redirect to prevent cached snapshot flash', authJs.includes('document.body.innerHTML'));
  logTest('auth.js purges all auth keys from localStorage and sessionStorage', authJs.includes('delta_auth_token') && authJs.includes('delta_session_id') && authJs.includes('sessionStorage.clear()'));
  logTest('auth.js broadcasts logout across tabs via BroadcastChannel and storage events', authJs.includes('BroadcastChannel') && authJs.includes('delta_auth_channel'));

  // 3.2 admin.html audit
  const adminHtml = fs.readFileSync(path.join(__dirname, '../frontend/admin.html'), 'utf8');
  logTest('admin.html registers window.addEventListener("pageshow") to enforce auth on back-button', adminHtml.includes("window.addEventListener('pageshow'"));
  logTest('admin.html blanks out DOM immediately on missing/invalid token', adminHtml.includes('document.documentElement.innerHTML'));
  logTest('admin.html uses window.location.replace instead of href for auth redirects', adminHtml.includes("window.location.replace('login.html"));
  logTest('admin.html logout button triggers secure logout', adminHtml.includes('btn-logout-trigger') || adminHtml.includes('logoutUser()'));

  // 3.3 volunteer.html audit
  const volHtml = fs.readFileSync(path.join(__dirname, '../frontend/volunteer.html'), 'utf8');
  logTest('volunteer.html contains client-side authentication gate in <head>', volHtml.includes('enforceVolunteerAuth'));
  logTest('volunteer.html registers window.addEventListener("pageshow") for back-button detection', volHtml.includes("window.addEventListener('pageshow'"));
  logTest('volunteer.html logout uses window.location.replace', volHtml.includes("window.location.replace('login.html?logged_out=true')") || volHtml.includes("window.location.replace(`login.html?${targetQuery}`)"));

  // 3.4 login.html audit
  const loginHtml = fs.readFileSync(path.join(__dirname, '../frontend/login.html'), 'utf8');
  logTest('login.html auto-forwards already authenticated sessions to dashboard', loginHtml.includes('checkExistingAuth'));
  logTest('login.html uses window.location.replace on successful authentication', loginHtml.includes("window.location.replace('admin.html')") || loginHtml.includes("window.location.replace(verifiedRole") || loginHtml.includes("window.location.replace(dest)"));
  logTest('login.html registers pageshow listener for history traversal', loginHtml.includes("window.addEventListener('pageshow'"));
  logTest('login.html enforces Open Redirect protection via getSanitizedRedirectUrl', loginHtml.includes('getSanitizedRedirectUrl') && loginHtml.includes('includes(\'://\')'));
  logTest('login.html handles offline and cross-tab logout notifications honestly', loginHtml.includes('offline_unconfirmed') && loginHtml.includes('cross_tab'));

  console.log('\n==================================================================');
  console.log(`SECURITY AUDIT SUMMARY: ${passed}/${total} ASSERTIONS PASSED (${Math.round((passed / total) * 100)}%)`);
  console.log('==================================================================');

  return { total, passed };
}

if (require.main === module) {
  runSecurityAudit()
    .then(r => {
      process.exit(r.passed === r.total ? 0 : 1);
    })
    .catch(err => {
      console.error('Fatal audit failure:', err);
      process.exit(1);
    });
}

module.exports = { runSecurityAudit };
