const { execFile, spawn } = require('child_process');
const { Readable } = require('stream');

const VALID_YT_ID = /^[a-zA-Z0-9_-]{11}$/;
const STREAM_CACHE_TTL_MS = 15 * 60 * 1000;
const streamCache = new Map();
const inFlightResolutions = new Map();
let cachedFfmpegPath = undefined;

function execFilePromise(cmd, args, timeoutMs = 20000) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        const msg = (stderr || err.message || 'Command failed').trim();
        return reject(new Error(msg));
      }
      resolve({ stdout, stderr });
    });
  });
}

async function resolveFfmpegPath() {
  if (cachedFfmpegPath !== undefined) return cachedFfmpegPath;
  const pythonBins = process.platform === 'win32' ? ['python', 'py'] : ['python3', 'python'];
  for (const py of pythonBins) {
    try {
      const { stdout } = await execFilePromise(py, ['-c', 'import imageio_ffmpeg; print(imageio_ffmpeg.get_ffmpeg_exe())'], 5000);
      const binPath = (stdout || '').trim();
      if (binPath) {
        cachedFfmpegPath = binPath;
        return cachedFfmpegPath;
      }
    } catch (_) {}
  }
  cachedFfmpegPath = 'ffmpeg';
  return cachedFfmpegPath;
}

/**
 * Resolves a real playable YouTube video stream URL and metadata using yt-dlp.
 * Uses strict 11-char ID validation and caches results for 15 minutes so seeking is instant.
 */
async function resolveYouTubeStreamInfo(ytId) {
  if (!ytId || !VALID_YT_ID.test(ytId)) {
    throw new Error('Invalid YouTube video ID');
  }

  const cached = streamCache.get(ytId);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  if (inFlightResolutions.has(ytId)) {
    return inFlightResolutions.get(ytId);
  }

  const resolutionPromise = (async () => {
    const watchUrl = `https://www.youtube.com/watch?v=${ytId}`;
    const ytdlpArgs = [
      '--no-playlist',
      '--no-warnings',
      '--socket-timeout', '12',
      '-f', '18/best[ext=mp4][vcodec^=avc1][height<=480]/bestvideo[ext=mp4][vcodec^=avc1][height<=480]/best[ext=mp4][vcodec^=avc1][height<=720]/bestvideo[ext=mp4][vcodec^=avc1][height<=720]/best[ext=mp4][height<=720]/best[height<=720]/best[width<=720]/best',
      '-j',
      watchUrl
    ];

    const runners = process.platform === 'win32'
      ? [['python', ['-m', 'yt_dlp', ...ytdlpArgs]], ['py', ['-m', 'yt_dlp', ...ytdlpArgs]], ['yt-dlp', ytdlpArgs]]
      : [['python3', ['-m', 'yt_dlp', ...ytdlpArgs]], ['python', ['-m', 'yt_dlp', ...ytdlpArgs]], ['yt-dlp', ytdlpArgs]];

    let rawJson = null;
    let lastError = null;
    for (const [cmd, args] of runners) {
      const attemptArgs = [
        args,
        // Retry with alternate client when transient extraction/format issues occur without overriding binary selection
        [...args.slice(0, -1), '--extractor-args', 'youtube:player_client=android,web', args[args.length - 1]]
      ];
      let stopAll = false;
      for (let attempt = 0; attempt < attemptArgs.length; attempt++) {
        try {
          const { stdout } = await execFilePromise(cmd, attemptArgs[attempt], 25000);
          if (stdout && stdout.trim()) {
            rawJson = stdout.trim().split(/\r?\n/)[0];
            stopAll = true;
            break;
          }
        } catch (err) {
          const isMissingBinary = err.code === 'ENOENT' || /ENOENT/i.test(err.message || '');
          if (!isMissingBinary || !lastError) {
            lastError = err;
          }
          // Skip alternate args on missing binary or definitive video unavailability
          if (isMissingBinary) {
            break;
          }
          if (/Video unavailable|Private video|Sign in to confirm|recording is not available|This video is not available/i.test(err.message)) {
            stopAll = true;
            break;
          }
        }
      }
      if (rawJson || stopAll) break;
    }

    if (!rawJson) {
      throw new Error(lastError?.message || 'Unable to extract playable YouTube video stream');
    }

    const meta = JSON.parse(rawJson);
    const streamUrl = meta.url || meta.manifest_url || '';
    if (!streamUrl) {
      throw new Error('No playable MP4 or video stream found for this YouTube URL');
    }

    const protocol = String(meta.protocol || '').toLowerCase();
    const isHls = protocol.includes('m3u8') || streamUrl.includes('.m3u8');

    const info = {
      ytId,
      title: meta.title || `YouTube Video (${ytId})`,
      duration: Number(meta.duration) || 0,
      isLive: Boolean(meta.is_live),
      isHls,
      ext: meta.ext || 'mp4',
      width: Number(meta.width) || 0,
      height: Number(meta.height) || 0,
      contentLength: Number(meta.filesize || meta.filesize_approx || 0) || 0,
      mimeType: meta.ext === 'webm' ? 'video/webm' : 'video/mp4',
      streamUrl,
      httpHeaders: meta.http_headers || {}
    };

    if (streamCache.size >= 60) {
      const oldestKey = streamCache.keys().next().value;
      if (oldestKey) streamCache.delete(oldestKey);
    }
    streamCache.set(ytId, {
      expiresAt: Date.now() + STREAM_CACHE_TTL_MS,
      data: info
    });
    return info;
  })();

  inFlightResolutions.set(ytId, resolutionPromise);
  try {
    return await resolutionPromise;
  } finally {
    inFlightResolutions.delete(ytId);
  }
}

/**
 * Proxies a resolved YouTube video stream through localhost with HTTP Range support
 * so HTML5 <video> can read same-origin pixels for real COCO-SSD + Pico.js detection.
 */
async function proxyYouTubeVideoStream(ytId, req, res) {
  const info = await resolveYouTubeStreamInfo(ytId);

  if (info.isHls) {
    const ffmpegBin = await resolveFfmpegPath();
    res.status(200);
    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-YouTube-Id', ytId);

    const ff = spawn(ffmpegBin, [
      '-loglevel', 'error',
      '-i', info.streamUrl,
      '-c:v', 'copy',
      '-an',
      '-f', 'mp4',
      '-movflags', 'frag_keyframe+empty_moov+default_base_moof',
      'pipe:1'
    ], { stdio: ['ignore', 'pipe', 'pipe'] });

    ff.stdout.pipe(res);
    ff.stderr.on('data', () => {});
    const cleanupFfmpeg = () => {
      try { ff.kill(); } catch (_) {}
    };
    ff.on('error', (err) => {
      if (!res.headersSent) res.status(502).json({ success: false, error: err.message });
    });
    req.on('close', cleanupFfmpeg);
    res.on('close', cleanupFfmpeg);
    return;
  }

  const controller = new AbortController();
  const abortTimer = setTimeout(() => controller.abort(), 15000);
  req.on('close', () => {
    clearTimeout(abortTimer);
    controller.abort();
  });
  res.on('close', () => clearTimeout(abortTimer));

  const upstreamHeaders = {
    'User-Agent': info.httpHeaders['User-Agent'] || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36'
  };
  if (req.headers.range) {
    upstreamHeaders.Range = req.headers.range;
  }

  let upstream = await fetch(info.streamUrl, {
    headers: upstreamHeaders,
    signal: controller.signal
  });
  clearTimeout(abortTimer);

  // Refresh cached URL once if GoogleVideo CDN link expired (403/410)
  if (upstream.status === 403 || upstream.status === 410) {
    streamCache.delete(ytId);
    const refreshed = await resolveYouTubeStreamInfo(ytId);
    upstream = await fetch(refreshed.streamUrl, {
      headers: upstreamHeaders,
      signal: controller.signal
    });
  }

  if (!upstream.ok && upstream.status !== 206) {
    return res.status(502).json({ success: false, error: `Upstream YouTube CDN returned HTTP ${upstream.status}` });
  }

  res.status(upstream.status);
  res.setHeader('Content-Type', upstream.headers.get('content-type') || info.mimeType || 'video/mp4');
  res.setHeader('Accept-Ranges', upstream.headers.get('accept-ranges') || 'bytes');
  const contentRange = upstream.headers.get('content-range');
  if (contentRange) res.setHeader('Content-Range', contentRange);
  const contentLength = upstream.headers.get('content-length');
  if (contentLength) res.setHeader('Content-Length', contentLength);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-YouTube-Id', ytId);

  if (!upstream.body) {
    return res.end();
  }

  const nodeStream = Readable.fromWeb(upstream.body);
  nodeStream.on('error', () => {
    if (!res.writableEnded) res.end();
  });
  nodeStream.pipe(res);
}

module.exports = {
  VALID_YT_ID,
  resolveYouTubeStreamInfo,
  proxyYouTubeVideoStream
};
