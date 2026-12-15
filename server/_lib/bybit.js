// Bybit v5 REST with HMAC signing (Node runtime: local dev server and tests). On Netlify the live
// proxy runs as an Edge Function instead — see netlify/edge-functions/bybit.js — so it isn't in the US.
import crypto from 'node:crypto';
import { isPrivate, isPublic, modeOf, buildRequest, signString, RECV } from './bybit-rules.js';

export { isPrivate, isPublic };
export const mode = () => modeOf(process.env.BYBIT_MODE);
export const configured = () => !!(process.env.BYBIT_API_KEY && process.env.BYBIT_API_SECRET);

export function sign(secret, ts, key, payload) {
  return crypto.createHmac('sha256', secret).update(signString(ts, key, payload)).digest('hex');
}

// creds: { key, secret, mode } — from the site-linked cookie or the server environment.
export async function bybit(method, path, params = {}, creds = { key: process.env.BYBIT_API_KEY, secret: process.env.BYBIT_API_SECRET, mode: mode() }) {
  const { priv, url, body, payload } = buildRequest(method, path, params, creds.mode);
  const headers = { 'Content-Type': 'application/json' };
  if (priv) {
    const ts = String(Date.now());
    Object.assign(headers, { 'X-BAPI-API-KEY': creds.key, 'X-BAPI-TIMESTAMP': ts, 'X-BAPI-RECV-WINDOW': RECV, 'X-BAPI-SIGN': sign(creds.secret, ts, creds.key, payload) });
  }
  const r = await fetch(url, { method, headers, body: body || undefined, signal: AbortSignal.timeout(8000) });
  const j = await r.json().catch(() => ({}));
  return { status: r.status, json: j };
}
