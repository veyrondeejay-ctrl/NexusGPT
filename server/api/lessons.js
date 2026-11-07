// Lessons shared by all three Nexus traders. POST { lessons: [...] } adds closed contracts; GET ?p=binary|cfds|crypto
// returns what the AIs should act on (see js/lessons-core.js). Kept per PIN (each person's own record).
import { guard, readBody, sendError } from './_lib/session.js';
import { prefsStore } from './_lib/store.js';
import { accountOf } from './_lib/account.js';
import { summarize } from '../../js/lessons-core.js';

const KEEP = 1500;
const P = new Set(['binary', 'cfds', 'crypto']);
const clean = (x) => ({ t: Number(x.t) || Date.now(), p: String(x.p), m: String(x.m || '').slice(0, 40), k: String(x.k || '').slice(0, 60), by: String(x.by || 'nexus').slice(0, 20),
  c: Number.isFinite(+x.c) ? Math.round(+x.c) : null, w: x.w ? 1 : 0, pl: Math.round((Number(x.pl) || 0) * 100) / 100, be: Number.isFinite(+x.be) ? Math.max(0, Math.min(1, +x.be)) : 0.5 });

export default async function handler(req, res) {
  const method = req.method === 'GET' ? 'GET' : 'POST';
  if (!guard(req, res, method)) return;
  try {
    const key = `lessons-${accountOf(req)?.id || 'local'}`;
    const store = await prefsStore();
    const list = (await store.get(key)) || [];
    if (method === 'GET') {
      const p = String(req.query?.p || new URL(req.url, 'http://x').searchParams.get('p') || 'binary');
      if (!P.has(p)) return res.status(400).json({ error: 'Unknown trader' });
      return res.status(200).json({ ok: true, ...summarize(list, p) });
    }
    const add = (readBody(req).lessons || []).filter((x) => x && P.has(x.p)).slice(0, 200).map(clean);
    if (!add.length) return res.status(400).json({ error: 'No lessons' });
    const next = [...list, ...add].slice(-KEEP);
    await store.set(key, next);
    res.status(200).json({ ok: true, added: add.length, total: next.length });
  } catch (err) { sendError(res, err); }
}
