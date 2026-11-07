import { guard, getSession, clearSession } from '../_lib/session.js';
import { capCall, CAP_COOKIE } from '../_lib/capital.js';

export default async function handler(req, res) {
  if (!guard(req, res, 'POST')) return;
  const sess = getSession(req, CAP_COOKIE);
  if (sess) { try { await capCall(sess, 'DELETE', '/api/v1/session'); } catch { /* ignore */ } }
  clearSession(req, res, CAP_COOKIE);
  res.status(200).json({ ok: true });
}
