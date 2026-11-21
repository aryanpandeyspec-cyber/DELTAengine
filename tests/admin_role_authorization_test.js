/**
 * Admin Role Authorization Security Test
 * Verifies that:
 * 1. Substring-based admin checks (like targetEmail.includes('aryan')) are completely eliminated.
 * 2. User-editable Supabase user_metadata.role cannot elevate a normal user to ADMIN.
 * 3. Privilege escalation attempts are detected, blocked, logged, and clamped to safe defaults.
 * 4. Only authoritative server-controlled identities receive ADMIN role.
 */

const assert = require('assert');
const path = require('path');
const fs = require('fs');
const sqliteStore = require('../backend/components/sqliteStore');
const { resolveAuthoritativeRole, getForensicAuditLogs } = require('../backend/components/security');

async function runTests() {
  console.log('🧪 Starting Admin Role Authorization Security Suite...');

  // Initialize SQLite store
  sqliteStore.initSqliteStore();

  // --- TEST 1: Substring email attacks must NOT receive ADMIN ---
  console.log('\n--- Test 1: Substring Email Attacks ---');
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
      'COORDINATOR',
      `Attacker email ${email} must NOT receive ADMIN (got ${roleInfo.role})`
    );
    assert.strictEqual(roleInfo.isAuthoritative, false);
  }
  console.log('✅ PASS: All substring email elevation attempts rejected. Clamped to COORDINATOR.');

  // --- TEST 2: User metadata role tampering must NOT elevate to ADMIN ---
  console.log('\n--- Test 2: User-Editable Metadata Tampering ---');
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
    'COORDINATOR',
    `Tampered user_metadata.role="ADMIN" must NOT be granted ADMIN! (got ${tamperedResult.role})`
  );
  assert.strictEqual(tamperedResult.isAuthoritative, false);

  // Check that security audit log recorded PRIVILEGE_ELEVATION_ATTEMPT_BLOCKED
  const auditLogs = getForensicAuditLogs(10);
  const elevationBlockedLog = auditLogs.find(l => (l.actionType === 'PRIVILEGE_ELEVATION_ATTEMPT_BLOCKED' || l.eventType === 'PRIVILEGE_ELEVATION_ATTEMPT_BLOCKED') && l.details?.email === 'normal_attendee@gmail.com');
  assert.ok(elevationBlockedLog, 'Audit log must record PRIVILEGE_ELEVATION_ATTEMPT_BLOCKED event');
  console.log('✅ PASS: user_metadata.role="ADMIN" tampering rejected and logged to forensic audit trail.');

  // --- TEST 3: Authoritative identities receive ADMIN ---
  console.log('\n--- Test 3: Authoritative Identities Resolution ---');
  const authorizedIdentities = [
    { email: 'admin@delta-engine.in', expectedRole: 'ADMIN' },
    { email: 'aryan.pandey777hyd@gmail.com', expectedRole: 'ADMIN' },
    { email: 'aryan.pandey.spec@gmail.com', expectedRole: 'ADMIN' },
    { id: 'usr_admin', email: 'admin@delta-engine.in', expectedRole: 'ADMIN' },
    { id: 'usr_aryan', email: 'aryan.pandey777hyd@gmail.com', expectedRole: 'ADMIN' }
  ];

  for (const ident of authorizedIdentities) {
    const res = resolveAuthoritativeRole(ident, ident.email);
    assert.strictEqual(
      res.role,
      ident.expectedRole,
      `Authorized identity ${ident.email || ident.id} must receive ${ident.expectedRole}`
    );
    assert.strictEqual(res.isAuthoritative, true);
    assert.strictEqual(res.source, 'SYSTEM_SEED');
  }
  console.log('✅ PASS: Explicitly authorized identities reliably receive ADMIN with authoritative source.');

  // --- TEST 4: Non-admin metadata (e.g. VOLUNTEER) is accepted safely ---
  console.log('\n--- Test 4: Safe Non-Admin Role Handling ---');
  const volunteerUser = {
    id: 'vol_real_01',
    email: 'volunteer_sarah@gmail.com',
    user_metadata: {
      role: 'VOLUNTEER',
      title: 'Gate Marshal'
    }
  };
  const volResult = resolveAuthoritativeRole(volunteerUser, volunteerUser.email);
  assert.strictEqual(volResult.role, 'VOLUNTEER');
  assert.strictEqual(volResult.title, 'Gate Marshal');
  console.log('✅ PASS: Legitimate non-admin roles (VOLUNTEER) accepted safely.');

  // --- TEST 5: Environment variable admin whitelist ---
  console.log('\n--- Test 5: Dynamic Environment Whitelist ---');
  process.env.DELTA_ADMIN_EMAILS = 'custom_commander@delta.org,ops_lead@safety.net';
  const envAdmin = resolveAuthoritativeRole({ id: 'custom_01', email: 'custom_commander@delta.org' });
  assert.strictEqual(envAdmin.role, 'ADMIN');
  assert.strictEqual(envAdmin.isAuthoritative, true);
  assert.strictEqual(envAdmin.source, 'ENV_CONFIG');

  const notInEnv = resolveAuthoritativeRole({ id: 'custom_02', email: 'custom_commander_attacker@delta.org' });
  assert.strictEqual(notInEnv.role, 'COORDINATOR');
  console.log('✅ PASS: Environment admin whitelist checked with exact match.');

  console.log('\n🎉 ALL ADMIN ROLE AUTHORIZATION TESTS PASSED!\n');
}

runTests().catch(err => {
  console.error('❌ Admin Role Authorization Test Failed:', err);
  process.exit(1);
});
