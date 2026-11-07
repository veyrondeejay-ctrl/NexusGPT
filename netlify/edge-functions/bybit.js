// Nexus Crypto's Bybit proxy as a Netlify Edge Function. Keys come from the site-linked cookie
// (Nexus Crypto → Keys) or, if none, from the server environment variables.
// Why the edge: Bybit refuses requests from US servers, and Netlify's free-plan Functions run in
// Ohio (US). Edge Functions run at the Netlify location nearest the person using Nexus instead,
// so Bybit sees a non-US request. Same rules as api/crypto/proxy.js: public market data always,
// signed trading calls only for allow-listed endpoints (no withdrawals or transfers exist in the list).
import { isPrivate, isPublic, modeOf, buildRequest, signString, RECV } from '../../server/api/_lib/bybit-rules.js';
import { BUILTIN } from '../../server/api/_lib/builtin-keys.js';

const env = (k) => (globalThis.Netlify?.env?.get?.(k)) ?? (globalThis.process?.env?.[k]);
const json = (status, obj) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const enc = new TextEncoder();
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

async function hmacHex(secret, msg) {
  const k = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', k, enc.encode(msg)));
}

// Same key as api/_lib/session.js → sessionSecret(): NEXUS_SESSION_SECRET, or derived from the API keys.
const DERIVE_FROM = ['GROQ_API_KEY', 'LANGSMITH_API_KEY', 'AI_GATEWAY_API_KEY', 'BYBIT_API_SECRET'];
async function sessionSecret() {
  const own = env('NEXUS_SESSION_SECRET');
  if (own && own.length >= 16) return own;
  const parts = DERIVE_FROM.map((k) => env(k) || '').filter((v) => v.length >= 16);
  if (!parts.length) return null;
  return 'derived:' + hex(await crypto.subtle.digest('SHA-256', enc.encode(`nexus-session-v1|${parts.join('|')}`)));
}

// Reads a cookie sealed by api/_lib/session.js (AES-256-GCM: iv|tag|ct): nexus_x = site-linked keys,
// nexus_a = the unlocked Nexus account (same rules as api/_lib/account.js → gate()).
const siteKeys = (req) => readSealed(req, 'nexus_x');
// The PIN check (unlocked, not revoked or expired, and — for user PINs — the Bybit key captured for that PIN) lives in
// the account function; the edge asks it and remembers the answer for 30 s per browser.
const seen = new Map();
async function unlocked(req) {
  if (String(env('NEXUS_ACCOUNT_GATE') || '').toLowerCase() === 'off') return { ok: true };
  const a = await readSealed(req, 'nexus_a');
  if (!(a && a.id && a.dk && a.exp > Date.now())) return { ok: false };
  const ck = req.headers.get('cookie') || '';
  const k = await hex(await crypto.subtle.digest('SHA-256', enc.encode(ck)));
  const c = seen.get(k); if (c && Date.now() - c.at < 30e3) return c.v;
  let v = { ok: false };
  try {
    const r = await fetch(new URL('/api/account/status', req.url), { headers: { cookie: ck }, signal: AbortSignal.timeout(4000) });
    const j = await r.json();
    v = { ok: !!j.unlocked, bybitBlocked: j.bybit === 'blocked' };
  } catch { v = { ok: true }; } // account service unreachable: the sealed 3-day cookie already proved the PIN
  if (seen.size > 500) seen.clear();
  seen.set(k, { at: Date.now(), v });
  return v;
}
async function readSealed(req, name) {
  try {
    const jar = {};
    for (const part of (req.headers.get('cookie') || '').split(';')) { const i = part.indexOf('='); if (i > 0) jar[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim()); }
    let sealed = '';
    for (let i = 0; i < 4 && jar[`${name}${i}`]; i++) sealed += jar[`${name}${i}`];
    if (!sealed) return {};
    const secret = await sessionSecret(); if (!secret) return {};
    const b64 = sealed.replace(/-/g, '+').replace(/_/g, '/'); const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
    const buf = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    const iv = buf.slice(0, 12), tag = buf.slice(12, 28), ct = buf.slice(28);
    const data = new Uint8Array(ct.length + tag.length); data.set(ct); data.set(tag, ct.length);
    const key = await crypto.subtle.importKey('raw', await crypto.subtle.digest('SHA-256', enc.encode(secret)), 'AES-GCM', false, ['decrypt']);
    return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, data))) || {};
  } catch { return {}; }
}

async function resolveKeys(req) {
  const s = await siteKeys(req);
  const site = !!(s.bk && s.bs);
  const key = site ? s.bk : env('BYBIT_API_KEY'), secret = site ? s.bs : env('BYBIT_API_SECRET');
  const jevKey = s.jev || env('AI_GATEWAY_API_KEY') || BUILTIN.OPENROUTER_API_KEY || BUILTIN.AI_GATEWAY_API_KEY || null;
  return {
    key, secret, configured: !!(key && secret), mode: site ? modeOf(s.mode) : modeOf(env('BYBIT_MODE')),
    status: { ok: true, bybitConfigured: !!(key && secret), mode: site ? modeOf(s.mode) : modeOf(env('BYBIT_MODE')), bybitSource: site ? 'site' : (key && secret ? 'server' : null), keyHint: key ? `…${String(key).slice(-4)}` : null, jev: !!jevKey, jevSource: s.jev ? 'site' : env('AI_GATEWAY_API_KEY') ? 'server' : (BUILTIN.OPENROUTER_API_KEY || BUILTIN.AI_GATEWAY_API_KEY) ? 'builtin' : null, runtime: 'edge' },
  };
}

export default async function handler(req) {
  const u = await unlocked(req);
  if (!u.ok) return json(401, { error: 'Nexus is locked — enter your PIN', code: 'NexusLocked' });
  const k = await resolveKeys(req);
  const url = new URL(req.url);
  if (req.method === 'GET' && url.searchParams.has('status')) return json(200, k.status);
  if (req.method !== 'POST') return json(405, { error: 'Method not allowed' });
  if (req.headers.get('x-nexus') !== '1') return json(403, { error: 'Missing X-Nexus header' });
  let input = {};
  try { input = await req.json(); } catch { /* empty body */ }
  const { method = 'GET', path, params } = input || {};
  if (typeof path !== 'string' || !(isPrivate(method, path) || isPublic(method, path))) return json(403, { error: `Not allowed: ${method} ${path}` });
  if (isPrivate(method, path) && u.bybitBlocked) return json(403, { error: 'This PIN is tied to a different Bybit account — ask the admin to reset it', code: 'PinBound' });
  if (isPrivate(method, path) && !k.configured) return json(503, { error: 'Bybit is not linked yet — add your Bybit API key in Nexus Crypto Trader → Keys', code: 'NoKeys' });
  try {
    const b = buildRequest(method, path, params || {}, k.mode);
    const headers = { 'Content-Type': 'application/json' };
    if (b.priv) {
      const ts = String(Date.now());
      Object.assign(headers, { 'X-BAPI-API-KEY': k.key, 'X-BAPI-TIMESTAMP': ts, 'X-BAPI-RECV-WINDOW': RECV, 'X-BAPI-SIGN': await hmacHex(k.secret, signString(ts, k.key, b.payload)) });
    }
    const r = await fetch(b.url, { method, headers, body: b.body || undefined, signal: AbortSignal.timeout(8000) });
    const j = await r.json().catch(() => ({}));
    if (r.status === 403 && !j.retCode) return json(502, { error: 'Bybit refused this server location (region block). Nexus Crypto Trader must run from a non-US location.', code: 'RegionBlocked' });
    return json(r.status === 200 && j.retCode && j.retCode !== 0 ? 400 : r.status, { mode: k.mode, ...j });
  } catch (err) {
    const timeout = err?.name === 'TimeoutError' || err?.name === 'AbortError';
    return json(timeout ? 504 : 502, { error: timeout ? 'Bybit did not respond in time' : `Could not reach Bybit: ${err?.message || err}`, code: timeout ? 'BybitTimeout' : 'BybitUnreachable' });
  }
}

export const config = { path: '/api/crypto/proxy' };
