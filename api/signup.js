// "Coming soon" launch list: POST { contact } (email, Telegram @username or phone). Open to everyone.
import { guard, readBody, sendError } from './_lib/session.js';
import { signup } from './_lib/support.js';

const ipOf = (req) => String(req.headers?.['x-nf-client-connection-ip'] || req.headers?.['x-forwarded-for'] || '').split(',')[0].trim() || 'local';
export default async function handler(req, res) {
  if (!guard(req, res, 'POST')) return;
  try { res.status(200).json({ ok: true, ...(await signup(readBody(req).contact, ipOf(req))) }); } catch (err) { sendError(res, err); }
}
