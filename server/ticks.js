// Shared tick archive for Nexus Binary: a rolling record of past ticks per market (public market data), so analysis on
// any device can start from far more history than Deriv hands back at startup and keeps growing day by day.
// GET ?sym=R_50 → { sym, dec, t0, dt, p } ; POST { sym, dec, t0, dt, p } → merge (newest 60,000 ticks kept).
// Encoding: t0 = first epoch, dt = epoch steps, p = price × 10^dec as integers. Signed-in Deriv sessions only.
import { guard, getSession, readBody, sendError } from './_lib/session.js';
import { prefsStore } from './_lib/store.js';

const KEEP = 60000, SYM = /^(R_\d{2,3}|1HZ\d{2,3}V|JD\d{2,3}|stpRNG\d?)$/; // Deriv's volatility / jump / step indices only
export function decode(a) {
  if (!a || !Array.isArray(a.dt) || !Array.isArray(a.p) || a.dt.length !== a.p.length) return [];
  const out = []; let t = Number(a.t0);
  for (let i = 0; i < a.p.length; i++) { t += i ? Number(a.dt[i]) : 0; out.push([t, Number(a.p[i])]); }
  return out.filter(([t, p]) => Number.isFinite(t) && Number.isFinite(p));
}
export function encode(sym, dec, rows) {
  rows = rows.slice(-KEEP);
  return { sym, dec, t0: rows[0]?.[0] ?? 0, dt: rows.map((r, i) => (i ? r[0] - rows[i - 1][0] : 0)), p: rows.map((r) => r[1]), n: rows.length, last: rows[rows.length - 1]?.[0] ?? 0 };
}
// Merge by epoch; reject batches whose prices jump more than 20% from the archive (bad or foreign data).
export function merge(cur, add) {
  const a = decode(cur), b = decode(add), nowS = Date.now() / 1000;
  if (!b.length) return cur;
  if (a.length && cur.dec !== add.dec) return cur;
  if (b.some(([t], i) => t > nowS + 60 || (i && t <= b[i - 1][0]))) return cur; // no future ticks; times must increase
  if (a.length) { // sanity check against the archive only across a short gap (prices drift over days)
    const [lt, ref] = a[a.length - 1];
    if (Math.abs(b[0][0] - lt) < 3600 && b.some(([, p]) => Math.abs(p - ref) > Math.abs(ref) * 0.2)) return cur;
  }
  const m = new Map(a); for (const [t, p] of b) m.set(t, p);
  return encode(add.sym, add.dec, [...m.entries()].sort((x, y) => x[0] - y[0]));
}

export default async function handler(req, res) {
  const method = req.method === 'GET' ? 'GET' : 'POST';
  if (!guard(req, res, method)) return;
  try {
    if (!getSession(req)) return res.status(401).json({ error: 'Not signed in', code: 'NoSession' });
    const store = await prefsStore();
    if (method === 'GET') {
      const sym = String(new URL(req.url, 'http://x').searchParams.get('sym') || '');
      if (!SYM.test(sym)) return res.status(400).json({ error: 'Bad market' });
      return res.status(200).json({ ok: true, archive: (await store.get(`ticks-${sym}`)) || null });
    }
    const body = readBody(req), sym = String(body.sym || '');
    if (!SYM.test(sym) || !Number.isInteger(body.dec) || body.dec < 0 || body.dec > 8) return res.status(400).json({ error: 'Bad archive' });
    if (!Array.isArray(body.p) || body.p.length > 20000) return res.status(413).json({ error: 'Too many ticks in one batch' });
    const cur = await store.get(`ticks-${sym}`);
    if (!decode({ t0: body.t0, dt: body.dt, p: body.p }).length) return res.status(400).json({ error: 'Empty or malformed batch' });
    const next = merge(cur || { sym, dec: body.dec, t0: 0, dt: [], p: [] }, { sym, dec: body.dec, t0: body.t0, dt: body.dt, p: body.p });
    await store.set(`ticks-${sym}`, next);
    res.status(200).json({ ok: true, n: next.n, last: next.last });
  } catch (err) { sendError(res, err); }
}
