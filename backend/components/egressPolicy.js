// --- GLOBAL CLOUD EGRESS & OPERATING MODE POLICY ENGINE ---
// Governs outbound network boundaries and server-enforced data provenance.

/**
 * Returns current system operational mode:
 * - DEMO_MODE: Synthetic data only, 100% blocked cloud egress (Twilio, Resend, ElevenLabs, Groq).
 * - SHADOW_MODE: Real sensor ingestion, 100% disabled actions/dispatches (no door, SMS, email, PA).
 * - OPERATIONAL: Live production pilot with verified operator credentials.
 */
const VALID_MODES = new Set(['DEMO_MODE', 'SHADOW_MODE', 'OPERATIONAL']);

function getOperationalMode() {
  if (process.env.DELTA_MODE) {
    const candidate = String(process.env.DELTA_MODE).trim().toUpperCase();
    if (VALID_MODES.has(candidate)) {
      return candidate;
    }
    console.warn(`[EgressPolicy] ⚠️ Invalid DELTA_MODE "${process.env.DELTA_MODE}" detected! Failing safely to closed DEMO_MODE.`);
    return 'DEMO_MODE';
  }

  // Conflict & Ambiguity Resolution: if multiple conflicting environment flags are set, fail safely to DEMO_MODE
  if (process.env.SHADOW_MODE === 'true' && process.env.DEMO_MODE === 'true') {
    console.warn('[EgressPolicy] ⚠️ Conflicting environment flags: Both SHADOW_MODE and DEMO_MODE are true! Failing safely to DEMO_MODE.');
    return 'DEMO_MODE';
  }

  if (process.env.SHADOW_MODE === 'true') return 'SHADOW_MODE';
  if (process.env.DEMO_MODE === 'true') return 'DEMO_MODE';
  return 'OPERATIONAL'; // Preserve live operational behavior unless DEMO_MODE / SHADOW_MODE is explicitly enabled
}

/**
 * Evaluates whether outbound cloud egress is permitted for a given service.
 * @param {string} serviceName - e.g. 'Twilio', 'Resend', 'ElevenLabs', 'Groq', 'Gemini', 'Supabase'
 * @returns {{ permitted: boolean, mode: string, reason?: string }}
 */
function isCloudEgressPermitted(serviceName) {
  const mode = getOperationalMode();

  if (mode === 'DEMO_MODE') {
    return {
      permitted: false,
      mode,
      reason: `DEMO_MODE active: Outbound cloud call to ${serviceName} blocked by policy. Mock service engaged.`
    };
  }

  if (mode === 'SHADOW_MODE') {
    // In SHADOW mode, all outbound actuation, messaging and PA broadcast systems are blocked.
    const isActionOrDispatch = ['Twilio', 'Resend', 'ElevenLabs', 'WhatsApp', 'Email', 'PA_Voice', 'DoorRelease', 'PhysicalAction'].includes(serviceName);
    if (isActionOrDispatch) {
      return {
        permitted: false,
        mode,
        reason: `SHADOW_MODE active: Outbound dispatch to ${serviceName} suppressed. Operational actions disabled.`
      };
    }
  }

  return { permitted: true, mode };
}

/**
 * Computes server-governed data provenance.
 * Clients cannot manipulate the synthetic/shadow flag.
 * @param {string} sourceHint - Ingress source identifier
 * @param {string|null} verifiedRole - Server-verified role of requesting session
 * @returns {{ isSynthetic: boolean, isShadow: boolean, provenance: string }}
 */
function resolveDataProvenance(sourceHint = 'FIELD_SENSOR', verifiedRole = null) {
  const mode = getOperationalMode();

  if (mode === 'DEMO_MODE') {
    return {
      isSynthetic: true,
      isShadow: false,
      provenance: 'SYNTHETIC_DEMO'
    };
  }

  if (mode === 'SHADOW_MODE') {
    return {
      isSynthetic: false,
      isShadow: true,
      provenance: 'SHADOW_FIELD_OBSERVATION'
    };
  }

  // In OPERATIONAL mode, only verified Admins running explicit simulation endpoints can flag synthetic
  if (verifiedRole === 'ADMIN' && (sourceHint === 'SIMULATION' || sourceHint === 'TEST_RUNNER')) {
    return {
      isSynthetic: true,
      isShadow: false,
      provenance: 'ADMIN_CONTROLLED_SIMULATION'
    };
  }

  return {
    isSynthetic: false,
    isShadow: false,
    provenance: 'LIVE_FIELD_INGRESS'
  };
}

module.exports = {
  VALID_MODES,
  getOperationalMode,
  isCloudEgressPermitted,
  resolveDataProvenance
};
