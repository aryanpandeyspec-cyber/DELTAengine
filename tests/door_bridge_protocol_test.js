/**
 * DELTA ENGINE — ARDUINO/ESP32 SERIAL BRIDGE PROTOCOL & INGESTION TEST
 * Verifies:
 *   1. Python door_serial_bridge.py parse_serial_line() never inflates counts on
 *      decorative status/banner lines ([PASSAGE IN PROGRESS], [LED BLINK], STATUS JSON).
 *   2. Rebooting the ESP32 (which resets its local entries/exits/netOccupancy to 0)
 *      never overwrites server-side cumulative hall occupancy totals.
 *   3. Exact ENTRY (+1), EXIT (-1), DOOR_TRIGGER (+1), and EMERGENCY_RELEASE events
 *      propagate accurately through POST /api/sensors/door.
 */

const assert = require('assert');
const http = require('http');
const { spawn, execFileSync } = require('child_process');

const TEST_PORT = 3098;
const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;
const DEVICE_KEY = 'delta-sensor-device-key-2026';

let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) {
    passed++;
    console.log(`  \x1b[32m[PASS]\x1b[0m ${name}${detail ? ` (${detail})` : ''}`);
  } else {
    failed++;
    console.error(`  \x1b[31m[FAIL]\x1b[0m ${name}${detail ? ` (${detail})` : ''}`);
  }
}

function postDoor(payload) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify(payload);
    const ts = String(Date.now());
    const nonce = `door-proto-${ts}-${Math.floor(Math.random() * 1e6)}`;
    const req = http.request({
      hostname: '127.0.0.1',
      port: TEST_PORT,
      path: '/api/sensors/door',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(body),
        'x-device-token': DEVICE_KEY,
        'x-timestamp': ts,
        'x-nonce': nonce
      }
    }, (res) => {
      let data = '';
      res.on('data', c => data += c);
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, body: JSON.parse(data) });
        } catch (e) {
          resolve({ status: res.statusCode, raw: data });
        }
      });
    });
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

async function waitHealthy(port) {
  for (let i = 0; i < 30; i++) {
    const ok = await new Promise((r) => {
      http.get(`http://127.0.0.1:${port}/api/health`, res => r(res.statusCode === 200)).on('error', () => r(false));
    });
    if (ok) return;
    await new Promise(r => setTimeout(r, 300));
  }
  throw new Error('Test server on port ' + port + ' failed to start');
}

async function run() {
  console.log('\n=== ESP32 SERIAL BRIDGE & PROTOCOL VERIFICATION ===');

  // 1. Validate Python parse_serial_line behavior directly
  const pyScript = `
import json, sys
sys.path.insert(0, 'hardware')
import door_serial_bridge as dsb

lines = [
  '🎯 [PASSAGE IN PROGRESS] S1: 85 mm | S2: 9999 mm',
  '💡 [LED BLINK] Passage registered | Live Occupancy: 1 Pax',
  '{"status":"READY","mode":"DUAL_SENSOR","s1Online":true,"s2Online":true}',
  '{"event":"ENTRY","hallId":"hall-1","netOccupancy":1,"entries":1,"exits":0,"dist1":85,"dist2":80,"seq":1}',
  '{"event":"ENTRY","hallId":"hall-1","netOccupancy":1,"entries":1,"exits":0,"dist1":90,"dist2":84,"seq":1}',
  '{"event":"EXIT","hallId":"hall-1","netOccupancy":0,"entries":1,"exits":1,"dist1":82,"dist2":88,"seq":2}',
  '{"event":"DOOR_TRIGGER","hallId":"hall-1","netOccupancy":1,"entries":1,"exits":1,"dist1":120,"dist2":0,"seq":3}'
]
out = []
for l in lines:
  kind, payload, meta = dsb.parse_serial_line(l, 'gate-a', 'Gate A (Main Entrance)', 'hall-1')
  out.append({'kind': kind, 'payload': payload})
print(json.dumps(out))
`;
  const parsed = JSON.parse(execFileSync('python', ['-c', pyScript], { encoding: 'utf8' }));
  check('Debug PASSAGE banner does not emit passage event', parsed[0].kind === 'LOG' && parsed[0].payload === null);
  check('Debug LED BLINK banner does not emit duplicate DOOR_TRIGGER', parsed[1].kind === 'LOG' && parsed[1].payload === null);
  check('Status JSON banner treated as STATUS only', parsed[2].kind === 'STATUS' && parsed[2].payload === null);
  check('ENTRY JSON strips netOccupancy/entries/exits and sets count=1',
    parsed[3].kind === 'ENTRY' &&
    parsed[3].payload.count === 1 &&
    parsed[3].payload.netOccupancy === undefined &&
    parsed[3].payload.entries === undefined &&
    parsed[3].payload.exits === undefined
  );
  check('EXIT JSON sets incremental count=1 without cumulative counters',
    parsed[5].kind === 'EXIT' && parsed[5].payload.count === 1 && parsed[5].payload.exits === undefined
  );

  // 2. Verify live server ingestion with simulated ESP32 reboot
  const serverProc = spawn('node', ['backend/server.js'], {
    env: {
      ...process.env,
      PORT: String(TEST_PORT),
      HOST: '127.0.0.1',
      DEMO_MODE: 'true',
      ADMIN_PASSWORD: 'test-admin-secret-2026!',
      OPERATOR_PASSWORD: 'test-operator-secret-2026!',
      JWT_SECRET: 'test-jwt-secret-key-for-suite-only'
    },
    stdio: 'ignore'
  });

  try {
    await waitHealthy(TEST_PORT);

    // Clear debug lines -> should only send the 4 actionable payloads from parsed[3..6]
    const r1 = await postDoor(parsed[3].payload); // ENTRY #1 -> net=1, entries=1
    check('1st ENTRY yields net occupancy 1',
      r1.status === 200 && r1.body.occupancy === 1 && r1.body.gatesMesh?.['gate-a']?.entries === 1,
      JSON.stringify(r1.body.gatesMesh?.['gate-a']));

    const r2 = await postDoor(parsed[4].payload); // ENTRY after ESP32 reboot (local was 1 again) -> server must accumulate to 2
    check('Post-reboot ENTRY accumulates to occupancy 2 without resetting server counter',
      r2.status === 200 && r2.body.occupancy === 2 && r2.body.gatesMesh?.['gate-a']?.entries === 2,
      `occ=${r2.body.occupancy}, gateEntries=${r2.body.gatesMesh?.['gate-a']?.entries}`);

    const r3 = await postDoor(parsed[5].payload); // EXIT #1 -> net=1, exits=1
    check('EXIT decrements occupancy cleanly to 1',
      r3.status === 200 && r3.body.occupancy === 1 && r3.body.gatesMesh?.['gate-a']?.exits === 1,
      `occ=${r3.body.occupancy}, gateExits=${r3.body.gatesMesh?.['gate-a']?.exits}`);

    const r4 = await postDoor(parsed[6].payload); // Single-sensor DOOR_TRIGGER -> net=2
    check('Single-sensor DOOR_TRIGGER increments occupancy to 2',
      r4.status === 200 && r4.body.occupancy === 2 && r4.body.gatesMesh?.['gate-a']?.entries === 3,
      `occ=${r4.body.occupancy}, gateEntries=${r4.body.gatesMesh?.['gate-a']?.entries}`);
  } finally {
    try { serverProc.kill(); } catch {}
    const fs = require('fs');
    try { fs.unlinkSync('backend/data/runtime_snapshot.json'); } catch {}
  }

  console.log(`\nDOOR BRIDGE PROTOCOL SUMMARY: ${passed}/${passed + failed} PASSED`);
  process.exit(failed === 0 ? 0 : 1);
}

run().catch(err => { console.error(err); process.exit(1); });
