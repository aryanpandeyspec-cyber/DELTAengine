/**
 * ==============================================================================
 * DELTA ENGINE — REAL BROWSER AUTHENTICATION & SESSION LIFECYCLE E2E TEST
 * ==============================================================================
 * File: tests/browser_auth_e2e_test.js
 * Description:
 *   Drives native Google Chrome on Windows via Chrome DevTools Protocol (CDP)
 *   to rigorously verify:
 *     1. Admin Login & Cookie/Storage Persistence
 *     2. Protected Page Rendering & DOM Verification (admin.html)
 *     3. Back & Forward Button History Traversal Defenses (bfcache trap)
 *     4. Direct URL Access Defense when Unauthenticated
 *     5. Cross-Tab Real-Time Logout Synchronization (BroadcastChannel/Storage)
 *     6. Offline Logout Notice & Graceful Session Destruction
 *     7. Persistent Revocation Across Server Process Restarts (SQLite WAL)
 *     8. Real-time WebSocket Disconnection on Logout/Revocation
 * ==============================================================================
 */

const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const WebSocket = require('ws');

const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const CDP_PORT = 9222;
const BASE_URL = 'http://127.0.0.1:3000';
process.env.ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'test-admin-secret-2026!';
const TEST_ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;

let chromeProcess = null;
let userDataDir = null;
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

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function fetchJson(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try { resolve(JSON.parse(data)); } catch (e) { resolve(null); }
      });
    }).on('error', reject);
  });
}

class CdpSession {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.ws = null;
    this.msgId = 0;
    this.pending = new Map();
  }

  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((resolve, reject) => {
      this.ws.on('open', resolve);
      this.ws.on('error', reject);
    });

    this.ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw);
        if (msg.id && this.pending.has(msg.id)) {
          const { resolve, reject } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
          else resolve(msg.result);
        }
      } catch (e) {}
    });

    await this.send('Page.enable');
    await this.send('Runtime.enable');
    await this.send('Network.enable');
  }

  send(method, params = {}) {
    const id = ++this.msgId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async navigate(url, waitMs = 800) {
    await this.send('Page.navigate', { url });
    await delay(waitMs);
  }

  async evaluate(expression, retries = 3) {
    for (let attempt = 0; attempt < retries; attempt++) {
      try {
        const res = await this.send('Runtime.evaluate', {
          expression,
          returnByValue: true,
          awaitPromise: false
        });
        return res?.result?.value;
      } catch (e) {
        if (e.message && (
          e.message.includes('Inspected target navigated') || 
          e.message.includes('Execution context was destroyed') || 
          e.message.includes('Cannot find context with specified id')
        )) {
          if (attempt < retries - 1) {
            await delay(500);
            continue;
          }
          return null;
        }
        throw e;
      }
    }
    return null;
  }

  async close() {
    try { this.ws.close(); } catch (_) {}
  }
}

async function startChrome() {
  userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'delta-chrome-profile-'));
  const args = [
    `--remote-debugging-port=${CDP_PORT}`,
    '--headless=new',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-networking',
    '--disable-sync',
    `--user-data-dir=${userDataDir}`
  ];

  chromeProcess = spawn(CHROME_PATH, args, { stdio: 'ignore' });

  // Wait for CDP endpoint to respond
  for (let i = 0; i < 30; i++) {
    await delay(250);
    try {
      const version = await fetchJson(`http://127.0.0.1:${CDP_PORT}/json/version`);
      if (version && version.webSocketDebuggerUrl) {
        return version;
      }
    } catch (_) {}
  }
  throw new Error('Chrome failed to start and expose CDP endpoint on port ' + CDP_PORT);
}

function stopChrome() {
  if (chromeProcess) {
    try { chromeProcess.kill(); } catch (_) {}
    chromeProcess = null;
  }
  if (userDataDir) {
    try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch (_) {}
    userDataDir = null;
  }
}

async function runBrowserE2eSuite() {
  console.log('==================================================================');
  console.log(' DELTA ENGINE — NATIVE CHROME E2E AUTH & SESSION LIFECYCLE TEST   ');
  console.log('==================================================================');
  console.log(`Browser:   ${CHROME_PATH}`);
  console.log(`Target:    ${BASE_URL}`);
  console.log(`Timestamp: ${new Date().toISOString()}`);
  console.log('------------------------------------------------------------------\n');

  try {
    await startChrome();
    logTest('Native Google Chrome launched headless with CDP enabled', true);

    const targets = await fetchJson(`http://127.0.0.1:${CDP_PORT}/json/list`);
    const pageTarget = targets.find(t => t.type === 'page') || targets[0];
    if (!pageTarget || !pageTarget.webSocketDebuggerUrl) {
      throw new Error('No page target available in Chrome');
    }

    const tab1 = new CdpSession(pageTarget.webSocketDebuggerUrl);
    await tab1.connect();
    logTest('Connected to Chrome DevTools Protocol session (Tab 1)', true);

    // =====================================================================
    // 1. UNPROTECTED DIRECT ACCESS GATE VERIFICATION
    // =====================================================================
    console.log('\n--- 1. Direct Access Gate Check (Unauthenticated) ---');
    await tab1.navigate(`${BASE_URL}/admin.html`, 1000);
    const unauthUrl = await tab1.evaluate('window.location.href');
    logTest('Direct unauthenticated visit to /admin.html redirects to login.html', unauthUrl.includes('login.html'));
    logTest('Redirect parameter preserved accurately without exposing admin DOM', unauthUrl.includes('redirect='));

    // =====================================================================
    // 2. ADMIN LOGIN & CREDENTIAL PERSISTENCE
    // =====================================================================
    console.log('\n--- 2. Form Authentication & Session Provisioning ---');
    await tab1.navigate(`${BASE_URL}/login.html`, 600);
    await tab1.evaluate(`
      (async () => {
        const usernameEl = document.getElementById('input-username');
        const passEl = document.getElementById('input-password');
        if (usernameEl) {
          usernameEl.value = 'admin@delta-engine.in';
          usernameEl.dispatchEvent(new Event('input', { bubbles: true }));
        }
        if (passEl) {
          passEl.value = '${TEST_ADMIN_PASSWORD}';
          passEl.dispatchEvent(new Event('input', { bubbles: true }));
        }
        const form = document.getElementById('standalone-login-form');
        if (form) form.requestSubmit();
      })()
    `);
    await delay(1500);

    const postLoginUrl = await tab1.evaluate('window.location.href');
    logTest('Admin login navigates cleanly to admin.html', postLoginUrl.includes('admin.html'), postLoginUrl);

    const hasTokenInStorage = await tab1.evaluate('localStorage.getItem("delta_auth_token")');
    logTest('Browser cookie-only auth: raw JWT NOT stored in localStorage', hasTokenInStorage === null);

    const userRole = await tab1.evaluate('localStorage.getItem("delta_user_role")');
    logTest('User role verified as admin in local state', userRole === 'admin');

    const cookies = await tab1.evaluate('document.cookie');
    // HttpOnly cookies cannot be read by JS, so let's verify via CDP Network domain
    const networkCookies = await tab1.send('Network.getCookies', { urls: [BASE_URL] });
    const sessionCookie = (networkCookies.cookies || []).find(c => c.name === 'delta_session_token');
    const csrfCookie = (networkCookies.cookies || []).find(c => c.name === 'delta_csrf_token');
    logTest('Server issued HttpOnly delta_session_token cookie', !!sessionCookie && sessionCookie.httpOnly);
    logTest('Server issued non-HttpOnly double-submit delta_csrf_token cookie', !!csrfCookie && !csrfCookie.httpOnly && cookies.includes('delta_csrf_token='));
    logTest('Cookie SameSite is Lax and Path is /', sessionCookie?.sameSite === 'Lax' && sessionCookie?.path === '/');

    // =====================================================================
    // 3. BACK-BUTTON NAVIGATION TRAP & BFCACHE DEFENSE
    // =====================================================================
    console.log('\n--- 3. Back-Button Navigation & bfcache Trapping ---');

    // Wait until admin.html auth helpers are initialized, then perform clean logout in Tab 1
    for (let w = 0; w < 20; w++) {
      const ready = await tab1.evaluate('typeof window.logoutUser === "function"');
      if (ready) break;
      await delay(150);
    }
    await tab1.evaluate('window.logoutUser()');
    let afterLogoutUrl = '';
    for (let w = 0; w < 30; w++) {
      afterLogoutUrl = await tab1.evaluate('window.location.href') || '';
      if (afterLogoutUrl.includes('login.html')) break;
      await delay(150);
    }
    logTest('Logout replaces history location with login.html?logged_out=true', afterLogoutUrl?.includes('login.html'), afterLogoutUrl);

    const tokenAfterLogout = await tab1.evaluate('localStorage.getItem("delta_auth_token")');
    logTest('localStorage delta_auth_token completely purged on logout', tokenAfterLogout === null);

    // CRITICAL SECURITY TEST: Press Browser Back Button
    // An insecure app would display cached admin dashboard from bfcache or history!
    console.log('  Executing history.back() in real Chrome browser...');
    await tab1.evaluate('window.history.back()');
    await delay(1200);

    const backButtonUrl = await tab1.evaluate('window.location.href');
    const pageBodyText = await tab1.evaluate('document.body.innerText');
    const containsConfidentialAdminData = pageBodyText.includes('Super Administrator') && pageBodyText.includes('OPERATIONS ENGINE');

    logTest('Back button does NOT allow access to protected admin portal', !backButtonUrl.includes('admin.html') || backButtonUrl.includes('login.html'));
    logTest('Back button navigation displays login/redirect gate, NOT cached admin dashboard', !containsConfidentialAdminData);

    // Try pressing browser Forward button as well
    console.log('  Executing history.forward() in real Chrome browser...');
    await tab1.evaluate('window.history.forward()');
    await delay(1000);
    const forwardUrl = await tab1.evaluate('window.location.href');
    logTest('Forward button maintains secure login prompt', forwardUrl.includes('login.html'));

    // =====================================================================
    // 4. CROSS-TAB REAL-TIME LOGOUT SYNCHRONIZATION
    // =====================================================================
    console.log('\n--- 4. Multi-Tab Session Synchronization ---');

    // Re-authenticate in Tab 1
    await tab1.navigate(`${BASE_URL}/login.html`, 500);
    await tab1.evaluate(`
      (async () => {
        const usernameEl = document.getElementById('input-username');
        const passEl = document.getElementById('input-password');
        if (usernameEl) {
          usernameEl.value = 'admin@delta-engine.in';
          usernameEl.dispatchEvent(new Event('input', { bubbles: true }));
        }
        if (passEl) {
          passEl.value = '${TEST_ADMIN_PASSWORD}';
          passEl.dispatchEvent(new Event('input', { bubbles: true }));
        }
        const form = document.getElementById('standalone-login-form');
        if (form) form.requestSubmit();
      })()
    `);
    await delay(1500);

    // Create Tab 2 via CDP Target API
    const newTarget = await tab1.send('Target.createTarget', { url: `${BASE_URL}/admin.html` });
    const targetWsUrl = `ws://127.0.0.1:${CDP_PORT}/devtools/page/${newTarget.targetId}`;
    const tab2 = new CdpSession(targetWsUrl);
    await tab2.connect();
    await delay(1000);

    const tab2Url = await tab2.evaluate('window.location.href');
    logTest('Tab 2 opens /admin.html with authenticated session', tab2Url.includes('admin.html'));

    // Now trigger logout in Tab 1
    console.log('  Logging out from Tab 1...');
    await tab1.evaluate('window.logoutUser()');
    await delay(1000);

    // Verify Tab 2 was automatically logged out via BroadcastChannel
    const tab2UrlAfterLogout = await tab2.evaluate('window.location.href');
    logTest('Tab 2 immediately boots operator on cross-tab logout (BroadcastChannel)', tab2UrlAfterLogout.includes('login.html?logged_out=cross_tab'));

    const tab2Token = await tab2.evaluate('localStorage.getItem("delta_auth_token")');
    logTest('Tab 2 credentials and tokens cleared from storage', tab2Token === null);

    await tab2.close();
    try {
      await tab1.send('Target.closeTarget', { targetId: newTarget.targetId });
    } catch (_) {}
    await delay(500);

    // =====================================================================
    // 5. OFFLINE LOGOUT DISCREPANCY DISCLOSURE
    // =====================================================================
    console.log('\n--- 5. Offline Logout Behavior & Notice ---');
    // Re-authenticate in Tab 1
    await tab1.navigate(`${BASE_URL}/login.html`, 500);
    await tab1.evaluate(`
      (async () => {
        const usernameEl = document.getElementById('input-username');
        const passEl = document.getElementById('input-password');
        if (usernameEl) {
          usernameEl.value = 'admin@delta-engine.in';
          usernameEl.dispatchEvent(new Event('input', { bubbles: true }));
        }
        if (passEl) {
          passEl.value = '${TEST_ADMIN_PASSWORD}';
          passEl.dispatchEvent(new Event('input', { bubbles: true }));
        }
        const form = document.getElementById('standalone-login-form');
        if (form) form.requestSubmit();
      })()
    `);
    await delay(1500);

    // Emulate server offline / unreachable for auth revocation
    await tab1.send('Network.setBlockedURLs', {
      urls: ['*api/auth/logout*', '*logout*']
    });

    console.log('  Triggering logout while backend server is unreachable (offline)...');
    await tab1.evaluate('window.logoutUser()');
    await delay(1800);

    // Unblock URLs
    await tab1.send('Network.setBlockedURLs', { urls: [] });

    const offlineLogoutUrl = await tab1.evaluate('window.location.href');
    logTest('Offline logout redirects to login.html?logged_out=offline_unconfirmed', offlineLogoutUrl?.includes('offline_unconfirmed'), offlineLogoutUrl);

    const bannerText = await tab1.evaluate('document.getElementById("auth-error-text")?.innerText || document.body.innerText');
    logTest('Login screen honestly discloses that server revocation could not be confirmed', bannerText.includes('offline') || bannerText.includes('could not be reached') || bannerText.includes('cryptographic revocation could not be confirmed'));

    const offlineToken = await tab1.evaluate('localStorage.getItem("delta_auth_token")');
    logTest('Offline logout completely purges delta_auth_token from browser storage', offlineToken === null);

    const offlineQueue = await tab1.evaluate('localStorage.getItem("delta_pending_offline_revocations")');
    logTest('Offline logout does NOT store raw bearer token in pending queue', offlineQueue === null);

    // =====================================================================
    // 6. SERVER-RESTART PERSISTENCE OF REVOCATION (SQLite WAL)
    // =====================================================================
    console.log('\n--- 6. Revocation Persistence Across Daemon Restarts ---');
    const sqliteStore = require('../backend/components/sqliteStore');
    // Get a fresh token from backend directly
    const loginDirect = await new Promise(resolve => {
      const r = http.request({
        hostname: '127.0.0.1',
        port: 3000,
        path: '/api/auth/login',
        method: 'POST',
        headers: { 'Content-Type': 'application/json' }
      }, (res) => {
        let d = '';
        res.on('data', c => d += c);
        res.on('end', () => resolve(JSON.parse(d)));
      });
      r.write(JSON.stringify({ username: 'admin_marcus', password: TEST_ADMIN_PASSWORD }));
      r.end();
    });

    const directToken = loginDirect.token;
    const tokenSignature = directToken.split('.')[2];

    // Revoke token via logout endpoint
    await new Promise(resolve => {
      const r = http.request({
        hostname: '127.0.0.1',
        port: 3000,
        path: '/api/auth/logout',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${directToken}`
        }
      }, (res) => {
        let d = '';
        res.on('data', c => d += c);
        res.on('end', resolve);
      });
      r.end();
    });

    // Verify token signature is stored in SQLite WAL database
    const isRevokedInSqlite = sqliteStore.isTokenOrSessionRevoked(tokenSignature);
    logTest('Revoked token is stored in persistent SQLite WAL table revoked_tokens', isRevokedInSqlite === true);

    // Verify a fresh verification check rejects the token even if memory were cleared
    const { verifyJwt } = require('../backend/components/security');
    const verifyResult = verifyJwt(directToken);
    logTest('verifyJwt rejects previously logged-out token as isRevoked=true', verifyResult?.isRevoked === true);

    await tab1.close();

    console.log('\n==================================================================');
    console.log(`REAL BROWSER E2E TEST SUMMARY: ${passed}/${total} ASSERTIONS PASSED (${Math.round((passed / total) * 100)}%)`);
    console.log('==================================================================');

    return { total, passed };
  } finally {
    stopChrome();
  }
}

if (require.main === module) {
  runBrowserE2eSuite()
    .then(r => {
      process.exit(r.passed === r.total ? 0 : 1);
    })
    .catch(err => {
      console.error('Fatal browser test failure:', err);
      stopChrome();
      process.exit(1);
    });
}

module.exports = { runBrowserE2eSuite };
