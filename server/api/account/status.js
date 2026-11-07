// Is this browser unlocked (and is the PIN still switched on)? Also tells the Bybit edge function whether this
// browser's Bybit key is the one captured for the PIN.
import { liveAccount, accessOf, gateOn, getRecord, accountOf, loginAllowed } from '../_lib/account.js';
import { siteKeys } from '../_lib/cryptokeys.js';
import { prefsStore } from '../_lib/store.js';

export default async function handler(req, res) {
  const live = await liveAccount(req);
  let why = null;
  if (!live) { const a = accountOf(req); if (a) { const r = await getRecord(a.id); why = accessOf(r) === 'active' ? 'signed-out' : accessOf(r); } }
  let bybit = 'none';
  const x = siteKeys(req);
  if (live && x.bk) { const ok = await loginAllowed(req, 'bybit', x.bk, x); bybit = ok.ok ? 'ok' : 'blocked'; }
  const store = await prefsStore();
  res.status(200).json({ ok: true, gate: gateOn(), unlocked: !!live, why, name: live ? (live.rec.owner ? 'Admin/Founder' : live.rec.name) : null, admin: !!live?.rec.admin, owner: !!live?.rec.owner, demo: !!live?.rec.demo,
    expiresAt: live ? Math.min(live.a.exp, live.rec.expiresAt || Infinity) : null, accessEndsAt: live?.rec.expiresAt || null, bybit, persistent: store.persistent });
}
