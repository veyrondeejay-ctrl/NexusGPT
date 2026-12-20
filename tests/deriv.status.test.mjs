import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'nexus-status-'));
const statusFile = path.join(dir, 'worker.json');
process.env.NEXUS_WORKER_STATUS_FILE = statusFile;
process.env.NEXUS_STATUS_TOKEN = 'test-monitor-secret';
const { default: handler, normaliseStatus } = await import('../server/deriv/status.js');
function response() {
  return { statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(n) { this.statusCode = n; return this; }, json(value) { this.body = value; return this; } };
}
const call = async ({ method = 'GET', authorization = 'Bearer test-monitor-secret' } = {}) => {
  const res = response();
  await handler({ method, headers: { authorization }, socket: { remoteAddress: '172.18.0.2' } }, res);
  return res;
};
const t = async (name, fn) => { await fn(); console.log(`ok - ${name}`); };

await t('fresh heartbeat is returned with normalized account diagnostics and no-store headers', async () => {
  await fs.writeFile(statusFile, JSON.stringify({ connected: true, continuity: 'ok', pingMs: { demo: 21, real: 38 }, accounts: [{ accountId: 'DOT93857799', type: 'demo', connected: true, pingMs: 21, token: 'must-not-leak' }], updatedAt: new Date().toISOString(), secret: 'must-not-leak' }));
  const r = await call();
  assert.equal(r.statusCode, 200); assert.equal(r.body.ok, true); assert.equal(r.body.connected, true);
  assert.equal(r.body.pingMs.demo, 21); assert.equal(r.body.accounts[0].accountId, 'DOT93857799');
  assert.equal('token' in r.body.accounts[0], false); assert.equal('secret' in r.body, false);
  assert.equal(r.headers['Cache-Control'], 'no-store, max-age=0');
});
await t('invalid or older-than-60-second heartbeat returns exactly the monitor-down shape', async () => {
  await fs.writeFile(statusFile, JSON.stringify({ connected: true, updatedAt: new Date(Date.now() - 61_000).toISOString() }));
  const r = await call(); assert.equal(r.statusCode, 503); assert.deepEqual(r.body, { ok: false, connected: false });
  await fs.writeFile(statusFile, '{not json');
  const malformed = await call(); assert.equal(malformed.statusCode, 503); assert.deepEqual(malformed.body, { ok: false, connected: false });
});
await t('missing heartbeat returns 503; monitor token is required for non-loopback requests', async () => {
  await fs.rm(statusFile, { force: true });
  const missing = await call(); assert.equal(missing.statusCode, 503);
  const denied = await call({ authorization: 'Bearer wrong' }); assert.equal(denied.statusCode, 403);
});
await t('VPS heartbeat schema maps account env and per-account ping values', async () => {
  const updatedAt = Date.now();
  const got = normaliseStatus({ ok: true, connected: true, continuity: 'VPS', pingMs: 30, accounts: { DOT93857799: { env: 'demo', connected: true, pingMs: 30 }, ROT92268845: { env: 'real', connected: true, pingMs: 36 } }, updatedAt }, updatedAt, updatedAt);
  assert.equal(got.connected, true); assert.equal(got.continuity, 'VPS');
  assert.equal(got.accounts.DOT93857799.type, 'demo'); assert.equal(got.accounts.DOT93857799.pingMs, 30);
  assert.equal(got.accounts.ROT92268845.type, 'real'); assert.equal(got.accounts.ROT92268845.pingMs, 36);
});
await t('stale timestamp is refused by the pure normalizer', async () => {
  const now = Date.now(); assert.equal(normaliseStatus({ connected: true, updatedAt: now - 60_001 }, now), null);
});
await t('Nexus account gate permits only the local Deriv status check without a PIN', async () => {
  process.env.NEXUS_ACCOUNT_GATE = 'on';
  const { gate } = await import('../server/_lib/account.js');
  assert.equal(await gate('deriv/status', { socket: { remoteAddress: '::ffff:127.0.0.1' } }, response()), true);
});
await fs.rm(dir, { recursive: true, force: true });
console.log('5 Deriv status adapter tests passed');
