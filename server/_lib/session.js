// Encrypted, HttpOnly session cookie. Page scripts can never read the token.
// Keyed by NEXUS_SESSION_SECRET if set, otherwise derived from the server's API keys (see sessionSecret).
import crypto from 'node:crypto';

const COOKIE = 'nexus_s';
const MAX_CHUNKS = 4;
const CHUNK = 3600;
const THIRTY_DAYS = 60 * 60 * 24 * 30;

// The cookie-encryption key. NEXUS_SESSION_SECRET is optional: when it isn't set, the key is derived
// from API keys already configured on the server (Groq, LangSmith, AI Gateway, Bybit), which are just as
// secret. Rotating that key only signs people out once — nothing else breaks.
const DERIVE_FROM = ['GROQ_API_KEY', 'LANGSMITH_API_KEY', 'AI_GATEWAY_API_KEY', 'BYBIT_API_SECRET'];
export function sessionSecret() {
  const own = process.env.NEXUS_SESSION_SECRET;
  if (own && own.length >= 16) return own;
  const parts = DERIVE_FROM.map((k) => process.env[k] || '').filter((v) => v.length >= 16);
  if (!parts.length) return null;
  return 'derived:' + crypto.createHash('sha256').update(`nexus-session-v1|${parts.join('|')}`).digest('hex');
}

function key() {
  const secret = sessionSecret();
  if (!secret) throw Object.assign(new Error('No server key is set yet. Add GROQ_API_KEY (or NEXUS_SESSION_SECRET) in your Netlify environment variables, then redeploy.'), { code: 'NoSecret' });
  return crypto.createHash('sha256').update(secret).digest();
}

export function seal(obj) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const ct = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64url');
}

export function unseal(token) {
  const buf = Buffer.from(token, 'base64url');
  const d = crypto.createDecipheriv('aes-256-gcm', key(), buf.subarray(0, 12));
  d.setAuthTag(buf.subarray(12, 28));
  return JSON.parse(Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString('utf8'));
}

export function parseCookies(req) {
  const out = {};
  const raw = req.headers?.cookie || '';
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

export function getSession(req, name = COOKIE) {
  const c = parseCookies(req);
  let joined = '';
  for (let i = 0; i < MAX_CHUNKS; i++) {
    const v = c[`${name}${i}`];
    if (!v) break;
    joined += v;
  }
  if (!joined) return null;
  try { return unseal(joined); } catch { return null; }
}

function cookieAttrs(req, maxAge) {
  const proto = req.headers?.['x-forwarded-proto'] || '';
  const host = req.headers?.host || '';
  const secure = proto === 'https' || !/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host);
  const parts = ['Path=/', 'HttpOnly', 'SameSite=Lax'];
  if (secure) parts.push('Secure');
  if (maxAge != null) parts.push(`Max-Age=${maxAge}`);
  return parts.join('; ');
}

// Several cookies can be set in one response (e.g. unlocking a Nexus account restores every login at once),
// so new Set-Cookie lines are added to any already on the response instead of replacing them.
function addCookies(res, lines) {
  const prev = res.getHeader?.('Set-Cookie');
  const keep = (Array.isArray(prev) ? prev : prev ? [prev] : []).filter((c) => !lines.some((l) => String(c).split('=')[0] === l.split('=')[0]));
  res.setHeader('Set-Cookie', [...keep, ...lines]);
}

export function setSession(req, res, session, name = COOKIE, maxAgeSec = null) {
  const sealed = seal(session);
  const chunks = [];
  for (let i = 0; i < sealed.length; i += CHUNK) chunks.push(sealed.slice(i, i + CHUNK));
  if (chunks.length > MAX_CHUNKS) throw new Error('Session too large');
  const maxAge = maxAgeSec ?? (session.remember ? THIRTY_DAYS : undefined);
  const headers = [];
  for (let i = 0; i < MAX_CHUNKS; i++) {
    headers.push(i < chunks.length
      ? `${name}${i}=${chunks[i]}; ${cookieAttrs(req, maxAge)}`
      : `${name}${i}=; ${cookieAttrs(req, 0)}`);
  }
  addCookies(res, headers);
}

export function clearSession(req, res, name = COOKIE) {
  const headers = [];
  for (let i = 0; i < MAX_CHUNKS; i++) headers.push(`${name}${i}=; ${cookieAttrs(req, 0)}`);
  addCookies(res, headers);
}

// Shared request guards.
export function guard(req, res, method) {
  if (req.method !== method) { res.status(405).json({ error: 'Method not allowed' }); return false; }
  // Custom header forces a CORS preflight, which blocks cross-site form posts.
  if (method !== 'GET' && req.headers['x-nexus'] !== '1') { res.status(403).json({ error: 'Missing X-Nexus header' }); return false; }
  return true;
}

export function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') { try { return JSON.parse(req.body); } catch { return {}; } }
  return {};
}

export function sendError(res, err) {
  const status = err.code === 'NoSecret' ? 500 : (err.status || 500);
  console.error(`[nexus] ${err.code || 'Error'}: ${err.message}`);
  res.status(status).json({ error: err.message || 'Server error', code: err.code || 'ServerError' });
}
