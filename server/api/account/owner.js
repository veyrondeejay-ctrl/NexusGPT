// The owner's admin PIN. Changing it or resetting a forgotten one needs a code sent to the owner's Telegram
// (or email when Telegram is down). POST { action }:
//   'channels'                     → where codes can go
//   'send'   { purpose }           → sends a code ('change' needs you signed in as the owner; 'forgot' works from the lock screen)
//   'set'    { code }              → Nexus makes a new admin PIN, shows it, and signs in with it
//   'connect-telegram'             → (owner, signed in) find the chat after you send /start to the bot
import { guard, readBody, sendError } from '../_lib/session.js';
import { liveAccount, issueOwnerCode, setOwnerPin, issue, vaultOf, restoreLogins } from '../_lib/account.js';
import { channels, connectTelegram } from '../_lib/notify.js';

export default async function handler(req, res) {
  if (!guard(req, res, 'POST')) return;
  try {
    const { action, purpose, code } = readBody(req);
    const live = await liveAccount(req);
    const isOwner = !!live?.rec.owner;
    if (action === 'channels') return res.status(200).json({ ok: true, ...(await channels()) });
    if (action === 'connect-telegram') { if (!isOwner) return res.status(403).json({ error: 'Owner only' }); return res.status(200).json({ ok: true, ...(await connectTelegram()), ...(await channels()) }); }
    if (action === 'send') {
      if (purpose === 'change' && !isOwner) return res.status(403).json({ error: 'Sign in with the admin PIN to change it' });
      return res.status(200).json({ ok: true, sentTo: await issueOwnerCode(req, purpose === 'change' ? 'change' : 'forgot') });
    }
    if (action === 'set') {
      const acct = await setOwnerPin(code);
      const a = issue(req, res, acct);
      const v = vaultOf(a, acct.rec);
      restoreLogins(req, res, v);
      return res.status(200).json({ ok: true, name: acct.rec.name, pin: acct.pin, ls: v.ls || {} });
    }
    res.status(400).json({ error: 'Unknown action' });
  } catch (err) { sendError(res, err); }
}
