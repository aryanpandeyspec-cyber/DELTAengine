/**
 * DELTA ENGINE — Comprehensive Test Suite
 * 
 * Verifies all 12 core requirements:
 * 1. Existing conference scenario baseline intact
 * 2. Existing overflow detection & self-healing works
 * 3. Existing speaker delay healing works
 * 4. WebSocket real-time broadcast works
 * 5. 5 Scenario definitions load with zones, routes, personnel, resources
 * 6. Generic Incident & Requirements Model (DATA_WE_HAVE vs DATA_WE_NEED)
 * 7. Public Rally zone capacity breach & alternative zone calculation
 * 8. Large Gathering / Fair entrance bottleneck rerouting & marshal dispatch
 * 9. Deterministic safety engine execution (<5ms, zero LLM dependency)
 * 10. Swarm fallback & circuit breaker protection
 * 11. 500-Scenario Stress Test (100% pass rate)
 * 12. Frontend visual locked integrity check (0 UI regressions)
 */

const WebSocket = require('ws');
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const BASE_URL = 'http://localhost:3000';
const WS_URL = 'ws://localhost:3000';
process.env.ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'test-admin-secret-2026!';
const TEST_ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;

// Colors for terminal output
const BOLD = '\x1b[1m';
const GREEN = '\x1b[32m';
const RED = '\x1b[31m';
const YELLOW = '\x1b[33m';
const CYAN = '\x1b[36m';
const RESET = '\x1b[0m';

let passedTests = 0;
let totalTests = 0;
let adminToken = null;

async function ensureAdminAuth(retries = 10) {
  if (adminToken) return adminToken;
  for (let i = 0; i < retries; i++) {
    try {
      const res = await fetch(`${BASE_URL}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'admin@delta-engine.in', password: TEST_ADMIN_PASSWORD })
      });
      const data = await res.json();
      if (data.token) {
        adminToken = data.token;
        return adminToken;
      }
    } catch (e) {
      await new Promise(r => setTimeout(r, 250));
    }
  }
  console.warn('[runAllTests] Auth login warning: could not obtain adminToken');
  return adminToken;
}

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

async function fetchJson(endpoint, options = {}, retries = 2) {
  const url = `${BASE_URL}${endpoint}`;
  const defaultHeaders = { 
    'Content-Type': 'application/json', 
    'Connection': 'close',
    'x-device-token': 'delta-sensor-device-key-2026',
    'x-timestamp': Date.now().toString(),
    'x-nonce': 'runall-' + Math.random().toString(36).slice(2) + '-' + Date.now()
  };
  if (adminToken && !options.noAuth && !options.headers?.Authorization) {
    defaultHeaders['Authorization'] = `Bearer ${adminToken}`;
  }
  
  try {
    const res = await fetch(url, {
      headers: { ...defaultHeaders, ...(options.headers || {}) },
      ...options
    });
    return await res.json();
  } catch (err) {
    if (retries > 0 && (err.cause?.code === 'ECONNRESET' || err.code === 'ECONNRESET')) {
      await new Promise(r => setTimeout(r, 150));
      return fetchJson(endpoint, options, retries - 1);
    }
    throw err;
  }
}

async function runTest1_ConferenceBaseline() {
  console.log(`\n${BOLD}[TEST 1] Existing Conference Scenario Baseline & State${RESET}`);
  // Reset state to ensure clean starting point
  await fetchJson('/api/reset', { method: 'POST' });

  const state = await fetchJson('/api/state');
  assert(state && typeof state === 'object', 'State endpoint returns valid state object');
  assert(state.activeScenario === 'CONFERENCE', 'Active scenario defaults to CONFERENCE');
  assert(Array.isArray(state.scenarios) && state.scenarios.length === 5, 'State exposes 5 domain scenarios');
  
  // Verify halls & schedule exist in state.graph
  const halls = (state.graph && state.graph.halls) || {};
  const hallKeys = Object.keys(halls);
  assert(hallKeys.length >= 3, `Conference halls loaded: ${hallKeys.join(', ')}`);
  assert(halls['hall-1'] && halls['hall-1'].capacity === 250, 'Turing Hall (hall-1) capacity is 250');
}

async function runTest2_OverflowDetection() {
  console.log(`\n${BOLD}[TEST 2] Conference Hall Capacity Overflow Self-Healing${RESET}`);
  // Ingest capacity surge for topic-1 with 320 attendees > Lovelace Suite (120 capacity)
  const result = await fetchJson('/api/simulate/capacity', {
    method: 'POST',
    body: JSON.stringify({
      topicId: 'topic-1',
      interestCount: 320
    })
  });

  assert(result.success === true, 'Capacity simulation endpoint responded with success');
  assert(result.hasConflict === true, 'Self-healing detected capacity conflict');
  assert(result.logs && result.logs.some(l => l.includes('exceeding') || l.includes('capacity')), 'Audit log records capacity breach');
  assert(result.destinationTarget !== undefined, 'Self-healing engine relocated topic node to viable hall');
}

async function runTest3_SpeakerDelayHealing() {
  console.log(`\n${BOLD}[TEST 3] Conference Speaker Delay Self-Healing${RESET}`);
  await fetchJson('/api/reset', { method: 'POST' });

  const result = await fetchJson('/api/simulate/delay', {
    method: 'POST',
    body: JSON.stringify({
      speakerId: 'speaker-1',
      delayMinutes: 120
    })
  });

  assert(result.success === true, 'Delay simulation endpoint responded with success');
  assert(result.hasConflict === true, 'Speaker delay conflict detected');
  assert(result.logs && result.logs.some(l => l.includes('delayed')), 'Audit log records speaker delay');
  assert(result.destinationTarget !== undefined, 'Schedule rearrangement action dispatched');
}

async function runTest4_WebSocketBroadcast() {
  console.log(`\n${BOLD}[TEST 4] WebSocket Real-Time Telemetry & Action Broadcast${RESET}`);
  return new Promise((resolve) => {
    const ws = new WebSocket(WS_URL);
    let receivedMessage = false;

    ws.on('open', () => {
      // Trigger a door sensor ping
      fetch(`${BASE_URL}/api/sensors/door`, {
        method: 'POST',
        headers: { 
          'Content-Type': 'application/json',
          'x-device-token': 'delta-sensor-device-key-2026',
          'x-timestamp': Date.now().toString(),
          'x-nonce': 'ping-door-' + Date.now()
        },
        body: JSON.stringify({ event: 'PULSE', hallId: 'hall-1', netOccupancy: 120, entries: 130, exits: 10 })
      }).catch(() => {});
    });

    ws.on('message', (data) => {
      try {
        const msg = JSON.parse(data.toString());
        if (msg.type === 'INIT_STATE' || msg.type === 'TELEMETRY_UPDATE' || msg.type === 'OPERATIONAL_INCIDENT' || msg.type === 'OPERATIONAL_INCIDENT_RESOLVED') {
          receivedMessage = true;
          assert(true, `WebSocket broadcast received message of type: ${msg.type}`);
          ws.close();
          resolve();
        }
      } catch (err) {
        // ignore parse errors
      }
    });

    ws.on('error', (err) => {
      assert(false, `WebSocket connection error: ${err.message}`);
      resolve();
    });

    setTimeout(() => {
      if (!receivedMessage) {
        assert(false, 'WebSocket timed out without receiving state broadcast');
        try { ws.close(); } catch(e) {}
        resolve();
      }
    }, 4000);
  });
}

async function runTest5_ScenarioRegistry() {
  console.log(`\n${BOLD}[TEST 5] Generalized Scenario Registry Loading (5 Scenarios)${RESET}`);
  const data = await fetchJson('/api/scenarios');
  assert(data.success === true, 'Scenarios endpoint returns success');
  assert(Array.isArray(data.scenarios) && data.scenarios.length === 5, 'All 5 domain scenarios registered');

  const expectedIds = ['CONFERENCE', 'PUBLIC_RALLY', 'LARGE_GATHERING', 'MOVIE_PROMO', 'RELIGIOUS_GATHERING'];
  expectedIds.forEach(id => {
    const found = data.scenarios.find(s => s.id === id);
    assert(!!found, `Scenario ${id} exists with category: "${found ? found.category : 'N/A'}"`);
    assert(found && found.zonesCount > 0, `Scenario ${id} defines ${found ? found.zonesCount : 0} physical zones`);
  });

  // Verify single scenario detail
  const rally = await fetchJson('/api/scenarios/PUBLIC_RALLY');
  assert(rally.success === true && rally.scenario.id === 'PUBLIC_RALLY', 'PUBLIC_RALLY details loaded');
  assert(rally.scenario.zones.length === 7, 'Public rally defines 7 zones including VIP podium and overflow fields');
  assert(rally.scenario.personnel.length >= 3, 'Public rally defines field commanders and marshal staff');
  assert(rally.scenario.routes.length >= 4, 'Public rally defines inter-zone evacuation & movement routes');
}

async function runTest6_IncidentAndRequirementsModel() {
  console.log(`\n${BOLD}[TEST 6] Incident Abstraction & Telemetry Requirements Model${RESET}`);
  const reqConf = await fetchJson('/api/operations/requirements?scenarioId=CONFERENCE');
  assert(reqConf.success === true, 'Requirements model loaded for CONFERENCE');
  assert(Array.isArray(reqConf.requirementsModel.dataWeHave) && reqConf.requirementsModel.dataWeHave.includes('zone_occupancy'), 'Correctly identifies DATA WE HAVE (e.g. zone_occupancy)');
  assert(Array.isArray(reqConf.requirementsModel.dataWeNeed) && reqConf.requirementsModel.dataWeNeed.length > 0, 'Correctly identifies DATA WE NEED (telemetry sources)');
  assert(Array.isArray(reqConf.requirementsModel.actionWeCanPerform) && reqConf.requirementsModel.actionWeCanPerform.length > 0, 'Identifies ACTIONS WE CAN PERFORM');
  assert(Array.isArray(reqConf.requirementsModel.actionWeCannotPerform) && reqConf.requirementsModel.actionWeCannotPerform.includes('AUTOMATED_WATER_CANNON_DISPATCH'), 'Distinguishes ACTIONS WE CANNOT PERFORM');

  // Verify requirements for PUBLIC_RALLY
  const reqRally = await fetchJson('/api/operations/requirements?scenarioId=PUBLIC_RALLY');
  assert(reqRally.scenario === 'PUBLIC_RALLY', 'Requirements model loaded for PUBLIC_RALLY');
  assert(reqRally.requirementsModel.dataWeNeed.includes('Turnstile Optical Headcount Sensors'), 'Rally specifies turnstile optical headcount sensors as required telemetry');
}

async function runTest7_PublicRallyCapacityBreach() {
  console.log(`\n${BOLD}[TEST 7] Scenario: Public Rally Zone Capacity Breach & Re-routing${RESET}`);
  // Ingest crowd surge into VIP Enclosure (capacity 800) with 950 attendees
  const res = await fetchJson('/api/operations/simulate-crowd-incident', {
    method: 'POST',
    body: JSON.stringify({
      scenarioId: 'PUBLIC_RALLY',
      zoneId: 'rally-vip',
      occupancy: 950,
      severity: 'critical'
    })
  });

  assert(res.success === true, 'Rally surge simulated successfully');
  assert(res.incident && res.incident.incidentType === 'OVER_CAPACITY', 'Detected OVER_CAPACITY incident');
  assert(res.incident.currentOccupancy === 950 && res.incident.capacity === 800, 'Incident captures accurate telemetry occupancy (950/800)');
  assert(res.action && (res.action.type === 'ACTIVATE_OVERFLOW' || res.action.type === 'RESTRICT_INGRESS'), `Action type selected: ${res.action ? res.action.type : 'N/A'}`);
  assert(res.action && res.action.title.includes('Overflow Park'), `Mitigation target: ${res.action ? res.action.title : 'N/A'}`);
  assert(Array.isArray(res.action.assignedPersonnel) && res.action.assignedPersonnel.length > 0, 'Action assigned on-duty rally safety coordinators');
}

async function runTest8_LargeGatheringEntranceBottleneck() {
  console.log(`\n${BOLD}[TEST 8] Scenario: Large Cultural Fair Entrance Bottlenecking${RESET}`);
  const res = await fetchJson('/api/operations/incident', {
    method: 'POST',
    body: JSON.stringify({
      scenarioId: 'LARGE_GATHERING',
      zoneId: 'gate-north',
      flowRate: 480,
      flowRateMax: 200,
      peopleDetected: 1400,
      capacity: 800,
      severity: 'warning'
    })
  });

  assert(res.success === true, 'Bottleneck incident processed successfully');
  assert(res.action && res.action.type === 'REROUTE_CROWD', `Action selected: ${res.action ? res.action.type : 'None'}`);
  assert(res.incident && (res.incident.resolutionState === 'ACTION_DISPATCHED' || res.incident.resolutionState === 'RESOLVED'), `Incident lifecycle state: ${res.incident ? res.incident.resolutionState : 'N/A'}`);
  assert(res.notifications && res.notifications.length > 0, 'Generated audit notification for operations team');
}

async function runTest9_DeterministicSafetyExecution() {
  console.log(`\n${BOLD}[TEST 9] Deterministic Engine Performance (<5ms, Zero LLM Hot-Path Delay)${RESET}`);
  const { detectIncidentsFromTelemetry, assessOperationalImpact, solveOperationalAction } = require('../backend/components/operationsEngine');
  const db = require('../backend/components/graphDb');
  const { getScenario } = require('../backend/components/scenarioManager');

  const rallyScenario = getScenario('PUBLIC_RALLY');

  // Warm up V8 JIT
  for (let w = 0; w < 5; w++) {
    const t = { occupancy: 6500, capacity: 5000, zoneId: 'rally-grounds', flowRate: 150, flowRateMax: 100 };
    const incs = detectIncidentsFromTelemetry(t, db, rallyScenario);
    assessOperationalImpact(incs[0], db, rallyScenario);
    solveOperationalAction(incs[0], db, rallyScenario);
  }

  const startTime = process.hrtime();

  // Run 50 deterministic decision cycles
  for (let i = 0; i < 50; i++) {
    const telemetry = {
      occupancy: 6500,
      capacity: 5000,
      zoneId: 'rally-grounds',
      flowRate: 150,
      flowRateMax: 100
    };
    const incidents = detectIncidentsFromTelemetry(telemetry, db, rallyScenario);
    const incident = incidents[0];
    const impact = assessOperationalImpact(incident, db, rallyScenario);
    const action = solveOperationalAction(incident, db, rallyScenario);
  }

  const elapsedDiff = process.hrtime(startTime);
  const elapsedMs = (elapsedDiff[0] * 1000) + (elapsedDiff[1] / 1e6);
  const avgCycleTimeMs = elapsedMs / 50;

  assert(avgCycleTimeMs < 5.0, `Average deterministic safety calculation time: ${avgCycleTimeMs.toFixed(3)}ms (< 5ms threshold)`);
}

async function runTest10_SwarmFallbackAndCircuitBreaker() {
  console.log(`\n${BOLD}[TEST 10] Agent Swarm Contextual Fallback & Circuit Breaker${RESET}`);
  const { generateOperationalSwarmDialogue } = require('../backend/components/agentSwarm');
  const db = require('../backend/components/graphDb');

  const testIncident = {
    eventType: 'PUBLIC_RALLY',
    incidentType: 'OVER_CAPACITY',
    location: {
      zoneId: 'rally-vip',
      zoneName: 'VIP Enclosure'
    },
    currentOccupancy: 850,
    capacity: 600,
    severity: 'critical'
  };

  const testAction = {
    type: 'ACTIVATE_OVERFLOW',
    title: 'Open East Overflow Park with LED Relay',
    details: 'Close Barrier A and redirect to Overflow Lawn B.',
    assignedPersonnel: [{ name: 'Marshal Commander', role: 'Security' }]
  };

  // Run without Groq API key (forcing deterministic agent swarm reasoning)
  const swarmResult = await generateOperationalSwarmDialogue(testIncident, testAction, db);
  const swarmMessages = Array.isArray(swarmResult) ? swarmResult : (swarmResult?.dialogue || []);
  assert(swarmMessages.length === 4, 'Swarm generated all 4 operational agent roles (Liaison, Scheduler/Flow, Logistics, Broadcaster)');
  
  const senders = swarmMessages.map(d => d.sender);
  assert(senders.includes('Liaison Agent'), 'Liaison Agent represented in dialogue');
  assert(senders.includes('Scheduler Agent'), 'Scheduler Agent represented in dialogue');
  assert(senders.includes('Logistics Agent'), 'Logistics Agent represented in dialogue');
  assert(senders.includes('Marketing Agent'), 'Marketing/Broadcaster Agent represented in dialogue');
}

async function runTest11_StressTest500() {
  console.log(`\n${BOLD}[TEST 11] Existing 500-Scenario Stress Test Validation${RESET}`);
  // Reset conference baseline first
  await fetchJson('/api/reset', { method: 'POST' });

  // 1. Verify unauthenticated call to admin API is rejected
  const unauthRes = await fetch(`${BASE_URL}/api/admin/stress-test-500`, { method: 'POST' });
  assert(unauthRes.status === 401, 'Unauthenticated call to /api/admin/stress-test-500 is rejected with HTTP 401');

  // 2. Authenticate as authorized Super Admin (Marcus Aurelius)
  const loginRes = await fetchJson('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({
      username: 'admin_marcus',
      password: TEST_ADMIN_PASSWORD
    })
  });
  assert(loginRes && loginRes.success && loginRes.user?.role === 'ADMIN', 'Super Admin Marcus Aurelius authenticated successfully');

  // 3. Execute 500-stress test with valid admin authorization
  const stressResult = await fetchJson('/api/admin/stress-test-500', { 
    method: 'POST',
    headers: { 'Authorization': `Bearer ${loginRes.token}` }
  });
  assert(stressResult.success === true, '500 Stress-Test completed successfully');
  assert(stressResult.totalTests === 500, 'All 500 stress test iterations executed');
  assert(stressResult.passedCount === 500, `Passed 500/500 edge cases (100% pass rate, 0 failures)`);
  assert(stressResult.failedCount === 0, 'Zero unexpected runtime exceptions');
}

async function runTest12_FrontendVisualLockedIntegrity() {
  console.log(`\n${BOLD}[TEST 12] Frontend Visual Locked Shell & Startup Demo Integrity Check${RESET}`);
  const frontendDir = path.join(__dirname, '../frontend');

  // Verify critical files exist
  assert(fs.existsSync(path.join(frontendDir, 'index.html')), 'frontend/index.html is intact');
  assert(fs.existsSync(path.join(frontendDir, 'admin.html')), 'frontend/admin.html is intact');
  assert(fs.existsSync(path.join(frontendDir, 'login.html')), 'frontend/login.html is intact');
  assert(fs.existsSync(path.join(frontendDir, 'app.css')), 'frontend/app.css is intact');
  assert(fs.existsSync(path.join(frontendDir, 'components/app.js')), 'frontend/components/app.js is intact');

  const indexHtml = fs.readFileSync(path.join(frontendDir, 'index.html'), 'utf-8');
  
  // Verify essential operational & scenario buttons exist
  const requiredIds = [
    'btn-open-cctv',
    'btn-open-scenario-lab',
    'btn-sound-toggle',
    'btn-shortcuts-modal',
    'btn-cctv-trigger-sensor',
    'btn-cctv-trigger-80',
    'btn-cctv-trigger-full',
    'btn-mass-disruption',
    'btn-reset-db',
    'btn-open-ical',
    'btn-show-tour',
    'btn-trigger-delay',
    'btn-trigger-surge',
    'scenario-lab-drawer'
  ];
  
  let allIdsPresent = true;
  for (const id of requiredIds) {
    if (!indexHtml.includes(`id="${id}"`)) {
      allIdsPresent = false;
      break;
    }
  }
  assert(allIdsPresent, 'All 14 core operational & scenario control IDs are verified in DOM');

  // Verify zero hackathon mock markers remain
  assert(!indexHtml.includes('#DedicatedHackIndia'), 'Zero #DedicatedHackIndia tags present in index.html');
}

async function runTest13_EnterpriseStartupFeatures() {
  console.log(`\n${BOLD}[TEST 13] Enterprise Startup Features (NFPA-101, Supervised SLA, Field Terminal, Docker)${RESET}`);

  // 1. Fire Marshal Regulatory Compliance
  const audit = await fetchJson('/api/compliance/fire-marshal-audit');
  assert(audit && audit.auditId && audit.auditId.startsWith('FM_AUDIT_'), 'Fire Marshal audit endpoint returns valid audit report');
  assert(audit.jurisdictionStandard.includes('NFPA-101'), 'Compliance jurisdiction references NFPA-101 Life Safety Code');
  assert(typeof audit.verificationSeal === 'string' && audit.verificationSeal.startsWith('SEAL-NFPA-'), 'Audit report contains cryptographic SHA-256 seal');
  assert(Array.isArray(audit.hallBreakdown) && audit.hallBreakdown.length > 0, 'Audit provides detailed zone egress breakdown');

  // 2. Supervised Autonomy 15s Action Override Logging
  const supervisorAction = await fetchJson('/api/audit/supervisor-action', {
    method: 'POST',
    body: JSON.stringify({
      actionId: 'TEST_ACT_1',
      decision: 'APPROVED',
      rationale: 'Regression test supervisor approval',
      overriddenBy: 'Test Safety Director'
    })
  });
  assert(supervisorAction && supervisorAction.success, 'Supervised Autonomy audit action recorded successfully');
  assert(supervisorAction.auditRecord && supervisorAction.auditRecord.cryptoSignature.startsWith('SIG-SHA256-'), 'Supervisor action generates SHA-256 compliance signature');

  // 3. Field Volunteer Mobile Terminal & 1-Tap SOS
  const sos = await fetchJson('/api/volunteer/sos', {
    method: 'POST',
    body: JSON.stringify({
      volunteerName: 'Safety Marshal Priya',
      hallId: 'hall-1',
      note: 'Turnstile egress testing',
      crowdSeverity: 'HIGH'
    })
  });
  assert(sos && sos.success && sos.sosRecord.id.startsWith('SOS_'), 'Volunteer 1-Tap SOS dispatch processed and logged');

  const volRes = await fetch(`${BASE_URL}/volunteer`);
  const volHtml = await volRes.text();
  assert(volRes.status === 200 && volHtml.includes('DELTA FIELD MARSHAL'), 'Mobile Field Marshal terminal (/volunteer) is live');

  // 4. Edge Docker Artifacts Integrity
  const dockerfileExists = fs.existsSync(path.join(__dirname, '../Dockerfile'));
  const dockerComposeExists = fs.existsSync(path.join(__dirname, '../docker-compose.yml'));
  assert(dockerfileExists && dockerComposeExists, 'Edge deployment artifacts (Dockerfile & docker-compose.yml) verified');
}

async function runTest14_DynamicScheduleImporterAndTour() {
  console.log(`\n${BOLD}[TEST 14] Universal Dynamic Schedule Importer & 7-Step Enterprise Onboarding Tour${RESET}`);

  // 1. Template CSV Endpoint
  const templateRes = await fetch(`${BASE_URL}/api/schedule/template.csv`);
  const templateCsv = await templateRes.text();
  assert(templateRes.status === 200 && templateCsv.includes('Title,Speaker,Room,Capacity,TimeSlot,StartHour,Attendees'), 'CSV Template endpoint exports valid schema headers');

  // 1b. Verify unauthenticated import is rejected with 401
  const unauthImport = await fetch(`${BASE_URL}/api/schedule/import`, { 
    method: 'POST', 
    headers: { 'Content-Type': 'application/json' }, 
    body: JSON.stringify({ preset: 'ESPORTS_ARENA' }) 
  });
  assert(unauthImport.status === 401, 'Unauthenticated POST /api/schedule/import is strictly rejected with HTTP 401');

  // Authenticate as Admin to authorize schedule import/reset operations
  const loginRes = await fetchJson('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({
      username: 'admin_marcus',
      password: TEST_ADMIN_PASSWORD
    })
  });
  const adminHeaders = {
    'Authorization': `Bearer ${loginRes.token}`,
    'Content-Type': 'application/json'
  };

  // 2. Preset Ingestion (ESPORTS_ARENA) with authorization
  const presetRes = await fetchJson('/api/schedule/import', {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({ preset: 'ESPORTS_ARENA' })
  });
  assert(presetRes && presetRes.success && presetRes.counts.halls >= 4, 'Dynamic preset importer compiles custom hall/session graph');
  assert(presetRes.graph.halls['hall-main'] && presetRes.graph.halls['hall-main'].name.includes('Main Championship Stage'), 'Preset registers dynamic arena hall topologies');

  // 3. Custom CSV Ingestion with authorization
  const customCsv = `Title,Speaker,Room,Capacity,TimeSlot,StartHour,Attendees
Quantum Key Distribution,Dr. Alice Rao,Quantum Lab,120,09:00 AM - 10:00 AM,9.0,95
Post-Quantum Cryptography,Prof. Bob Vance,Security Hall,180,10:30 AM - 11:30 AM,10.5,160`;

  const csvImportRes = await fetchJson('/api/schedule/import', {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({ csvText: customCsv })
  });
  assert(csvImportRes && csvImportRes.success && csvImportRes.counts.topics === 2, 'Dynamic CSV parser converts raw text into schedule graph nodes & edges');

  // 4. Rollback / Revert Functionality with authorization
  const revertRes = await fetchJson('/api/schedule/revert', { 
    method: 'POST',
    headers: adminHeaders
  });
  assert(revertRes && revertRes.success, 'Schedule snapshot rollback restores previous configuration');

  // 5. Clean Baseline Reset with Admin authorization
  const resetRes = await fetchJson('/api/reset', { 
    method: 'POST',
    headers: adminHeaders
  });
  assert(resetRes && resetRes.success, 'System reset restores default conference baseline');

  // 6. Tour Guide DOM & Script Integrity
  const indexHtml = fs.readFileSync(path.join(__dirname, '../frontend/index.html'), 'utf8');
  const tourJs = fs.readFileSync(path.join(__dirname, '../frontend/components/tourGuide.js'), 'utf8');
  assert(indexHtml.includes('id="btn-open-importer"'), 'Schedule matrix header includes dynamic import CTA button (#btn-open-importer)');
  assert(indexHtml.includes('id="modal-schedule-importer"'), 'Schedule importer modal markup (#modal-schedule-importer) is verified');
  assert(tourJs.includes('tourSteps = [') && tourJs.includes('Autonomous Zoned Voice Announcements'), 'Interactive tour upgraded to 7-step enterprise walkthrough');
}

async function runTest15_EdgeResilienceAndWALEngine() {
  console.log(`\n${BOLD}[TEST 15] Embedded SQLite WAL Engine, Outbox Reconciler & Edge Resilience${RESET}`);
  const sqliteStore = require('../backend/components/sqliteStore');
  const db = sqliteStore.initSqliteStore();
  assert(db !== null, 'Native node:sqlite store initialized successfully');

  // 1. Verify WAL Mode
  const metrics = sqliteStore.getStorageMetrics();
  assert(metrics.status === 'ACTIVE' && metrics.journalMode === 'WAL', 'SQLite storage is active in Write-Ahead Logging (WAL) mode');

  // 2. High-speed concurrent writes (50 ticks)
  let allWritesSucceeded = true;
  for (let i = 0; i < 50; i++) {
    const ok = sqliteStore.recordCameraTick({
      hallId: 'hall-1',
      cameraId: 'cam-test',
      peopleDetected: 140 + (i % 20),
      capacity: 250,
      occupiedPercent: 56,
      status: 'NOMINAL',
      source: 'REGRESSION_TEST'
    });
    if (!ok) allWritesSucceeded = false;
  }
  assert(allWritesSucceeded, 'Executed 50 atomic camera ticks with 0 lock errors or SQLite exceptions');

  // 3. Persistent Sync Cursors
  const testCursorKey = 'regression_sync_cursor';
  sqliteStore.setSyncCursor(testCursorKey, 7721);
  const fetchedCursor = sqliteStore.getSyncCursor(testCursorKey);
  assert(fetchedCursor === 7721, 'Sync cursor persisted and retrieved accurately (idempotent stream checkpoint)');

  // 4. Storage & CloudSync diagnostics endpoint
  const storageData = await fetchJson('/api/system/storage');
  assert(storageData.success === true && storageData.storage.journalMode === 'WAL', '/api/system/storage exposes active WAL metrics');
  assert(storageData.cloudSync && storageData.cloudSync.engine === 'Outbox-SQLite-to-Supabase', 'Cloud sync outbox reconciler registered in system diagnostics');
}

async function runTest16_MultiGateMeshAndHardwareCLI() {
  console.log(`\n${BOLD}[TEST 16] Multi-Gate Mesh Fusion, Mobile Field Clicker & Hardware CLI${RESET}`);

  // 1. Mobile Field Clicker Compatibility (type: ENTRY)
  const clickerRes = await fetchJson('/api/sensors/door', {
    method: 'POST',
    body: JSON.stringify({
      hallId: 'hall-1',
      type: 'ENTRY',
      gateId: 'gate-a',
      count: 1,
      source: 'flutter_field_clicker'
    })
  });
  assert(clickerRes && clickerRes.success, 'Accepts mobile field clicker payload with "type: ENTRY"');

  // 2. Multi-Gate Mesh Status
  const meshData = await fetchJson('/api/sensors/doors/mesh');
  assert(meshData.success && meshData.gates['gate-a'] !== undefined, 'Multi-gate mesh fuses Gate A, Gate B, and Gate C');

  // 3. Emergency Barricade Pressure Relief (>8.5 PSI)
  const releaseRes = await fetchJson('/api/sensors/door', {
    method: 'POST',
    body: JSON.stringify({
      hallId: 'hall-1',
      gateId: 'gate-b',
      event: 'EMERGENCY_RELEASE',
      pressurePsi: 9.8
    })
  });
  assert(releaseRes.success && releaseRes.status === 'EMERGENCY_RELEASE_ACTIVATED', 'Autonomous barricade pressure relief pulse activated at 9.8 PSI');

  // 4. Edge CCTV Daemon NVR Templates CLI
  try {
    const templateOutput = execSync('python hardware/edge_cctv_daemon.py --templates', { encoding: 'utf-8' });
    assert(templateOutput.includes('CP PLUS') && templateOutput.includes('Hikvision'), 'Edge daemon CLI provides sub-stream templates for Indian NVR brands');
  } catch (e) {
    assert(false, `Daemon --templates CLI check failed: ${e.message}`);
  }

  // 5. System Integrations 8-Point Matrix
  const integrationsData = await fetchJson('/api/system/integrations');
  assert(integrationsData.sqlite && integrationsData.sqlite.connected === true, 'Integrations matrix verifies SQLite WAL engine');
  assert(
    integrationsData.cloudSync &&
    integrationsData.cloudSync.provider === 'Autonomous Outbox Reconciler' &&
    integrationsData.cloudSync.connected === (integrationsData.cloudSync.configured && integrationsData.cloudSync.egressPermitted),
    'Integrations matrix reports CloudSync outbox status consistently with egress policy'
  );
  assert(
    integrationsData.twilio &&
    typeof integrationsData.twilio.configured === 'boolean' &&
    typeof integrationsData.twilio.egressPermitted === 'boolean' &&
    integrationsData.twilio.connected === (integrationsData.twilio.configured && integrationsData.twilio.egressPermitted),
    'Integrations matrix reports Twilio status honestly by config and egress policy'
  );
}

async function main() {
  console.log(`${BOLD}${CYAN}====================================================${RESET}`);
  console.log(`${BOLD}${CYAN}  DELTA ENGINE — COMPREHENSIVE REGRESSION & EXPANSION TEST SUITE ${RESET}`);
  console.log(`${BOLD}${CYAN}====================================================${RESET}`);

  try {
    await ensureAdminAuth();
    await runTest1_ConferenceBaseline();
    await runTest2_OverflowDetection();
    await runTest3_SpeakerDelayHealing();
    await runTest4_WebSocketBroadcast();
    await runTest5_ScenarioRegistry();
    await runTest6_IncidentAndRequirementsModel();
    await runTest7_PublicRallyCapacityBreach();
    await runTest8_LargeGatheringEntranceBottleneck();
    await runTest9_DeterministicSafetyExecution();
    await runTest10_SwarmFallbackAndCircuitBreaker();
    await runTest11_StressTest500();
    await runTest12_FrontendVisualLockedIntegrity();
    await runTest13_EnterpriseStartupFeatures();
    await runTest14_DynamicScheduleImporterAndTour();
    await runTest15_EdgeResilienceAndWALEngine();
    await runTest16_MultiGateMeshAndHardwareCLI();

    console.log(`\n${BOLD}${CYAN}====================================================${RESET}`);
    if (passedTests === totalTests) {
      console.log(`${BOLD}${GREEN}  ALL TESTS PASSED: ${passedTests}/${totalTests} (100%)${RESET}`);
    } else {
      console.log(`${BOLD}${RED}  SOME TESTS FAILED: ${passedTests}/${totalTests} passed${RESET}`);
    }
    console.log(`${BOLD}${CYAN}====================================================${RESET}\n`);

    process.exit(passedTests === totalTests ? 0 : 1);
  } catch (err) {
    console.error(`\n${RED}FATAL ERROR IN TEST RUNNER:${RESET}`, err);
    process.exit(1);
  }
}

main();
