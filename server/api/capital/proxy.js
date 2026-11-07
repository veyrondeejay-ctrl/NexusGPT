// Forwards allow-listed Capital.com calls using the encrypted session; renews it transparently.
import { guard, readBody, getSession, setSession, clearSession, sendError } from '../_lib/session.js';
import { loginAllowed } from '../_lib/account.js';
import { capCall, allowed, CAP_COOKIE } from '../_lib/capital.js';

export default async function handler(req, res) {
  if (!guard(req, res, 'POST')) return;
  try {
    const sess = getSession(req, CAP_COOKIE);
    if (!sess) return res.status(401).json({ error: 'Not signed in to Capital.com', code: 'NoSession' });
    const ok = await loginAllowed(req, 'capital', sess.identifier, sess); // reset by the admin, or not this PIN's account
    if (!ok.ok) { clearSession(req, res, CAP_COOKIE); return res.status(401).json({ error: ok.error || 'Sign in to Capital.com again', code: 'NoSession' }); }
    const { method = 'GET', path, body } = readBody(req);
    if (typeof path !== 'string' || !allowed(method, path)) return res.status(403).json({ error: `Not allowed: ${method} ${path}` });
    const r = await capCall(sess, method, path, body);
    if (method === 'PUT' && path === '/api/v1/session' && r.status === 200 && body?.accountId) { sess.accountId = body.accountId; if (r.xst) sess.xst = r.xst; }
    if (r.renewed || (method === 'PUT' && path === '/api/v1/session')) setSession(req, res, sess, CAP_COOKIE);
    res.status(r.status).json({ env: sess.env, ...(Array.isArray(r.json) ? { items: r.json } : r.json) });
  } catch (err) { sendError(res, err); }
}
