// Local, read-only adapter for the VPS Deriv worker's heartbeat file.
// Protect the status (which includes account identifiers) with NEXUS_STATUS_TOKEN when
// accessed through a proxy/container. Without a token, localhost requests only are accepted.
import fs from 'node:fs/promises';
import crypto from 'node:crypto';

const STATUS_FILE = process.env.NEXUS_WORKER_STATUS_FILE || '/tmp/nexus-worker-status.json';
const MAX_AGE_MS = 60_000;
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const remoteAddress = (req) => String(req.socket?.remoteAddress || req.connection?.remoteAddress || '').replace(/^::ffff:/, '');
const suppliedToken = (req) => String(req.headers?.authorization || '').replace(/^Bearer\s+/i, '');
const constantTimeEqual = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};
const timeOf = (value) => {
  if (typeof value === 'number' && Number.isFinite(value)) return value < 1e12 ? value * 1000 : value;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
};
const finitePing = (v) => v == null || v === '' ? null : (Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : null);

export function normaliseStatus(raw, mtimeMs = 0, now = Date.now()) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const updatedMs = timeOf(raw.updatedAt ?? raw.updated_at ?? raw.timestamp) ?? mtimeMs;
  if (!updatedMs || now - updatedMs > MAX_AGE_MS || updatedMs > now + 30_000) return null;
  const cleanAccount = (value, key) => {
    if (typeof value === 'string' || typeof value === 'number') return { accountId: String(value) };
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const out = {};
    const id = value.accountId ?? value.account_id ?? value.loginid ?? value.id ?? key;
    if (id != null) out.accountId = String(id).slice(0, 80);
    const type = value.accountType ?? value.account_type ?? value.type ?? value.env;
    if (typeof type === 'string') out.type = type.slice(0, 24);
    if (typeof value.connected === 'boolean') out.connected = value.connected;
    if (value.continuity != null && ['string', 'number', 'boolean'].includes(typeof value.continuity)) out.continuity = value.continuity;
    if (value.pingMs != null) out.pingMs = finitePing(value.pingMs);
    if (value.updatedAt != null && timeOf(value.updatedAt) != null) out.updatedAt = new Date(timeOf(value.updatedAt)).toISOString();
    return out;
  };
  const accounts = Array.isArray(raw.accounts)
    ? raw.accounts.map((a, i) => cleanAccount(a, i)).filter(Boolean)
    : raw.accounts && typeof raw.accounts === 'object'
      ? Object.fromEntries(Object.entries(raw.accounts).map(([k, v]) => [k.slice(0, 40), cleanAccount(v, k)]).filter(([, v]) => v))
      : [];
  const accountRows = Array.isArray(accounts) ? accounts : Object.values(accounts);
  const connected = typeof raw.connected === 'boolean' ? raw.connected : accountRows.length > 0 && accountRows.every((a) => a.connected === true);
  const continuity = raw.continuity && typeof raw.continuity === 'object' && !Array.isArray(raw.continuity)
    ? Object.fromEntries(Object.entries(raw.continuity).filter(([, v]) => ['string', 'number', 'boolean'].includes(typeof v)).map(([k, v]) => [k.slice(0, 40), String(v).slice(0, 80)]))
    : (['string', 'number', 'boolean'].includes(typeof raw.continuity) ? raw.continuity : null);
  return {
    ok: true,
    connected,
    continuity,
    pingMs: (raw.pingMs && typeof raw.pingMs === 'object')
      ? Object.fromEntries(Object.entries(raw.pingMs).map(([k, v]) => [k, finitePing(v)]))
      : finitePing(raw.pingMs),
    accounts,
    updatedAt: new Date(updatedMs).toISOString(),
  };
}

export default async function handler(req, res) {
  res.setHeader?.('Cache-Control', 'no-store, max-age=0');
  res.setHeader?.('X-Content-Type-Options', 'nosniff');
  if (req.method !== 'GET') return res.status(405).json({ ok: false, error: 'Method not allowed' });

  const token = String(process.env.NEXUS_STATUS_TOKEN || '');
  const authorized = token
    ? constantTimeEqual(suppliedToken(req), token)
    : LOOPBACK.has(remoteAddress(req));
  if (!authorized) return res.status(403).json({ ok: false, error: 'Forbidden' });

  try {
    const stat = await fs.stat(STATUS_FILE);
    if (!stat.isFile()) throw new Error('Not a status file');
    const raw = JSON.parse(await fs.readFile(STATUS_FILE, 'utf8'));
    const status = normaliseStatus(raw, stat.mtimeMs);
    if (!status) return res.status(503).json({ ok: false, connected: false });
    return res.status(200).json(status);
  } catch {
    return res.status(503).json({ ok: false, connected: false });
  }
}
