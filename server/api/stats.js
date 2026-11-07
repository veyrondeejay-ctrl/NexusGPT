// Visitor counter and "who's online" for the admin. POST { vid, kind: 'visit'|'ping', page }. Open (no PIN needed),
// so the home page can count visitors before they unlock.
import { guard, readBody, sendError } from './_lib/session.js';
import { accountOf } from './_lib/account.js';
import { hit } from './_lib/stats.js';

export default async function handler(req, res) {
  if (!guard(req, res, 'POST')) return;
  try {
    const { vid, kind, page } = readBody(req);
    const a = accountOf(req);
    await hit({ vid, kind: ['visit', 'seen'].includes(kind) ? kind : 'ping', page, who: a?.name || null, demo: !!a?.demo });
    res.status(200).json({ ok: true });
  } catch (err) { sendError(res, err); }
}
