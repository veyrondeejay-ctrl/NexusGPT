// Link with a Deriv personal access token (PAT). Verified against Deriv before it is stored.
import { guard, readBody, setSession, sendError } from '../_lib/session.js';
import { callDeriv, derivErrorMessage, OAUTH_APP_ID } from '../_lib/deriv.js';
import { userKeyFrom } from '../prefs.js';
import { bindLogin } from '../_lib/account.js';
import { derivLabel } from '../_lib/deriv.js';

export default async function handler(req, res) {
  if (!guard(req, res, 'POST')) return;
  try {
    const { token, remember } = readBody(req);
    if (typeof token !== 'string' || token.trim().length < 8 || token.length > 4096) return res.status(400).json({ error: 'Paste a valid Deriv API token' });
    let session = { kind: 'pat', at: token.trim().replace(/^Bearer\s+/i, '').replace(/\s+/g, ''), remember: !!remember, since: Date.now() };
    let { status, json } = await callDeriv(session, 'GET', '/trading/v1/options/accounts');
    if (status === 401) { // the token may belong to the other Nexus app: try it before giving up
      const alt = { ...session, appId: OAUTH_APP_ID };
      const r2 = await callDeriv(alt, 'GET', '/trading/v1/options/accounts');
      if (r2.status === 200) { session = alt; status = r2.status; json = r2.json; }
    }
    if (status !== 200) return res.status(status === 401 ? 401 : 400).json({ error: derivErrorMessage(json, status) });
    const uk = userKeyFrom(json.data);
    const b = await bindLogin(req, 'deriv', uk || session.at, derivLabel(json.data)); // a user PIN keeps its first Deriv account
    if (!b.ok) return res.status(b.status || 403).json({ error: b.error, code: 'PinBound' });
    setSession(req, res, { ...session, ...(uk ? { uk } : {}) });
    res.status(200).json({ ok: true, kind: 'pat', remember: !!remember, accounts: json.data || [] });
  } catch (err) { sendError(res, err); }
}
