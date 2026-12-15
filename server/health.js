import { getSession, sessionSecret } from './_lib/session.js';
import { APP_ID } from './_lib/deriv.js';

export default async function handler(req, res) {
  let secretOk = true;
  let session = null;
  try { session = getSession(req); } catch { secretOk = false; }
  if (!sessionSecret()) secretOk = false;
  res.status(200).json({
    ok: true, appId: APP_ID, secretConfigured: secretOk, signedIn: !!session,
    sessionKind: session?.kind || null, remember: !!session?.remember, serverTime: new Date().toISOString(),
  });
}
