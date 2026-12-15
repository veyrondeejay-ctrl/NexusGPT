// Exchange an OAuth authorization code (PKCE) for tokens and store them in the encrypted cookie.
import { guard, readBody, setSession, sendError } from '../_lib/session.js';
import { OAUTH_APP_ID, TOKEN_URL, timedFetch, callDeriv, derivLabel } from '../_lib/deriv.js';
import { userKeyFrom } from '../prefs.js';
import { bindLogin } from '../_lib/account.js';

export default async function handler(req, res) {
  if (!guard(req, res, 'POST')) return;
  try {
    const { code, code_verifier, redirect_uri, remember } = readBody(req);
    if (!code || !code_verifier || !redirect_uri) return res.status(400).json({ error: 'Missing code, code_verifier or redirect_uri' });
    const host = req.headers.host;
    let ru;
    try { ru = new URL(redirect_uri); } catch { return res.status(400).json({ error: 'Invalid redirect_uri' }); }
    if (ru.host !== host) return res.status(400).json({ error: 'redirect_uri must point to this site' });

    const body = new URLSearchParams({ grant_type: 'authorization_code', client_id: OAUTH_APP_ID, code, redirect_uri, code_verifier });
    const r = await timedFetch(TOKEN_URL, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.access_token) {
      return res.status(400).json({ error: j.error_description || j.error || `Token exchange failed (${r.status})`, code: j.error || 'TokenExchange' });
    }
    const session = {
      kind: 'oauth', at: j.access_token, rt: j.refresh_token || null,
      exp: j.expires_in ? Date.now() + j.expires_in * 1000 : null, remember: !!remember, since: Date.now(),
    };
    // A user PIN keeps its first Deriv account: check which Deriv user this is before storing the login.
    const acc = await callDeriv(session, 'GET', '/trading/v1/options/accounts').catch(() => null);
    const uk = acc?.status === 200 ? userKeyFrom(acc.json?.data) : null;
    if (uk) {
      const b = await bindLogin(req, 'deriv', uk, derivLabel(acc.json?.data));
      if (!b.ok) return res.status(b.status || 403).json({ error: b.error, code: 'PinBound' });
      session.uk = uk;
    }
    setSession(req, res, session);
    res.status(200).json({ ok: true, kind: 'oauth', remember: !!remember });
  } catch (err) { sendError(res, err); }
}
