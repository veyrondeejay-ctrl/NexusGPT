// Per-account preferences for Nexus Deriv: settings plus "where you left off" (page, account type, whether
// automation was running). Keyed to your Deriv login (never to this device), so a refresh, another browser or
// tomorrow all come back the same. GET → { prefs, savedAt, persistent }; POST { prefs } → save.
import crypto from 'node:crypto';
import { guard, getSession, setSession, readBody, sendError } from './_lib/session.js';
import { callDeriv } from './_lib/deriv.js';
import { prefsStore } from './_lib/store.js';

const MAX = 24 * 1024;

export function userKeyFrom(accounts) {
  const ids = (accounts || []).map((a) => String(a.account_id || '')).filter(Boolean).sort();
  if (!ids.length) return null;
  const anchor = ids.find((id) => /^VR/i.test(id)) || ids[0]; // the demo account id is stable for a Deriv user
  return 'deriv-' + crypto.createHash('sha256').update(`nexus-prefs|${anchor}`).digest('hex').slice(0, 40);
}

export async function userKey(req, res, session) {
  if (session.uk) return session.uk;
  const r = await callDeriv(session, 'GET', '/trading/v1/options/accounts');
  if (r.status !== 200) return null;
  const uk = userKeyFrom(r.json?.data);
  if (uk) setSession(req, res, { ...(r.session || session), uk });
  return uk;
}

export default async function handler(req, res) {
  const method = req.method === 'GET' ? 'GET' : 'POST';
  if (!guard(req, res, method)) return;
  try {
    const session = getSession(req);
    if (!session) return res.status(401).json({ error: 'Not signed in', code: 'NoSession' });
    const uk = await userKey(req, res, session);
    if (!uk) return res.status(502).json({ error: 'Could not identify your Deriv account' });
    const store = await prefsStore();
    if (method === 'GET') {
      const rec = await store.get(uk);
      return res.status(200).json({ ok: true, persistent: store.persistent, prefs: rec?.prefs || null, savedAt: rec?.savedAt || 0 });
    }
    const { prefs } = readBody(req);
    if (!prefs || typeof prefs !== 'object' || Array.isArray(prefs)) return res.status(400).json({ error: 'prefs must be an object' });
    const json = JSON.stringify(prefs);
    if (json.length > MAX) return res.status(413).json({ error: 'Preferences too large' });
    const savedAt = Date.now();
    await store.set(uk, { prefs: JSON.parse(json), savedAt });
    res.status(200).json({ ok: true, persistent: store.persistent, savedAt });
  } catch (err) { sendError(res, err); }
}
