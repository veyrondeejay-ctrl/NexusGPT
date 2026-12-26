// Shared trade ledger and "one controller at a time" lease for an account (Deriv / Capital.com / Bybit).
// The browser calls /api/sync/ready, /api/sync/lease and /api/sync/trades (see js/shared.js).
import crypto from 'node:crypto';
import { guard, readBody, sendError } from './session.js';
import { liveAccount } from './account.js';
import { prefsStore } from './store.js';

const LEASE_MS = 40_000;      // the browser renews every 6 s; a closed tab frees the lease within this time
const MAX_TRADES = 2000, MAX_TRADE_BYTES = 20 * 1024;
const str = (v, n) => (typeof v === 'string' && v.length > 0 && v.length <= n ? v : null);

async function scopeKey(req, src) {
  const platform = str(src.platform, 20), account = str(String(src.account ?? ''), 64), environment = str(src.environment, 20);
  if (!platform || !account || !environment) return null;
  const who = (await liveAccount(req))?.a.id || 'open';
  return crypto.createHash('sha256').update(`${who}|${platform}|${account}|${environment}`).digest('hex').slice(0, 40);
}

export async function syncReady(req, res) {
  if (!guard(req, res, 'GET')) return;
  res.status(200).json({ ok: true });
}

export async function syncLease(req, res) {
  if (!guard(req, res, 'POST')) return;
  const started = performance.now();
  const respond = (body) => {
    const ms = performance.now() - started;
    res.setHeader?.('Server-Timing', `sync;dur=${ms.toFixed(1)}`);
    if (ms >= 500) console.warn(`[nexus] slow sync lease: ${ms.toFixed(0)}ms`);
    return res.status(200).json(body);
  };
  try {
    const b = readBody(req) || {};
    const key = await scopeKey(req, b), owner = str(b.owner, 80);
    if (!key || !owner) return res.status(400).json({ error: 'Bad sync request' });
    const store = await prefsStore(), k = `lease-${key}`, now = Date.now(), expiresAt = now + LEASE_MS;
    if (typeof store.claimLease === 'function') {
      const result = await store.claimLease(k, owner, now, expiresAt, !!b.release);
      return respond({ ok: true, ...result });
    }
    // Compatibility for stores without conditional writes; use SQLite/Redis for multi-instance control.
    const cur = await store.get(k);
    const free = !cur || cur.expiresAt <= now || cur.owner === owner;
    if (b.release) { if (cur && cur.owner === owner) await store.set(k, null); return respond({ ok: true, controller: false }); }
    if (!free) return respond({ ok: true, controller: false, expiresAt: cur.expiresAt });
    await store.set(k, { owner, expiresAt });
    respond({ ok: true, controller: true, expiresAt });
  } catch (err) { const ms = performance.now() - started; console.error(`[nexus] sync lease failed after ${ms.toFixed(0)}ms: ${err.message}`); sendError(res, err); }
}

export async function syncTrades(req, res) {
  if (!guard(req, res, req.method === 'GET' ? 'GET' : 'POST')) return;
  try {
    const src = req.method === 'GET' ? req.query || {} : readBody(req) || {};
    const key = await scopeKey(req, src);
    if (!key) return res.status(400).json({ error: 'Bad sync request' });
    const store = await prefsStore(), k = `trades-${key}`;
    const list = (await store.get(k)) || [];
    if (req.method === 'GET') return res.status(200).json({ trades: list });
    const t = src.trade;
    if (!t || typeof t !== 'object' || Array.isArray(t) || t.id == null || JSON.stringify(t).length > MAX_TRADE_BYTES) return res.status(400).json({ error: 'Bad trade' });
    const i = list.findIndex((x) => x.id === t.id);
    if(i>=0 && list[i].status && list[i].status!=='open' && t.status==='open')
      return res.status(200).json({ok:true,count:list.length});
    if (i >= 0 && JSON.stringify(list[i]) === JSON.stringify(t)) return res.status(200).json({ok:true,count:list.length});
    if (i >= 0) list[i] = t; else list.push(t);
    await store.set(k, list.length > MAX_TRADES ? list.slice(-MAX_TRADES) : list);
    res.status(200).json({ ok: true, count: list.length });
  } catch (err) { sendError(res, err); }
}

