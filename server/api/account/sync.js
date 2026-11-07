// Save this browser's current logins and Nexus settings to the unlocked PIN: { ls }.
import { guard, readBody, sendError } from '../_lib/session.js';
import { liveAccount, syncVault } from '../_lib/account.js';

export default async function handler(req, res) {
  if (!guard(req, res, 'POST')) return;
  try {
    const live = await liveAccount(req);
    if (!live) return res.status(401).json({ error: 'Nexus is locked — enter your PIN', code: 'NexusLocked' });
    const { ls } = readBody(req);
    if (ls != null && (typeof ls !== 'object' || Array.isArray(ls) || JSON.stringify(ls).length > 200 * 1024)) return res.status(400).json({ error: 'Settings too large' });
    res.status(200).json({ ok: true, saved: await syncVault(req, live.a, live.rec, { ls }) });
  } catch (err) { sendError(res, err); }
}
