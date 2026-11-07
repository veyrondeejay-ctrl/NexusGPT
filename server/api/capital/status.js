import { getSession } from '../_lib/session.js';
import { CAP_COOKIE } from '../_lib/capital.js';
import { loginAllowed } from '../_lib/account.js';

export default async function handler(req, res) {
  let s = null; try { s = getSession(req, CAP_COOKIE); } catch { /* */ }
  if (s && !(await loginAllowed(req, 'capital', s.identifier, s)).ok) s = null; // reset by the admin → sign in again
  res.status(200).json({ ok: true, signedIn: !!s, env: s?.env || null, remember: !!s?.remember, accountId: s?.accountId || null });
}
