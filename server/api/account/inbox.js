// Admin inbox (admin PINs only): the support chats that reached the team, kept permanently. The main admin sees all
// of them and can hide any from the other admins; each other admin also has a private conversation with the main admin.
//   GET                → { threads: [{ tid, short, who, where, first, last, lastText, lastFrom, unread, total }], unread }
//   GET ?t=<thread>    → { thread: { id, short, who, where, created, msgs: [{ i, from, text, t }] } } (marks it read)
//   POST { t, text }   → sends a reply to that visitor's chat (and copies it to Telegram) → { thread, telegram }
//   POST { t, action: 'read' } → marks it read
//   POST { t, action: 'hide', hidden } → main admin only: hide it from the other admins (or show it again)
//   POST { t, action: 'ask', q } → Ask AI: a private helper answer for the admins (never shown to the visitor)
//   POST { t, text?, img? } → img is a data: URL (a picture, shrunk by the page)
// Telegram replies are collected first on every call, so the inbox always shows answers given there too.
import { guard, readBody, sendError } from '../_lib/session.js';
import { liveAccount } from '../_lib/account.js';
import { TID, inboxList, inboxOpen, inboxReply, inboxHide, inboxAsk, pullReplies } from '../_lib/support.js';

export default async function handler(req, res) {
  const method = req.method === 'GET' ? 'GET' : 'POST';
  if (!guard(req, res, method)) return;
  try {
    const live = await liveAccount(req);
    if (!live?.rec.admin) return res.status(403).json({ error: 'Admin only' });
    const v = { id: live.a.id, owner: !!live.rec.owner, name: live.rec.owner ? 'Main admin' : live.rec.name || 'Admin' };
    await pullReplies().catch(() => 0);
    if (method === 'GET') {
      const q = req.query || Object.fromEntries(new URL(req.url, 'http://x').searchParams);
      if (q.t) {
        if (!TID.test(String(q.t))) return res.status(400).json({ error: 'Bad chat id' });
        return res.status(200).json({ ok: true, thread: await inboxOpen(String(q.t), q.peek !== '1', v) });
      }
      return res.status(200).json({ ok: true, ...(await inboxList(v)) });
    }
    const b = readBody(req);
    if (!TID.test(String(b.t || ''))) return res.status(400).json({ error: 'Bad chat id' });
    if (b.action === 'read') return res.status(200).json({ ok: true, thread: await inboxOpen(String(b.t), true, v) });
    if (b.action === 'ask') return res.status(200).json({ ok: true, ...(await inboxAsk(String(b.t), b.q, v)) });
    if (b.action === 'hide') return res.status(200).json({ ok: true, ...(await inboxHide(String(b.t), !!b.hidden, v)) });
    const out = await inboxReply(String(b.t), b.text, v, { img: b.img || null });
    res.status(200).json({ ok: true, ...out });
  } catch (err) { sendError(res, err); }
}
