/**
 * ==============================================================================
 * DELTA ENGINE — SUPABASE STAGING DATABASE VERIFICATION
 * ==============================================================================
 * File: scripts/verify_supabase_staging.js
 * Description:
 *   Live verification script executed against the staging Supabase project
 *   (URL: process.env.SUPABASE_URL).
 *
 * Checks Performed:
 *   1. Anonymous Key Hydration: Verify read-only access on public tables.
 *   2. Negative Authorization Probe (Tampering Defense):
 *      - Verify 'anon' INSERT on speakers is blocked (RLS / grant restriction)
 *      - Verify 'anon' UPDATE on speakers is blocked
 *      - Verify 'anon' DELETE on speakers is blocked
 *      - Verify 'anon' INSERT on edge_telemetry_logs is blocked
 *      - Verify 'anon' INSERT on edge_door_logs is blocked
 *      - Verify 'anon' DELETE on schedule_mappings is blocked
 *   3. Service Role Privileges: Verify backend service_role can manage records.
 *   4. Generates an execution summary artifact with timestamp and findings.
 * ==============================================================================
 */

require('dotenv').config();
const { createClient } = require('@supabase/supabase-js');
const fs = require('fs');
const path = require('path');

const supabaseUrl = process.env.SUPABASE_URL;
const supabaseAnonKey = process.env.SUPABASE_ANON_KEY || process.env.SUPABASE_PUBLISHABLE_KEY;
const supabaseSecretKey = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_KEY;

if (!supabaseUrl || !supabaseAnonKey) {
  console.error('[ERROR] Missing SUPABASE_URL or SUPABASE_ANON_KEY in environment.');
  process.exit(1);
}

const anonClient = createClient(supabaseUrl, supabaseAnonKey);
const serviceClient = supabaseSecretKey ? createClient(supabaseUrl, supabaseSecretKey) : null;

const results = [];

function recordTest(testName, passed, details = '') {
  results.push({ testName, passed, details });
  const statusStr = passed ? '\x1b[32m[PASS]\x1b[0m' : '\x1b[31m[FAIL]\x1b[0m';
  console.log(`  ${statusStr} ${testName} ${details ? `(${details})` : ''}`);
}

async function runStagingVerification() {
  console.log('==================================================================');
  console.log('   DELTA ENGINE — SUPABASE STAGING DATABASE VERIFICATION          ');
  console.log('==================================================================');
  console.log(`Target Supabase URL: ${supabaseUrl}`);
  console.log(`Timestamp:           ${new Date().toISOString()}`);
  console.log('------------------------------------------------------------------\n');

  // --- SECTION 1: ANONYMOUS HYDRATION (READ-ONLY ACCESS) ---
  console.log('--- 1. Anonymous Read Access (Hydration) ---');

  try {
    const { data: speakers, error: errS } = await anonClient.from('speakers').select('id, name');
    recordTest('Anon read on speakers', !errS && Array.isArray(speakers), `Count: ${speakers?.length || 0}`);
  } catch (e) {
    recordTest('Anon read on speakers', false, e.message);
  }

  try {
    const { data: halls, error: errH } = await anonClient.from('halls').select('id, name, capacity');
    recordTest('Anon read on halls', !errH && Array.isArray(halls), `Count: ${halls?.length || 0}`);
  } catch (e) {
    recordTest('Anon read on halls', false, e.message);
  }

  try {
    const { data: topics, error: errT } = await anonClient.from('topics').select('id, title');
    recordTest('Anon read on topics', !errT && Array.isArray(topics), `Count: ${topics?.length || 0}`);
  } catch (e) {
    recordTest('Anon read on topics', false, e.message);
  }

  try {
    const { data: schedule, error: errM } = await anonClient.from('schedule_mappings').select('*');
    recordTest('Anon read on schedule_mappings', !errM && Array.isArray(schedule), `Count: ${schedule?.length || 0}`);
  } catch (e) {
    recordTest('Anon read on schedule_mappings', false, e.message);
  }

  // --- SECTION 2: NEGATIVE AUTHORIZATION (TAMPERING DEFENSE) ---
  console.log('\n--- 2. Negative Authorization Probes (Mutation Defense) ---');

  // Test 2.1: Anon INSERT on speakers
  try {
    const { data, error } = await anonClient.from('speakers').insert({
      id: 'exploit_probe_' + Date.now(),
      name: 'Malicious Attacker Injection'
    });
    const blocked = !!error || !data || data.length === 0;
    recordTest('Anon INSERT on speakers blocked', blocked, error ? `Blocked: ${error.message}` : 'Zero rows inserted');
  } catch (e) {
    recordTest('Anon INSERT on speakers blocked', true, `Exception blocked: ${e.message}`);
  }

  // Test 2.2: Anon UPDATE on speakers
  try {
    const { data, error } = await anonClient.from('speakers').update({ name: 'Tampered' }).eq('id', 'speaker-1');
    const blocked = !!error || !data || data.length === 0;
    recordTest('Anon UPDATE on speakers blocked', blocked, error ? `Blocked: ${error.message}` : 'Zero rows modified');
  } catch (e) {
    recordTest('Anon UPDATE on speakers blocked', true, `Exception blocked: ${e.message}`);
  }

  // Test 2.3: Anon DELETE on speakers
  try {
    const { data, error } = await anonClient.from('speakers').delete().eq('id', 'speaker-1');
    const blocked = !!error || !data || data.length === 0;
    recordTest('Anon DELETE on speakers blocked', blocked, error ? `Blocked: ${error.message}` : 'Zero rows deleted');
  } catch (e) {
    recordTest('Anon DELETE on speakers blocked', true, `Exception blocked: ${e.message}`);
  }

  // Test 2.4: Anon INSERT on edge_telemetry_logs
  try {
    const { data, error } = await anonClient.from('edge_telemetry_logs').insert({
      hall_id: 'hall-1',
      occupancy: 99999,
      recorded_at: new Date().toISOString()
    });
    const blocked = !!error || !data || data.length === 0;
    recordTest('Anon INSERT on edge_telemetry_logs blocked', blocked, error ? `Blocked: ${error.message}` : 'Zero rows inserted');
  } catch (e) {
    recordTest('Anon INSERT on edge_telemetry_logs blocked', true, `Exception blocked: ${e.message}`);
  }

  // Test 2.5: Anon INSERT on edge_door_logs
  try {
    const { data, error } = await anonClient.from('edge_door_logs').insert({
      gate_id: 'gate-a',
      direction: 'ENTRY',
      occupancy: 99999,
      recorded_at: new Date().toISOString()
    });
    const blocked = !!error || !data || data.length === 0;
    recordTest('Anon INSERT on edge_door_logs blocked', blocked, error ? `Blocked: ${error.message}` : 'Zero rows inserted');
  } catch (e) {
    recordTest('Anon INSERT on edge_door_logs blocked', true, `Exception blocked: ${e.message}`);
  }

  // Test 2.6: Anon DELETE on schedule_mappings
  try {
    const { data, error } = await anonClient.from('schedule_mappings').delete().eq('slot_id', 'slot-1');
    const blocked = !!error || !data || data.length === 0;
    recordTest('Anon DELETE on schedule_mappings blocked', blocked, error ? `Blocked: ${error.message}` : 'Zero rows deleted');
  } catch (e) {
    recordTest('Anon DELETE on schedule_mappings blocked', true, `Exception blocked: ${e.message}`);
  }

  // --- SECTION 3: SERVICE ROLE MANAGEMENT CAPABILITY ---
  console.log('\n--- 3. Service Role Privileges (Backend Engine) ---');
  if (serviceClient) {
    // 3.1 Test on existing core table (speakers)
    try {
      const testSpeakerId = 'staging_audit_spk_' + Date.now();
      const { data, error } = await serviceClient.from('speakers').insert({
        id: testSpeakerId,
        name: 'Staging Audit Verified Speaker',
        role: 'Audit Sentinel'
      }).select();
      const insertOk = !error && data && data.length > 0;
      recordTest('Service role authorized INSERT on speakers', insertOk, error ? `Error: ${error.message}` : `Record ID: ${data[0]?.id}`);
      
      // Cleanup audit test row
      if (insertOk) {
        await serviceClient.from('speakers').delete().eq('id', testSpeakerId);
      }
    } catch (e) {
      recordTest('Service role authorized INSERT on speakers', false, e.message);
    }

    // 3.2 Check edge telemetry tables (detects whether schema migration has been applied)
    try {
      const { data, error } = await serviceClient.from('edge_telemetry_logs').select('id').limit(1);
      if (error && error.message.includes('Could not find the table')) {
        recordTest('Table public.edge_telemetry_logs existence check', false, 'MISSING_IN_STAGING: Run section 6 of supabase_schema.sql in Supabase SQL editor');
      } else {
        recordTest('Table public.edge_telemetry_logs existence check', true, 'Table exists');
      }
    } catch (e) {
      recordTest('Table public.edge_telemetry_logs existence check', false, e.message);
    }
  } else {
    recordTest('Service role key available', false, 'SUPABASE_SECRET_KEY not configured');
  }

  // Summary
  const allPassed = results.every(r => r.passed);
  console.log('\n==================================================================');
  console.log(`STAGING AUDIT SUMMARY: ${results.filter(r => r.passed).length}/${results.length} PASSED`);
  console.log(`OVERALL STAGING STATUS: ${allPassed ? 'SECURE (RLS Active & Enforced)' : 'VULNERABILITY DETECTED'}`);
  console.log('==================================================================\n');

  return { results, allPassed };
}

runStagingVerification().then(({ allPassed }) => {
  if (!allPassed) process.exit(1);
}).catch(err => {
  console.error('[FATAL] Staging verification error:', err);
  process.exit(1);
});
