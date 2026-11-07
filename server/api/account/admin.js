// Admin settings (admin PINs only). GET → all PINs and site stats (visitors, who is active). POST { action, … }:
//   create {name, admin, days}  → { pin }   · revoke {id} · restore {id} · days {id, days|null} · role {id, admin}
//   rename {id, name} · reset {id, part: deriv|capital|bybit|all} · newpin {id} → { pin } · delete {id}
import { guard, readBody, sendError } from '../_lib/session.js';
import { liveAccount, listPins, adminAction } from '../_lib/account.js';
import { summary } from '../_lib/stats.js';
import { signups } from '../_lib/support.js';

export default async function handler(req, res) {
  const method = req.method === 'GET' ? 'GET' : 'POST';
  if (!guard(req, res, method)) return;
  try {
    const live = await liveAccount(req);
    if (!live?.rec.admin) return res.status(403).json({ error: 'Admin only' });
    if (method === 'GET') return res.status(200).json({ ok: true, pins: await listPins(), me: live.a.id, stats: await summary().catch(() => null), signups: await signups().catch(() => []) });
    const body = readBody(req);
    if (body.id === live.a.id && ['revoke', 'delete', 'role', 'newpin'].includes(body.action)) return res.status(400).json({ error: 'You can\'t do that to the PIN you are signed in with' });
    const out = await adminAction(live, body);
    res.status(200).json({ ok: true, ...out, pins: await listPins(), me: live.a.id });
  } catch (err) { sendError(res, err); }
}
