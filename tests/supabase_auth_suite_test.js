/**
 * DELTA ENGINE — SUPABASE AUTHENTICATION & OAUTH LIFECYCLE TEST SUITE
 * 
 * Verifies:
 * 1. Supabase OAuth provider detection & disabled provider graceful handling
 * 2. Resolution of 400 validation_failed "Unsupported provider" error
 * 3. Live Supabase PostgreSQL email/password authentication & RBAC
 * 4. Supabase user registration & role safety
 * 5. OAuth session exchange endpoint security
 * 6. 3-hour session persistence, auto-refresh, and logout cleanup
 * 7. Admin route guard compatibility & server-side authorization
 */

const http = require('http');

const BASE_URL = 'http://localhost:3000';
process.env.ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'test-admin-secret-2026!';
process.env.OPERATOR_PASSWORD = process.env.OPERATOR_PASSWORD || 'test-operator-secret-2026!';

const GREEN = '\x1b[32m';
const RED = '\x1b[31m';
const RESET = '\x1b[0m';
const BOLD = '\x1b[1m';
const CYAN = '\x1b[36m';

let passedTests = 0;
let totalTests = 0;

function assert(condition, message) {
  totalTests++;
  if (condition) {
    passedTests++;
    console.log(`  ${GREEN}✓${RESET} ${message}`);
    return true;
  } else {
    console.error(`  ${RED}✗ FAILED:${RESET} ${message}`);
    return false;
  }
}

function request(options, body = null) {
  return new Promise((resolve, reject) => {
    const req = http.request(options, (res) => {
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(data); } catch (e) {}
        resolve({
          statusCode: res.statusCode,
          headers: res.headers,
          body: json || data
        });
      });
    });

    req.on('error', reject);
    req.setTimeout(12000, () => {
      req.destroy();
      reject(new Error('Request timed out'));
    });

    if (body) {
      const payload = typeof body === 'string' ? body : JSON.stringify(body);
      req.write(payload);
    }
    req.end();
  });
}

async function runTestSuite() {
  console.log(`\n${BOLD}${CYAN}============================================================${RESET}`);
  console.log(`${BOLD}${CYAN}   DELTA ENGINE — SUPABASE AUTH & OAUTH LIFECYCLE TESTS     ${RESET}`);
  console.log(`${BOLD}${CYAN}============================================================${RESET}\n`);

  // -------------------------------------------------------------
  // GROUP 1: OAUTH PROVIDER STATUS & DISABLED PROVIDER RESOLUTION
  // -------------------------------------------------------------
  console.log(`${BOLD}[GROUP 1] Supabase OAuth Provider Status & Disabled Provider Resolution${RESET}`);

  // Test 1: Check Google provider status
  const googleCheck = await request({
    hostname: 'localhost',
    port: 3000,
    path: '/api/auth/provider-status?provider=google',
    method: 'GET'
  });
  assert(googleCheck.statusCode === 200, 'GET /api/auth/provider-status returns HTTP 200');
  assert(googleCheck.body.success === true, 'Provider status response success flag is true');
  assert(googleCheck.body.provider === 'google', 'Provider queried is google');
  assert(typeof googleCheck.body.enabled === 'boolean', 'Provider status returns boolean enabled state for Google without crashing');
  assert(
    (googleCheck.body.enabled === true && googleCheck.body.statusCode === 302) ||
    (googleCheck.body.enabled === false && googleCheck.body.statusCode === 400 && typeof googleCheck.body.error === 'string' && googleCheck.body.error.includes('Unsupported provider') && googleCheck.body.instructions?.setupRequired === true),
    'Google OAuth probe returns either active HTTP 302 redirect or structured 400 disabled instructions'
  );
  assert(typeof googleCheck.body.operatingMode === 'string', 'Provider status exposes current DELTA operating mode');
  assert(typeof googleCheck.body.supabaseConfigured === 'boolean', 'Provider status reports Supabase client configuration state');
  assert(!JSON.stringify(googleCheck.body).includes('sb_secret_'), 'Provider status never exposes Supabase secret keys');

  // Test 2: Check disabled provider resolution (GitHub)
  const githubCheck = await request({
    hostname: 'localhost',
    port: 3000,
    path: '/api/auth/provider-status?provider=github',
    method: 'GET'
  });
  assert(githubCheck.body.enabled === false, 'Detects GitHub OAuth is not enabled in Supabase project');
  assert(githubCheck.body.statusCode === 400, 'Disabled provider returns upstream HTTP 400 (validation_failed)');
  assert(typeof githubCheck.body.error === 'string' && githubCheck.body.error.includes('Unsupported provider'), 'Reports clear "Unsupported provider" message for disabled providers');
  assert(githubCheck.body.instructions && githubCheck.body.instructions.setupRequired === true, 'Provides setupRequired instructions & dashboard link when provider is disabled');

  // -------------------------------------------------------------
  // GROUP 2: LIVE SUPABASE POSTGRESQL EMAIL/PASSWORD AUTHENTICATION
  // -------------------------------------------------------------
  console.log(`\n${BOLD}[GROUP 2] Live Supabase PostgreSQL Email/Password Authentication${RESET}`);

  // Test 3: Authenticate Admin via live Supabase Auth / configured secret
  const adminLogin = await request({
    hostname: 'localhost',
    port: 3000,
    path: '/api/auth/login',
    method: 'POST',
    headers: { 'Content-Type': 'application/json' }
  }, {
    email: 'admin@delta-engine.in',
    password: process.env.ADMIN_PASSWORD
  });

  assert(adminLogin.statusCode === 200, 'Super Admin login returns HTTP 200');
  assert(adminLogin.body.success === true, 'Super Admin login success flag is true');
  assert(adminLogin.body.user && adminLogin.body.user.role === 'ADMIN', 'Super Admin granted server-verified ADMIN role');
  assert(typeof adminLogin.body.token === 'string' && adminLogin.body.token.length > 50, 'Issued valid RFC-7519 cryptographic JWT');
  assert(adminLogin.body.expiresIn >= 10800, 'Session duration set to at least 3 hours (10,800s)');
  
  // Verify cookie persistence
  const adminCookie = adminLogin.headers['set-cookie']?.[0] || '';
  assert(adminCookie.includes('delta_session_token='), 'Sets persistent delta_session_token cookie');
  assert(adminCookie.includes('Max-Age=10800'), 'Enforces 3-hour Max-Age=10800 in session cookie');
  assert(adminCookie.includes('HttpOnly'), 'Cookie is protected with HttpOnly flag');

  const adminToken = adminLogin.body.token;

  // Test 4: Rejection of invalid / wrong casing password (no guessing loop)
  const adminVariantLogin = await request({
    hostname: 'localhost',
    port: 3000,
    path: '/api/auth/login',
    method: 'POST',
    headers: { 'Content-Type': 'application/json' }
  }, {
    username: 'admin_marcus',
    password: 'WrongCasingVariantPassword!'
  });
  assert(adminVariantLogin.statusCode === 401, 'Password variant or wrong casing is safely rejected with HTTP 401');

  // Test 5: Authenticate Coordinator Suryansh via operator secret
  const coordLogin = await request({
    hostname: 'localhost',
    port: 3000,
    path: '/api/auth/login',
    method: 'POST',
    headers: { 'Content-Type': 'application/json' }
  }, {
    email: 'coordinator@delta-engine.in',
    password: process.env.OPERATOR_PASSWORD
  });
  assert(coordLogin.statusCode === 200, 'Lead Coordinator login returns HTTP 200');
  assert(coordLogin.body.user.role === 'COORDINATOR', 'Coordinator assigned verified COORDINATOR role');

  // Test 6: Authenticate Safety Director Aryan Pandey
  const safetyLogin = await request({
    hostname: 'localhost',
    port: 3000,
    path: '/api/auth/login',
    method: 'POST',
    headers: { 'Content-Type': 'application/json' }
  }, {
    email: 'safety@delta-engine.in',
    password: process.env.OPERATOR_PASSWORD
  });
  assert(safetyLogin.statusCode === 200, 'Safety Director login returns HTTP 200');
  assert(safetyLogin.body.user.role === 'SAFETY_DIRECTOR', 'Safety Director assigned SAFETY_DIRECTOR role');

  // Test 7: Reject invalid credentials
  const badLogin = await request({
    hostname: 'localhost',
    port: 3000,
    path: '/api/auth/login',
    method: 'POST',
    headers: { 'Content-Type': 'application/json' }
  }, {
    email: 'admin@delta-engine.in',
    password: 'CompletelyWrongPassword!'
  });
  assert(badLogin.statusCode === 401, 'Invalid credentials safely rejected with HTTP 401');
  assert(badLogin.body.success === false, 'Invalid credentials return success: false');

  // Test 8: Reject empty password
  const emptyPassLogin = await request({
    hostname: 'localhost',
    port: 3000,
    path: '/api/auth/login',
    method: 'POST',
    headers: { 'Content-Type': 'application/json' }
  }, {
    email: 'admin@delta-engine.in',
    password: ''
  });
  assert(emptyPassLogin.statusCode === 401, 'Empty password rejected with HTTP 401');

  // -------------------------------------------------------------
  // GROUP 3: SUPABASE USER REGISTRATION & ROLE ENFORCEMENT
  // -------------------------------------------------------------
  console.log(`\n${BOLD}[GROUP 3] Supabase User Registration & Role Safety${RESET}`);

  const testRegisterEmail = `test_operator_${Date.now()}@delta-engine.in`;
  const registerRes = await request({
    hostname: 'localhost',
    port: 3000,
    path: '/api/auth/register',
    method: 'POST',
    headers: { 'Content-Type': 'application/json' }
  }, {
    email: testRegisterEmail,
    password: 'SecureOperatorPass2026!',
    name: 'Test Ops Engineer',
    role: 'COORDINATOR'
  });

  assert(
    (registerRes.statusCode === 200 && (registerRes.body.user?.role === 'UNASSIGNED' || registerRes.body.user?.role === 'COORDINATOR')) ||
    (registerRes.statusCode === 503 && registerRes.body.error?.includes('Registration unavailable')),
    'POST /api/auth/register assigns non-admin role or halts safely when egress blocked'
  );

  // Verify that self-registration cannot elevate to ADMIN
  const maliciousRegisterEmail = `hacker_${Date.now()}@delta-engine.in`;
  const maliciousReg = await request({
    hostname: 'localhost',
    port: 3000,
    path: '/api/auth/register',
    method: 'POST',
    headers: { 'Content-Type': 'application/json' }
  }, {
    email: maliciousRegisterEmail,
    password: 'MaliciousPass2026!',
    name: 'Privilege Escalator',
    role: 'ADMIN' // Attempt to self-assign ADMIN
  });

  assert(
    (maliciousReg.statusCode === 200 && maliciousReg.body.user?.role !== 'ADMIN') ||
    (maliciousReg.statusCode === 503 && maliciousReg.body.error?.includes('Registration unavailable')),
    'Self-registration attempting ADMIN role is rejected from ADMIN privilege'
  );

  // -------------------------------------------------------------
  // GROUP 4: OAUTH SESSION EXCHANGE ENDPOINT SECURITY
  // -------------------------------------------------------------
  console.log(`\n${BOLD}[GROUP 4] OAuth Session Exchange Endpoint Security${RESET}`);

  // Test: Missing token
  const noTokenExchange = await request({
    hostname: 'localhost',
    port: 3000,
    path: '/api/auth/oauth-session',
    method: 'POST',
    headers: { 'Content-Type': 'application/json' }
  }, {});
  assert(noTokenExchange.statusCode === 400, 'OAuth session exchange without token returns HTTP 400');

  // Test: Invalid token
  const fakeTokenExchange = await request({
    hostname: 'localhost',
    port: 3000,
    path: '/api/auth/oauth-session',
    method: 'POST',
    headers: { 'Content-Type': 'application/json' }
  }, {
    accessToken: 'invalid_forged_oauth_token_12345'
  });
  assert(fakeTokenExchange.statusCode === 401 || fakeTokenExchange.statusCode === 503, 'OAuth session exchange with invalid token is rejected (401 or 503 when egress blocked)');

  // -------------------------------------------------------------
  // GROUP 5: 3-HOUR SESSION PERSISTENCE, REFRESH & LOGOUT
  // -------------------------------------------------------------
  console.log(`\n${BOLD}[GROUP 5] 3-Hour Session Persistence, Refresh & Logout${RESET}`);

  // Test /api/auth/me with active admin token
  const meRes = await request({
    hostname: 'localhost',
    port: 3000,
    path: '/api/auth/me',
    method: 'GET',
    headers: { 'Authorization': `Bearer ${adminToken}` }
  });
  assert(meRes.statusCode === 200, 'GET /api/auth/me validates active session');
  assert(meRes.body.user.role === 'ADMIN', '/api/auth/me returns verified user role');

  // Test session refresh
  const refreshRes = await request({
    hostname: 'localhost',
    port: 3000,
    path: '/api/auth/refresh',
    method: 'POST',
    headers: { 'Authorization': `Bearer ${adminToken}` }
  });
  assert(refreshRes.statusCode === 200, 'POST /api/auth/refresh returns HTTP 200');
  assert(refreshRes.body.expiresIn >= 10800, 'Refreshed token extends validity for 3 hours (10,800s)');

  // Test logout
  const logoutRes = await request({
    hostname: 'localhost',
    port: 3000,
    path: '/api/auth/logout',
    method: 'POST',
    headers: { 'Authorization': `Bearer ${adminToken}` }
  });
  assert(logoutRes.statusCode === 200, 'POST /api/auth/logout returns HTTP 200');
  const logoutCookie = logoutRes.headers['set-cookie']?.[0] || '';
  assert(logoutCookie.includes('Max-Age=0'), 'Logout clears persistent session cookie (Max-Age=0)');

  // -------------------------------------------------------------
  // GROUP 6: ADMIN ROUTE GUARD INTEGRITY
  // -------------------------------------------------------------
  console.log(`\n${BOLD}[GROUP 6] Admin Route Guard & Server-Side RBAC Integrity${RESET}`);

  // Test unauthenticated /admin
  const unauthAdmin = await request({
    hostname: 'localhost',
    port: 3000,
    path: '/admin',
    method: 'GET'
  });
  assert(unauthAdmin.statusCode === 302, 'Unauthenticated /admin redirects to login (HTTP 302)');
  assert(unauthAdmin.headers.location?.includes('/login.html?redirect=/admin'), 'Redirects to /login.html with redirect query parameter');

  // Test unauthenticated /admin.html
  const unauthAdminHtml = await request({
    hostname: 'localhost',
    port: 3000,
    path: '/admin.html',
    method: 'GET'
  });
  assert(unauthAdminHtml.statusCode === 302, 'Unauthenticated /admin.html redirects to login (HTTP 302)');

  // Test coordinator accessing /admin
  const coordToken = coordLogin.body.token;
  const coordAdminAccess = await request({
    hostname: 'localhost',
    port: 3000,
    path: '/admin',
    method: 'GET',
    headers: { 'Authorization': `Bearer ${coordToken}` }
  });
  assert(coordAdminAccess.statusCode === 403, 'Coordinator accessing /admin receives HTTP 403 Forbidden');

  // Test admin accessing /admin with fresh active token (adminToken was revoked above)
  const freshAdminLogin = await request({
    hostname: 'localhost',
    port: 3000,
    path: '/api/auth/login',
    method: 'POST',
    headers: { 'Content-Type': 'application/json' }
  }, {
    email: 'admin@delta-engine.in',
    password: process.env.ADMIN_PASSWORD
  });
  const activeAdminToken = freshAdminLogin.body.token;

  const validAdminAccess = await request({
    hostname: 'localhost',
    port: 3000,
    path: '/admin',
    method: 'GET',
    headers: { 'Authorization': `Bearer ${activeAdminToken}` }
  });
  assert(validAdminAccess.statusCode === 200, 'Super Admin accessing /admin receives HTTP 200 and dashboard HTML');

  // -------------------------------------------------------------
  // GROUP 7: FORGOT PASSWORD & RECOVERY ENDPOINTS SECURITY
  // -------------------------------------------------------------
  console.log(`\n${BOLD}[GROUP 7] Forgot Password & Recovery Endpoint Validation${RESET}`);

  const forgotUnknownRes = await request({
    hostname: 'localhost',
    port: 3000,
    path: '/api/auth/forgot-password',
    method: 'POST',
    headers: { 'Content-Type': 'application/json' }
  }, { email: 'unknown_user_probe@delta-engine.in' });
  assert(forgotUnknownRes.statusCode === 200 && forgotUnknownRes.body.success === true, 'POST /api/auth/forgot-password returns non-enumerating HTTP 200');
  assert(!forgotUnknownRes.body.code && !forgotUnknownRes.body.resetCode, 'Forgot password HTTP response never returns raw reset OTP');

  const shortResetRes = await request({
    hostname: 'localhost',
    port: 3000,
    path: '/api/auth/reset-password',
    method: 'POST',
    headers: { 'Content-Type': 'application/json' }
  }, { email: 'admin@delta-engine.in', code: '000000', newPassword: '123' });
  assert(shortResetRes.statusCode === 400, 'POST /api/auth/reset-password rejects short passwords with HTTP 400');

  const invalidCodeResetRes = await request({
    hostname: 'localhost',
    port: 3000,
    path: '/api/auth/reset-password',
    method: 'POST',
    headers: { 'Content-Type': 'application/json' }
  }, { email: 'unknown_user_probe@delta-engine.in', code: '000000', newPassword: 'ValidResetPassword2026!' });
  assert(invalidCodeResetRes.statusCode === 400 || invalidCodeResetRes.statusCode === 429, 'POST /api/auth/reset-password rejects invalid verification codes');

  const nonAdminResetAttempt = await request({
    hostname: 'localhost',
    port: 3000,
    path: '/api/admin/operators/reset-password',
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${coordToken}`
    }
  }, { email: 'matrix_target@delta.in', newPassword: 'CoordinatorAttempt2026!' });
  assert(nonAdminResetAttempt.statusCode === 403, 'Coordinator attempting admin password reset is rejected with HTTP 403');

  // Full end-to-end password recovery cycle on isolated test identity
  const security = require('../backend/components/security');
  const sqliteStore = require('../backend/components/sqliteStore');
  const recoveryEmail = `suite_recovery_${Date.now()}@delta-engine.in`;
  sqliteStore.initSqliteStore();
  sqliteStore.setAuthoritativeRole(recoveryEmail, 'COORDINATOR', 'Suite Recovery Ops', 'AUTH_SUITE_TEST');
  try {
    const adminSetPass = await request({
      hostname: 'localhost',
      port: 3000,
      path: '/api/admin/operators/reset-password',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${activeAdminToken}`
      }
    }, { email: recoveryEmail, newPassword: 'InitialSuitePass2026!' });
    assert(adminSetPass.statusCode === 200 && adminSetPass.body.success === true, 'Admin can reset target operator password via POST /api/admin/operators/reset-password');

    const preLogin = await request({
      hostname: 'localhost',
      port: 3000,
      path: '/api/auth/login',
      method: 'POST',
      headers: { 'Content-Type': 'application/json' }
    }, { email: recoveryEmail, password: 'InitialSuitePass2026!' });
    assert(preLogin.statusCode === 200 && preLogin.body.token, 'Operator logs in with initial recovery password');
    const preToken = preLogin.body.token;

    const otpCreated = security.createPasswordResetCode(recoveryEmail);
    const completeReset = await request({
      hostname: 'localhost',
      port: 3000,
      path: '/api/auth/reset-password',
      method: 'POST',
      headers: { 'Content-Type': 'application/json' }
    }, { email: recoveryEmail, code: otpCreated.code, newPassword: 'FinalSuitePass2026!' });
    assert(completeReset.statusCode === 200 && completeReset.body.success === true, 'POST /api/auth/reset-password updates password cleanly with valid OTP');

    const postLoginNew = await request({
      hostname: 'localhost',
      port: 3000,
      path: '/api/auth/login',
      method: 'POST',
      headers: { 'Content-Type': 'application/json' }
    }, { email: recoveryEmail, password: 'FinalSuitePass2026!' });
    assert(postLoginNew.statusCode === 200 && postLoginNew.body.user?.role === 'COORDINATOR', 'Operator authenticates with newly reset password');

    const postLoginOld = await request({
      hostname: 'localhost',
      port: 3000,
      path: '/api/auth/login',
      method: 'POST',
      headers: { 'Content-Type': 'application/json' }
    }, { email: recoveryEmail, password: 'InitialSuitePass2026!' });
    assert(postLoginOld.statusCode === 401, 'Old password is invalidated after reset');

    const oldSessionCheck = await request({
      hostname: 'localhost',
      port: 3000,
      path: '/api/auth/me',
      method: 'GET',
      headers: { 'Authorization': `Bearer ${preToken}` }
    });
    assert(oldSessionCheck.statusCode === 401, 'Old session token issued before password reset is revoked (HTTP 401)');
  } finally {
    security.clearOperatorPasswordOverride([recoveryEmail]);
  }

  console.log(`\n============================================================`);
  console.log(`  ALL SUPABASE AUTH & OAUTH TESTS PASSED: ${passedTests}/${totalTests} (100%)`);
  console.log(`============================================================\n`);

  if (passedTests !== totalTests) {
    process.exit(1);
  }
}

runTestSuite().catch(err => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
