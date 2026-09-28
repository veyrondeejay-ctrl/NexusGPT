import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import worker from '../dist/server/index.js';

const secret = 'local-test-secret-very-long';
const mac = data => crypto.createHmac('sha256', secret).update(data).digest('hex');
const scope = mac('nexus-sync-pin|123456'), expires = String(Date.now() + 86400000);
const sync = `nexus_sync=${scope}.${expires}.${mac(`${scope}.${expires}`)}`;
const cookies = `${sync}; nexus_a0=mock`;
const base = 'https://nexus.example';
const trades = new Map(), leases = new Map(), bindings = new Map(), state = new Map();
const key = a => a.join('|');
const DB = { prepare(sql) { return { bind(...args) { return {
  async run() {
    if (sql.startsWith('INSERT INTO controllers')) {
      const k = key(args.slice(0, 4)), cur = leases.get(k), now = args.at(-1);
      if (cur && cur.until >= now && cur.owner !== args[4]) return { meta: { changes: 0 } };
      leases.set(k, { owner: args[4], until: args[5] }); return { meta: { changes: 1 } };
    }
    if (sql.startsWith('DELETE FROM controllers')) { const k = key(args.slice(0, 4)); if (leases.get(k)?.owner === args[4]) leases.delete(k); return { meta: { changes: 1 } }; }
    if (sql.startsWith('INSERT INTO shared_trades')) { const k = key(args.slice(0, 5)); if (trades.get(k)?.status !== 'closed' || args[5] === 'closed') trades.set(k, { status: args[5], payload: args[6] }); return { meta: { changes: 1 } }; }
    if (sql.startsWith('INSERT OR IGNORE INTO deriv_binding')) { if (!bindings.has(args[0])) bindings.set(args[0], args[1]); return { meta: { changes: 1 } }; }
    if (sql.startsWith('INSERT INTO deriv_state')) { state.set(key(args.slice(0, 2)), { payload: args[2], updated_at: args[3] }); return { meta: { changes: 1 } }; }
    throw Error(sql);
  },
  async all() { return { results: [...trades.entries()].filter(([k]) => k.startsWith(key(args) + '|')).map(([, v]) => ({ payload: v.payload })) }; },
  async first() { if (sql.includes('deriv_binding')) return bindings.has(args[0]) ? { anchor: bindings.get(args[0]) } : null; if (sql.includes('deriv_state')) return state.get(key(args)) || null; throw Error(sql); },
}; } }; } };

const original = globalThis.fetch;
globalThis.fetch = async (input, opts = {}) => {
  const url = String(input);
  if (url.endsWith('/api/account/status')) return Response.json({ unlocked: true, demo: false, admin: false });
  if (url.endsWith('/api/deriv/accounts')) return Response.json({ error: 'No previous Deriv session' }, { status: 401 });
  if (url.endsWith('/oauth2/token')) return Response.json({ access_token: 'test-access', refresh_token: 'test-refresh', expires_in: 3600 });
  if (url.endsWith('/trading/v1/options/accounts')) return Response.json({ data: [{ account_id: 'VR123', account_type: 'demo' }, { account_id: 'CR123', account_type: 'real' }] });
  if (url.endsWith('/trading/v1/options/accounts/VR123/otp')) return Response.json({ data: { url: 'wss://api.derivws.com/trading/v1/options/ws/demo?otp=test' } });
  throw Error(`Unexpected fetch ${url}`);
};
const env = { DB, NEXUS_SYNC_SECRET: secret };
const req = (path, body, jar = cookies) => worker.fetch(new Request(base + path, { method: body ? 'POST' : 'GET', headers: { Cookie: jar, ...(body ? { 'X-Nexus': '1', 'Content-Type': 'application/json', Origin: base } : {}) }, body: body ? JSON.stringify(body) : undefined }), env);
try {
  assert.equal((await req('/api/sync/ready')).status, 200);
  const ctx = { platform: 'binary', account: 'VR123', environment: 'demo' }, a = crypto.randomUUID(), b = crypto.randomUUID();
  assert.equal((await (await req('/api/sync/lease', { ...ctx, owner: a })).json()).controller, true);
  assert.equal((await (await req('/api/sync/lease', { ...ctx, owner: b })).json()).controller, false);
  await req('/api/sync/trades', { ...ctx, trade: { id: 'trade-1', status: 'open', contract_id: 123 } });
  assert.equal((await (await req('/api/sync/trades?' + new URLSearchParams(ctx))).json()).trades.length, 1);
  await req('/api/sync/trades', { ...ctx, trade: { id: 'trade-1', status: 'closed', profit: 1 } });
  await req('/api/sync/trades', { ...ctx, trade: { id: 'trade-1', status: 'open' } });
  assert.equal((await (await req('/api/sync/trades?' + new URLSearchParams(ctx))).json()).trades[0].status, 'closed');
  await req('/api/sync/lease', { ...ctx, owner: a, release: true });
  assert.equal((await (await req('/api/sync/lease', { ...ctx, owner: b })).json()).controller, true);
  const bad = await req('/api/sync/trades?' + new URLSearchParams(ctx), null, 'nexus_a0=mock');
  assert.equal(bad.status, 401);

  const login = await req('/api/auth/token', { code: 'test-code', code_verifier: 'a'.repeat(43), redirect_uri: base + '/', remember: true });
  assert.equal(login.status, 200);
  const jar = cookies + '; ' + login.headers.get('set-cookie').split(';')[0];
  assert.equal((await (await req('/api/deriv/accounts', null, jar)).json()).accounts.length, 2);
  assert.match((await (await req('/api/deriv/otp', { accountId: 'VR123' }, jar)).json()).url, /^wss:/);
  assert.equal((await req('/api/deriv/otp', { accountId: 'OTHER' }, jar)).status, 403);
  console.log('Sites worker: shared ledger, single controller and Deriv OAuth routes passed');
} finally { globalThis.fetch = original; }
