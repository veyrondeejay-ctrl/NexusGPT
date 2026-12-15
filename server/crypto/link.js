// Link / unlink Nexus Crypto's keys on the site. They're stored only in an encrypted, HttpOnly cookie
// in this browser (the page can't read them back) and never saved on the server.
// Body: { bybitKey?, bybitSecret?, mode?, jevKey?, unlink?: 'all' | 'bybit' | 'jev' }
import { guard, readBody, sendError, setSession, clearSession } from '../_lib/session.js';
import { bindLogin } from '../_lib/account.js';
import { X_COOKIE, KEY_RE, SECRET_RE, JEV_RE, siteKeys, resolveKeys, statusOf } from '../_lib/cryptokeys.js';

export default async function handler(req, res) {
  if (!guard(req, res, 'POST')) return;
  try {
    const b = readBody(req);
    const cur = { ...siteKeys(req) };
    const trim = (v) => (typeof v === 'string' ? v.trim() : '');
    const bk = trim(b.bybitKey), bs = trim(b.bybitSecret), jev = trim(b.jevKey);
    if (b.unlink === 'all') { delete cur.bk; delete cur.bs; delete cur.mode; delete cur.jev; }
    if (b.unlink === 'bybit') { delete cur.bk; delete cur.bs; delete cur.mode; }
    if (b.unlink === 'jev') delete cur.jev;
    if (bk || bs) {
      if (!KEY_RE.test(bk)) return res.status(400).json({ error: 'That doesn\'t look like a Bybit API key (letters and numbers only).' });
      if (!SECRET_RE.test(bs)) return res.status(400).json({ error: 'That doesn\'t look like a Bybit API secret (letters and numbers only).' });
      const b = await bindLogin(req, 'bybit', bk, `key …${bk.slice(-4)}`); // a user PIN keeps its first Bybit account
      if (!b.ok) return res.status(b.status || 403).json({ error: b.error, code: 'PinBound' });
      cur.bk = bk; cur.bs = bs; cur.since = Date.now();
    }
    if (b.mode != null && (cur.bk || bk)) {
      if (!['demo', 'live'].includes(b.mode)) return res.status(400).json({ error: 'Mode must be demo or live' });
      cur.mode = b.mode;
    }
    if (cur.bk && !cur.mode) cur.mode = 'demo';
    if (jev) {
      if (!JEV_RE.test(jev)) return res.status(400).json({ error: 'That doesn\'t look like a Jev key (TypeSafe or AI Gateway).' });
      const wrong = [[/^lsv2_/, 'LangSmith'], [/^gsk_/, 'Groq'], [/^sk-ant-/, 'Anthropic'], [/^sk-(?!or-)/, 'OpenAI']].find(([re]) => re.test(jev));
      if (wrong) return res.status(400).json({ error: `That's a ${wrong[1]} key, not a Vercel AI Gateway key. Use an OpenRouter key (sk-or-…), a TypeSafe key or a Vercel AI Gateway key.` });
      cur.jev = jev;
    }
    delete cur.remember;
    const empty = !cur.bk && !cur.jev;
    if (empty) clearSession(req, res, X_COOKIE);
    else setSession(req, res, { ...cur, remember: true }, X_COOKIE);
    // Report what the next request will see (cookie just written).
    const fake = { headers: { cookie: '' } };
    const after = empty ? resolveKeys(fake) : resolveKeys({ headers: { cookie: cookieHeaderFrom(res) } });
    res.status(200).json(statusOf(after));
  } catch (err) { sendError(res, err); }
}

function cookieHeaderFrom(res) {
  const sc = res.getHeader('Set-Cookie') || [];
  return (Array.isArray(sc) ? sc : [sc]).map((c) => String(c).split(';')[0]).filter((c) => !c.endsWith('=')).join('; ');
}
