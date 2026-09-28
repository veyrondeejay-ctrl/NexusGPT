// Shadow proof backup for Nexus Binary: the live shadow record of every setup, saved against your Deriv login, so a
// new device, another browser or a cleared cache starts with the evidence Nexus already gathered instead of zero.
// GET → { proof, savedAt }; POST { proof: { pooled: [...], market: [...] } } → save. Compact: one character per result.
import { guard, getSession, readBody, sendError } from './_lib/session.js';
import { prefsStore } from './_lib/store.js';
import { userKey } from './prefs.js';

const MAX = 3 * 1024 * 1024;
const okBook = (b) => b && typeof b.k === 'string' && b.k.length < 80 && typeof b.w === 'string' && /^[01]*$/.test(b.w) && b.w.length <= 5000 && Number.isFinite(Number(b.r))
  && (b.hw == null || (typeof b.hw === 'string' && /^[01]*$/.test(b.hw) && b.hw.length <= 20000));

export default async function handler(req, res) {
  const method = req.method === 'GET' ? 'GET' : 'POST';
  if (!guard(req, res, method)) return;
  try {
    const session = getSession(req);
    if (!session) return res.status(401).json({ error: 'Not signed in', code: 'NoSession' });
    const uk = await userKey(req, res, session);
    if (!uk) return res.status(502).json({ error: 'Could not identify your Deriv account' });
    const store = await prefsStore(), key = `proof-${uk}`;
    if (method === 'GET') {
      const rec = await store.get(key);
      return res.status(200).json({ ok: true, proof: rec?.proof || null, savedAt: rec?.savedAt || 0 });
    }
    const { proof } = readBody(req);
    if (!proof || !Array.isArray(proof.pooled) || !Array.isArray(proof.market)) return res.status(400).json({ error: 'proof must have pooled and market lists' });
    const meta = proof.seedMeta && typeof proof.seedMeta === 'object' ? { at: Number(proof.seedMeta.at) || 0, pages: Number(proof.seedMeta.pages) || 0, syms: String(proof.seedMeta.syms || '').slice(0, 600), specs: String(proof.seedMeta.specs || '').slice(0, 4000), markets: Number(proof.seedMeta.markets) || 0, outcomes: Number(proof.seedMeta.outcomes) || 0, ticks: Number(proof.seedMeta.ticks) || 0 } : null;
    const clean = { pooled: proof.pooled.filter(okBook), market: proof.market.filter(okBook), strat: (Array.isArray(proof.strat) ? proof.strat : []).filter(okBook), seedMeta: meta };
    const json = JSON.stringify(clean);
    if (json.length > MAX) return res.status(413).json({ error: 'Proof backup too large' });
    const savedAt = Date.now();
    await store.set(key, { proof: clean, savedAt });
    res.status(200).json({ ok: true, savedAt, books: clean.pooled.length + clean.market.length + clean.strat.length });
  } catch (err) { sendError(res, err); }
}
