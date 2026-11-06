// One Netlify Function that serves every /api/* route.
// The handlers under /api are written in the (req, res) style (the same code runs under
// tools/devserver.mjs locally). This file adapts Netlify's standard Request/Response to that
// style, so the handlers themselves didn't need to change. Routes are imported statically so
// Netlify's bundler packs them all into this single function.
import health from '../../api/health.js';
import version from '../../api/version.js';
import aiJev from '../../api/ai/jev.js';
import aiGemini from '../../api/ai/gemini.js';
import aiTurbo from '../../api/ai/turbo.js';
import authLogout from '../../api/auth/logout.js';
import authPat from '../../api/auth/pat.js';
import authToken from '../../api/auth/token.js';
import capitalLogin from '../../api/capital/login.js';
import capitalLogout from '../../api/capital/logout.js';
import capitalProxy from '../../api/capital/proxy.js';
import capitalStatus from '../../api/capital/status.js';
import cryptoProxy from '../../api/crypto/proxy.js';
import cryptoLink from '../../api/crypto/link.js';
import derivAccounts from '../../api/deriv/accounts.js';
import derivOtp from '../../api/deriv/otp.js';
import prefs from '../../api/prefs.js';
import proofRoute from '../../api/proof.js';
import ticksRoute from '../../api/ticks.js';
import lessonsRoute from '../../api/lessons.js';
import statsRoute from '../../api/stats.js';
import supportRoute from '../../api/support.js';
import signupRoute from '../../api/signup.js';
import accountStatus from '../../api/account/status.js';
import accountUnlock from '../../api/account/unlock.js';
import accountSync from '../../api/account/sync.js';
import accountLock from '../../api/account/lock.js';
import accountAdmin from '../../api/account/admin.js';
import accountInbox from '../../api/account/inbox.js';
import accountOwner from '../../api/account/owner.js';
import syncLease from '../../api/sync/lease.js';
import syncTrades from '../../api/sync/trades.js';
import syncControl from '../../api/sync/control.js';
import { gate } from '../../api/_lib/account.js';

export const ROUTES = {
  'health': health, 'version': version,
  'ai/jev': aiJev, 'ai/gemini': aiGemini, 'ai/turbo': aiTurbo,
  'auth/logout': authLogout, 'auth/pat': authPat, 'auth/token': authToken,
  'capital/login': capitalLogin, 'capital/logout': capitalLogout, 'capital/proxy': capitalProxy, 'capital/status': capitalStatus,
  // On Netlify, /api/crypto/proxy is answered by the Bybit Edge Function first (non-US location).
  // This entry is the fallback if that edge function is ever disabled.
  'crypto/proxy': cryptoProxy, 'crypto/link': cryptoLink,
  'deriv/accounts': derivAccounts, 'deriv/otp': derivOtp, 'prefs': prefs, 'proof': proofRoute, 'ticks': ticksRoute, 'lessons': lessonsRoute, 'stats': statsRoute, 'support': supportRoute, 'signup': signupRoute,
  'account/status': accountStatus, 'account/unlock': accountUnlock, 'account/sync': accountSync, 'account/lock': accountLock, 'account/admin': accountAdmin, 'account/inbox': accountInbox, 'account/owner': accountOwner,
  'sync/lease': syncLease, 'sync/trades': syncTrades, 'sync/control': syncControl,
};

const SECURITY = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'Cache-Control': 'no-store' };

// A minimal Vercel/Express-style response object that records what the handler does.
function makeRes() {
  const headers = new Map(); // lowercased name → { name, value }
  const res = {
    statusCode: 200, body: '',
    setHeader(name, value) { headers.set(name.toLowerCase(), { name, value }); return res; },
    getHeader(name) { return headers.get(name.toLowerCase())?.value; },
    removeHeader(name) { headers.delete(name.toLowerCase()); },
    status(code) { res.statusCode = code; return res; },
    json(obj) { if (!res.getHeader('Content-Type')) res.setHeader('Content-Type', 'application/json'); res.body = JSON.stringify(obj); return res; },
    send(b) { res.body = typeof b === 'string' ? b : JSON.stringify(b); return res; },
    end(b) { if (b != null) res.body = b instanceof Uint8Array ? b : String(b); return res; }, // pictures stay binary
    _headers: headers,
  };
  return res;
}

export function routeOf(pathname) {
  const m = /^\/(?:\.netlify\/functions\/)?api\/(.+?)\/?$/.exec(pathname);
  return m ? m[1] : null;
}

export default async function handler(request) {
  const url = new URL(request.url);
  const route = routeOf(url.pathname);
  const fn = route && Object.prototype.hasOwnProperty.call(ROUTES, route) ? ROUTES[route] : null;
  if (!fn) return new Response(JSON.stringify({ error: 'Not found' }), { status: 404, headers: { 'Content-Type': 'application/json', ...SECURITY } });

  const headers = {};
  request.headers.forEach((v, k) => { headers[k.toLowerCase()] = v; });
  if (!headers.host) headers.host = url.host;
  if (!headers['x-forwarded-proto']) headers['x-forwarded-proto'] = url.protocol.replace(':', '');

  const raw = request.method === 'GET' || request.method === 'HEAD' ? '' : await request.text();
  let body = raw;
  if (raw && (headers['content-type'] || '').includes('json')) { try { body = JSON.parse(raw); } catch { body = raw; } }

  const req = { method: request.method, url: url.pathname + url.search, headers, query: Object.fromEntries(url.searchParams), body };
  const res = makeRes();
  try {
    if (await gate(route, req, res)) await fn(req, res); // every route except sign-in/version needs an unlocked Nexus account
  } catch (e) {
    console.error(`[nexus] ${route}: ${e?.message || e}`);
    res.status(500); res.setHeader('Content-Type', 'application/json'); res.body = JSON.stringify({ error: e?.message || 'Server error' });
  }

  const out = new Headers(SECURITY);
  for (const { name, value } of res._headers.values()) {
    if (Array.isArray(value)) { out.delete(name); for (const v of value) out.append(name, String(v)); }
    else out.set(name, String(value));
  }
  const noBody = res.statusCode === 204 || res.statusCode === 304 || request.method === 'HEAD';
  return new Response(noBody ? null : res.body, { status: res.statusCode, headers: out });
}

export const config = { path: '/api/*' };
