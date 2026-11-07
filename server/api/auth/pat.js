// Link with a Deriv personal access token (PAT). Verified against Deriv before it is stored.
import { guard, readBody, setSession, sendError } from '../_lib/session.js';
import { callDeriv, derivErrorMessage } from '../_lib/deriv.js';
import { userKeyFrom } from '../prefs.js';
import { bindLogin } from '../_lib/account.js';
import { derivLabel } from '../_lib/deriv.js';

export default async function handler(req, res) {
  if (!guard(req, res, 'POST')) return;
  try {
    const { token, remember } = readBody(req);
    if (typeof token !== 'string' || token.trim().length < 8 || token.length > 4096) return res.status(400).json({ error: 'Paste a valid Deriv API token' });
    const session = { kind: 'pat', at: token.trim(), remember: !!remember, since: Date.now() };
    const { status, json } = await callDeriv(session, 'GET', '/trading/v1/options/accounts');
    if (status !== 200) return res.status(status === 401 ? 401 : 400).json({ error: derivErrorMessage(json, status) });
    const uk = userKeyFrom(json.data);
    const b = await bindLogin(req, 'deriv', uk || session.at, derivLabel(json.data)); // a user PIN keeps its first Deriv account
    if (!b.ok) return res.status(b.status || 403).json({ error: b.error, code: 'PinBound' });
    setSession(req, res, { ...session, ...(uk ? { uk } : {}) });
    res.status(200).json({ ok: true, kind: 'pat', remember: !!remember, accounts: json.data || [] });
  } catch (err) { sendError(res, err); }
}
