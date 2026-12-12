const assert = require('assert');
const { getOperationalMode, isCloudEgressPermitted, resolveDataProvenance } = require('../backend/components/egressPolicy');
const { dispatchTwilioWhatsApp } = require('../backend/components/twilioDispatcher');
const { sendRealEmailWithResend } = require('../backend/components/supabaseEmailIntegrator');
const { generateVenueVoiceAnnouncement } = require('../backend/components/voiceAnnouncer');

async function run() {
  const prevDelta = process.env.DELTA_MODE;
  const prevShadow = process.env.SHADOW_MODE;
  const prevDemo = process.env.DEMO_MODE;

  try {
    // 1. Default unconfigured mode preserves OPERATIONAL behavior
    delete process.env.DELTA_MODE;
    delete process.env.SHADOW_MODE;
    delete process.env.DEMO_MODE;
    assert.strictEqual(getOperationalMode(), 'OPERATIONAL');
    assert.strictEqual(isCloudEgressPermitted('Twilio').permitted, true);

    // 2. Invalid/conflicting flags fail safely to DEMO_MODE
    process.env.DELTA_MODE = 'INVALID_MODE_XYZ';
    assert.strictEqual(getOperationalMode(), 'DEMO_MODE');
    assert.strictEqual(isCloudEgressPermitted('Twilio').permitted, false);
    assert.strictEqual(resolveDataProvenance().isSynthetic, true);

    delete process.env.DELTA_MODE;
    process.env.SHADOW_MODE = 'true';
    process.env.DEMO_MODE = 'true';
    assert.strictEqual(getOperationalMode(), 'DEMO_MODE');

    // 3. SHADOW_MODE blocks outbound action dispatches while allowing non-action reads
    delete process.env.DEMO_MODE;
    process.env.SHADOW_MODE = 'true';
    assert.strictEqual(getOperationalMode(), 'SHADOW_MODE');
    assert.strictEqual(isCloudEgressPermitted('Twilio').permitted, false);
    assert.strictEqual(isCloudEgressPermitted('Resend').permitted, false);
    assert.strictEqual(isCloudEgressPermitted('ElevenLabs').permitted, false);
    assert.strictEqual(isCloudEgressPermitted('Gemini').permitted, true);

    // 4. Verify dispatchers honor egress policy cleanly
    const waRes = await dispatchTwilioWhatsApp({ recipientName: 'Test', phoneNumber: '+919999999999', messageText: 'Ping' });
    assert.strictEqual(waRes.success, true);
    assert.strictEqual(waRes.isShadow, true);

    const mailRes = await sendRealEmailWithResend({ to: 'test@example.com', subject: 'Test', html: '<p>Test</p>' });
    assert.strictEqual(mailRes.success, true);
    assert.strictEqual(mailRes.isShadow, true);

    const paRes = await generateVenueVoiceAnnouncement('Unique shadow policy test ' + Date.now());
    assert.strictEqual(paRes.success, true);
    assert.strictEqual(paRes.isShadow, true);

    console.log('EGRESS_POLICY_TEST: ALL 13 ASSERTIONS PASSED');
  } finally {
    if (prevDelta === undefined) delete process.env.DELTA_MODE; else process.env.DELTA_MODE = prevDelta;
    if (prevShadow === undefined) delete process.env.SHADOW_MODE; else process.env.SHADOW_MODE = prevShadow;
    if (prevDemo === undefined) delete process.env.DEMO_MODE; else process.env.DEMO_MODE = prevDemo;
  }
}

run().catch(err => {
  console.error(err);
  process.exit(1);
});
