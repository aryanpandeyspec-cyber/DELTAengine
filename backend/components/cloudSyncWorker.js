// --- AUTONOMOUS OUTBOX CLOUD SYNC WORKER (DELTA ENGINE v3.7) ---
// Guarantees seamless synchronization between offline SQLite edge node and Supabase Cloud.
// If venue internet cuts out, telemetry queues in SQLite. When internet returns, it reconciles automatically.

const { supabase } = require('./supabaseDb');
const sqliteStore = require('./sqliteStore');
const { isCloudEgressPermitted } = require('./egressPolicy');

let syncInterval = null;
let isSyncing = false;
let lastSyncSuccess = null;
let lastSyncAttempt = null;
let lastSyncError = null;
let missingTablesDetected = [];
let totalSyncedRecords = 0;
let consecutiveErrors = 0;
let backoffUntil = 0;

let lastSyncedTelemetryId = 0;
let lastSyncedPassageId = 0;
let cursorsLoaded = false;
let syncCycleCounter = 0;
const OUTBOX_BATCH_SIZE = 100;
const SUPABASE_REQUEST_TIMEOUT_MS = 8000;

function withTimeout(promise, ms, label) {
  let timer = null;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(label || `Timeout after ${ms}ms`)), ms);
    if (typeof timer.unref === 'function') timer.unref();
  });
  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

function ensureCursorsLoaded() {
  if (cursorsLoaded) return;
  const db = sqliteStore.initSqliteStore();
  if (!db) return;
  lastSyncedTelemetryId = sqliteStore.getSyncCursor('telemetry') || 0;
  lastSyncedPassageId = sqliteStore.getSyncCursor('door_passage') || 0;
  cursorsLoaded = true;
}

/**
 * Initializes the background cloud outbox sync loop.
 */
function startCloudSyncWorker(intervalMs = 6000) {
  if (syncInterval) return;

  console.log(`☁️ [Cloud Sync Worker] Outbox worker initialized (Interval: ${intervalMs / 1000}s)`);

  syncInterval = setInterval(async () => {
    syncCycleCounter++;
    // Run periodic local WAL & nonce maintenance regardless of cloud egress mode
    if (syncCycleCounter % 10 === 0) {
      try {
        sqliteStore.pruneSyncedHistory();
        sqliteStore.purgeExpiredNonces();
      } catch (_) {}
    }

    const egress = isCloudEgressPermitted('Supabase');
    if (!egress.permitted || isSyncing || !supabase) return;
    if (Date.now() < backoffUntil) return;
    isSyncing = true;
    lastSyncAttempt = new Date().toISOString();

    try {
      const db = sqliteStore.initSqliteStore();
      if (!db) {
        return;
      }

      ensureCursorsLoaded();
      let batchHadError = false;
      let batchSyncedAny = false;

      // 1. Fetch un-synced telemetry ticks
      const unSyncedTelemetry = db.prepare(`
        SELECT id, hall_id, camera_id, people_detected, capacity, occupied_percent, status, source, created_at
        FROM sensor_telemetry
        WHERE id > ?
        ORDER BY id ASC
        LIMIT ?
      `).all(lastSyncedTelemetryId, OUTBOX_BATCH_SIZE);

      if (unSyncedTelemetry && unSyncedTelemetry.length > 0) {
        const rowsToInsert = unSyncedTelemetry.map(row => ({
          hall_id: row.hall_id,
          camera_id: row.camera_id,
          occupancy: row.people_detected,
          capacity: row.capacity,
          occupied_percent: row.occupied_percent,
          status: row.status,
          source: row.source,
          recorded_at: row.created_at
        }));

        const { error } = await withTimeout(
          supabase.from('edge_telemetry_logs').insert(rowsToInsert),
          SUPABASE_REQUEST_TIMEOUT_MS,
          'Supabase telemetry batch sync timeout'
        );

        if (!error) {
          const maxId = unSyncedTelemetry[unSyncedTelemetry.length - 1].id;
          lastSyncedTelemetryId = maxId;
          sqliteStore.setSyncCursor('telemetry', maxId);
          totalSyncedRecords += unSyncedTelemetry.length;
          batchSyncedAny = true;
        } else {
          batchHadError = true;
          lastSyncError = error.message;
          if (/edge_telemetry_logs|PGRST205|does not exist|not found/i.test(String(error.message))) {
            if (!missingTablesDetected.includes('edge_telemetry_logs')) missingTablesDetected.push('edge_telemetry_logs');
          }
        }
      }

      // 2. Fetch un-synced door passages
      const unSyncedPassages = db.prepare(`
        SELECT id, gate_id, direction, current_count, created_at
        FROM door_passages
        WHERE id > ?
        ORDER BY id ASC
        LIMIT ?
      `).all(lastSyncedPassageId, OUTBOX_BATCH_SIZE);

      if (unSyncedPassages && unSyncedPassages.length > 0) {
        const passageRows = unSyncedPassages.map(p => ({
          gate_id: p.gate_id,
          direction: p.direction,
          occupancy: p.current_count,
          recorded_at: p.created_at
        }));

        const { error } = await withTimeout(
          supabase.from('edge_door_logs').insert(passageRows),
          SUPABASE_REQUEST_TIMEOUT_MS,
          'Supabase door batch sync timeout'
        );
        if (!error) {
          const maxPassageId = unSyncedPassages[unSyncedPassages.length - 1].id;
          lastSyncedPassageId = maxPassageId;
          sqliteStore.setSyncCursor('door_passage', maxPassageId);
          totalSyncedRecords += unSyncedPassages.length;
          batchSyncedAny = true;
        } else {
          batchHadError = true;
          lastSyncError = error.message;
          if (/edge_door_logs|PGRST205|does not exist|not found/i.test(String(error.message))) {
            if (!missingTablesDetected.includes('edge_door_logs')) missingTablesDetected.push('edge_door_logs');
          }
        }
      }

      if (batchHadError) {
        consecutiveErrors++;
        const backoffMs = Math.min(60000, intervalMs * Math.pow(2, Math.min(consecutiveErrors, 5)));
        backoffUntil = Date.now() + backoffMs;
      } else {
        consecutiveErrors = 0;
        backoffUntil = 0;
        missingTablesDetected = [];
        if (batchSyncedAny) {
          lastSyncSuccess = new Date().toISOString();
          lastSyncError = null;
        }
      }

    } catch (err) {
      consecutiveErrors++;
      const backoffMs = Math.min(60000, intervalMs * Math.pow(2, Math.min(consecutiveErrors, 5)));
      backoffUntil = Date.now() + backoffMs;
      lastSyncError = err.message;
    } finally {
      isSyncing = false;
    }
  }, intervalMs);

  if (typeof syncInterval.unref === 'function') {
    syncInterval.unref();
  }
}

/**
 * Stops cloud sync loop on shutdown.
 */
function stopCloudSyncWorker() {
  if (syncInterval) {
    clearInterval(syncInterval);
    syncInterval = null;
    console.log('☁️ [Cloud Sync Worker] Outbox worker stopped cleanly.');
  }
}

/**
 * Returns diagnostic metrics for the Cloud Sync Engine.
 */
function getSyncMetrics() {
  ensureCursorsLoaded();
  const egress = isCloudEgressPermitted('Supabase');
  const pending = sqliteStore.getOutboxPendingCounts();
  return {
    engine: 'Outbox-SQLite-to-Supabase',
    enabled: !!supabase,
    egressPermitted: egress.permitted,
    operatingMode: egress.mode,
    isSyncing,
    lastSyncAttempt,
    lastSyncSuccess,
    lastSyncError,
    migrationRequired: missingTablesDetected.length > 0,
    missingTables: missingTablesDetected,
    migrationSqlFile: 'scripts/migrations/001_create_edge_log_tables.sql',
    consecutiveErrors,
    backoffUntil: backoffUntil > Date.now() ? new Date(backoffUntil).toISOString() : null,
    totalSyncedRecords,
    pendingBacklog: {
      telemetry: pending.telemetry,
      passages: pending.passages,
      total: pending.total
    },
    cursors: {
      telemetryId: lastSyncedTelemetryId,
      passageId: lastSyncedPassageId
    }
  };
}

module.exports = {
  startCloudSyncWorker,
  stopCloudSyncWorker,
  getSyncMetrics
};
