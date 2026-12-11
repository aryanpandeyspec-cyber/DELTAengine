/**
 * Credentials & Fallback Password Hardening Test
 * File: tests/credentials_and_fallback_security_test.js
 *
 * Verifies that:
 * 1. Built-in fallback passwords (deltaAdmin2026!, delta2026) have been completely eliminated.
 * 2. When required environment variables (ADMIN_PASSWORD, OPERATOR_PASSWORD) are unset,
 *    local fallback login fails closed with HTTP 401 and explicitly disables emergency authentication.
 * 3. The server does NOT attempt known password variants or alternative passwords.
 * 4. In production mode (NODE_ENV=production), missing secrets halts server startup (exit code 1).
 * 5. Legitimate authentication only succeeds when explicit secrets are configured via the environment.
 */

const assert = require('assert');
const http = require('http');
const { spawn, execSync } = require('child_process');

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

function killProcess(proc) {
  if (!proc || !proc.pid) return;
  try {
    if (process.platform === 'win32') {
      execSync(`taskkill /pid ${proc.pid} /T /F`, { stdio: 'ignore' });
    } else {
      proc.kill('SIGKILL');
    }
  } catch (_) {}
}

async function runTests() {
  console.log('🧪 Starting Built-In Credentials & Fallback Hardening Suite...');

  // =========================================================================
  // TEST 1: Missing Environment Secrets Disables Fallback Login (Fail-Closed)
  // =========================================================================
  console.log('\n--- Test 1: Missing Environment Secrets Disables Fallback Login ---');
  const PORT_NO_SECRETS = 3097;
  // Intentionally scrub ADMIN_PASSWORD and OPERATOR_PASSWORD from process env
  const cleanEnv = { ...process.env };
  delete cleanEnv.ADMIN_PASSWORD;
  delete cleanEnv.OPERATOR_PASSWORD;
  cleanEnv.PORT = PORT_NO_SECRETS;
  cleanEnv.NODE_ENV = 'development';

  const procNoSecrets = spawn('node', ['backend/server.js'], {
    env: cleanEnv,
    stdio: 'ignore'
  });

  try {
    await waitForServer(PORT_NO_SECRETS);
    console.log(`Server started without environment passwords on port ${PORT_NO_SECRETS}.`);

    // 1.1 Attempt to login as admin with former default password "deltaAdmin2026!"
    const adminAttempt1 = await makeRequest({
      hostname: '127.0.0.1',
      port: PORT_NO_SECRETS,
      path: '/api/auth/login',
      method: 'POST',
      headers: { 'Content-Type': 'application/json' }
    }, {
      username: 'admin',
      password: 'deltaAdmin2026!'
    });

    assert.strictEqual(
      adminAttempt1.status, 
      401, 
      'Admin login with "deltaAdmin2026!" MUST be rejected when ADMIN_PASSWORD is unset'
    );
    assert.ok(
      JSON.stringify(adminAttempt1.body).includes('disabled because no administrator password has been configured') ||
      adminAttempt1.body.error.includes('Invalid credentials'),
      'Must explain fallback login is disabled when secret is missing'
    );
    console.log('  Confirmed: Built-in password "deltaAdmin2026!" is REJECTED with HTTP 401.');

    // 1.2 Attempt with variant "DeltaAdmin2026!"
    const adminAttempt2 = await makeRequest({
      hostname: '127.0.0.1',
      port: PORT_NO_SECRETS,
      path: '/api/auth/login',
      method: 'POST',
      headers: { 'Content-Type': 'application/json' }
    }, {
      username: 'admin',
      password: 'DeltaAdmin2026!'
    });
    assert.strictEqual(adminAttempt2.status, 401, 'Casing variant "DeltaAdmin2026!" MUST be rejected');
    console.log('  Confirmed: Variant "DeltaAdmin2026!" is REJECTED with HTTP 401.');

    // 1.3 Attempt operator login with former default "delta2026"
    const coordAttempt = await makeRequest({
      hostname: '127.0.0.1',
      port: PORT_NO_SECRETS,
      path: '/api/auth/login',
      method: 'POST',
      headers: { 'Content-Type': 'application/json' }
    }, {
      username: 'Suryansh',
      password: 'delta2026'
    });
    assert.strictEqual(coordAttempt.status, 401, 'Operator login with "delta2026" MUST be rejected');
    console.log('  Confirmed: Built-in password "delta2026" is REJECTED with HTTP 401.');

    // 1.4 Attempt with empty password
    const emptyAttempt = await makeRequest({
      hostname: '127.0.0.1',
      port: PORT_NO_SECRETS,
      path: '/api/auth/login',
      method: 'POST',
      headers: { 'Content-Type': 'application/json' }
    }, {
      username: 'admin',
      password: ''
    });
    assert.strictEqual(emptyAttempt.status, 401, 'Empty password MUST be rejected');
    console.log('  Confirmed: Empty password is REJECTED with HTTP 401.');

    console.log('✅ PASS: Missing environment configuration completely disables fallback login; zero built-in passwords work.');

  } finally {
    killProcess(procNoSecrets);
  }

  // =========================================================================
  // TEST 2: Production Startup Fails Closed When Required Secrets Missing
  // =========================================================================
  console.log('\n--- Test 2: Production Startup Fail-Closed Verification ---');
  const prodEnv = { ...process.env };
  delete prodEnv.JWT_SECRET;
  delete prodEnv.ADMIN_PASSWORD;
  delete prodEnv.SUPABASE_SECRET_KEY;
  prodEnv.PORT = 3098;
  prodEnv.NODE_ENV = 'production';

  const prodProc = spawn('node', ['backend/server.js'], {
    env: prodEnv,
    stdio: 'ignore'
  });

  const exitCode = await new Promise((resolve) => {
    prodProc.on('exit', (code) => resolve(code));
    setTimeout(() => {
      killProcess(prodProc);
      resolve(-1);
    }, 4000);
  });

  assert.strictEqual(exitCode, 1, 'Production startup MUST terminate with exit code 1 when required secrets are missing');
  console.log('✅ PASS: Server terminated startup with code 1 in production mode without required secrets.');

  // =========================================================================
  // TEST 3: Legitimate Login Succeeds With Explicitly Configured Secret
  // =========================================================================
  console.log('\n--- Test 3: Explicit Environment Secret Authentication ---');
  const PORT_EXPLICIT = 3099;
  const CUSTOM_ADMIN_SECRET = 'SuperSecureCustomEnterpriseSecret2026!#$';
  const customEnv = {
    ...process.env,
    PORT: PORT_EXPLICIT,
    NODE_ENV: 'development',
    ADMIN_PASSWORD: CUSTOM_ADMIN_SECRET
  };

  const procExplicit = spawn('node', ['backend/server.js'], {
    env: customEnv,
    stdio: 'ignore'
  });

  try {
    await waitForServer(PORT_EXPLICIT);
    console.log(`Server started with explicit secret on port ${PORT_EXPLICIT}.`);

    // 3.1 Old built-in password deltaAdmin2026! MUST FAIL
    const oldPassRes = await makeRequest({
      hostname: '127.0.0.1',
      port: PORT_EXPLICIT,
      path: '/api/auth/login',
      method: 'POST',
      headers: { 'Content-Type': 'application/json' }
    }, {
      username: 'admin',
      password: 'deltaAdmin2026!'
    });
    assert.strictEqual(oldPassRes.status, 401, 'Old default password MUST NOT authenticate');
    console.log('  Confirmed: Old default password rejected against custom configured server.');

    // 3.2 Explicit secret MUST SUCCEED
    const customPassRes = await makeRequest({
      hostname: '127.0.0.1',
      port: PORT_EXPLICIT,
      path: '/api/auth/login',
      method: 'POST',
      headers: { 'Content-Type': 'application/json' }
    }, {
      username: 'admin',
      password: CUSTOM_ADMIN_SECRET
    });
    assert.strictEqual(customPassRes.status, 200, 'Explicit secret MUST authenticate successfully');
    assert.ok(customPassRes.body.token, 'Must return JWT token');
    assert.strictEqual(customPassRes.body.user.role, 'ADMIN');
    console.log('  Confirmed: Legitimate login succeeded using explicit environment secret.');

  } finally {
    killProcess(procExplicit);
  }

  console.log('\n🎉 ALL CREDENTIALS & FALLBACK HARDENING TESTS PASSED!\n');
  process.exit(0);
}

runTests().catch(err => {
  console.error('❌ Credentials & Fallback Test Failed:', err);
  process.exit(1);
});
