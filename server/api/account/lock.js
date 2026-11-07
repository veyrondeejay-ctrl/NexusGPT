// Lock Nexus on this browser: { signOut: true } also signs this browser out of Deriv, Capital.com and the
// linked keys (they stay saved in the account and come back with the PIN).
import { guard, readBody, clearSession } from '../_lib/session.js';
import { lock } from '../_lib/account.js';
import { CAP_COOKIE } from '../_lib/capital.js';
import { X_COOKIE } from '../_lib/cryptokeys.js';

export default async function handler(req, res) {
  if (!guard(req, res, 'POST')) return;
  lock(req, res);
  if (readBody(req).signOut) for (const c of ['nexus_s', CAP_COOKIE, X_COOKIE]) clearSession(req, res, c);
  res.status(200).json({ ok: true });
}
