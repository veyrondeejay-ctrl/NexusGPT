// Bybit proxy (Node runtime — local dev and fallback; on Netlify the Edge Function in
// netlify/edge-functions/bybit.js answers first). Keys come from the site-linked cookie or the server
// environment. Public market data is always allowed; signed trading calls only for allow-listed
// endpoints (no withdrawals/transfers exist in the list).
import { guard, readBody, sendError } from '../_lib/session.js';
import { bybit, isPrivate, isPublic } from '../_lib/bybit.js';
import { resolveKeys, statusOf } from '../_lib/cryptokeys.js';

export default async function handler(req, res) {
  const k = resolveKeys(req);
  if (req.method === 'GET' && req.query?.status !== undefined) return res.status(200).json(statusOf(k));
  if (!guard(req, res, 'POST')) return;
  try {
    const { method = 'GET', path, params } = readBody(req);
    if (typeof path !== 'string' || !(isPrivate(method, path) || isPublic(method, path))) return res.status(403).json({ error: `Not allowed: ${method} ${path}` });
    if (isPrivate(method, path) && !k.configured) return res.status(503).json({ error: 'Bybit is not linked yet — add your Bybit API key in Nexus Crypto Trader → Keys', code: 'NoKeys' });
    const r = await bybit(method, path, params || {}, k);
    res.status(r.status === 200 && r.json.retCode && r.json.retCode !== 0 ? 400 : r.status).json({ mode: k.mode, ...r.json });
  } catch (err) { sendError(res, err.name === 'TimeoutError' ? Object.assign(new Error('Bybit did not respond in time'), { status: 504 }) : err); }
}
