# DELTA ENGINE — EMPIRICAL SHADOW-MODE PILOT & VALIDATION PROTOCOL
**Document Version:** 1.0.0  
**Target Environment:** Isolated Venue LAN / Controlled Laboratory Testbed  
**Classification:** Operational Safety Standard Operating Procedure (SOP)

---

## 1. Executive Summary & Purpose

This protocol establishes the rigorous, empirical validation procedure for transitioning **DELTA ENGINE** from a simulated hackathon prototype into a validated, advisory-only crowd intelligence system. 

In accordance with strict life-safety engineering principles and feedback from peer reviews:
1. **Decoupled Actuation:** Software heuristics (e.g. optical movement, estimated density, synthetic pressure thresholds) **must never** directly actuate physical doors, gates, or life-safety hardware. All system signals are classified as **Advisory Only**.
2. **Human-in-the-Loop Authority:** Automated schedule shifting and crowd re-routing recommendations require explicit human coordinator sign-off (`POST /api/schedule/proposals/:id/approve`) prior to execution.
3. **Statutory Occupancy Baseline:** Occupant load limits and exit capacities cannot be calculated from simplistic area heuristics (e.g. `area / 15 sq ft`). Permitted occupant loads must be derived directly from venue architectural plans approved under the **National Building Code of India (NBC 2016, Part 4: Fire & Life Safety)** and **NFPA-101**.

---

## 2. Validation Architecture & System Boundary

```mermaid
flowchart TD
    subgraph Ground Truth Observation
        A[Physical Venue Entry / Exit] -->|Manual Double-Clicker Tally| B[Human Ground Truth Count]
        A -->|480p/1080p CCTV Camera| C[DELTA Edge Perception]
        A -->|Optical Beam Sensors| D[DELTA Turnstile Mesh]
    end

    subgraph DELTA Engine In-Memory & Edge WAL
        C -->|Raw Headcount Stream| E[Edge Perception Filter & Fusion]
        D -->|Passage Pulses| E
        E -->|Net Occupancy Vector| F[(Local SQLite WAL Master)]
    end

    subgraph Advisory & Recommendation Boundary
        F --> G{Threshold Evaluator}
        G -->|Near Capacity / Surge| H[Generate Staged Proposal]
        H -->|Status: PENDING_APPROVAL| I[Coordinator Approval Queue]
        I -->|Human Review: APPROVED| J[Broadcast Advisory to Marshals]
        I -->|Human Review: REJECTED| K[Log Dismissal to Forensic Audit]
        G -.->|BLOCKED| L[Direct Door / Hardware Actuator]
    end

    style L fill:#ff4d4d,stroke:#990000,stroke-width:2px,color:#fff
    style I fill:#2b7fff,stroke:#0044cc,stroke-width:2px,color:#fff
    style J fill:#22c55e,stroke:#15803d,stroke-width:2px,color:#fff
```

---

## 3. Phase 1: Controlled Laboratory Benchmark (Optical & Sensor Baseline)

### 3.1 Objective
Quantify camera-based edge vision (MobileNet / YOLO) and optical sensor accuracy against ground-truth manual counts under controlled lighting, occlusion, and crowd density.

### 3.2 Environmental Test Matrix

| Test Run | Illumination (Lux) | Target Density ($\text{pax/m}^2$) | Flow Dynamics | Duration | Min Samples |
|---|---|---|---|---|---|
| **RUN-A1** | Low (~100 lux, dimmed hall) | Free Flow ($< 0.5$) | Unidirectional | 15 min | 150 events |
| **RUN-A2** | Standard (~350 lux, office) | Dense ($1.0 - 2.0$) | Bidirectional | 15 min | 300 events |
| **RUN-A3** | High Glare (~800 lux, direct light)| Surge ($> 3.0$) | Chokepoint surge | 15 min | 500 events |
| **RUN-A4** | Mixed / Dynamic (Strobe/Spot) | Stagnant / Lingering | Entrance loitering | 15 min | 200 events |

### 3.3 Required Metrics & Acceptance Criteria
For each run, calculate:
- **Ground Truth Count ($G_t$):** Two independent human stewards tallying entries/exits with physical hand clickers. Discrepancy between stewards must be $\le 1.5\%$.
- **System Estimate ($S_t$):** Edge vision headcount logged by DELTA Engine into `sensor_telemetry` table in SQLite.
- **Mean Absolute Percentage Error (MAPE):**
  $$\text{MAPE} = \frac{1}{N} \sum_{t=1}^{N} \left| \frac{G_t - S_t}{G_t} \right| \times 100\%$$
- **Acceptance Thresholds:**
  - Free Flow ($< 0.5\text{ pax/m}^2$): $\text{MAPE} \le 5.0\%$
  - Dense Flow ($1.0 - 2.0\text{ pax/m}^2$): $\text{MAPE} \le 8.0\%$
  - Severe Chokepoint ($> 3.0\text{ pax/m}^2$): $\text{MAPE} \le 12.0\%$
  - False-Positive Loitering Filter: Stationary individuals lingering within 1.5m of the doorway for $> 30\text{s}$ must not trigger continuous incremental counts.

---

## 4. Phase 2: Shadow-Mode Venue Pilot (Non-Intrusive Operational Run)

### 4.1 Deployment Safeguards
1. **Network Isolation:** Server runs bound strictly to `127.0.0.1` or a dedicated non-routable management VLAN. External internet ingress is blocked at the hardware firewall.
2. **Demo Mode Active:** Set `DEMO_MODE=true` in the environment to ensure outbound Twilio and Resend calls are stubbed and recorded locally as `MOCKED_DEMO_DISPATCH` without external delivery.
3. **Read-Only / Human Confirmation Mode:** Autopilot mode is set to `false`. Any schedule or crowd rerouting alerts are staged in `/api/schedule/proposals`.
4. **Hardware Decoupling:** Confirm that no relay, solenoid, or door controller is wired to system signals.

### 4.2 Operating Procedure
- **Station 1 (Safety Lead Console):** Lead coordinator monitors the live twin and the `/api/schedule/proposals` approval queue.
- **Station 2 (Ground Shadow Team):** Two safety stewards patrol designated choke points with physical two-way radios and manual count clickers.
- **Discrepancy Logging:**
  - Whenever DELTA Engine triggers a `ROOM_80_PERCENT` or `ROOM_FULL` proposal, the Lead Coordinator radios the Ground Shadow Team to verify actual physical status before clicking Approve or Reject.
  - Record:
    1. Timestamp of proposal generation.
    2. DELTA estimated occupancy vs Ground Steward confirmed occupancy.
    3. Coordinator action (`APPROVED` vs `REJECTED`).
    4. Operator latency (time from proposal staging to human action).

---

## 5. Phase 3: NBC 2016 Part 4 & Life Safety Compliance Audit

Before deploying DELTA Engine in any capacity at a public event:
1. **Certified Occupant Load:** Obtain the official sanctioned capacity and floor plans from the venue authority and licensed Fire & Life Safety Engineer. Do not use generic square footage rules.
2. **Egress Width Calculations:** Verify that total available exit width meets India's NBC 2016 Part 4 standards (minimum unit exit width of 500 mm per 50 occupants for assembly buildings, with no exit door narrower than 1,000 mm).
3. **Advisory Signage Protocol:** Ensure digital signage and display screens clarify that attendee advisories are informational recommendations, and direct all emergency evacuation instructions to follow on-ground marshals and permanent illuminated exit signs.

---

## 6. Pilot Sign-Off Checklist

- [ ] Edge vision headcount calibrated under ambient and low light ($\text{MAPE} \le 8\%$).
- [ ] Server confirmed bound to `127.0.0.1` (`npm test` and `test:audit` passing 100%).
- [ ] Outbound external integrations validated in `DEMO_MODE` with zero unapproved external network calls.
- [ ] Gate release signal confirmed as simulated advisory only (`actuationDisabled: true`).
- [ ] Human-in-the-loop recommendation workflow tested and verified (`POST /api/schedule/proposals/:id/approve`).
- [ ] Approved occupant loads documented from venue structural blueprints.
