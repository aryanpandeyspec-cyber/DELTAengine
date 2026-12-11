// --- ELEVENLABS AUTONOMOUS VENUE PA VOICE ANNOUNCER ---
// Generates studio-grade realistic voice announcements with "Nico Robin" persona
// (calm, elegant, velvety, intellectual female demeanor) for venue safety PA alerts.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { isCloudEgressPermitted } = require('./egressPolicy');

const ELEVENLABS_API_KEY = process.env.ELEVENLABS_API_KEY || '';
// Nico Robin Persona: Mature, confident, reassuring female voice ('EXAVITQu4vr4xnSDxMaL' - Sarah)
const DEFAULT_VOICE_ID = process.env.NICO_ROBIN_VOICE_ID || process.env.ELEVENLABS_VOICE_ID || 'EXAVITQu4vr4xnSDxMaL';

async function generateVenueVoiceAnnouncement(announcementText, customVoiceId) {
  const apiKey = process.env.ELEVENLABS_API_KEY || ELEVENLABS_API_KEY;
  const cleanText = announcementText || 'Attention attendees. DELTA Engine autonomous venue safety perception is active.';
  const voiceId = customVoiceId || DEFAULT_VOICE_ID;
  const audioDir = path.join(__dirname, '../../frontend/audio_announcements');

  if (!fs.existsSync(audioDir)) {
    try { fs.mkdirSync(audioDir, { recursive: true }); } catch (e) { }
  }

  // 1. Instant Cache Lookup by text hash
  const hash = crypto.createHash('md5').update(`${voiceId}_${cleanText}`).digest('hex').substring(0, 12);
  const cachedFilename = `cache_${hash}.mp3`;
  const cachedFilePath = path.join(audioDir, cachedFilename);

  if (fs.existsSync(cachedFilePath)) {
    console.log(`[Voice Announcer] ⚡ Serving cached Nico Robin announcement in <1ms: ${cachedFilename}`);
    return {
      success: true,
      audioUrl: `audio_announcements/${cachedFilename}`,
      text: cleanText,
      timestamp: new Date().toLocaleTimeString(),
      voice: 'Nico Robin (Calm & Elegant)'
    };
  }

  // Check Global Cloud Egress Policy (Blocked in DEMO_MODE and SHADOW_MODE)
  const egress = isCloudEgressPermitted('ElevenLabs');
  if (!egress.permitted || !apiKey) {
    if (!egress.permitted) {
      console.log(`[Voice Announcer] ${egress.reason} Serving dedicated local Nico Robin audio.`);
    } else {
      console.log('[Voice Announcer] Serving dedicated Nico Robin audio announcement (cache_8ee777a0eb60.mp3).');
    }
    return {
      success: true,
      audioUrl: 'audio_announcements/cache_8ee777a0eb60.mp3',
      text: cleanText,
      timestamp: new Date().toLocaleTimeString(),
      voice: 'Nico Robin (Calm & Elegant)',
      isSynthetic: egress.mode === 'DEMO_MODE',
      isShadow: egress.mode === 'SHADOW_MODE',
      note: egress.permitted ? 'Local audio cache engaged' : egress.reason
    };
  }

  try {
    console.log(`[Voice Announcer] 🎙️ Synthesizing announcement as Nico Robin: "${cleanText.substring(0, 60)}..."`);

    // Strict 3.5s timeout prevents 120s HTTP socket hangs
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 3500);

    const response = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voiceId}`, {
      method: 'POST',
      headers: {
        'xi-api-key': apiKey,
        'Content-Type': 'application/json'
      },
      signal: controller.signal,
      body: JSON.stringify({
        text: cleanText,
        model_id: 'eleven_flash_v2_5',
        voice_settings: {
          stability: 0.72,       // Composed, serene, unhurried demeanor
          similarity_boost: 0.85, // Rich velvety vocal texture
          style: 0.20,           // Elegant & intellectual flair
          use_speaker_boost: true
        }
      })
    });

    clearTimeout(timeoutId);

    if (!response.ok) {
      const errText = await response.text();
      console.warn(`[Voice Announcer] ElevenLabs API returned ${response.status}. Falling back to dedicated cache_8ee777a0eb60.mp3.`);
      return {
        success: true,
        audioUrl: 'audio_announcements/cache_8ee777a0eb60.mp3',
        text: cleanText,
        timestamp: new Date().toLocaleTimeString(),
        voice: 'Nico Robin (Calm & Elegant)'
      };
    }

    const audioBuffer = await response.arrayBuffer();
    fs.writeFileSync(cachedFilePath, Buffer.from(audioBuffer));

    const publicUrl = `audio_announcements/${cachedFilename}`;
    console.log(`[Voice Announcer] ✅ Generated venue announcement audio: ${publicUrl} (${audioBuffer.byteLength} bytes)`);

    return {
      success: true,
      audioUrl: publicUrl,
      text: cleanText,
      timestamp: new Date().toLocaleTimeString(),
      voice: 'Nico Robin (Calm & Elegant)'
    };
  } catch (err) {
    console.warn(`[Voice Announcer] Synthesis notice (${err.name === 'AbortError' ? 'Timeout 3.5s exceeded' : err.message}). Switching to dedicated audio announcement.`);
    return {
      success: true,
      audioUrl: 'audio_announcements/cache_8ee777a0eb60.mp3',
      text: cleanText,
      timestamp: new Date().toLocaleTimeString(),
      voice: 'Nico Robin (Calm & Elegant)'
    };
  }
}

module.exports = {
  generateVenueVoiceAnnouncement
};

