/**
 * Admin & Authoritative Role Authorization Security Test
 * Verifies that:
 * 1. Substring-based admin checks (e.g. targetEmail.includes('aryan')) are completely eliminated.
 * 2. Unmapped authenticated accounts default strictly to 'UNASSIGNED' (denied operational clearance).
 * 3. Client-editable Supabase user_metadata.role CANNOT grant roles (ADMIN, COORDINATOR, VOLUNTEER).
 * 4. Privilege escalation attempts and ignored role claims are audited in the forensic log.
 * 5. Authoritative roles (from SQLite store or exact ENV whitelist) are honored.
 * 6. `requireRole` grants UNASSIGNED accounts Field/VOLUNTEER-level access while blocking
 *    DENIED accounts and restricting COORDINATOR/ADMIN routes until promoted.
 * 7. Live HTTP integration test: Unassigned accounts access Volunteer endpoints (200),
 *    are denied Coordinator/Admin endpoints (403) until promoted via /api/admin/roles/assign.
 */

const assert = require('assert');
const http = require('http');
const { spawn } = require('child_process');
const sqliteStore = require('../backend/components/sqliteStore');
const { resolveAuthoritativeRole, requireRole, generateJwt, getForensicAuditLogs } = require('../backend/components/security');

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

async function runTests() {
  console.log('🧪 Starting Authoritative Role Authorization Security Suite...');

  // Initialize SQLite store
  sqliteStore.initSqliteStore();

  // --- TEST 1: Substring email attacks must NOT receive ADMIN or COORDINATOR ---
  console.log('\n--- Test 1: Substring Email Attacks Default to UNASSIGNED ---');
  const attackerEmails = [
    'aryan_attacker@gmail.com',
    'attacker_aryan@evil.com',
    'not_aryan@domain.org',
    'maryann@company.com',
    'bar_aryan_foo@test.in'
  ];

  for (const email of attackerEmails) {
    const roleInfo = resolveAuthoritativeRole({ id: 'att_01', email, user_metadata: {} }, email);
    assert.strictEqual(
      roleInfo.role,
      'UNASSIGNED',
      `Attacker email ${email} must receive UNASSIGNED (got ${roleInfo.role})`
    );
    assert.strictEqual(roleInfo.isAuthoritative, false);
    assert.strictEqual(roleInfo.source, 'DEFAULT_UNASSIGNED');
  }
  console.log('✅ PASS: All substring email elevation attempts rejected. Defaulted to UNASSIGNED.');

  // --- TEST 2: User metadata role tampering (ADMIN claim) ---
  console.log('\n--- Test 2: User-Editable Metadata Tampering (ADMIN Claim) ---');
  const tamperedUser = {
    id: 'user_malicious_007',
    email: 'normal_attendee@gmail.com',
    user_metadata: {
      role: 'ADMIN',
      title: 'Hacked Super Administrator',
      name: 'Sneaky Hacker'
    }
  };

  const tamperedResult = resolveAuthoritativeRole(tamperedUser, tamperedUser.email);
  assert.strictEqual(
    tamperedResult.role,
    'UNASSIGNED',
    `Tampered user_metadata.role="ADMIN" must NOT be granted any role! (got ${tamperedResult.role})`
  );
  assert.strictEqual(tamperedResult.isAuthoritative, false);

  // Check that security audit log recorded UNAUTHORIZED_USER_METADATA_ROLE_IGNORED
  const auditLogs = getForensicAuditLogs(10);
  const elevationBlockedLog = auditLogs.find(l => (l.actionType === 'UNAUTHORIZED_USER_METADATA_ROLE_IGNORED' || l.eventType === 'UNAUTHORIZED_USER_METADATA_ROLE_IGNORED') && l.details?.email === 'normal_attendee@gmail.com');
  assert.ok(elevationBlockedLog, 'Audit log must record UNAUTHORIZED_USER_METADATA_ROLE_IGNORED event');
  console.log('✅ PASS: user_metadata.role="ADMIN" tampering rejected and logged to forensic audit trail.');

  // --- TEST 3: User metadata claiming COORDINATOR or VOLUNTEER is also rejected ---
  console.log('\n--- Test 3: User-Editable Metadata Cannot Grant Non-Admin Roles ---');
  const volunteerClaimUser = {
    id: 'user_vol_untrusted',
    email: 'untrusted_volunteer@gmail.com',
    user_metadata: {
      role: 'VOLUNTEER',
      title: 'Untrusted Volunteer Claim'
    }
  };
  const volClaimResult = resolveAuthoritativeRole(volunteerClaimUser, volunteerClaimUser.email);
  assert.strictEqual(
    volClaimResult.role,
    'UNASSIGNED',
    `Unmapped user claiming VOLUNTEER via user_metadata must remain UNASSIGNED (got ${volClaimResult.role})`
  );
  assert.strictEqual(volClaimResult.isAuthoritative, false);

  const coordClaimUser = {
    id: 'user_coord_untrusted',
    email: 'untrusted_coordinator@gmail.com',
    user_metadata: {
      role: 'COORDINATOR',
      title: 'Untrusted Coordinator Claim'
    }
  };
  const coordClaimResult = resolveAuthoritativeRole(coordClaimUser, coordClaimUser.email);
  assert.strictEqual(
    coordClaimResult.role,
    'UNASSIGNED',
    `Unmapped user claiming COORDINATOR via user_metadata must remain UNASSIGNED (got ${coordClaimResult.role})`
  );
  console.log('✅ PASS: Client-editable metadata cannot grant any operational role.');

  // --- TEST 4: Authoritative identities receive their designated role ---
  console.log('\n--- Test 4: Authoritative Identities Resolution ---');
  const authorizedIdentities = [
    { email: 'admin@delta-engine.in', expectedRole: 'ADMIN' },
    { email: 'aryan.pandey777hyd@gmail.com', expectedRole: 'ADMIN' },
    { email: 'aryan.pandey.spec@gmail.com', expectedRole: 'ADMIN' },
    { id: 'usr_admin', email: 'admin@delta-engine.in', expectedRole: 'ADMIN' },
    { id: 'usr_aryan', email: 'aryan.pandey777hyd@gmail.com', expectedRole: 'ADMIN' },
    { email: 'volunteer@delta-engine.in', expectedRole: 'VOLUNTEER' },
    { email: 'shahid@delta-engine.in', expectedRole: 'COORDINATOR' }
  ];

  for (const ident of authorizedIdentities) {
    const res = resolveAuthoritativeRole(ident, ident.email);
    assert.strictEqual(
      res.role,
      ident.expectedRole,
      `Authorized identity ${ident.email || ident.id} must receive ${ident.expectedRole}`
    );
    assert.strictEqual(res.isAuthoritative, true);
  }
  console.log('✅ PASS: Authoritative identities reliably receive designated role.');

  // --- TEST 5: Environment variable admin whitelist ---
  console.log('\n--- Test 5: Dynamic Environment Whitelist ---');
  process.env.DELTA_ADMIN_EMAILS = 'custom_commander@delta.org,ops_lead@safety.net';
  const envAdmin = resolveAuthoritativeRole({ id: 'custom_01', email: 'custom_commander@delta.org' });
  assert.strictEqual(envAdmin.role, 'ADMIN');
  assert.strictEqual(envAdmin.isAuthoritative, true);
  assert.strictEqual(envAdmin.source, 'ENV_CONFIG');

  const notInEnv = resolveAuthoritativeRole({ id: 'custom_02', email: 'custom_commander_attacker@delta.org' });
  assert.strictEqual(notInEnv.role, 'UNASSIGNED');
  console.log('✅ PASS: Environment admin whitelist checked with exact match.');

  // --- TEST 6: requireRole grants UNASSIGNED Field/VOLUNTEER access while blocking Coordinator/Admin & DENIED ---
  console.log('\n--- Test 6: requireRole Field Clearance & Escalation Guards ---');
  const middleware = requireRole(['COORDINATOR', 'ADMIN']);
  const volunteerMiddleware = requireRole(['VOLUNTEER', 'COORDINATOR', 'ADMIN']);
  let blockedStatus = null;
  let blockedBody = null;
  const mockRes = {
    status(code) {
      blockedStatus = code;
      return {
        json(data) { blockedBody = data; }
      };
    }
  };
  let nextCalled = false;
  const next = () => { nextCalled = true; };

  middleware({ user: { role: 'UNASSIGNED', id: 'u1' } }, mockRes, next);
  assert.strictEqual(blockedStatus, 403, 'UNASSIGNED user must receive HTTP 403 on Coordinator/Admin routes');
  assert.strictEqual(nextCalled, false, 'next() must NOT be called for UNASSIGNED on Coordinator/Admin routes');

  let volPassed = false;
  volunteerMiddleware({ user: { role: 'UNASSIGNED', id: 'u1' } }, mockRes, () => { volPassed = true; });
  assert.strictEqual(volPassed, true, 'UNASSIGNED user must pass VOLUNTEER-permitted routes');

  middleware({ user: { role: 'DENIED', id: 'u_denied' } }, mockRes, next);
  assert.strictEqual(blockedStatus, 403, 'DENIED user must receive HTTP 403');
  assert.strictEqual(blockedBody.error, 'ACCESS_DENIED_UNASSIGNED_ROLE');

  middleware({ user: { role: '', id: 'u2' } }, mockRes, next);
  assert.strictEqual(blockedStatus, 403, 'Empty role user must receive HTTP 403');
  assert.strictEqual(blockedBody.error, 'ACCESS_DENIED_UNASSIGNED_ROLE');

  // Verify ADMIN passes through universal override
  let adminPassed = false;
  middleware({ user: { role: 'ADMIN', id: 'adm' } }, mockRes, () => { adminPassed = true; });
  assert.strictEqual(adminPassed, true, 'ADMIN must pass requireRole');
  console.log('✅ PASS: requireRole grants Field/Volunteer access to UNASSIGNED while protecting Coordinator/Admin and DENIED.');

  // --- TEST 7: Full HTTP Integration Test (Role Assignment Workflow) ---
  console.log('\n--- Test 7: HTTP Integration Test: Unassigned Denied & Admin Assignment ---');
  const TEST_PORT = 3091;
  const proc = spawn('node', ['backend/server.js'], {
    env: { ...process.env, PORT: TEST_PORT, ADMIN_PASSWORD: TEST_ADMIN_PASSWORD },
    stdio: 'ignore'
  });

  try {
    await waitForServer(TEST_PORT);

    // 1. Log in as admin to obtain admin token
    const adminLoginRes = await makeRequest({
      hostname: '127.0.0.1',
      port: TEST_PORT,
      path: '/api/auth/login',
      method: 'POST',
      headers: { 'Content-Type': 'application/json' }
    }, {
      username: 'admin',
      password: TEST_ADMIN_PASSWORD
    });
    assert.strictEqual(adminLoginRes.status, 200);
    const adminToken = adminLoginRes.body.token;
    assert.ok(adminToken, 'Admin token returned');

    // 2. Generate a token for an unmapped user (simulating newly authenticated Supabase user)
    const unmappedToken = generateJwt({
      uid: 'unmapped_user_99',
      email: 'new_operator@delta-engine.in',
      name: 'Unmapped Operator',
      role: 'UNASSIGNED',
      sessionId: 'sess_unmapped_01'
    });

    // 3. Verify UNASSIGNED gets 200 on Volunteer field routes, but HTTP 403 on Coordinator/Admin routes
    const volFieldRes = await makeRequest({
      hostname: '127.0.0.1',
      port: TEST_PORT,
      path: '/api/tasks',
      method: 'GET',
      headers: {
        'Authorization': `Bearer ${unmappedToken}`
      }
    });
    assert.strictEqual(volFieldRes.status, 200, 'Unassigned user must access Field/Volunteer GET /api/tasks with HTTP 200');

    const protectedRes = await makeRequest({
      hostname: '127.0.0.1',
      port: TEST_PORT,
      path: '/api/schedule/proposals',
      method: 'GET',
      headers: {
        'Authorization': `Bearer ${unmappedToken}`
      }
    });
    assert.strictEqual(protectedRes.status, 403, 'Unassigned user must still receive HTTP 403 on Coordinator/Admin endpoints');
    console.log('  Confirmed: Unassigned user has Field access (200) while Coordinator/Admin endpoints reject with 403.');

    // 4. Admin assigns COORDINATOR role to new_operator@delta-engine.in
    const assignRes = await makeRequest({
      hostname: '127.0.0.1',
      port: TEST_PORT,
      path: '/api/admin/roles/assign',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${adminToken}`
      }
    }, {
      identityKey: 'new_operator@delta-engine.in',
      role: 'COORDINATOR',
      title: 'Lead Operations Coordinator'
    });
    assert.strictEqual(assignRes.status, 200, 'Admin role assignment must succeed');
    assert.strictEqual(assignRes.body.role, 'COORDINATOR');

    // 5. Generate refreshed token for user (or user logs in) with authoritative role
    const assignedRoleInfo = resolveAuthoritativeRole({ id: 'unmapped_user_99', email: 'new_operator@delta-engine.in' });
    assert.strictEqual(assignedRoleInfo.role, 'COORDINATOR', 'Authoritative store now returns COORDINATOR');
    assert.strictEqual(assignedRoleInfo.isAuthoritative, true);

    const authorizedToken = generateJwt({
      uid: 'unmapped_user_99',
      email: 'new_operator@delta-engine.in',
      name: 'Now Authorized Operator',
      role: assignedRoleInfo.role,
      sessionId: 'sess_authorized_01'
    });

    // 6. Access protected operational endpoint again -> HTTP 200
    const authorizedRes = await makeRequest({
      hostname: '127.0.0.1',
      port: TEST_PORT,
      path: '/api/schedule/proposals',
      method: 'GET',
      headers: {
        'Authorization': `Bearer ${authorizedToken}`
      }
    });
    assert.strictEqual(authorizedRes.status, 200, 'Authorized user must now access protected endpoint with HTTP 200');
    console.log('  Confirmed: After admin role assignment, user successfully accesses operational API.');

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

  console.log('\n🎉 ALL AUTHORITATIVE ROLE AUTHORIZATION TESTS PASSED!\n');
  process.exit(0);
}

runTests().catch(err => {
  console.error('❌ Admin Role Authorization Test Failed:', err);
  process.exit(1);
});
