import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { neon } from '@neondatabase/serverless';

if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
process.env.NEXUS_SESSION_SECRET = crypto.randomBytes(32).toString('hex');
process.env.NEXUS_ADMIN_PIN = String(crypto.randomInt(100000, 999999));
const rows = new Map();
globalThis.__nexusStore = {
  persistent: true,
  async get(key) { return rows.get(key) ?? null; },
  async set(key, value) { if (value === null) rows.delete(key); else rows.set(key, value); },
  async list(prefix = '') { return [...rows.keys()].filter((key) => key.startsWith(prefix)); },
};
const { createServer } = await import('../tools/devserver.mjs');
const { accountOf } = await import('../server/api/_lib/account.js');
const sql = neon(process.env.DATABASE_URL);
const server = createServer();
await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}/api/`;
function device() {
  const jar = new Map();
  const cookie = () => [...jar].map(([key, value]) => `${key}=${value}`).join('; ');
  return {
    cookie,
    async call(route, body, method = body ? 'POST' : 'GET') {
      const response = await fetch(base + route, { method, headers: { 'Content-Type': 'application/json', 'X-Nexus': '1', Cookie: cookie() }, body: body ? JSON.stringify(body) : undefined });
      for (const header of response.headers.getSetCookie()) { const [key, value] = header.split(';')[0].split('='); if (value) jar.set(key, value); }
      return { status: response.status, data: await response.json() };
    },
  };
}
const first = device(), second = device();
const scope = { platform: 'binary', account: `VRTC${crypto.randomInt(1000000, 9999999)}`, environment: 'demo' };
const ownerA = crypto.randomUUID(), ownerB = crypto.randomUUID();
let accountId;
try {
  assert.equal((await first.call('account/unlock', { pin: process.env.NEXUS_ADMIN_PIN })).status, 200);
  assert.equal((await second.call('account/unlock', { pin: process.env.NEXUS_ADMIN_PIN })).status, 200);
  accountId = accountOf({ headers: { cookie: first.cookie() } }).id;
  assert.equal((await first.call('sync/lease', { ...scope, owner: ownerA })).data.controller, true);
  assert.equal((await second.call('sync/lease', { ...scope, owner: ownerB })).data.controller, false);
  assert.equal((await second.call('sync/control', { ...scope, desiredRunning: true })).data.desiredRunning, true);
  assert.equal((await first.call(`sync/control?${new URLSearchParams(scope)}`, null, 'GET')).data.desiredRunning, true);
  assert.equal((await second.call('sync/control', { ...scope, owner: ownerB, status: { running: true } })).status, 409);
  assert.equal((await first.call('sync/control', { ...scope, owner: ownerA, status: { running: true, open: 1 } })).status, 200);
  assert.equal((await second.call(`sync/control?${new URLSearchParams(scope)}`, null, 'GET')).data.status.open, 1);
  assert.equal((await second.call('sync/control', { ...scope, desiredRunning: false })).data.desiredRunning, false);
  assert.equal((await first.call('sync/control', { ...scope, limits: { target: 1, loss: 1, maxTrades: 3 } })).data.day.target, 1);
  const trade = { id: `T-${crypto.randomUUID()}`, status: 'open', account_id: scope.account, account_type: scope.environment };
  assert.equal((await first.call('sync/trades', { ...scope, trade })).status, 200);
  assert.equal((await second.call(`sync/trades?${new URLSearchParams(scope)}`, null, 'GET')).data.trades[0].id, trade.id);
  assert.equal((await first.call('sync/trades', { ...scope, trade: { ...trade, status: 'closed' } })).status, 200);
  assert.equal((await first.call('sync/trades', { ...scope, trade })).status, 200);
  assert.equal((await second.call(`sync/trades?${new URLSearchParams(scope)}`, null, 'GET')).data.trades[0].status, 'closed');
  await first.call('sync/lease', { ...scope, owner: ownerA, release: true });
  assert.equal((await second.call('sync/lease', { ...scope, owner: ownerB })).data.controller, true);
  const winner = { id: `T-${crypto.randomUUID()}`, status: 'won', account_id: scope.account, account_type: scope.environment, profit: 2.1, placed_at: new Date(Date.now() - 5000).toISOString(), settled_at: new Date().toISOString() };
  assert.equal((await second.call('sync/trades', { ...scope, trade: winner })).status, 200);
  const day = (await first.call(`sync/control?${new URLSearchParams(scope)}`, null, 'GET')).data.day;
  assert.equal(day.reason, 'daily_target');
  assert.equal(day.target, 1);
  assert.equal((await second.call('sync/lease', { ...scope, owner: ownerB })).data.controller, false);
  console.log('Neon sync verification passed: two devices, start/stop, progress, exclusive controller, shared trade, handoff, daily profit close');
} finally {
  if (accountId) {
    await sql`DELETE FROM nexus_controllers WHERE scope=${accountId}`;
    await sql`DELETE FROM nexus_shared_trades WHERE scope=${accountId}`;
    await sql`DELETE FROM nexus_controls WHERE scope=${accountId}`;
  }
  server.close();
  delete globalThis.__nexusStore;
}
