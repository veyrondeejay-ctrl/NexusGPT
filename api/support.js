// Support chat. GET ?t=<thread>&after=<n> → new messages (and picks up the owner's Telegram replies).
// POST { t, mode: 'ai'|'human', text, where, img? } → adds the message and the answer. Open to everyone (no PIN needed).
// GET ?t=<thread>&img=<id> → a picture from that chat (only with the chat's own id).
import { guard, readBody, sendError } from './_lib/session.js';
import { accountOf } from './_lib/account.js';
import { TID, IMG_ID, getThread, getImage, post, pullReplies } from './_lib/support.js';

const hits = new Map(); // per network address: messages in the last minute
const ipOf = (req) => String(req.headers?.['x-nf-client-connection-ip'] || req.headers?.['x-forwarded-for'] || '').split(',')[0].trim() || 'local';
const view = (t, after) => ({ ok: true, msgs: (t?.msgs || []).filter((m) => m.i >= after).map(({ i, from, text, t: at, img }) => ({ i, from, text, t: at, ...(img ? { img } : {}) })) });

export default async function handler(req, res) {
  const method = req.method === 'GET' ? 'GET' : 'POST';
  if (!guard(req, res, method)) return;
  try {
    if (method === 'GET') {
      const q = req.query || Object.fromEntries(new URL(req.url, 'http://x').searchParams);
      if (!TID.test(String(q.t || ''))) return res.status(400).json({ error: 'Bad chat id' });
      if (q.img) {
        const im = IMG_ID.test(String(q.img)) ? await getImage(q.img) : null;
        if (!im || im.tid !== q.t) return res.status(404).json({ error: 'No such picture' });
        res.setHeader('Content-Type', im.type); res.setHeader('Cache-Control', 'private, max-age=604800, immutable');
        return res.status(200).end(Buffer.from(im.b64, 'base64'));
      }
      await pullReplies().catch(() => 0);
      return res.status(200).json(view(await getThread(q.t), Number(q.after) || 0));
    }
    const { t, mode, text, where, img } = readBody(req);
    if (!TID.test(String(t || ''))) return res.status(400).json({ error: 'Bad chat id' });
    const msg = String(text || '').trim();
    if (!msg && !img) return res.status(400).json({ error: 'Type a message first' });
    if (msg.length > 1500) return res.status(400).json({ error: 'That message is too long (1,500 characters max)' });
    const ip = ipOf(req), recent = (hits.get(ip) || []).filter((x) => Date.now() - x < 60e3);
    if (recent.length >= 8) return res.status(429).json({ error: 'Too many messages — wait a minute and try again' });
    recent.push(Date.now()); hits.set(ip, recent);
    const a = accountOf(req);
    const before = (await getThread(t))?.msgs.length || 0;
    const th = await post({ tid: t, mode: mode === 'human' ? 'human' : 'ai', text: msg, img: img || null, who: a ? (a.demo ? 'Demo visitor' : a.name) : 'Visitor', where: String(where || '').slice(0, 40) });
    res.status(200).json(view(th, before));
  } catch (err) { sendError(res, err); }
}
