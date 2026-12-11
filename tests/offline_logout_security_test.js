/**
 * Offline Logout Security & Zero Token Retention Test
 * File: tests/offline_logout_security_test.js
 *
 * Verifies that:
 * 1. Offline logout NEVER stores or retains the raw bearer token in localStorage
 *    (removes delta_pending_offline_revocations vulnerability).
 * 2. Real browser execution (via Google Chrome CDP) exercises the actual logout flow:
 *    - Authenticates as admin in the browser.
 *    - Verifies token presence in browser storage.
 *    - Blocks network / logout API to force offline fallback.
 *    - Calls the actual browser logout function.
 *    - Verifies browser navigates to login.html?logged_out=offline_unconfirmed.
 *    - Inspects Chrome localStorage: delta_auth_token is NULL, delta_pending_offline_revocations is NULL,
 *      and zero session tokens are retained.
 *    - Verifies UI banner honestly discloses unconfirmed revocation without claiming credential queueing.
 */

const assert = require('assert');
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');
const WebSocket = require('ws');

const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const CDP_PORT = 9225;
const TEST_PORT = 3095;
const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;
process.env.ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'test-admin-secret-2026!';
const TEST_ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;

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

class CdpClient {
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
      } catch (_) {}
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

  async evaluate(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true
    });
    return res && res.result ? res.result.value : null;
  }

  async navigate(url, waitMs = 1000) {
    await this.send('Page.navigate', { url });
    await delay(waitMs);
  }

  async close() {
    if (this.ws) {
      try { this.ws.close(); } catch (_) {}
    }
  }
}

async function runTests() {
  console.log('🧪 Starting Offline Logout Security & Zero Token Retention Suite...');

  // --- PART 1: Static Code Audit (Ensuring No Credentials Retained in Source) ---
  console.log('\n--- Part 1: Static Code Security Audit ---');
  const authJsContent = fs.readFileSync(path.join(__dirname, '../frontend/components/auth.js'), 'utf8');
  const loginHtmlContent = fs.readFileSync(path.join(__dirname, '../frontend/login.html'), 'utf8');
  const volunteerHtmlContent = fs.readFileSync(path.join(__dirname, '../frontend/volunteer.html'), 'utf8');

  // Verify that delta_pending_offline_revocations is NOT written to localStorage
  assert.ok(
    !authJsContent.includes("localStorage.setItem('delta_pending_offline_revocations'"),
    'auth.js MUST NOT write access tokens to delta_pending_offline_revocations'
  );
  assert.ok(
    !volunteerHtmlContent.includes("localStorage.setItem('delta_pending_offline_revocations'"),
    'volunteer.html MUST NOT write access tokens to delta_pending_offline_revocations'
  );
  assert.ok(
    !loginHtmlContent.includes("syncPendingOfflineRevocations"),
    'login.html MUST NOT implement unverified syncPendingOfflineRevocations with stored tokens'
  );

  // Verify that pending queue key is in storage purge list
  assert.ok(
    authJsContent.includes("'delta_pending_offline_revocations'"),
    'auth.js purge list must include delta_pending_offline_revocations to clear legacy data'
  );

  // Verify honest disclosure in login.html without claiming auto-retry
  assert.ok(
    loginHtmlContent.includes("server-side cryptographic revocation could not be confirmed"),
    'login.html must honestly disclose unconfirmed server revocation'
  );
  assert.ok(
    !loginHtmlContent.includes("will be retried automatically once online"),
    'login.html must NOT falsely claim offline revocations are queued for auto-retry'
  );

  console.log('✅ PASS: Static code audit verifies zero token storage on offline logout.');

  // --- PART 2: Real Google Chrome CDP Execution ---
  console.log('\n--- Part 2: Real Chrome CDP Offline Logout Execution ---');
  let serverProc = null;
  let chromeProc = null;
  let userDataDir = null;

  try {
    // 1. Launch DELTA server on isolated test port
    console.log(`Starting DELTA server on port ${TEST_PORT}...`);
    serverProc = spawn('node', ['backend/server.js'], {
      env: { ...process.env, PORT: TEST_PORT, ADMIN_PASSWORD: TEST_ADMIN_PASSWORD },
      stdio: 'ignore'
    });
    await waitForServer(TEST_PORT);
    console.log(`DELTA server ready at ${BASE_URL}.`);

    // 2. Launch Google Chrome in headless mode with remote debugging
    userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'delta-cdp-offline-'));
    console.log(`Launching headless Google Chrome (CDP port ${CDP_PORT})...`);
    chromeProc = spawn(CHROME_PATH, [
      `--remote-debugging-port=${CDP_PORT}`,
      `--user-data-dir=${userDataDir}`,
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      '--no-sandbox',
      'about:blank'
    ], { stdio: 'ignore' });

    // Wait for Chrome CDP endpoint
    let chromeReady = false;
    for (let i = 0; i < 30; i++) {
      await delay(250);
      try {
        const version = await fetchJson(`http://127.0.0.1:${CDP_PORT}/json/version`);
        if (version && version.webSocketDebuggerUrl) {
          chromeReady = true;
          break;
        }
      } catch (_) {}
    }
    assert.ok(chromeReady, 'Chrome CDP must be accessible on port ' + CDP_PORT);

    const targets = await fetchJson(`http://127.0.0.1:${CDP_PORT}/json/list`);
    const pageTarget = targets.find(t => t.type === 'page') || targets[0];
    assert.ok(pageTarget, 'Page target found in Chrome CDP');

    const client = new CdpClient(pageTarget.webSocketDebuggerUrl);
    await client.connect();
    console.log('Connected to Chrome DevTools Protocol.');

    // 3. Navigate to login.html
    console.log('Navigating to login.html...');
    await client.navigate(`${BASE_URL}/login.html`, 1000);

    // 4. Fill in credentials and submit form
    console.log('Submitting login form in Chrome...');
    await client.evaluate(`
      (() => {
        document.getElementById('input-username').value = 'admin@delta-engine.in';
        document.getElementById('input-password').value = '${TEST_ADMIN_PASSWORD}';
        document.getElementById('standalone-login-form').requestSubmit();
      })()
    `);
    // 5. Verify successful authentication via HttpOnly session cookie (NOT localStorage)
    let currentUrl = await client.evaluate('window.location.href');
    for (let i = 0; i < 25 && !currentUrl.includes('admin.html'); i++) {
      await delay(200);
      currentUrl = await client.evaluate('window.location.href');
    }
    assert.ok(currentUrl.includes('admin.html'), `Expected admin.html redirect, got ${currentUrl}`);

    const storedToken = await client.evaluate('localStorage.getItem("delta_auth_token")');
    assert.strictEqual(storedToken, null, 'Cookie-only browser login must NOT expose raw JWT in localStorage');
    const cookieJar = await client.send('Network.getCookies', { urls: [BASE_URL] });
    const sessionCookie = (cookieJar.cookies || []).find(c => c.name === 'delta_session_token');
    assert.ok(sessionCookie && sessionCookie.httpOnly, 'Server must issue HttpOnly delta_session_token cookie');
    console.log('Verified: Authenticated as admin in Chrome via HttpOnly cookie with zero localStorage JWT exposure.');

    // 6. Force offline failure for server revocation by blocking all logout requests
    console.log('Emulating offline condition: blocking /api/auth/logout network traffic...');
    await client.send('Network.setBlockedURLs', {
      urls: ['*api/auth/logout*']
    });

    // 7. Execute actual browser logout flow
    console.log('Triggering real browser logout (window.DELTA_AUTH.logoutUser())...');
    await client.evaluate(`
      (() => {
        if (window.DELTA_AUTH && window.DELTA_AUTH.logoutUser) {
          window.DELTA_AUTH.logoutUser();
        } else if (window.logoutUser) {
          window.logoutUser();
        }
      })()
    `);
    // 8. Verify redirection to login.html?logged_out=offline_unconfirmed
    let loggedOutUrl = await client.evaluate('window.location.href');
    for (let i = 0; i < 25 && !loggedOutUrl.includes('logged_out=offline_unconfirmed'); i++) {
      await delay(200);
      loggedOutUrl = await client.evaluate('window.location.href');
    }
    assert.ok(
      loggedOutUrl.includes('logged_out=offline_unconfirmed'),
      `Expected offline_unconfirmed redirect, got: ${loggedOutUrl}`
    );
    console.log('Verified: Browser navigated to login.html?logged_out=offline_unconfirmed.');

    // 9. Inspect Chrome's actual localStorage: ZERO tokens retained
    const tokenAfterLogout = await client.evaluate('localStorage.getItem("delta_auth_token")');
    assert.strictEqual(tokenAfterLogout, null, 'delta_auth_token MUST be null after offline logout');

    const queueAfterLogout = await client.evaluate('localStorage.getItem("delta_pending_offline_revocations")');
    assert.strictEqual(queueAfterLogout, null, 'delta_pending_offline_revocations MUST be null (no raw bearer token kept)');

    const sessionIdAfterLogout = await client.evaluate('localStorage.getItem("delta_session_id")');
    assert.strictEqual(sessionIdAfterLogout, null, 'delta_session_id MUST be null');

    // Audit all keys in localStorage to ensure zero bearer tokens
    const allStorageKeys = await client.evaluate('Object.keys(localStorage)');
    for (const key of allStorageKeys) {
      const val = await client.evaluate(`localStorage.getItem("${key}")`);
      assert.ok(
        !val || !val.includes('eyJ'),
        `Key "${key}" must NOT contain any raw JWT token data! Found: ${val}`
      );
    }
    console.log('Verified: Chrome localStorage contains ZERO credentials or retained tokens.');

    // 10. Verify honest UI disclosure
    const bannerText = await client.evaluate('document.getElementById("auth-error-text")?.innerText || ""');
    assert.ok(
      bannerText.includes('server-side cryptographic revocation could not be confirmed') ||
      bannerText.includes('server could not be reached'),
      `Banner text must honestly disclose unconfirmed revocation. Got: "${bannerText}"`
    );
    assert.ok(
      !bannerText.includes('will be retried automatically'),
      'Banner text must NOT claim automatic retry with retained tokens'
    );
    console.log('Verified: Honest unconfirmed notice displayed in the DOM without auto-retry claims.');

    await client.close();

  } finally {
    if (chromeProc && chromeProc.pid) {
      try {
        if (process.platform === 'win32') {
          const { execSync } = require('child_process');
          execSync(`taskkill /pid ${chromeProc.pid} /T /F`, { stdio: 'ignore' });
        } else {
          chromeProc.kill('SIGKILL');
        }
      } catch (_) {}
    }
    if (serverProc && serverProc.pid) {
      try {
        if (process.platform === 'win32') {
          const { execSync } = require('child_process');
          execSync(`taskkill /pid ${serverProc.pid} /T /F`, { stdio: 'ignore' });
        } else {
          serverProc.kill('SIGKILL');
        }
      } catch (_) {}
    }
    if (userDataDir && fs.existsSync(userDataDir)) {
      try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch (_) {}
    }
  }

  console.log('\n🎉 ALL OFFLINE LOGOUT SECURITY TESTS PASSED!\n');
  process.exit(0);
}

runTests().catch(err => {
  console.error('❌ Offline Logout Security Test Failed:', err);
  process.exit(1);
});
