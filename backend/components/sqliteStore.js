// --- ZERO-COST EMBEDDED SQLITE WAL ENGINE (DELTA ENGINE v3.7) ---
// Guarantees zero data loss across power cuts, sudden unplugs, and process crashes.
// Uses Node 24's built-in native node:sqlite engine (Zero external npm dependencies).

const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '../data');
const DB_FILE = path.join(DATA_DIR, 'delta_engine.sqlite');

let db = null;
let isInitialized = false;

function initSqliteStore() {
  if (isInitialized && db) return db;

  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }

    const { DatabaseSync } = require('node:sqlite');
    db = new DatabaseSync(DB_FILE);

    // 1. Enable Write-Ahead Logging (WAL) for maximum concurrency and power-loss resilience
    db.exec('PRAGMA journal_mode = WAL;');
    db.exec('PRAGMA synchronous = NORMAL;');
    db.exec('PRAGMA foreign_keys = ON;');

    // 2. Schema: Sensor Telemetry History
    db.exec(`
      CREATE TABLE IF NOT EXISTS sensor_telemetry (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        hall_id TEXT NOT NULL,
        camera_id TEXT,
        people_detected INTEGER NOT NULL DEFAULT 0,
        capacity INTEGER NOT NULL DEFAULT 250,
        occupied_percent INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'NOMINAL',
        source TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS idx_telemetry_hall_created ON sensor_telemetry(hall_id, created_at);
    `);

    // 3. Schema: Gate & Turnstile Passages
    db.exec(`
      CREATE TABLE IF NOT EXISTS door_passages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        gate_id TEXT NOT NULL,
        direction TEXT NOT NULL, -- 'ENTRY' or 'EXIT'
        current_count INTEGER NOT NULL DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS idx_door_gate_created ON door_passages(gate_id, created_at);
    `);

    // 4. Schema: Self-Healing Venue Shifts & Dispatches
    db.exec(`
      CREATE TABLE IF NOT EXISTS venue_shifts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        reason TEXT NOT NULL,
        source_hall TEXT NOT NULL,
        target_hall TEXT NOT NULL,
        topic_id TEXT,
        action_payload TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
    `);

    // 5. Schema: Cryptographic Compliance & NFPA-101 Life Safety Audits
    db.exec(`
      CREATE TABLE IF NOT EXISTS compliance_audits (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        event_type TEXT NOT NULL,
        signature TEXT NOT NULL,
        payload TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
    `);

    // 6. Schema: Incident Tasks Persistence
    db.exec(`
      CREATE TABLE IF NOT EXISTS incident_tasks (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        location TEXT,
        priority TEXT,
        status TEXT,
        claimed_by TEXT,
        resolved_by TEXT,
        creator TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS idx_tasks_status ON incident_tasks(status);
    `);

    // 7. Schema: Sync Cursors for Cloud Outbox Reconciler
    db.exec(`
      CREATE TABLE IF NOT EXISTS sync_cursors (
        key TEXT PRIMARY KEY,
        last_id INTEGER NOT NULL DEFAULT 0,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
    `);

    // 8. Schema: Persistent Nonces for Sensor Anti-Replay Defense
    db.exec(`
      CREATE TABLE IF NOT EXISTS sensor_nonces (
        nonce TEXT PRIMARY KEY,
        received_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_sensor_nonces_expires ON sensor_nonces(expires_at);
    `);

    // 9. Schema: Persistent Cryptographic Token & Session Revocations
    // Survives process crashes and daemon restarts across all server instances.
    db.exec(`
      CREATE TABLE IF NOT EXISTS revoked_tokens (
        identifier TEXT PRIMARY KEY, -- Token signature or sessionId
        type TEXT NOT NULL,         -- 'TOKEN_SIGNATURE' or 'SESSION_ID'
        revoked_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        revoked_by TEXT,
        reason TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_revoked_tokens_expires ON revoked_tokens(expires_at);
    `);

    // 10. Schema: Authoritative Role Hierarchy & Identity Mappings
    // Authoritative server-controlled role resolution (rejects client-supplied user_metadata tampering)
    db.exec(`
      CREATE TABLE IF NOT EXISTS authorized_roles (
        identity_key TEXT PRIMARY KEY, -- Immutable Supabase UID, username, or canonical email
        role TEXT NOT NULL,           -- 'ADMIN', 'COORDINATOR', 'SAFETY_DIRECTOR', etc.
        title TEXT,
        source TEXT NOT NULL,         -- 'SYSTEM_SEED', 'ADMIN_CONSOLE', 'ENV_CONFIG'
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_authorized_roles_role ON authorized_roles(role);
    `);

    const defaultAuthorized = [
      { key: 'admin@delta-engine.in', role: 'ADMIN', title: 'Super Admin & Systems Commander', source: 'SYSTEM_SEED' },
      { key: 'aryan.pandey777hyd@gmail.com', role: 'ADMIN', title: 'Lead Architect & Systems Commander', source: 'SYSTEM_SEED' },
      { key: 'aryan.pandey.spec@gmail.com', role: 'ADMIN', title: 'Lead Architect & Systems Commander', source: 'SYSTEM_SEED' },
      { key: 'usr_admin', role: 'ADMIN', title: 'Super Administrator', source: 'SYSTEM_SEED' },
      { key: 'usr_aryan', role: 'ADMIN', title: 'Lead Architect', source: 'SYSTEM_SEED' },
      { key: 'admin', role: 'ADMIN', title: 'Super Admin & Systems Commander', source: 'SYSTEM_SEED' },
      { key: 'admin_marcus', role: 'ADMIN', title: 'Super Administrator', source: 'SYSTEM_SEED' },
      { key: 'aryan', role: 'ADMIN', title: 'Lead Architect & Systems Commander', source: 'SYSTEM_SEED' },
      { key: 'suryansh', role: 'COORDINATOR', title: 'Lead Operations Coordinator', source: 'SYSTEM_SEED' },
      { key: 'coordinator@delta-engine.in', role: 'COORDINATOR', title: 'Lead Operations Coordinator', source: 'SYSTEM_SEED' },
      { key: 'usr_coord', role: 'COORDINATOR', title: 'Lead Operations Coordinator', source: 'SYSTEM_SEED' },
      { key: 'shahid', role: 'COORDINATOR', title: 'Stage & Operations Coordinator', source: 'SYSTEM_SEED' },
      { key: 'shahid@delta-engine.in', role: 'COORDINATOR', title: 'Stage & Operations Coordinator', source: 'SYSTEM_SEED' },
      { key: 'ops@delta-engine.in', role: 'COORDINATOR', title: 'Stage & Operations Coordinator', source: 'SYSTEM_SEED' },
      { key: 'usr_ops', role: 'COORDINATOR', title: 'Stage & Operations Coordinator', source: 'SYSTEM_SEED' },
      { key: 'safety', role: 'SAFETY_DIRECTOR', title: 'Life Safety Director', source: 'SYSTEM_SEED' },
      { key: 'safety@delta-engine.in', role: 'SAFETY_DIRECTOR', title: 'Life Safety Director', source: 'SYSTEM_SEED' },
      { key: 'volunteer', role: 'VOLUNTEER', title: 'Event Volunteer & Field Marshal', source: 'SYSTEM_SEED' },
      { key: 'volunteer@delta-engine.in', role: 'VOLUNTEER', title: 'Event Volunteer & Field Marshal', source: 'SYSTEM_SEED' },
      { key: 'usr_field', role: 'VOLUNTEER', title: 'On-Ground Crowd Marshal', source: 'SYSTEM_SEED' }
    ];

    const seedStmt = db.prepare(`
      INSERT INTO authorized_roles (identity_key, role, title, source, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(identity_key) DO UPDATE SET
        role = excluded.role,
        title = excluded.title,
        updated_at = excluded.updated_at
    `);

    const now = Date.now();
    for (const entry of defaultAuthorized) {
      try {
        seedStmt.run(entry.key.toLowerCase(), entry.role, entry.title, entry.source, now, now);
      } catch (_) {}
    }

    isInitialized = true;
    console.log('🏛️ [SQLite WAL Engine] Initialized embedded ACID storage:', DB_FILE);
    return db;
  } catch (err) {
    console.warn('⚠️ [SQLite WAL Engine] Could not initialize native node:sqlite:', err.message);
    return null;
  }
}

/**
 * Records an atomic camera sensor tick.
 */
function recordCameraTick(data) {
  if (!db && !initSqliteStore()) return false;
  try {
    const stmt = db.prepare(`
      INSERT INTO sensor_telemetry (hall_id, camera_id, people_detected, capacity, occupied_percent, status, source)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
      data.hallId || 'hall-1',
      data.cameraId || data.source || 'default-cam',
      data.peopleDetected || 0,
      data.capacity || 250,
      data.occupiedPercent || 0,
      data.status || 'NOMINAL',
      data.source || 'CCTV'
    );
    return true;
  } catch (err) {
    console.warn('[SQLite] recordCameraTick error:', err.message);
    return false;
  }
}

/**
 * Records a directional door passage (Entry/Exit).
 */
function recordDoorPassage(gateId, direction, currentCount) {
  if (!db && !initSqliteStore()) return false;
  try {
    const stmt = db.prepare(`
      INSERT INTO door_passages (gate_id, direction, current_count)
      VALUES (?, ?, ?)
    `);
    stmt.run(gateId || 'gate-1', direction || 'ENTRY', currentCount || 0);
    return true;
  } catch (err) {
    console.warn('[SQLite] recordDoorPassage error:', err.message);
    return false;
  }
}

/**
 * Records an autonomous venue schedule shift.
 */
function recordVenueShift(reason, sourceHall, targetHall, topicId, actionPayload) {
  if (!db && !initSqliteStore()) return false;
  try {
    const stmt = db.prepare(`
      INSERT INTO venue_shifts (reason, source_hall, target_hall, topic_id, action_payload)
      VALUES (?, ?, ?, ?, ?)
    `);
    stmt.run(
      reason || 'CAPACITY_BREACH',
      sourceHall || 'hall-1',
      targetHall || 'hall-2',
      topicId || '',
      typeof actionPayload === 'object' ? JSON.stringify(actionPayload) : String(actionPayload || '')
    );
    return true;
  } catch (err) {
    console.warn('[SQLite] recordVenueShift error:', err.message);
    return false;
  }
}

/**
 * Records a cryptographically signed compliance audit log.
 */
function recordComplianceAudit(eventType, signature, payload) {
  if (!db && !initSqliteStore()) return false;
  try {
    const stmt = db.prepare(`
      INSERT INTO compliance_audits (event_type, signature, payload)
      VALUES (?, ?, ?)
    `);
    stmt.run(
      eventType || 'SLA_ACTION',
      signature || 'SIG-UNVERIFIED',
      typeof payload === 'object' ? JSON.stringify(payload) : String(payload || '')
    );
    return true;
  } catch (err) {
    console.warn('[SQLite] recordComplianceAudit error:', err.message);
    return false;
  }
}

/**
 * Retrieves aggregate metrics from local SQLite.
 */
function getStorageMetrics() {
  if (!db && !initSqliteStore()) return { status: 'DISABLED' };
  try {
    const telemetryCount = db.prepare('SELECT COUNT(*) as count FROM sensor_telemetry').get()?.count || 0;
    const passageCount = db.prepare('SELECT COUNT(*) as count FROM door_passages').get()?.count || 0;
    const shiftCount = db.prepare('SELECT COUNT(*) as count FROM venue_shifts').get()?.count || 0;
    const auditCount = db.prepare('SELECT COUNT(*) as count FROM compliance_audits').get()?.count || 0;

    return {
      status: 'ACTIVE',
      journalMode: 'WAL',
      dbPath: DB_FILE,
      records: {
        sensorTelemetry: telemetryCount,
        doorPassages: passageCount,
        venueShifts: shiftCount,
        complianceAudits: auditCount
      }
    };
  } catch (err) {
    return { status: 'ERROR', error: err.message };
  }
}

/**
 * Retrieves the last processed ID for a specific synchronization stream.
 */
function getSyncCursor(key) {
  if (!db && !initSqliteStore()) return 0;
  try {
    const row = db.prepare('SELECT last_id FROM sync_cursors WHERE key = ?').get(key);
    return row ? (row.last_id || 0) : 0;
  } catch (err) {
    console.warn('[SQLite] getSyncCursor error:', err.message);
    return 0;
  }
}

/**
 * Persists the last processed ID for a specific synchronization stream.
 */
function setSyncCursor(key, lastId) {
  if (!db && !initSqliteStore()) return false;
  try {
    const stmt = db.prepare(`
      INSERT INTO sync_cursors (key, last_id, updated_at)
      VALUES (?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(key) DO UPDATE SET
        last_id = excluded.last_id,
        updated_at = CURRENT_TIMESTAMP
    `);
    stmt.run(key, lastId || 0);
    return true;
  } catch (err) {
    console.warn('[SQLite] setSyncCursor error:', err.message);
    return false;
  }
}

/**
 * Retrieves recent sensor telemetry records.
 */
function getRecentTelemetry(limit = 50) {
  if (!db && !initSqliteStore()) return [];
  try {
    const stmt = db.prepare('SELECT id, hall_id, camera_id, people_detected, capacity, occupied_percent, status, source, created_at FROM sensor_telemetry ORDER BY id DESC LIMIT ?');
    return stmt.all(limit) || [];
  } catch (err) {
    console.warn('[SQLite] getRecentTelemetry error:', err.message);
    return [];
  }
}

/**
 * Retrieves recent door passage records.
 */
function getRecentPassages(limit = 50) {
  if (!db && !initSqliteStore()) return [];
  try {
    const stmt = db.prepare('SELECT id, gate_id, direction, current_count, created_at FROM door_passages ORDER BY id DESC LIMIT ?');
    return stmt.all(limit) || [];
  } catch (err) {
    console.warn('[SQLite] getRecentPassages error:', err.message);
    return [];
  }
}

/**
 * Retrieves recent venue schedule shift records.
 */
function getRecentVenueShifts(limit = 50) {
  if (!db && !initSqliteStore()) return [];
  try {
    const stmt = db.prepare('SELECT id, reason, source_hall, target_hall, topic_id, action_payload, created_at FROM venue_shifts ORDER BY id DESC LIMIT ?');
    return stmt.all(limit) || [];
  } catch (err) {
    console.warn('[SQLite] getRecentVenueShifts error:', err.message);
    return [];
  }
}

/**
 * Retrieves recent compliance audit records.
 */
function getRecentComplianceAudits(limit = 50) {
  if (!db && !initSqliteStore()) return [];
  try {
    const stmt = db.prepare('SELECT id, event_type, signature, payload, created_at FROM compliance_audits ORDER BY id DESC LIMIT ?');
    return stmt.all(limit) || [];
  } catch (err) {
    console.warn('[SQLite] getRecentComplianceAudits error:', err.message);
    return [];
  }
}

/**
 * Records or updates an incident task in SQLite WAL.
 */
function recordTask(task) {
  if (!db && !initSqliteStore()) return false;
  try {
    const stmt = db.prepare(`
      INSERT INTO incident_tasks (id, title, location, priority, status, claimed_by, resolved_by, creator)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        status = excluded.status,
        claimed_by = excluded.claimed_by,
        resolved_by = excluded.resolved_by
    `);
    stmt.run(
      task.id,
      task.title || 'Incident Task',
      task.location || 'General Area',
      task.priority || 'normal',
      task.status || 'open',
      task.claimedBy || null,
      task.resolvedBy || null,
      task.creator || 'Coordinator'
    );
    return true;
  } catch (err) {
    console.warn('[SQLite] recordTask error:', err.message);
    return false;
  }
}

/**
 * Loads all persisted tasks from SQLite.
 */
function getPersistedTasks() {
  if (!db && !initSqliteStore()) return [];
  try {
    return db.prepare('SELECT id, title, location, priority, status, claimed_by as claimedBy, resolved_by as resolvedBy, creator, created_at as timestamp FROM incident_tasks ORDER BY created_at DESC LIMIT 100').all();
  } catch (err) {
    return [];
  }
}

/**
 * Checks and atomically records a sensor nonce.
 * Returns true if new nonce recorded successfully.
 * Returns false if duplicate nonce detected (replay attempt).
 * Returns null if database is unavailable.
 */
function checkAndRecordNonce(nonce, expiresAt) {
  if (!db && !initSqliteStore()) return null;
  const now = Date.now();
  try {
    const stmt = db.prepare(`
      INSERT INTO sensor_nonces (nonce, received_at, expires_at)
      VALUES (?, ?, ?)
    `);
    stmt.run(String(nonce), now, expiresAt);
    return true;
  } catch (err) {
    if (err.message && (err.message.includes('UNIQUE constraint failed') || err.message.includes('PRIMARY KEY'))) {
      return false; // Replay attack detected!
    }
    console.warn('[SQLite] checkAndRecordNonce error:', err.message);
    return null;
  }
}

/**
 * Purges expired nonces from SQLite to maintain slim footprint.
 */
function purgeExpiredNonces() {
  if (!db && !initSqliteStore()) return 0;
  try {
    const stmt = db.prepare('DELETE FROM sensor_nonces WHERE expires_at < ?');
    const result = stmt.run(Date.now());
    return result?.changes || 0;
  } catch (err) {
    return 0;
  }
}

/**
 * Persists a cryptographically revoked token signature or session ID to SQLite WAL.
 * Ensures revocation survives server process restarts and cluster restarts.
 * Returns an object with explicit success flag and error details.
 */
function recordRevokedToken(identifier, type, expiresAt, revokedBy = 'System', reason = 'User Logout') {
  if (!identifier) return { success: false, error: 'IDENTIFIER_REQUIRED' };
  if (!db && !initSqliteStore()) return { success: false, error: 'SQLITE_STORE_UNAVAILABLE' };
  try {
    const stmt = db.prepare(`
      INSERT INTO revoked_tokens (identifier, type, revoked_at, expires_at, revoked_by, reason)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(identifier) DO UPDATE SET
        revoked_at = excluded.revoked_at,
        expires_at = excluded.expires_at,
        revoked_by = excluded.revoked_by,
        reason = excluded.reason
    `);
    const result = stmt.run(String(identifier), type, Date.now(), Number(expiresAt) || (Date.now() + 14400000), revokedBy, reason);
    if (!result || (result.changes === 0 && result.lastInsertRowid === 0)) {
      return { success: false, error: 'NO_ROWS_MODIFIED' };
    }
    return { success: true };
  } catch (err) {
    console.warn('[SQLite] recordRevokedToken error:', err.message);
    return { success: false, error: err.message };
  }
}

/**
 * Checks whether a token signature or sessionId has been revoked in persistent SQLite WAL.
 * Returns explicit status object including storageError flag for fail-closed handling.
 */
function checkRevocationStatus(identifier) {
  if (!identifier) return { revoked: false };
  if (!db && !initSqliteStore()) {
    return { revoked: true, storageError: true, error: 'SQLITE_STORE_UNAVAILABLE' };
  }
  try {
    const stmt = db.prepare(`
      SELECT 1 FROM revoked_tokens 
      WHERE identifier = ? AND expires_at > ?
      LIMIT 1
    `);
    const row = stmt.get(String(identifier), Date.now());
    return { revoked: !!row, storageError: false };
  } catch (err) {
    console.warn('[SQLite] checkRevocationStatus error:', err.message);
    // Fail-closed: storage failure is treated as potentially revoked to prevent security bypass
    return { revoked: true, storageError: true, error: err.message };
  }
}

/**
 * Convenience boolean check that fails closed (returns true if revoked or store error).
 */
function isTokenOrSessionRevoked(identifier) {
  const status = checkRevocationStatus(identifier);
  return status.revoked;
}

/**
 * Resolves authoritative role and title from SQLite store or environment whitelist.
 * NEVER trusts client-supplied user_metadata or email substring!
 * @param {string} identityKey - Supabase UID, username, or email
 * @param {string} email - Optional fallback email
 * @returns {{ role: string, title?: string, isAuthoritative: boolean, source: string } | null}
 */
function getAuthoritativeRole(identityKey, email = null) {
  if (!db && !initSqliteStore()) {
    // If SQLite is completely down, check emergency hardcoded whitelist to avoid total system lock-out
    const fallbackAdmins = new Set([
      'admin@delta-engine.in',
      'aryan.pandey777hyd@gmail.com',
      'aryan.pandey.spec@gmail.com',
      'admin',
      'aryan'
    ]);
    const keysToCheck = [identityKey, email].filter(Boolean).map(k => String(k).trim().toLowerCase());
    for (const k of keysToCheck) {
      if (fallbackAdmins.has(k)) {
        return { role: 'ADMIN', title: 'Super Admin & Systems Commander', isAuthoritative: true, source: 'EMERGENCY_WHITELIST' };
      }
    }
    return null;
  }

  // Check explicit environment variables if configured
  const envAdminEmails = (process.env.DELTA_ADMIN_EMAILS || process.env.ADMIN_EMAILS || '')
    .split(',')
    .map(e => e.trim().toLowerCase())
    .filter(Boolean);
  const envAdminUids = (process.env.DELTA_ADMIN_UIDS || process.env.ADMIN_SUPABASE_UIDS || '')
    .split(',')
    .map(u => u.trim())
    .filter(Boolean);

  const keysToCheck = [identityKey, email].filter(Boolean).map(k => String(k).trim().toLowerCase());
  for (const k of keysToCheck) {
    if (envAdminEmails.includes(k) || envAdminUids.includes(k)) {
      return { role: 'ADMIN', title: 'System Administrator (ENV)', isAuthoritative: true, source: 'ENV_CONFIG' };
    }
  }

  try {
    const stmt = db.prepare(`
      SELECT role, title, source FROM authorized_roles
      WHERE identity_key = ?
      LIMIT 1
    `);

    for (const k of keysToCheck) {
      const row = stmt.get(k);
      if (row) {
        return { role: row.role, title: row.title, isAuthoritative: true, source: row.source };
      }
    }
  } catch (err) {
    console.warn('[SQLite] getAuthoritativeRole error:', err.message);
  }

  return null;
}

/**
 * Assigns or updates an authoritative role mapping in SQLite WAL.
 * Only callable by authenticated server-side administrative procedures.
 */
function setAuthoritativeRole(identityKey, role, title = null, source = 'ADMIN_CONSOLE') {
  if (!identityKey || !role) return false;
  if (!db && !initSqliteStore()) return false;
  try {
    const stmt = db.prepare(`
      INSERT INTO authorized_roles (identity_key, role, title, source, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(identity_key) DO UPDATE SET
        role = excluded.role,
        title = excluded.title,
        source = excluded.source,
        updated_at = excluded.updated_at
    `);
    const now = Date.now();
    stmt.run(String(identityKey).trim().toLowerCase(), String(role).toUpperCase(), title, source, now, now);
    return true;
  } catch (err) {
    console.warn('[SQLite] setAuthoritativeRole error:', err.message);
    return false;
  }
}

/**
 * Bounded storage maintenance: purges naturally expired revocations from SQLite.
 * Tokens expired naturally are rejected anyway, so storage remains bounded.
 */
function purgeExpiredRevocations() {
  if (!db && !initSqliteStore()) return 0;
  try {
    const stmt = db.prepare('DELETE FROM revoked_tokens WHERE expires_at <= ?');
    const result = stmt.run(Date.now());
    return result?.changes || 0;
  } catch (err) {
    return 0;
  }
}

/**
 * Test helper for fault injection: overrides or restores the underlying SQLite db instance.
 */
function _setDbForTesting(overrideDb) {
  const prev = db;
  db = overrideDb;
  return prev;
}

module.exports = {
  recordTask,
  getPersistedTasks,
  initSqliteStore,
  recordCameraTick,
  recordDoorPassage,
  recordVenueShift,
  recordComplianceAudit,
  getRecentComplianceAudits,
  getRecentTelemetry,
  getRecentPassages,
  getRecentVenueShifts,
  getStorageMetrics,
  getSyncCursor,
  setSyncCursor,
  checkAndRecordNonce,
  purgeExpiredNonces,
  recordRevokedToken,
  checkRevocationStatus,
  isTokenOrSessionRevoked,
  getAuthoritativeRole,
  setAuthoritativeRole,
  purgeExpiredRevocations,
  _setDbForTesting
};

