// Unlock with a PIN: 3 days on this browser, and the PIN's logins (as cookies) and settings come back.
import { guard, readBody, sendError } from '../_lib/session.js';
import { openPin, issue, vaultOf, restoreLogins, PIN_RE } from '../_lib/account.js';
import { recordDemo } from '../_lib/stats.js';

export default async function handler(req, res) {
  if (!guard(req, res, 'POST')) return;
  try {
    const { pin, vid } = readBody(req);
    if (!PIN_RE.test(String(pin || ''))) return res.status(400).json({ error: 'Enter your PIN (4 to 8 digits)' });
    const acct = await openPin(req, String(pin));
    const a = issue(req, res, acct);
    if (acct.rec.demo) await recordDemo(vid).catch(() => {}); // the admin sees how many people tried the demo
    const v = vaultOf(a, acct.rec);
    const restored = restoreLogins(req, res, v);
    res.status(200).json({ ok: true, name: acct.rec.owner ? 'Admin/Founder' : acct.rec.name, admin: !!acct.rec.admin, demo: !!acct.rec.demo, expiresAt: a.exp, restored, ls: v.ls || {} });
  } catch (err) { sendError(res, err); }
}
