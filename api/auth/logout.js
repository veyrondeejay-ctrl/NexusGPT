import { guard, clearSession } from '../_lib/session.js';

export default async function handler(req, res) {
  if (!guard(req, res, 'POST')) return;
  clearSession(req, res);
  res.status(200).json({ ok: true });
}
