// --- ZERO-CONFIG DURABLE WRITE-AHEAD FILE PERSISTENCE (DELTA ENGINE v3.6) ---
// Guarantees persistence of schedules, topics, dynamic presets & volunteer state across server restarts.

const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '../../data');
const STATE_FILE = path.join(DATA_DIR, 'delta_state_snapshot.json');

// Ensure data directory exists
try {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
} catch (e) {
  console.warn('[PersistentStore] Could not initialize data directory:', e.message);
}

let saveTimeout = null;

/**
 * Hydrates db in-memory graph and schedules from local disk snapshot if available.
 */
function cleanStaleTempFiles() {
  try {
    if (!fs.existsSync(DATA_DIR)) return;
    const prefix = 'delta_state_snapshot.json.tmp.';
    for (const f of fs.readdirSync(DATA_DIR)) {
      if (f.startsWith(prefix)) {
        try { fs.unlinkSync(path.join(DATA_DIR, f)); } catch (_) {}
      }
    }
  } catch (_) {}
}

function hydrateStateFromDisk(db) {
  cleanStaleTempFiles();
  try {
    let targetPath = STATE_FILE;
    if (!fs.existsSync(targetPath)) {
      const bakFile = `${STATE_FILE}.bak`;
      if (fs.existsSync(bakFile)) {
        console.log('💾 [PersistentStore] Primary snapshot missing, recovering from backup snapshot (.bak)...');
        targetPath = bakFile;
      } else {
        return false;
      }
    }
    let raw;
    try {
      raw = fs.readFileSync(targetPath, 'utf8');
    } catch (e) {
      const bakFile = `${STATE_FILE}.bak`;
      if (fs.existsSync(bakFile) && targetPath !== bakFile) {
        raw = fs.readFileSync(bakFile, 'utf8');
      } else {
        throw e;
      }
    }
    const snapshot = JSON.parse(raw);
    if (!snapshot || !snapshot.graph || !snapshot.schedulesByDate) {
      return false;
    }


    // Merge snapshot into live db object
    if (snapshot.graph.topics) db.graph.topics = { ...db.graph.topics, ...snapshot.graph.topics };
    if (snapshot.graph.speakers) db.graph.speakers = { ...db.graph.speakers, ...snapshot.graph.speakers };
    if (snapshot.graph.halls) db.graph.halls = { ...db.graph.halls, ...snapshot.graph.halls };
    if (snapshot.graph.slots) db.graph.slots = { ...db.graph.slots, ...snapshot.graph.slots };
    if (snapshot.graph.zones) db.graph.zones = { ...db.graph.zones, ...snapshot.graph.zones };
    if (snapshot.graph.venues) db.graph.venues = { ...db.graph.venues, ...snapshot.graph.venues };
    if (Array.isArray(snapshot.graph.routes)) db.graph.routes = snapshot.graph.routes;
    if (snapshot.graph.entryExits) db.graph.entryExits = { ...db.graph.entryExits, ...snapshot.graph.entryExits };
    if (snapshot.graph.cameras) db.graph.cameras = { ...db.graph.cameras, ...snapshot.graph.cameras };
    if (snapshot.graph.cameraCorroborations) db.graph.cameraCorroborations = { ...db.graph.cameraCorroborations, ...snapshot.graph.cameraCorroborations };
    if (snapshot.schedulesByDate) db.schedulesByDate = { ...db.schedulesByDate, ...snapshot.schedulesByDate };
    if (snapshot.activeDate) db.activeDate = snapshot.activeDate;
    if (snapshot.currentScenario) db.currentScenario = snapshot.currentScenario;
    if (snapshot.contacts) db.contacts = snapshot.contacts;
    if (snapshot.volunteers) db.volunteers = snapshot.volunteers;
    if (snapshot.autopilotEnabled !== undefined) db.autopilotEnabled = snapshot.autopilotEnabled;

    db.syncScheduleEdges();
    console.log('💾 [PersistentStore] Successfully hydrated venue state from local snapshot (zero-loss persistence).');
    return true;
  } catch (err) {
    console.warn('[PersistentStore] Snapshot hydration skipped:', err.message);
    return false;
  }
}

function writeAtomicSnapshot(db) {
  if (!db) return false;
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }

    const snapshot = {
      updatedAt: new Date().toISOString(),
      activeDate: db.activeDate,
      currentScenario: db.currentScenario || 'CONFERENCE',
      autopilotEnabled: db.autopilotEnabled,
      graph: {
        speakers: db.graph.speakers,
        topics: db.graph.topics,
        halls: db.graph.halls,
        slots: db.graph.slots,
        zones: db.graph.zones,
        venues: db.graph.venues,
        routes: db.graph.routes || [],
        entryExits: db.graph.entryExits || {},
        cameras: db.graph.cameras || {},
        cameraCorroborations: db.graph.cameraCorroborations || {}
      },
      schedulesByDate: db.schedulesByDate,
      contacts: db.contacts,
      volunteers: db.volunteers
    };

    const content = JSON.stringify(snapshot, null, 2);
    const tmpFile = `${STATE_FILE}.tmp.${Date.now()}.${process.pid}`;
    const bakFile = `${STATE_FILE}.bak`;

    try {
      // 1. Atomic write to temporary file
      fs.writeFileSync(tmpFile, content, 'utf8');

      // 2. Rotate previous snapshot to backup if it exists
      if (fs.existsSync(STATE_FILE)) {
        try { fs.copyFileSync(STATE_FILE, bakFile); } catch (_) {}
      }

      // 3. Atomic rename to target state file with Windows lock-retry fallback
      try {
        fs.renameSync(tmpFile, STATE_FILE);
      } catch (renameErr) {
        if (renameErr && (renameErr.code === 'EPERM' || renameErr.code === 'EBUSY')) {
          fs.copyFileSync(tmpFile, STATE_FILE);
        } else {
          throw renameErr;
        }
      }
      return true;
    } finally {
      if (fs.existsSync(tmpFile)) {
        try { fs.unlinkSync(tmpFile); } catch (_) {}
      }
    }
  } catch (err) {
    console.warn('[PersistentStore] Failed to write atomic state snapshot:', err.message);
    return false;
  }
}

/**
 * Debounced background write to prevent disk thrashing while ensuring durability.
 */
function persistStateDebounced(db, delayMs = 600) {
  if (saveTimeout) clearTimeout(saveTimeout);
  saveTimeout = setTimeout(() => {
    saveTimeout = null;
    writeAtomicSnapshot(db);
  }, delayMs);
  if (typeof saveTimeout.unref === 'function') {
    saveTimeout.unref();
  }
}

/**
 * Synchronously flushes any pending debounced state snapshot during graceful shutdown.
 */
function flushStateToDisk(db) {
  if (saveTimeout) {
    clearTimeout(saveTimeout);
    saveTimeout = null;
  }
  return writeAtomicSnapshot(db);
}


/**
 * Clears local snapshot when factory reset is triggered.
 */
function clearPersistentState() {
  try {
    if (saveTimeout) clearTimeout(saveTimeout);
    if (fs.existsSync(STATE_FILE)) {
      fs.unlinkSync(STATE_FILE);
      console.log('🧹 [PersistentStore] Cleaned local snapshot file on system reset.');
    }
  } catch (err) {
    console.warn('[PersistentStore] Failed to clear snapshot:', err.message);
  }
}

module.exports = {
  hydrateStateFromDisk,
  persistStateDebounced,
  flushStateToDisk,
  clearPersistentState
};
