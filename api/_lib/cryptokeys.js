// Keys for Nexus Crypto can be linked on the site (stored only in an encrypted, HttpOnly cookie in
// that browser) or set as server environment variables. Keys linked on the site take priority.
import { getSession } from './session.js';
import { modeOf } from './bybit-rules.js';
import { BUILTIN } from './builtin-keys.js';

export const X_COOKIE = 'nexus_x';
export const KEY_RE = /^[A-Za-z0-9]{8,64}$/;
export const SECRET_RE = /^[A-Za-z0-9]{8,128}$/;
export const JEV_RE = /^[\x21-\x7e]{16,300}$/;

export function siteKeys(req) {
  try { return getSession(req, X_COOKIE) || {}; } catch { return {}; }
}

export const viaOf = (k) => (!k ? null : /^sk-or-/.test(k) ? 'openrouter' : /^vck_/.test(k) ? 'gateway' : 'typesafe');

export function resolveKeys(req) {
  const s = siteKeys(req);
  const site = !!(s.bk && s.bs);
  const key = site ? s.bk : process.env.BYBIT_API_KEY;
  const secret = site ? s.bs : process.env.BYBIT_API_SECRET;
  return {
    key, secret, configured: !!(key && secret),
    mode: site ? modeOf(s.mode) : modeOf(process.env.BYBIT_MODE),
    bybitSource: site ? 'site' : (key && secret ? 'server' : null),
    keyHint: key ? `…${String(key).slice(-4)}` : null,
    jevKey: s.jev || process.env.OPENROUTER_API_KEY || process.env.TYPESAFE_API_KEY || process.env.AI_GATEWAY_API_KEY || BUILTIN.OPENROUTER_API_KEY || BUILTIN.AI_GATEWAY_API_KEY || null,
    jevSource: s.jev ? 'site' : (process.env.OPENROUTER_API_KEY || process.env.TYPESAFE_API_KEY || process.env.AI_GATEWAY_API_KEY) ? 'server' : (BUILTIN.OPENROUTER_API_KEY || BUILTIN.AI_GATEWAY_API_KEY) ? 'builtin' : null,
    // Every Jev key available, best first — if one is rejected, the next is tried.
    // [key, route] — site keys route by their shape (sk-or-… = OpenRouter, vck_… = Vercel AI Gateway, else TypeSafe direct).
    jevKeys: [[s.jev, viaOf(s.jev)], [process.env.OPENROUTER_API_KEY, 'openrouter'], [process.env.TYPESAFE_API_KEY, 'typesafe'], [process.env.AI_GATEWAY_API_KEY, 'gateway'], [BUILTIN.OPENROUTER_API_KEY, 'openrouter'], [BUILTIN.AI_GATEWAY_API_KEY, 'gateway']]
      .filter(([k], i, a) => k && a.findIndex(([x]) => x === k) === i),
  };
}

export function statusOf(k) {
  return { ok: true, bybitConfigured: k.configured, mode: k.mode, bybitSource: k.bybitSource, keyHint: k.keyHint, jev: !!k.jevKey, jevSource: k.jevSource };
}
