const http = require('http');
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const TEST_PORT = 3095;
const ADMIN_PASS = process.env.ADMIN_PASSWORD || 'test-admin-secret-2026!';

function request(options, body = null) {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port: TEST_PORT, ...options }, (res) => {
      let data = '';
      res.on('data', (chunk) => data += chunk);
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(data); } catch (e) {}
        resolve({ statusCode: res.statusCode, headers: res.headers, body: data, json });
      });
    });
    req.on('error', reject);
    if (body) req.write(typeof body === 'string' ? body : JSON.stringify(body));
    req.end();
  });
}

async function runVerification() {
  const serverProc = spawn('node', ['backend/server.js'], {
    env: {
      ...process.env,
      PORT: String(TEST_PORT),
      HOST: '127.0.0.1',
      DEMO_MODE: 'false',
      SHADOW_MODE: 'true',
      JWT_SECRET: process.env.JWT_SECRET || 'delta-signup-e2e-test-secret-2026',
      ADMIN_PASSWORD: ADMIN_PASS,
      OPERATOR_PASSWORD: process.env.OPERATOR_PASSWORD || 'test-operator-secret-2026!'
    },
    stdio: 'pipe'
  });

  let ready = false;
  for (let i = 0; i < 30; i++) {
    try {
      const r = await request({ path: '/api/health', method: 'GET' });
      if (r.statusCode === 200) { ready = true; break; }
    } catch (_) {}
    await new Promise(r => setTimeout(r, 200));
  }
  if (!ready) {
    try { serverProc.kill(); } catch (_) {}
    throw new Error('Isolated login/signup test server failed to start');
  }

  let newUserId = null;
  try {
  console.log('============================================================');
  console.log('   DELTA ENGINE: REAL SIGN-UP & LOGIN VERIFICATION SUITE    ');
  console.log('============================================================\n');

  // 1. Verify frontend/login.html does NOT contain any mock/trial credential buttons
  const loginHtml = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'login.html'), 'utf8');
  assert(!loginHtml.includes('1-Click Quick Operator Credentials'), 'No 1-Click quick operator credentials box');
  assert(!loginHtml.includes('fill-admin-btn'), 'No fill-admin-btn mock button');
  assert(!loginHtml.includes('fill-coord-btn'), 'No fill-coord-btn mock button');
  assert(!loginHtml.includes('fill-safety-btn'), 'No fill-safety-btn mock button');
  assert(!loginHtml.includes('demo_pass'), 'No demo_pass in login.html');
  assert(!loginHtml.includes('Marcus Aurelius'), 'No Marcus Aurelius placeholder in login.html');
  console.log('✓ UI verified: Zero mock credentials or trial ID boxes in login.html');

  // 2. Verify UI has Sign In, Create Account, and Forgot Password controls
  assert(loginHtml.includes('id="tab-login-coordinator"'), 'Sign In tab is present');
  assert(loginHtml.includes('id="tab-login-admin"'), 'Create Account tab is present');
  assert(loginHtml.includes('id="btn-google-login"'), 'Google OAuth button is present');
  assert(loginHtml.includes('id="btn-submit-login"'), 'Submit button is present');
  assert(loginHtml.includes('id="btn-toggle-password"'), 'Password toggle button is present');
  assert(loginHtml.includes('id="btn-forgot-password"'), 'Forgot password recovery link is present');
  console.log('✓ UI verified: All functional buttons, OAuth, recovery, and tabs are present');

  // 3. Test Login with seeded Lead Architect admin account (aryan.pandey777hyd@gmail.com)
  const aryanLogin = await request({
    path: '/api/auth/login',
    method: 'POST',
    headers: { 'Content-Type': 'application/json' }
  }, {
    username: 'aryan.pandey777hyd@gmail.com',
    password: ADMIN_PASS
  });

  assert.strictEqual(aryanLogin.statusCode, 200, 'Aryan Pandey login returned HTTP 200');
  assert(aryanLogin.json?.success === true, 'Login success is true');
  assert.strictEqual(aryanLogin.json?.user?.role, 'ADMIN', 'Role is verified as ADMIN');
  assert(aryanLogin.json?.token, 'JWT token was issued');
  console.log('✓ Admin aryan.pandey777hyd@gmail.com authenticated as ADMIN');

  // 4. Test Login with admin@delta-engine.in
  const adminLogin = await request({
    path: '/api/auth/login',
    method: 'POST',
    headers: { 'Content-Type': 'application/json' }
  }, {
    username: 'admin@delta-engine.in',
    password: ADMIN_PASS
  });

  assert.strictEqual(adminLogin.statusCode, 200, 'admin@delta-engine.in login returned HTTP 200');
  assert(adminLogin.json?.success === true, 'Login success is true');
  assert.strictEqual(adminLogin.json?.user?.role, 'ADMIN', 'Role is verified as ADMIN');
  console.log('✓ Admin admin@delta-engine.in authenticated as ADMIN');

  // 5. Test Register a brand-new unique operator account (must fail-closed to UNASSIGNED until Admin approves)
  const uniqueId = Date.now();
  const newEmail = `operator_${uniqueId}@delta-engine.io`;
  const newPassword = 'SecureDeltaPassword2026!';
  const newName = `Operator ${uniqueId}`;

  const regRes = await request({
    path: '/api/auth/register',
    method: 'POST',
    headers: { 'Content-Type': 'application/json' }
  }, {
    email: newEmail,
    password: newPassword,
    name: newName,
    role: 'ADMIN' // Attempt self-escalation; must be ignored by authoritative server
  });

  assert.strictEqual(regRes.statusCode, 200, 'New user registration returned HTTP 200');
  assert(regRes.json?.success === true, 'New user registration success is true');
  assert.strictEqual(regRes.json?.user?.email, newEmail, 'Registered user email matches');
  assert.strictEqual(regRes.json?.user?.role, 'UNASSIGNED', 'Self-registration safely defaults to UNASSIGNED');
  newUserId = regRes.json?.user?.id || null;
  console.log(`✓ Real user registration succeeded for ${newEmail} with fail-closed UNASSIGNED role`);

  // Promote newly registered account via authoritative Admin endpoint
  const assignRes = await request({
    path: '/api/admin/roles/assign',
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${adminLogin.json.token}`
    }
  }, {
    identityKey: regRes.json.user.id,
    role: 'COORDINATOR',
    title: 'Registered Event Coordinator'
  });
  assert.strictEqual(assignRes.statusCode, 200, 'Admin authoritative role assignment succeeded');

  // 6. Test Login immediately with newly registered & approved account
  const newLogin = await request({
    path: '/api/auth/login',
    method: 'POST',
    headers: { 'Content-Type': 'application/json' }
  }, {
    username: newEmail,
    password: newPassword
  });

  assert.strictEqual(newLogin.statusCode, 200, 'Newly registered user login returned HTTP 200');
  assert(newLogin.json?.success === true, 'Newly registered user login success is true');
  assert.strictEqual(newLogin.json?.user?.role, 'COORDINATOR', 'Role reflects Admin authorization');
  assert(newLogin.json?.token, 'JWT token issued for newly registered user');
  console.log(`✓ Real user login succeeded for newly authorized ${newEmail}`);

  // 7. Test invalid password rejection
  const badLogin = await request({
    path: '/api/auth/login',
    method: 'POST',
    headers: { 'Content-Type': 'application/json' }
  }, {
    username: newEmail,
    password: 'IncorrectPassword!'
  });

  assert.strictEqual(badLogin.statusCode, 401, 'Invalid password rejected with HTTP 401');
  assert(badLogin.json?.success === false, 'Invalid password success is false');
  console.log('✓ Invalid password properly rejected with HTTP 401');

  // 8. Test typo tolerance (@gmai -> @gmail.com)
  const typoLogin = await request({
    path: '/api/auth/login',
    method: 'POST',
    headers: { 'Content-Type': 'application/json' }
  }, {
    username: 'aryan.pandey777hyd@gmai',
    password: ADMIN_PASS
  });

  assert.strictEqual(typoLogin.statusCode, 200, 'Typo @gmai successfully auto-corrected to @gmail.com');
  assert(typoLogin.json?.success === true, 'Login succeeded despite typo');
  console.log('✓ Common email domain typo (@gmai) auto-corrected and logged in successfully');

  console.log('\n============================================================');
  console.log('   ALL 8 END-TO-END VERIFICATION CHECKS PASSED (100%)       ');
  console.log('============================================================\n');
  } finally {
    try { serverProc.kill(); } catch (_) {}
    try {
      const { supabase } = require('../backend/components/supabaseDb');
      if (supabase && typeof newUserId === 'string') {
        await supabase.auth.admin.deleteUser(newUserId);
      }
    } catch (_) {}
  }
}

runVerification().catch(err => {
  console.error('Test Suite Failed:', err);
  process.exit(1);
});
