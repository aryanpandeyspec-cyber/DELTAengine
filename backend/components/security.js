// --- SECURITY, SANITIZATION, JWT RBAC & FORENSIC AUDIT TRAIL (DELTA ENGINE v3.6) ---
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const sqliteStore = require('./sqliteStore');

function getOrGenerateJwtSecret() {
  if (process.env.JWT_SECRET) return process.env.JWT_SECRET;
  const secretPath = path.join(__dirname, '../data/.jwt_secret');
  try {
    const dataDir = path.dirname(secretPath);
    if (!fs.existsSync(dataDir)) {
      try { fs.mkdirSync(dataDir, { recursive: true }); } catch (_) {}
    }
    if (fs.existsSync(secretPath)) {
      const saved = fs.readFileSync(secretPath, 'utf8').trim();
      if (saved.length >= 32) return saved;
    }
    const generated = crypto.randomBytes(32).toString('hex');
    try {
      fs.writeFileSync(secretPath, generated, { encoding: 'utf8', mode: 0o600 });
    } catch (_) {}
    return generated;
  } catch (_) {
    // Generate an ephemeral cryptographically random secret in memory rather than using a static constant
    return crypto.randomBytes(32).toString('hex');
  }
}
const JWT_SECRET = getOrGenerateJwtSecret();

/**
 * Escapes HTML characters to prevent Cross-Site Scripting (XSS) attacks.
 * @param {string} str Input string
 * @returns {string} Sanitized string
 */
function escapeHtml(str) {
  if (typeof str !== 'string') return str;
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

/**
 * Simple in-memory Rate Limiter per IP address.
 * Prevents DoS/DDoS spam attacks from crashing the server.
 */
const rateLimitMap = new Map();
const MAX_REQUESTS_PER_MINUTE = 100;

function rateLimiter(req, res, next) {
  // Allow high-frequency sensor, CCTV telemetry & local upload pipeline testing
  if (
    req.path.startsWith('/api/sensors/') || 
    req.path.startsWith('/api/cctv/') || 
    req.path.startsWith('/api/upload') ||
    req.path.startsWith('/api/spatial')
  ) {
    return next();
  }

  const ip = req.ip || req.connection.remoteAddress || '127.0.0.1';
  // Allow local development loopback without throttling
  if (ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1') {
    return next();
  }

  const now = Date.now();
  let clientData = rateLimitMap.get(ip);
  if (!clientData || (now - clientData.startTime > 60000)) {
    clientData = { count: 1, startTime: now };
    rateLimitMap.set(ip, clientData);
    return next();
  }

  clientData.count++;
  if (clientData.count > MAX_REQUESTS_PER_MINUTE) {
    return res.status(429).json({
      error: 'Too Many Requests',
      message: 'Rate limit exceeded. Please wait a minute before sending more actions.'
    });
  }

  next();
}

/**
 * Validates file upload extension and size for document & room blueprint pipeline security.
 * When isOptional is true (e.g. room calibration or parameter re-edit), missing file is accepted.
 */
function validateSlideFile(file, isOptional = false) {
  if (!file) {
    if (isOptional) return { valid: true };
    return { valid: false, error: 'No file provided. Please drop or select a file.' };
  }
  
  const allowedExtensions = ['.pdf', '.pptx', '.ppt', '.txt', '.png', '.jpg', '.jpeg', '.webp', '.svg'];
  const originalName = file.originalname || '';
  const ext = originalName.includes('.') ? originalName.substring(originalName.lastIndexOf('.')).toLowerCase() : '';
  
  if (ext && !allowedExtensions.includes(ext)) {
    return { valid: false, error: `Invalid file format "${ext}". Supported formats: PDF, PPTX, TXT, PNG, JPG, WEBP, SVG.` };
  }

  const MAX_SIZE_BYTES = 20 * 1024 * 1024; // 20 MB max
  if (file.size && file.size > MAX_SIZE_BYTES) {
    return { valid: false, error: 'File size exceeds 20MB limit.' };
  }

  return { valid: true };
}

// =========================================================================
// 🔐 CRYPTOGRAPHIC RFC-7519 JSON WEB TOKEN (JWT) ENGINE (ZERO DEPENDENCY)
// =========================================================================

function base64UrlEncode(str) {
  return Buffer.from(str)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function base64UrlDecode(str) {
  str = str.replace(/-/g, '+').replace(/_/g, '/');
  while (str.length % 4) str += '=';
  return Buffer.from(str, 'base64').toString('utf8');
}

const SESSION_DURATION_SECONDS = 3 * 60 * 60; // 10,800 seconds = 3 Hours Session Lifetime (Event Window)

// =========================================================================
// 🛡️ ACTIVE SESSION REGISTRY & SECURITY DISCREPANCY DETECTOR
// =========================================================================

const activeSessions = new Map();
const revokedSessionIds = new Set();
const revokedTokenSignatures = new Set();

function registerActiveSession(user, req, customSessionId = null) {
  const sessionId = customSessionId || `sess_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const ip = req.ip || req.connection?.remoteAddress || '127.0.0.1';
  const userAgent = req.headers?.['user-agent'] || 'Mobile App';
  const deviceModel = req.body?.deviceModel || req.headers?.['x-device-model'] || (userAgent.includes('Android') ? 'Android Terminal' : 'Coordinator Terminal');
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_DURATION_SECONDS * 1000);

  const sessionObj = {
    sessionId,
    id: user.id || `usr_${Date.now()}`,
    name: user.name || 'Field Operator',
    email: user.email || `${(user.name || 'operator').toLowerCase().replace(/\s+/g, '')}@delta-engine.in`,
    role: (user.role || 'COORDINATOR').toUpperCase(),
    title: user.title || (user.role === 'ADMIN' ? 'Super Administrator' : 'Operations Coordinator'),
    ip,
    userAgent,
    deviceModel,
    loginTime: now.toISOString(),
    lastSeen: now.toISOString(),
    expiresAt: expiresAt.toISOString(),
    status: 'ACTIVE',
    rememberMe: !!req.body?.rememberMe
  };

  activeSessions.set(sessionId, sessionObj);
  return sessionObj;
}

function touchActiveSession(sessionId) {
  if (!sessionId) return;
  const s = activeSessions.get(sessionId);
  if (s && s.status === 'ACTIVE') {
    s.lastSeen = new Date().toISOString();
  }
}

function revokeActiveSession(sessionId, revokedBy = 'Super Admin', reason = 'Administrative Revocation') {
  if (!sessionId) return { success: false, error: 'SESSION_ID_REQUIRED' };
  revokedSessionIds.add(sessionId);
  // Persist session revocation to SQLite WAL to survive daemon restarts and multi-process architecture
  const expiresAt = Date.now() + (SESSION_DURATION_SECONDS * 1000);
  const writeRes = sqliteStore.recordRevokedToken(sessionId, 'SESSION_ID', expiresAt, revokedBy, reason);
  if (!writeRes || !writeRes.success) {
    console.warn('[Security] SQLite session revocation persistence error:', writeRes?.error);
    return { success: false, error: writeRes?.error || 'SQLITE_SESSION_WRITE_FAILED' };
  }

  const s = activeSessions.get(sessionId);
  if (s) {
    s.status = 'REVOKED';
    s.revokedAt = new Date().toISOString();
    s.revokedBy = revokedBy;
    s.revocationReason = reason;
    return { success: true, session: s };
  }
  return { success: true };
}

/**
 * Revokes a specific JWT token and associated session upon user logout.
 * Ensures the token cannot be reused even if presented by client cache or replay.
 * Persists revocation into SQLite WAL with bounded expiration.
 * @param {string} token - The raw JWT token string
 * @param {string} revokedBy - Actor initiating revocation
 * @param {string} reason - Cause of revocation
 * @returns {{ success: boolean, error?: string, signature?: string, sessionId?: string }}
 */
function revokeToken(token, revokedBy = 'Self (Logout)', reason = 'User Logged Out') {
  if (!token || typeof token !== 'string') return { success: false, error: 'INVALID_TOKEN' };
  const parts = token.split('.');
  if (parts.length !== 3) return { success: false, error: 'INVALID_TOKEN_FORMAT' };

  const signature = parts[2];
  revokedTokenSignatures.add(signature);

  let expiresAt = Date.now() + (SESSION_DURATION_SECONDS * 1000);
  let sessionId = null;

  try {
    const payload = JSON.parse(base64UrlDecode(parts[1]));
    if (payload) {
      if (payload.exp) expiresAt = payload.exp * 1000;
      if (payload.sessionId) sessionId = payload.sessionId;
    }
  } catch (_) {}

  // Persist token signature revocation to SQLite WAL
  const writeRes = sqliteStore.recordRevokedToken(signature, 'TOKEN_SIGNATURE', expiresAt, revokedBy, reason);
  if (!writeRes || !writeRes.success) {
    console.warn('[Security] SQLite token signature revocation error:', writeRes?.error);
    return { success: false, error: writeRes?.error || 'SQLITE_TOKEN_WRITE_FAILED' };
  }

  // Also cascade session revocation if bound to a sessionId
  if (sessionId) {
    const sessRes = revokeActiveSession(sessionId, revokedBy, reason);
    if (!sessRes || !sessRes.success) {
      return { success: false, error: sessRes?.error || 'SQLITE_SESSION_WRITE_FAILED', signature, sessionId };
    }
    const s = activeSessions.get(sessionId);
    if (s) {
      s.status = 'LOGGED_OUT';
      s.revokedAt = new Date().toISOString();
      s.revokedBy = revokedBy;
      s.revocationReason = reason;
    }
  }
  return { success: true, signature, sessionId };
}

function getActiveSessions() {
  const now = Date.now();
  const list = [];
  for (const [sId, s] of activeSessions.entries()) {
    const isExpired = new Date(s.expiresAt).getTime() < now;
    if (isExpired && s.status === 'ACTIVE') {
      s.status = 'EXPIRED';
    }
    list.push(s);
  }
  return list.sort((a, b) => new Date(b.lastSeen).getTime() - new Date(a.lastSeen).getTime());
}

function detectSecurityDiscrepancies(sessionsList, roomStates = {}) {
  const discrepancies = [];
  const activeOnly = (sessionsList || []).filter(s => s.status === 'ACTIVE');

  // 1. Dual / Simultaneous Login Detection (same email on multiple distinct IPs or devices)
  const emailMap = new Map();
  for (const s of activeOnly) {
    if (!s.email || typeof s.email !== 'string') continue;
    if (!emailMap.has(s.email)) {
      emailMap.set(s.email, []);
    }
    emailMap.get(s.email).push(s);
  }

  for (const [email, userSessions] of emailMap.entries()) {
    if (userSessions.length > 1) {
      const distinctIps = new Set(userSessions.map(u => u.ip));
      if (distinctIps.size > 1) {
        discrepancies.push({
          id: `disc_dual_${Date.now()}_${email.replace(/[^a-zA-Z0-9]/g, '_')}`,
          severity: 'HIGH',
          type: 'DUAL_SESSION_ANOMALY',
          title: `Concurrent Sign-in Anomaly (${email})`,
          description: `User "${userSessions[0].name}" is actively logged in from ${distinctIps.size} different IP addresses (${Array.from(distinctIps).join(', ')}). Possible passkey sharing or session duplication.`,
          timestamp: new Date().toLocaleTimeString(),
          affectedUser: userSessions[0].name,
          email,
          sessionIds: userSessions.map(u => u.sessionId)
        });
      }
    }
  }

  // 2. Idle Session Warning (Logged-in operator with no telemetry/heartbeat for > 20 mins)
  const nowMs = Date.now();
  for (const s of activeOnly) {
    const lastSeenMs = s.lastSeen ? new Date(s.lastSeen).getTime() : 0;
    if (!lastSeenMs || isNaN(lastSeenMs)) continue;
    const idleMinutes = (nowMs - lastSeenMs) / 60000;
    if (idleMinutes > 20) {
      discrepancies.push({
        id: `disc_idle_${s.sessionId}`,
        severity: 'MEDIUM',
        type: 'IDLE_OPERATOR',
        title: `Unresponsive Field Session (${s.name})`,
        description: `Terminal assigned to "${s.name}" (${s.role}) has been inactive for ${Math.round(idleMinutes)} minutes. Check on field officer safety.`,
        timestamp: new Date().toLocaleTimeString(),
        affectedUser: s.name,
        email: s.email,
        sessionId: s.sessionId
      });
    }
  }

  // 3. High Density Chokepoint Coverage Gap
  if (roomStates && typeof roomStates === 'object') {
    Object.keys(roomStates).forEach(roomId => {
    const r = roomStates[roomId];
    if (r && (r.percent >= 85 || r.status === 'alert')) {
      const volunteerCount = activeOnly.filter(s => {
        const roleUpper = (s.role || '').toUpperCase();
        return roleUpper === 'VOLUNTEER' || roleUpper === 'COORDINATOR';
      }).length;
      if (volunteerCount < 2) {
        discrepancies.push({
          id: `disc_surge_${roomId}`,
          severity: 'CRITICAL',
          type: 'UNCOVERED_CHOKEPOINT',
          title: `Surge Chokepoint Ingress Deficit (${roomId.toUpperCase()})`,
          description: `Critical room ${roomId.toUpperCase()} is at ${r.percent}% density (${r.seats || 'High'}), but only ${volunteerCount} field personnel are currently logged in.`,
          timestamp: new Date().toLocaleTimeString(),
          affectedUser: 'Central Command',
          roomId
        });
      }
    }
  });
  }
  return discrepancies;
}


/**
 * Parses HTTP Cookie header into key-value map.
 * @param {object} req Express request
 * @returns {object} Parsed cookie key-value object
 */
function parseCookies(req) {
  const list = {};
  const cookieHeader = req?.headers?.cookie;
  if (!cookieHeader) return list;
  cookieHeader.split(';').forEach(cookie => {
    const parts = cookie.split('=');
    const name = parts[0] ? parts[0].trim() : '';
    if (!name) return;
    const value = parts.slice(1).join('=').trim();
    try {
      list[name] = decodeURIComponent(value);
    } catch (e) {
      list[name] = value;
    }
  });
  return list;
}

/**
 * Extracts authentication token from Authorization header, x-access-token, or session cookie.
 * @param {object} req Express request
 * @returns {string|null} Token string or null
 */
function extractToken(req) {
  const authHeader = req.headers?.['authorization'] || req.headers?.['x-access-token'];
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return authHeader.substring(7).trim();
  } else if (authHeader) {
    return authHeader.trim();
  }
  const cookies = parseCookies(req);
  if (cookies['delta_session_token']) {
    return cookies['delta_session_token'];
  }
  // Query-string token extraction has been removed to prevent exposing bearer tokens
  // in server access logs, reverse proxy logs, browser history, or monitoring URLs.
  return null;
}

/**
 * Generates an RFC-7519 standard HMAC-SHA256 signed JSON Web Token.
 * Default lifetime: at least 3 hours (10,800 seconds).
 */
function generateJwt(payload, expiresInSeconds = SESSION_DURATION_SECONDS) {
  const header = { alg: 'HS256', typ: 'JWT' };
  const exp = Math.floor(Date.now() / 1000) + expiresInSeconds;
  const fullPayload = { ...payload, exp, iat: Math.floor(Date.now() / 1000) };

  const headerB64 = base64UrlEncode(JSON.stringify(header));
  const payloadB64 = base64UrlEncode(JSON.stringify(fullPayload));
  const dataToSign = `${headerB64}.${payloadB64}`;

  const signature = crypto
    .createHmac('sha256', JWT_SECRET)
    .update(dataToSign)
    .digest('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');

  return `${dataToSign}.${signature}`;
}

/**
 * Refreshes an active session token for another 3 hours without requiring password re-entry.
 * Rotates the token cryptographically and revokes the predecessor token.
 * @param {string} token Current valid JWT token
 * @param {number} expiresInSeconds New lifetime in seconds (default 3 hours)
 * @returns {string|null} Refreshed JWT token or null if current token is invalid
 */
function refreshJwt(token, expiresInSeconds = SESSION_DURATION_SECONDS) {
  const verified = verifyJwt(token);
  if (!verified || verified.isRevoked) return null;
  const cleanPayload = {
    id: verified.id,
    name: verified.name,
    role: verified.role,
    title: verified.title,
    email: verified.email,
    authProvider: verified.authProvider,
    sessionId: verified.sessionId || `sess_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`
  };
  const newToken = generateJwt(cleanPayload, expiresInSeconds);

  // Rotate token: revoke old token signature after 30-second rollover grace period
  if (token && typeof token === 'string') {
    const oldParts = token.split('.');
    if (oldParts.length === 3) {
      setTimeout(() => {
        try {
          sqliteStore.recordRevokedToken(oldParts[2], 'TOKEN_ROTATED', Date.now() + 60000, 'System', 'Token Rotation Refresh');
          revokedTokenSignatures.add(oldParts[2]);
        } catch (_) {}
      }, 30000);
    }
  }

  return newToken;
}

/**
 * Verifies an RFC-7519 JWT signature and expiration.
 * Validates against both in-memory cache and persistent SQLite WAL revocation store.
 */
function verifyJwt(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;

  const [headerB64, payloadB64, signature] = parts;
  const dataToSign = `${headerB64}.${payloadB64}`;

  const expectedSignature = crypto
    .createHmac('sha256', JWT_SECRET)
    .update(dataToSign)
    .digest('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');

  // Constant-time comparison to prevent timing side-channel attacks
  const sigBuf = Buffer.from(signature);
  const expBuf = Buffer.from(expectedSignature);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null; // Signature mismatch!
  }

  // Fast in-memory check
  if (revokedTokenSignatures.has(signature)) {
    return { isRevoked: true, reason: 'TOKEN_REVOKED_LOGOUT' };
  }

  // Persistent SQLite WAL revocation check (survives daemon/server restarts)
  const tokenStatus = sqliteStore.checkRevocationStatus(signature);
  if (tokenStatus.storageError) {
    return { isRevoked: true, storageError: true, reason: 'REVOCATION_STORE_ERROR' };
  }
  if (tokenStatus.revoked) {
    revokedTokenSignatures.add(signature);
    return { isRevoked: true, reason: 'TOKEN_REVOKED_PERSISTENT' };
  }

  try {
    const payload = JSON.parse(base64UrlDecode(payloadB64));
    const now = Math.floor(Date.now() / 1000);
    if (payload.exp && payload.exp < now) {
      return null; // Expired token!
    }
    if (payload.sessionId) {
      if (revokedSessionIds.has(payload.sessionId)) {
        return { ...payload, isRevoked: true, reason: 'SESSION_REVOKED' };
      }
      const sessionStatus = sqliteStore.checkRevocationStatus(payload.sessionId);
      if (sessionStatus.storageError) {
        return { ...payload, isRevoked: true, storageError: true, reason: 'REVOCATION_STORE_ERROR' };
      }
      if (sessionStatus.revoked) {
        revokedSessionIds.add(payload.sessionId);
        return { ...payload, isRevoked: true, reason: 'SESSION_REVOKED_PERSISTENT' };
      }
    }
    try {
      const authRecord = sqliteStore.getAuthoritativeRole(payload.id, payload.email);
      if (authRecord && String(authRecord.role || '').toUpperCase() === 'ADMIN' && String(payload.role || '').toUpperCase() !== 'ADMIN') {
        payload.role = 'ADMIN';
        payload.title = authRecord.title || payload.title;
      }
    } catch (_) {}
    return payload;
  } catch (e) {
    return null;
  }
}

/**
 * Builds standard secure Set-Cookie header for session token.
 * Matches domain and path attributes for reliable creation and deletion.
 */
function generateCsrfToken() {
  return crypto.randomBytes(32).toString('hex');
}

function parseCookieHeader(cookieHeader = '') {
  const cookies = {};
  if (!cookieHeader || typeof cookieHeader !== 'string') return cookies;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      if (k) cookies[k] = v;
    }
  }
  return cookies;
}

function buildSessionCookieHeader(token, maxAgeSeconds = SESSION_DURATION_SECONDS, req = null) {
  const isSecure = (req && (req.secure || req.headers?.['x-forwarded-proto'] === 'https' || (typeof req.get === 'function' && req.get('x-forwarded-proto') === 'https'))) || process.env.NODE_ENV === 'production';
  let cookieStr = `delta_session_token=${token}; Path=/; Max-Age=${maxAgeSeconds}; SameSite=Lax; HttpOnly`;
  if (isSecure) {
    cookieStr += '; Secure';
  }
  return cookieStr;
}

function buildCsrfCookieHeader(csrfToken = generateCsrfToken(), maxAgeSeconds = SESSION_DURATION_SECONDS, req = null) {
  const isSecure = (req && (req.secure || req.headers?.['x-forwarded-proto'] === 'https' || (typeof req.get === 'function' && req.get('x-forwarded-proto') === 'https'))) || process.env.NODE_ENV === 'production';
  let cookieStr = `delta_csrf_token=${csrfToken}; Path=/; Max-Age=${maxAgeSeconds}; SameSite=Lax`;
  if (isSecure) {
    cookieStr += '; Secure';
  }
  return cookieStr;
}

function clearCsrfCookieHeader(req = null) {
  const isSecure = (req && (req.secure || req.headers?.['x-forwarded-proto'] === 'https' || (typeof req.get === 'function' && req.get('x-forwarded-proto') === 'https'))) || process.env.NODE_ENV === 'production';
  let cookieStr = 'delta_csrf_token=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; SameSite=Lax';
  if (isSecure) {
    cookieStr += '; Secure';
  }
  return cookieStr;
}

function buildAuthCookieHeaders(token, maxAgeSeconds = SESSION_DURATION_SECONDS, req = null, csrfToken = null) {
  const csrf = csrfToken || generateCsrfToken();
  return [
    buildSessionCookieHeader(token, maxAgeSeconds, req),
    buildCsrfCookieHeader(csrf, maxAgeSeconds, req)
  ];
}

function clearAuthCookieHeaders(req = null) {
  return [
    clearSessionCookieHeader(req),
    clearCsrfCookieHeader(req)
  ];
}

/**
 * Builds clear Set-Cookie header with identical path and security attributes.
 */
function clearSessionCookieHeader(req = null) {
  const isSecure = (req && (req.secure || req.headers?.['x-forwarded-proto'] === 'https' || (typeof req.get === 'function' && req.get('x-forwarded-proto') === 'https'))) || process.env.NODE_ENV === 'production';
  let cookieStr = 'delta_session_token=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; SameSite=Lax; HttpOnly';
  if (isSecure) {
    cookieStr += '; Secure';
  }
  return cookieStr;
}

/**
 * Validates Origin/Referer for state-changing requests authenticated solely via cookies.
 */
function validateCsrfForCookieAuth(req) {
  const authHeader = req.headers?.['authorization'] || req.headers?.['x-access-token'];
  if (authHeader) return true; // Bearer token authorization header is immune to CSRF

  const method = (req.method || '').toUpperCase();
  if (['GET', 'HEAD', 'OPTIONS'].includes(method)) return true;

  const secFetchSite = String(req.headers?.['sec-fetch-site'] || '').toLowerCase();
  if (secFetchSite === 'cross-site') return false;

  const cookies = parseCookieHeader(req.headers?.cookie || '');
  const csrfCookie = cookies.delta_csrf_token;
  const csrfHeader = req.headers?.['x-csrf-token'];
  const isExplicitCookieTransport = req.headers?.['x-auth-transport'] === 'cookie';

  // Enforce double-submit CSRF validation whenever CSRF cookie or cookie transport is active
  if (csrfCookie || csrfHeader || isExplicitCookieTransport) {
    if (!csrfCookie || !csrfHeader || typeof csrfHeader !== 'string') {
      return false;
    }
    const cookieBuf = Buffer.from(csrfCookie, 'utf8');
    const headerBuf = Buffer.from(csrfHeader.trim(), 'utf8');
    if (cookieBuf.length === 0 || cookieBuf.length !== headerBuf.length || !crypto.timingSafeEqual(cookieBuf, headerBuf)) {
      return false;
    }
  }

  const origin = req.headers?.origin;
  const referer = req.headers?.referer;
  const host = req.headers?.host;

  if (!origin && !referer) {
    return false; // State-changing cookie request with missing origin/referer
  }

  const targetUrl = origin || referer;
  try {
    const parsed = new URL(targetUrl);
    const isLoopback = ['localhost', '127.0.0.1'].includes(parsed.hostname);
    const matchesHost = host && (parsed.host === host || parsed.hostname === host.split(':')[0]);
    const allowedCustom = process.env.ALLOWED_ORIGINS ? process.env.ALLOWED_ORIGINS.split(',').map(s => s.trim()) : [];
    const isAllowedCustom = allowedCustom.includes(parsed.origin) || allowedCustom.includes(parsed.hostname);

    return isLoopback || matchesHost || isAllowedCustom;
  } catch (e) {
    return false;
  }
}

// In-memory Brute-Force Rate Limiter for Login Attempts
const loginFailuresMap = new Map();
const MAX_CONSECUTIVE_LOGIN_FAILURES = 5;
const LOGIN_LOCKOUT_MS = 15 * 60 * 1000; // 15-minute lockout

function recordLoginFailure(ip, username) {
  const key = `${ip || '127.0.0.1'}_${(username || 'anon').toLowerCase().trim()}`;
  const now = Date.now();
  const entry = loginFailuresMap.get(key) || { count: 0, lockedUntil: 0, lastFailureAt: now };
  if (entry.lockedUntil > now) {
    return entry;
  }
  entry.count++;
  entry.lastFailureAt = now;
  if (entry.count >= MAX_CONSECUTIVE_LOGIN_FAILURES) {
    entry.lockedUntil = now + LOGIN_LOCKOUT_MS;
  }
  loginFailuresMap.set(key, entry);
  return entry;
}

function isLoginThrottled(ip, username) {
  const key = `${ip || '127.0.0.1'}_${(username || 'anon').toLowerCase().trim()}`;
  const entry = loginFailuresMap.get(key);
  if (!entry) return false;
  if (entry.lockedUntil > Date.now()) {
    return true;
  }
  if (entry.lockedUntil > 0 && entry.lockedUntil <= Date.now()) {
    loginFailuresMap.delete(key);
  }
  return false;
}

function clearLoginFailures(ip, username) {
  const key = `${ip || '127.0.0.1'}_${(username || 'anon').toLowerCase().trim()}`;
  loginFailuresMap.delete(key);
}

function pruneInMemorySecurityStores() {
  const now = Date.now();
  // Prune rate limit windows older than 2 minutes and enforce hard map ceiling
  for (const [ip, data] of rateLimitMap.entries()) {
    if (!data || now - data.startTime > 120000) {
      rateLimitMap.delete(ip);
    }
  }
  if (rateLimitMap.size > 10000) {
    const trim = rateLimitMap.size - 5000;
    let i = 0;
    for (const ip of rateLimitMap.keys()) {
      rateLimitMap.delete(ip);
      if (++i >= trim) break;
    }
  }
  // Prune expired login failure lockouts AND stale sub-threshold entries older than 1h
  for (const [key, entry] of loginFailuresMap.entries()) {
    const staleAttempt = entry && (!entry.lockedUntil) && entry.lastFailureAt && (now - entry.lastFailureAt > 3600000);
    if (!entry || (entry.lockedUntil > 0 && entry.lockedUntil <= now) || staleAttempt) {
      loginFailuresMap.delete(key);
    }
  }
  if (loginFailuresMap.size > 10000) {
    const trim = loginFailuresMap.size - 5000;
    let i = 0;
    for (const k of loginFailuresMap.keys()) {
      loginFailuresMap.delete(k);
      if (++i >= trim) break;
    }
  }
  // Prune sessions expired > 24h ago so multi-day runs keep bounded memory
  const SESSION_RETENTION_MS = 24 * 60 * 60 * 1000;
  for (const [sId, sess] of activeSessions.entries()) {
    const expMs = sess?.expiresAt ? new Date(sess.expiresAt).getTime() : 0;
    if (expMs > 0 && now - expMs > SESSION_RETENTION_MS) {
      activeSessions.delete(sId);
    }
  }
  // Cap in-memory revocation caches (SQLite WAL remains authoritative)
  if (revokedSessionIds.size > 10000) {
    const trimCount = revokedSessionIds.size - 5000;
    let i = 0;
    for (const id of revokedSessionIds) {
      revokedSessionIds.delete(id);
      if (++i >= trimCount) break;
    }
  }
  if (revokedTokenSignatures.size > 10000) {
    const trimCount = revokedTokenSignatures.size - 5000;
    let i = 0;
    for (const sig of revokedTokenSignatures) {
      revokedTokenSignatures.delete(sig);
      if (++i >= trimCount) break;
    }
  }
}

// Periodic cleanup of expired revocations from SQLite WAL and bounded memory caches
const revocationCleanupInterval = setInterval(() => {
  try {
    sqliteStore.purgeExpiredRevocations();
    pruneInMemorySecurityStores();
  } catch (_) {}
}, 30 * 60 * 1000);
if (typeof revocationCleanupInterval.unref === 'function') revocationCleanupInterval.unref();

// Pre-seeded authorized operator accounts for live enterprise access
// Passwords MUST be provided via environment variables (ADMIN_PASSWORD / OPERATOR_PASSWORD).
// If unset, passwords return null, which disables local emergency fallback login for that account.
const OPERATOR_CREDENTIALS = {
  'admin_marcus': {
    id: 'usr_admin', name: 'Super Administrator', role: 'ADMIN', title: 'Super Admin & Systems Commander',
    get password() { return process.env.ADMIN_PASSWORD || null; }
  },
  'admin': {
    id: 'usr_admin', name: 'Super Administrator', role: 'ADMIN', title: 'Super Admin & Systems Commander',
    get password() { return process.env.ADMIN_PASSWORD || null; }
  },
  'admin@delta-engine.in': {
    id: 'usr_admin', name: 'Super Administrator', role: 'ADMIN', title: 'Super Admin & Systems Commander',
    email: 'admin@delta-engine.in',
    get password() { return process.env.ADMIN_PASSWORD || null; }
  },
  'aryan': {
    id: 'usr_aryan', name: 'Aryan Pandey', role: 'ADMIN', title: 'Super Admin & Systems Commander',
    email: 'aryan.pandey777hyd@gmail.com',
    get password() { return process.env.ADMIN_PASSWORD || null; }
  },
  'aryan.pandey777hyd@gmail.com': {
    id: 'usr_aryan_email', name: 'Aryan Pandey', role: 'ADMIN', title: 'Super Admin & Systems Commander',
    email: 'aryan.pandey777hyd@gmail.com',
    get password() { return process.env.ADMIN_PASSWORD || null; }
  },
  'aryan.pandey.spec@gmail.com': {
    id: 'usr_aryan_spec', name: 'Aryan Pandey', role: 'ADMIN', title: 'Super Admin & Systems Commander',
    email: 'aryan.pandey.spec@gmail.com',
    get password() { return process.env.ADMIN_PASSWORD || null; }
  },
  'shahiduddin.shaik.spec@gmail.com': {
    id: 'usr_shahid_admin', name: 'Shahid Uddin', role: 'ADMIN', title: 'Super Admin & Systems Commander',
    email: 'shahiduddin.shaik.spec@gmail.com',
    get password() { return process.env.ADMIN_PASSWORD || null; }
  },
  'shaik.giasuddin78@gmail.com': {
    id: 'usr_shahid_gias', name: 'Shahid Uddin', role: 'ADMIN', title: 'Super Admin & Systems Commander',
    email: 'shaik.giasuddin78@gmail.com',
    get password() { return process.env.ADMIN_PASSWORD || null; }
  },
  'Suryansh': {
    id: 'usr_coord', name: 'Operations Coordinator', role: 'COORDINATOR', title: 'Lead Operations Coordinator',
    email: 'coordinator@delta-engine.in',
    get password() { return process.env.OPERATOR_PASSWORD || null; }
  },
  'coordinator@delta-engine.in': {
    id: 'usr_coord', name: 'Operations Coordinator', role: 'COORDINATOR', title: 'Lead Operations Coordinator',
    email: 'coordinator@delta-engine.in',
    get password() { return process.env.OPERATOR_PASSWORD || null; }
  },
  'safety': {
    id: 'usr_safety', name: 'Safety Officer', role: 'SAFETY_DIRECTOR', title: 'Life Safety Director',
    email: 'safety@delta-engine.in',
    get password() { return process.env.OPERATOR_PASSWORD || null; }
  },
  'safety@delta-engine.in': {
    id: 'usr_safety', name: 'Safety Officer', role: 'SAFETY_DIRECTOR', title: 'Life Safety Director',
    email: 'safety@delta-engine.in',
    get password() { return process.env.OPERATOR_PASSWORD || null; }
  },
  'Aryan': {
    id: 'usr_safety', name: 'Aryan Pandey', role: 'ADMIN', title: 'Super Admin & Systems Commander',
    get password() { return process.env.OPERATOR_PASSWORD || null; }
  },
  'Shahid': {
    id: 'usr_ops', name: 'Operations Lead', role: 'COORDINATOR', title: 'Stage & Operations Coordinator',
    email: 'ops@delta-engine.in',
    get password() { return process.env.OPERATOR_PASSWORD || null; }
  },
  'ops@delta-engine.in': {
    id: 'usr_ops', name: 'Operations Lead', role: 'COORDINATOR', title: 'Stage & Operations Coordinator',
    email: 'ops@delta-engine.in',
    get password() { return process.env.OPERATOR_PASSWORD || null; }
  },
  'shahid@delta-engine.in': {
    id: 'usr_ops', name: 'Operations Lead', role: 'COORDINATOR', title: 'Stage & Operations Coordinator',
    email: 'shahid@delta-engine.in',
    get password() { return process.env.OPERATOR_PASSWORD || null; }
  },
  'Volunteer': {
    id: 'usr_field', name: 'Field Marshal', role: 'VOLUNTEER', title: 'On-Ground Crowd Marshal',
    email: 'volunteer@delta-engine.in',
    get password() { return process.env.OPERATOR_PASSWORD || null; }
  },
  'volunteer@delta-engine.in': {
    id: 'usr_field', name: 'Field Marshal', role: 'VOLUNTEER', title: 'On-Ground Crowd Marshal',
    email: 'volunteer@delta-engine.in',
    get password() { return process.env.OPERATOR_PASSWORD || null; }
  }
};

/**
 * Express Middleware: Authenticates JWT from Authorization header or session cookie.
 * Requires genuine cryptographic signature and valid expiration timestamp.
 */
function authenticateToken(req, res, next) {
  const token = extractToken(req);

  if (token) {
    const verified = verifyJwt(token);
    if (verified) {
      if (verified.storageError) {
        return res.status(503).json({
          success: false,
          error: 'SECURITY_STORE_UNAVAILABLE',
          message: 'Security revocation authority is temporarily unreachable. Access denied.'
        });
      }

      if (verified.isRevoked) {
        return res.status(401).json({
          success: false,
          error: 'SESSION_REVOKED',
          message: 'Your active session has been terminated or logged out.'
        });
      }

      // If authenticated strictly via cookie on a state-changing request, perform CSRF Origin check
      const authHeader = req.headers?.['authorization'] || req.headers?.['x-access-token'];
      if (!authHeader && !validateCsrfForCookieAuth(req)) {
        return res.status(403).json({
          success: false,
          error: 'CSRF_VALIDATION_FAILED',
          message: 'State-changing request authenticated via cookie failed origin verification.'
        });
      }

      if (verified.sessionId) {
        touchActiveSession(verified.sessionId);
      }
      req.user = verified;
      return next();
    } else {
      return res.status(401).json({
        success: false,
        error: 'Unauthorized',
        message: 'Invalid or expired cryptographic authentication token.'
      });
    }
  }

  return res.status(401).json({
    success: false,
    error: 'Unauthorized',
    message: 'Authentication token required. Please log in via /api/auth/login.'
  });
}

function resolveEffectiveRole(role) {
  const r = String(role || '').trim().toUpperCase();
  if (!r || r === 'DENIED') return null;
  if (r === 'UNASSIGNED') return 'VOLUNTEER';
  return r;
}

/**
 * Express Middleware: Enforces granular role-based permissions.
 * Authenticated UNASSIGNED accounts receive Field/VOLUNTEER-level access while
 * Coordinator, Safety, and Super Admin endpoints remain strictly restricted.
 */
function requireRole(allowedRoles = []) {
  const normalizedAllowed = (allowedRoles || []).map(r => String(r).toUpperCase());
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ success: false, error: 'Unauthorized' });
    }

    const userRole = String(req.user.role || '').trim().toUpperCase();
    const effectiveRole = resolveEffectiveRole(userRole);

    // Deny access if account has no valid identity role or is explicitly DENIED
    if (!effectiveRole) {
      return res.status(403).json({
        success: false,
        error: 'ACCESS_DENIED_UNASSIGNED_ROLE',
        message: 'Your account has been denied operational clearance by a system administrator.'
      });
    }

    // ADMIN has universal permission override
    if (effectiveRole === 'ADMIN' || effectiveRole === 'SUPER_ADMIN' || normalizedAllowed.includes(effectiveRole) || normalizedAllowed.includes(userRole)) {
      return next();
    }

    return res.status(403).json({
      success: false,
      error: 'Forbidden',
      message: `Role "${req.user.role}" does not have sufficient clearance. Required roles: ${allowedRoles.join(', ')}.`
    });
  };
}

// In-memory sliding window replay cache for sensor packets (cleans up entries older than 90 seconds)
const sensorReplayCache = new Map();
const SENSOR_MAX_CLOCK_DRIFT_MS = 60 * 1000; // 60 seconds allowable clock drift

function cleanupSensorReplayCache() {
  const now = Date.now();
  for (const [nonce, expiresAt] of sensorReplayCache.entries()) {
    if (now > expiresAt) sensorReplayCache.delete(nonce);
  }
  try { sqliteStore.purgeExpiredNonces(); } catch (_) {}
}
const replayCleanupInterval = setInterval(cleanupSensorReplayCache, 30000);
if (typeof replayCleanupInterval.unref === 'function') replayCleanupInterval.unref();

function stopSecurityCleanupTimers() {
  clearInterval(revocationCleanupInterval);
  clearInterval(replayCleanupInterval);
}

/**
 * Express Middleware: authenticateDeviceOrOperator
 * Closes the sensor intake gap by requiring:
 * 1. Device credential:
 *    - 'x-device-token', 'x-sensor-key', 'x-api-key' header or req.body.deviceKey
 *      matching SENSOR_API_KEY / DEVICE_SECRET / 'delta-sensor-device-key-2026',
 *    - OR an operator Bearer JWT with role ADMIN, COORDINATOR, SAFETY, or VOLUNTEER.
 * 2. Replay Protection:
 *    - Timestamp verification: x-timestamp header or req.body.timestamp / req.body.ts
 *      within SENSOR_MAX_CLOCK_DRIFT_MS (60s) of server clock.
 *    - Nonce verification: x-nonce header or req.body.nonce / packetId / msgId
 *      checked against sliding window cache to block duplicate packets.
 */
function authenticateDeviceOrOperator(req, res, next) {
  // 1. Authenticate identity (Device Key or Operator JWT)
  const deviceToken = req.headers['x-device-token'] || req.headers['x-sensor-key'] || req.headers['x-api-key'] || req.body?.deviceKey;
  const configuredDeviceKey = process.env.SENSOR_API_KEY || process.env.DEVICE_SECRET || 'delta-sensor-device-key-2026';

  let isAuthenticated = false;
  let callerType = 'UNAUTHENTICATED';

  if (deviceToken && deviceToken === configuredDeviceKey) {
    isAuthenticated = true;
    callerType = 'DEVICE';
    req.sensorDevice = {
      id: req.headers['x-device-id'] || req.body?.deviceId || req.body?.gateId || req.body?.source || 'iot-sensor-node',
      type: 'HARDWARE_DEVICE'
    };
  } else {
    // Check if operator Bearer token or cookie session is provided
    const hasHeaderToken = !!(req.headers?.['authorization'] || req.headers?.['x-access-token']);
    const token = extractToken(req);
    if (token) {
      if (!hasHeaderToken && !validateCsrfForCookieAuth(req)) {
        return res.status(403).json({
          success: false,
          error: 'CSRF_VALIDATION_FAILED',
          message: 'Cross-site or unverified CSRF token rejected for cookie-authenticated telemetry.'
        });
      }
      const verified = verifyJwt(token);
      if (verified && !verified.isRevoked && ['ADMIN', 'COORDINATOR', 'SAFETY', 'VOLUNTEER', 'UNASSIGNED', 'DEVICE'].includes(String(verified.role).toUpperCase())) {
        isAuthenticated = true;
        callerType = 'OPERATOR';
        req.user = verified;
      }
    }
  }

  if (!isAuthenticated) {
    return res.status(401).json({
      success: false,
      error: 'UNAUTHORIZED_SENSOR_INGRESS',
      message: 'Access denied: Valid sensor device key (x-device-token) or operator authorization token required.'
    });
  }

  // Idempotent read endpoints (e.g. GET /api/sensors/camera/latest) verify identity above;
  // packet timestamp/nonce replay defense applies strictly to mutating sensor ingress packets.
  if (req.method === 'GET' || req.method === 'HEAD') {
    return next();
  }

  // 2. Replay & Timestamp Verification
  const rawTimestamp = req.headers['x-timestamp'] || req.body?.timestamp || req.body?.ts;
  let parsedTimestamp = null;

  if (rawTimestamp !== undefined && rawTimestamp !== null) {
    if (typeof rawTimestamp === 'number') {
      parsedTimestamp = rawTimestamp;
    } else if (!isNaN(Number(rawTimestamp))) {
      parsedTimestamp = Number(rawTimestamp);
    } else {
      parsedTimestamp = Date.parse(rawTimestamp);
    }
  }

  const now = Date.now();
  let operationalMode = 'DEMO_MODE';
  try {
    const { getOperationalMode } = require('./egressPolicy');
    operationalMode = getOperationalMode();
  } catch (_) {
    operationalMode = process.env.DELTA_MODE || 'DEMO_MODE';
  }

  if (!parsedTimestamp || isNaN(parsedTimestamp)) {
    if (operationalMode === 'OPERATIONAL' || operationalMode === 'SHADOW_MODE') {
      return res.status(403).json({
        success: false,
        error: 'MISSING_SENSOR_TIMESTAMP',
        message: 'Sensor packet rejected: x-timestamp header or timestamp body property required for replay prevention.'
      });
    }
    parsedTimestamp = now;
  }

  const clockDrift = Math.abs(now - parsedTimestamp);
  if (clockDrift > SENSOR_MAX_CLOCK_DRIFT_MS) {
    return res.status(403).json({
      success: false,
      error: 'CLOCK_DRIFT_EXCESSIVE',
      message: `Sensor packet rejected: timestamp clock drift ${clockDrift}ms exceeds max permitted ${SENSOR_MAX_CLOCK_DRIFT_MS}ms.`
    });
  }

  // Check Nonce / Message Deduplication
  const nonce = req.headers['x-nonce'] || req.body?.nonce || req.body?.packetId || req.body?.msgId;
  if (nonce) {
    const nonceStr = String(nonce);
    const expiresAt = now + 90000;

    // 1. Fast in-memory sliding window check
    if (sensorReplayCache.has(nonceStr)) {
      return res.status(409).json({
        success: false,
        error: 'REPLAY_ATTACK_DETECTED',
        message: `Sensor packet with nonce "${nonceStr}" already processed within replay window.`
      });
    }

    // 2. Persistent SQLite check (guarantees anti-replay defense survives server restart)
    try {
      const recorded = sqliteStore.checkAndRecordNonce(nonceStr, expiresAt);
      if (recorded === false) {
        sensorReplayCache.set(nonceStr, expiresAt);
        return res.status(409).json({
          success: false,
          error: 'REPLAY_ATTACK_DETECTED',
          message: `Sensor packet with nonce "${nonceStr}" already processed in persistent store. Replay defense triggered.`
        });
      }
    } catch (_) {}

    // Store in memory cache expiring in 90 seconds
    sensorReplayCache.set(nonceStr, expiresAt);
  }

  req.sensorCallerType = callerType;
  next();
}

// =========================================================================
// 📜 IMMUTABLE FORENSIC AUDIT TRAIL (CRYPTOGRAPHIC SHA-256 HASH CHAINING)
// =========================================================================

const forensicAuditTrail = [];
let auditSequenceCounter = 0;
let lastBlockHash = '0000000000000000000000000000000000000000000000000000000000000000';

function appendForensicAuditLog(actionType, actorName, role, targetEntity, details = {}) {
  const timestamp = new Date().toISOString();
  const entryIndex = auditSequenceCounter++;
  const prevHash = entryIndex === 0 ? 'GENESIS_BLOCK' : lastBlockHash;

  const payloadString = JSON.stringify({
    index: entryIndex,
    timestamp,
    actionType,
    actorName,
    role,
    targetEntity,
    details,
    previousHash: prevHash
  });

  const blockHash = crypto.createHash('sha256').update(payloadString).digest('hex');
  lastBlockHash = blockHash;

  const logEntry = {
    index: entryIndex,
    timestamp,
    actionType,
    actorName,
    role,
    targetEntity,
    details,
    previousHash: prevHash,
    hash: blockHash
  };

  forensicAuditTrail.push(logEntry);
  if (forensicAuditTrail.length > 500) {
    forensicAuditTrail.shift(); // Keep last 500 in memory
  }

  return logEntry;
}

function getForensicAuditLogs(limit = 100) {
  return forensicAuditTrail.slice(-limit).reverse();
}

/**
 * Strictly authoritative server-side role resolver.
 * Rejects client-supplied user_metadata.role for ADMIN elevation.
 * Eliminates substring email matching vulnerabilities (e.g. aryan_attacker@gmail.com).
 * Uses SQLite WAL authorized_roles and immutable Supabase UID or canonical email.
 * @param {object} userObject - Supabase user, local operator, or token payload
 * @param {string} fallbackEmail - Optional email parameter
 * @returns {{ role: string, title: string, isAuthoritative: boolean, source: string }}
 */
function resolveAuthoritativeRole(userObject, fallbackEmail = null) {
  const uid = userObject?.id || null;
  const email = (userObject?.email || fallbackEmail || '').trim().toLowerCase();
  const meta = userObject?.user_metadata || {};
  const appMeta = userObject?.app_metadata || {};

  // 1. Check authoritative server store (SQLite WAL + explicit env whitelist)
  const authRecord = sqliteStore.getAuthoritativeRole(uid, email);
  if (authRecord) {
    return {
      role: authRecord.role,
      title: authRecord.title || (authRecord.role === 'ADMIN' ? 'Super Admin & Systems Commander' : 'Lead Operations Coordinator'),
      isAuthoritative: true,
      source: authRecord.source
    };
  }

  // 2. Check Supabase app_metadata (Server-controlled via service role only; users cannot edit this)
  if (appMeta.role && typeof appMeta.role === 'string') {
    const appRole = appMeta.role.toUpperCase();
    const VALID_ROLES = ['ADMIN', 'COORDINATOR', 'SAFETY_DIRECTOR', 'VOLUNTEER'];
    if (VALID_ROLES.includes(appRole)) {
      return {
        role: appRole,
        title: appMeta.title || (appRole === 'ADMIN' ? 'Super Admin & Systems Commander' : 'Authorized Personnel'),
        isAuthoritative: true,
        source: 'SUPABASE_APP_METADATA'
      };
    }
  }

  // 3. User-editable user_metadata is NEVER trusted for authorization (Supabase official guidance)
  // Treat user_metadata strictly as untrusted display data
  if (meta.role) {
    appendForensicAuditLog('UNAUTHORIZED_USER_METADATA_ROLE_IGNORED', email || uid || 'Unknown', 'UNASSIGNED', 'SECURITY_GUARD', {
      reason: 'CLIENT_USER_METADATA_CANNOT_GRANT_ROLES',
      ignoredRoleClaim: meta.role,
      uid,
      email
    });
    console.warn(`[Security Alert] Client-supplied user_metadata.role ("${meta.role}") ignored for identity ${email || uid}. Requires authoritative server mapping.`);
  }

  // 4. Identities without an authoritative mapping keep UNASSIGNED label and receive Field/Volunteer access by default
  return {
    role: 'UNASSIGNED',
    title: 'Field Volunteer Access (Unassigned Role)',
    isAuthoritative: false,
    source: 'DEFAULT_UNASSIGNED'
  };
}

// Canonical identity alias clusters for explicit operator password overrides
const CANONICAL_IDENTITY_GROUPS = [
  ['admin@delta-engine.in', 'admin', 'admin_marcus', 'superadmin', 'usr_admin'],
  ['aryan.pandey777hyd@gmail.com', 'aryan', 'aryan_pandey', 'usr_aryan', 'usr_aryan_email'],
  ['aryan.pandey.spec@gmail.com', 'usr_aryan_spec'],
  ['shahiduddin.shaik.spec@gmail.com', '4ab4579a-e7fd-4e87-954e-6d4ae75ca8b3', 'shahiduddinshaikspec-arch', 'usr_shahid_admin'],
  ['shaik.giasuddin78@gmail.com', 'usr_shahid_gias'],
  ['001crimsonreaper100@gmail.com', '0bd73515-ea00-4994-93f4-c2c057588b0f'],
  ['phantomdx495@gmail.com', 'd3c498c1-102c-41ef-ba36-54bf9b8f27e7'],
  ['coordinator@delta-engine.in', 'suryansh', 'coordinator', 'usr_coord'],
  ['ops@delta-engine.in', 'shahid@delta-engine.in', 'shahid', 'usr_ops'],
  ['safety@delta-engine.in', 'safety', 'usr_safety'],
  ['volunteer@delta-engine.in', 'volunteer', 'usr_field']
];

function getCanonicalIdentityAliases(rawInput) {
  if (!rawInput || typeof rawInput !== 'string') return [];
  const normalized = rawInput.trim().toLowerCase();
  const group = CANONICAL_IDENTITY_GROUPS.find(g => g.includes(normalized));
  return group ? [...group] : [normalized];
}

function getCanonicalEmailForIdentity(rawInput) {
  if (!rawInput || typeof rawInput !== 'string') return '';
  let normalized = rawInput.trim().toLowerCase();
  if (normalized.endsWith('@gmai')) normalized += 'l.com';
  else if (normalized.endsWith('@gmail')) normalized += '.com';
  const group = CANONICAL_IDENTITY_GROUPS.find(g => g.includes(normalized));
  if (group) {
    const emailCandidate = group.find(item => item.includes('@'));
    if (emailCandidate) return emailCandidate;
  }
  return normalized.includes('@') ? normalized : `${normalized}@delta-engine.in`;
}

function createPasswordResetCode(email) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!cleanEmail) return { success: false, error: 'Email is required' };
  const code = String(crypto.randomInt(100000, 1000000));
  const codeHash = crypto.createHash('sha256').update(code).digest('hex');
  const writeRes = sqliteStore.createPasswordResetRecord(cleanEmail, codeHash, 15 * 60 * 1000);
  if (!writeRes.success) return writeRes;
  return {
    success: true,
    code,
    expiresAt: writeRes.expiresAt,
    expiresInMinutes: 15
  };
}

function verifyPasswordResetCode(email, code) {
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanCode = String(code || '').trim();
  if (!cleanEmail || !cleanCode) return { valid: false, reason: 'MISSING_FIELDS' };
  const codeHash = crypto.createHash('sha256').update(cleanCode).digest('hex');
  return sqliteStore.verifyAndConsumePasswordResetRecord(cleanEmail, codeHash, 5);
}

function revokeAllSessionsForIdentity(emailOrId, revokedBy = 'Password Reset', reason = 'Password Reset Completed') {
  const needle = String(emailOrId || '').trim().toLowerCase();
  if (!needle) return { count: 0, sessionIds: [] };
  const aliases = new Set(getCanonicalIdentityAliases(needle));
  aliases.add(needle);

  const revokedIds = [];
  for (const [sId, s] of activeSessions.entries()) {
    const sEmail = String(s.email || '').toLowerCase();
    const sIdStr = String(s.id || '').toLowerCase();
    if (s.status === 'ACTIVE' && (aliases.has(sEmail) || aliases.has(sIdStr))) {
      revokeActiveSession(sId, revokedBy, reason);
      revokedIds.push(sId);
    }
  }
  return { count: revokedIds.length, sessionIds: revokedIds };
}

module.exports = {
  escapeHtml,
  rateLimiter,
  validateSlideFile,
  SESSION_DURATION_SECONDS,
  parseCookies,
  extractToken,
  generateJwt,
  verifyJwt,
  refreshJwt,
  OPERATOR_CREDENTIALS,
  authenticateToken,
  requireRole,
  authenticateDeviceOrOperator,
  appendForensicAuditLog,
  getForensicAuditLogs,
  registerActiveSession,
  touchActiveSession,
  revokeActiveSession,
  revokeToken,
  getActiveSessions,
  detectSecurityDiscrepancies,
  buildSessionCookieHeader,
  clearSessionCookieHeader,
  buildCsrfCookieHeader,
  clearCsrfCookieHeader,
  buildAuthCookieHeaders,
  clearAuthCookieHeaders,
  validateCsrfForCookieAuth,
  recordLoginFailure,
  isLoginThrottled,
  clearLoginFailures,
  resolveAuthoritativeRole,
  getCanonicalIdentityAliases,
  getCanonicalEmailForIdentity,
  createPasswordResetCode,
  verifyPasswordResetCode,
  setOperatorPasswordOverride: sqliteStore.setOperatorPasswordHash,
  verifyOperatorPasswordOverride: sqliteStore.verifyOperatorPasswordOverride,
  clearOperatorPasswordOverride: sqliteStore.clearOperatorPasswordOverride,
  revokeAllSessionsForIdentity,
  stopSecurityCleanupTimers
};
