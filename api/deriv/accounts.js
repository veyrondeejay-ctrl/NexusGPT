import { guard, getSession, setSession, sendError } from '../_lib/session.js';
import { callDeriv, derivErrorMessage, derivLabel } from '../_lib/deriv.js';
import { loginAllowed, bindLogin } from '../_lib/account.js';
import { clearSession } from '../_lib/session.js';
import { userKeyFrom } from '../prefs.js';

export default async function handler(req, res) {
  if (!guard(req, res, 'GET')) return;
  try {
    const session = getSession(req);
    if (!session) return res.status(401).json({ error: 'Not signed in', code: 'NoSession' });
    const r = await callDeriv(session, 'GET', '/trading/v1/options/accounts');
    if (r.status === 200) {
      const uk = userKeyFrom(r.json?.data); // remember which Deriv user this is, for saved preferences
      const ok = await loginAllowed(req, 'deriv', uk, session);
      if (ok.ok && uk) { const b = await bindLogin(req, 'deriv', uk, derivLabel(r.json?.data)); if (!b.ok) Object.assign(ok, b); }
      if (!ok.ok) { clearSession(req, res); return res.status(ok.status || 403).json({ error: ok.error || 'Sign in again', code: 'NoSession' }); }
      if (r.session || (uk && uk !== session.uk)) setSession(req, res, { ...(r.session || session), ...(uk ? { uk } : {}) });
    } else if (r.session) setSession(req, res, r.session);
    if (r.status !== 200) return res.status(r.status).json({ error: derivErrorMessage(r.json, r.status), code: r.json?.errors?.[0]?.code });
    res.status(200).json({ ok: true, kind: session.kind, remember: !!session.remember, accounts: r.json.data || [] });
  } catch (err) { sendError(res, err); }
}
