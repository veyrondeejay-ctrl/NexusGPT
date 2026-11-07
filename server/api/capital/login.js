import { guard, readBody, setSession, sendError } from '../_lib/session.js';
import { createSession, CAP_COOKIE } from '../_lib/capital.js';
import { bindLogin, maskEmail } from '../_lib/account.js';

export default async function handler(req, res) {
  if (!guard(req, res, 'POST')) return;
  try {
    const { env, apiKey, identifier, password, remember } = readBody(req);
    if (!['demo', 'live'].includes(env)) return res.status(400).json({ error: 'Choose Demo or Live' });
    for (const [k, v] of Object.entries({ apiKey, identifier, password })) {
      if (typeof v !== 'string' || !v.trim() || v.length > 500) return res.status(400).json({ error: `Missing ${k === 'identifier' ? 'login/email' : k === 'apiKey' ? 'API key' : 'API key password'}` });
    }
    const creds = { env, apiKey: apiKey.trim(), identifier: identifier.trim(), password };
    const s = await createSession(creds);
    const b = await bindLogin(req, 'capital', creds.identifier, maskEmail(creds.identifier)); // a user PIN keeps its first Capital.com account
    if (!b.ok) return res.status(b.status || 403).json({ error: b.error, code: 'PinBound' });
    setSession(req, res, { ...creds, cst: s.cst, xst: s.xst, accountId: s.info.currentAccountId, remember: !!remember, since: Date.now() }, CAP_COOKIE);
    const { accounts = [], currentAccountId, currencyIsoCode, accountInfo, hasActiveDemoAccounts, hasActiveLiveAccounts, trailingStopsEnabled } = s.info;
    res.status(200).json({ ok: true, env, session: { accounts, currentAccountId, currencyIsoCode, accountInfo, hasActiveDemoAccounts, hasActiveLiveAccounts, trailingStopsEnabled } });
  } catch (err) { sendError(res, err); }
}
