// Server-side Capital.com client. Credentials live only in the encrypted HttpOnly cookie.
import { timedFetch } from './deriv.js';

export const CAP_COOKIE = 'nexus_c';
export const BASE = { demo: 'https://demo-api-capital.backend-capital.com', live: 'https://api-capital.backend-capital.com' };

export async function createSession({ env, apiKey, identifier, password }) {
  const r = await timedFetch(`${BASE[env]}/api/v1/session`, {
    method: 'POST',
    headers: { 'X-CAP-API-KEY': apiKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier, password, encryptedPassword: false }),
  });
  const json = await r.json().catch(() => ({}));
  if (!r.ok) {
    const code = json.errorCode || `HTTP_${r.status}`;
    const msg = {
      'error.invalid.details': 'Capital.com rejected the login. Check your email/login and the API key password (not your account password).',
      'error.invalid.api.key': 'That API key is not valid, paused or expired.',
      'error.too-many.requests': 'Too many login attempts — wait a few seconds and try again.',
    }[code] || `Capital.com login failed (${code})`;
    throw Object.assign(new Error(msg), { status: r.status === 429 ? 429 : 401, code });
  }
  if (!r.headers.get('CST') || !r.headers.get('X-SECURITY-TOKEN')) throw Object.assign(new Error('Incomplete Capital session'), { status: 502 });
  return { cst: r.headers.get('CST'), xst: r.headers.get('X-SECURITY-TOKEN'), info: json };
}

// Only the endpoints Nexus needs; anything else is refused.
const ALLOW = [
  ['GET', /^\/api\/v1\/(session|accounts|accounts\/preferences|positions|workingorders|markets|marketnavigation|clientsentiment|ping|time)$/],
  ['GET', /^\/api\/v1\/(markets|positions|confirms|prices|marketnavigation|clientsentiment)\/[A-Za-z0-9._\-~%]{1,80}$/],
  ['GET', /^\/api\/v1\/history\/(activity|transactions)$/],
  ['PUT', /^\/api\/v1\/session$/],
  ['POST', /^\/api\/v1\/positions$/],
  ['PUT', /^\/api\/v1\/positions\/[A-Za-z0-9\-]{1,80}$/],
  ['DELETE', /^\/api\/v1\/positions\/[A-Za-z0-9\-]{1,80}$/],
];
export function allowed(method, path) {
  const bare = path.split('?')[0];
  return ALLOW.some(([m, re]) => m === method && re.test(bare));
}

export async function capCall(sess, method, path, body) {
  const doFetch = () => timedFetch(`${BASE[sess.env]}${path}`, {
    method,
    headers: { CST: sess.cst, 'X-SECURITY-TOKEN': sess.xst, 'Content-Type': 'application/json' },
    body: body && method !== 'GET' && method !== 'DELETE' ? JSON.stringify(body) : undefined,
  });
  let r = await doFetch();
  let renewed = null;
  // Sessions expire after 10 minutes of inactivity: log in again once and retry.
  if (r.status === 401) {
    // Several calls can find the session expired at once and all log in again; Capital allows about one login a
    // second, so a 'too many requests' gets a short wait and one more try.
    let s2;
    try { s2 = await createSession(sess); }
    catch (e) { if (e.status !== 429) throw e; await new Promise((r) => setTimeout(r, 1200 + Math.random() * 800)); s2 = await createSession(sess); }
    renewed = { ...sess, cst: s2.cst, xst: s2.xst, accountId: sess.accountId };
    if (sess.accountId && s2.info?.currentAccountId !== sess.accountId) {
      const switched = await timedFetch(`${BASE[sess.env]}/api/v1/session`, { method: 'PUT', headers: { CST: renewed.cst, 'X-SECURITY-TOKEN': renewed.xst, 'Content-Type': 'application/json' }, body: JSON.stringify({ accountId: sess.accountId }) });
      if (!switched.ok) throw Object.assign(new Error('Could not restore selected Capital account'), { status: 409 });
      renewed.xst = switched.headers.get('X-SECURITY-TOKEN') || renewed.xst;
    }
    Object.assign(sess, renewed);
    r = await doFetch();
  }
  const text = await r.text();
  let json; try { json = text ? JSON.parse(text) : {}; } catch { json = { raw: text }; }
  if (method === 'GET' && r.ok && (!json || typeof json !== 'object' || 'raw' in json || !text || (path.split('?')[0] === '/api/v1/positions' && !Array.isArray(json.positions)))) {
    throw Object.assign(new Error('Invalid Capital read response'), { status: 502 });
  }
  return { status: r.status, json, renewed, xst: r.headers.get('X-SECURITY-TOKEN') };
}
