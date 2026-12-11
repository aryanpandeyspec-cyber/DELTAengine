# DELTA ENGINE — OPERATOR RUNBOOK
**Standard Operating Procedures (SOP) for Central Command & Field Personnel**
*Document Version: 1.1.0 (Pre-Field-Test Gate: Software Decision-Support Only)*
*Reviewers: Shahid Uddin Shaik, Aryan Pandey, Suryansh Singh (DELTA Operations Team)*

---

## 1. Safety Boundary & Operating Principle

> [!CAUTION]
> **LIFE-SAFETY BOUNDARY — ZERO PHYSICAL CONTROL:**
> DELTA ENGINE is an advisory decision-support system. It **DOES NOT** physically actuate doors, turnstiles, fire barriers, or emergency egress gates.
> 
> Under the **National Building Code of India (NBC 2016 Part 4 / BIS SP 73:2023)** and **NFPA 101 Life Safety Code**, all emergency egress gates must remain fail-safe, unhindered, and manually operable at all times. No software calculation (including pressure or optical estimates) may lock, unlock, or barricade physical exits. Physical actuation logic is permanently severed in software (`actuationDisabled: true, advisoryOnly: true`).

> [!IMPORTANT]
> **DEVELOPMENT REFERENCES & READINESS BASELINE:**
> - Standards (BIS, NBC, NFPA) and security frameworks (OWASP ASVS 5.0, NIST SP 800-218 SSDF) are utilized strictly as **engineering references and development guidance**; DELTA ENGINE does not hold official statutory certification or accreditation.
> - Automated software checks passed 100% on commit `3fd5336` and review commits on branch `hardening-review`.
> - **No physical hardware or live field validation has occurred.** All benchmarks to date utilized synthetic simulation frames.
> - The next operational gate is a **controlled hardware lab bench trial** with manual ground-truth counts before any venue deployment.

---

## 2. Operating Modes & Data Provenance

DELTA ENGINE enforces three distinct operating modes governed by server-side egress policy:

| Mode | Environment Flag | Egress Policy | Provenance Label | Use Case |
|---|---|---|---|---|
| **DEMO_MODE** *(Default)* | `DELTA_MODE=DEMO_MODE` | 100% blocked outbound cloud (Twilio, Resend, ElevenLabs, Groq, Gemini, Supabase). | `SYNTHETIC_DEMO` | Software audits, synthetic crowd simulations, offline testing. |
| **SHADOW_MODE** | `DELTA_MODE=SHADOW_MODE` | Ingests real field sensor/CCTV feeds; **100% blocks physical actions, dispatches, PA broadcasts, auto schedule shifts**. | `SHADOW_FIELD_OBSERVATION` | Passive observation, camera calibration, crowd density estimation pilot. |
| **OPERATIONAL** | `DELTA_MODE=OPERATIONAL` | Supervised operations with human coordinator sign-off required for alerts. | `LIVE_FIELD_INGRESS` | Supervised event operations with trained safety lead. |

> [!IMPORTANT]
> **FAIL-SAFE RESOLUTION:** If environment settings conflict (e.g. `SHADOW_MODE=true` and `DEMO_MODE=true`) or an unrecognized value is passed (e.g. `DELTA_MODE=OPRATIONAL`), the system **automatically fails closed to DEMO_MODE**.

---

## 3. Standard Operating Procedures

### SOP-01: System Cold Start & Verification
1. Open terminal on the edge controller node.
2. Confirm operating mode:
   ```bash
   # For passive field trial:
   export DELTA_MODE=SHADOW_MODE
   # For synthetic lab test:
   export DELTA_MODE=DEMO_MODE
   ```
3. Start the server daemon:
   ```bash
   node backend/server.js
   ```
4. Verify the top banner displays:
   - Web Dashboard (`http://127.0.0.1:3000`): Neubrutalist banner showing `MODE: SHADOW_MODE` or `MODE: DEMO_MODE`.
   - SQLite WAL status: `🏛️ [SQLite WAL Engine] Initialized embedded ACID storage`.
   - Egress status: `[Supabase Egress Guard] DEMO_MODE active: Outbound cloud call blocked`.

### SOP-02: Sensor Freshness & Stale Ingress Failover
1. Navigate to `http://127.0.0.1:3000/api/sensors/health` or check the CCTV Perception HUD.
2. If any camera or gate reports `isStale: true` (>20 seconds without a fresh packet):
   - The status automatically transitions to `STALE_UNKNOWN`.
   - Density calculation switches to conservative fallback capacity.
   - Field Marshal must be notified via Walkie-Talkie to check the physical sensor node / camera Wi-Fi link.
3. If sensor hardware is disconnected:
   - System preserves the last valid count with timestamp.
   - Volunteers manually submit headcounts via `/volunteer.html` (Manual Clicker).

### SOP-03: Barricade Pressure Advisory Surge Handling
1. If a door sensor reports a pressure advisory (`>8.5 PSI`):
   - **Advisory Trigger:** UI displays a red flashing alert `PRESSURE SURGE ADVISORY`.
   - **Software Action:** **ZERO hardware actuation.** Physical locking is disabled.
   - **Operator Action:**
     1. Verify the zone via CCTV HUD (`#btn-open-cctv`).
     2. Radio the on-ground Safety Marshal at the respective gate (e.g., Gate A).
     3. Safety Marshal visually confirms physical crowd pressure and manually opens physical egress or deploys stanchions.
     4. Coordinator logs resolution via `POST /api/audit/supervisor-action`.

### SOP-04: Network Loss & Reconnect Handling
1. **Venue Internet Disruption:**
   - DELTA ENGINE runs 100% offline via local SQLite Write-Ahead Logging (`delta_engine.sqlite`).
   - All door clicks, camera ticks, and tasks persist locally.
   - Outbox sync worker queues telemetry records in SQLite.
2. **Internet Recovery:**
   - Autonomous Outbox Sync Worker reconciles queued ticks to Supabase using monotonic cursor checkpoints (`sync_cursors`).
   - Zero duplicated records or dropped counts.
3. **Browser / Mobile Reconnection:**
   - WebSockets automatically poll and reconnect with exponential backoff.
   - On reconnection, the client issues `INIT_STATE` request and resynchronizes full UI state.

### SOP-05: Emergency Safe Shutdown
1. To gracefully terminate the DELTA ENGINE edge node without data loss:
   ```bash
   # Send SIGINT / SIGTERM
   Ctrl+C
   ```
2. SQLite WAL checkpoints pending transactions into the main database file automatically.
3. Persistent store flushes venue graph snapshot to `backend/data/venue_state.json`.
4. Nonce replay store remains intact in `delta_engine.sqlite` for the next session boot.

---

## 4. Persona Access Control Summary

| Persona | Permitted Surfaces | Restrictions |
|---|---|---|
| **Public / Signage** | `/signage.html`, `/api/health`, `/api/rooms` | Pure schedule & hall names. Zero PII, zero tasks, zero phone numbers. |
| **Field Marshal (Volunteer)** | `/volunteer.html`, `/api/tasks`, `/api/messages`, `/api/volunteer/sos` | Headcount increment, SOS dispatch, mesh chat. No proposal generation or admin resets. |
| **Safety Staff** | `/api/compliance/*`, `/api/gemini/audit`, `/api/cctv/*` | Egress compliance audits, CCTV HUD, dynamic safety evaluation. |
| **Operations Coordinator** | `index.html`, `/api/schedule/*`, `/api/simulate/*`, `/api/tasks/*` | Schedule proposals, speaker delay simulation, task dispatching. |
| **Super Administrator** | `admin.html`, `/api/admin/*`, `/api/reset`, `/api/security/*` | Autopilot override, session revocation, scenario switches. |
