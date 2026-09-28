// Issue a one-time WebSocket URL for the chosen Options account (demo or real).
import { guard, getSession, setSession, readBody, sendError } from '../_lib/session.js';
import { callDeriv, derivErrorMessage } from '../_lib/deriv.js';
import { loginAllowed } from '../_lib/account.js';
import { clearSession } from '../_lib/session.js';

export default async function handler(req, res) {
  if (!guard(req, res, 'POST')) return;
  try {
    const session = getSession(req);
    if (!session) return res.status(401).json({ error: 'Not signed in', code: 'NoSession' });
    const ok = await loginAllowed(req, 'deriv', session.uk ?? null, session);
    if (!ok.ok) { clearSession(req, res); return res.status(ok.status || 403).json({ error: ok.error || 'Sign in again', code: 'NoSession' }); }
    const { accountId } = readBody(req);
    if (typeof accountId !== 'string' || !/^[A-Za-z0-9_-]{2,40}$/.test(accountId)) return res.status(400).json({ error: 'Invalid account id' });
    const r = await callDeriv(session, 'POST', `/trading/v1/options/accounts/${encodeURIComponent(accountId)}/otp`);
    if (r.session) setSession(req, res, r.session);
    if (r.status !== 200) return res.status(r.status).json({ error: derivErrorMessage(r.json, r.status), code: r.json?.errors?.[0]?.code });
    const url = r.json?.data?.url;
    if (typeof url !== 'string' || !url.startsWith('wss://api.derivws.com/')) return res.status(502).json({ error: 'Deriv returned an unexpected WebSocket URL' });
    res.status(200).json({ ok: true, url });
  } catch (err) { sendError(res, err); }
}
