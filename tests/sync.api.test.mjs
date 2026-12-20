// Trade-sync routes: ready, lease (one controller at a time) and the shared trade ledger.
import assert from 'node:assert/strict';
process.env.NEXUS_SESSION_SECRET = 'test-secret-that-is-long-enough';
process.env.NEXUS_ACCOUNT_GATE = 'off';
const { createServer } = await import('../tools/devserver.mjs');
const srv = createServer().listen(0); const base = `http://localhost:${srv.address().port}`;
const call = async (method, path, body) => { const r = await fetch(base + '/api/sync/' + path, { method, headers: { 'Content-Type': 'application/json', 'X-Nexus': '1' }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, json: await r.json() }; };
const scope = { platform: 'binary', account: 'VRTC1', environment: 'demo' };
let n = 0; const t = async (name, f) => { await f(); n++; console.log('ok -', name); };
await t('ready answers 200', async () => assert.equal((await call('GET', 'ready')).status, 200));
await t('first tab gets the lease, a second one does not, same tab renews', async () => {
  assert.equal((await call('POST', 'lease', { ...scope, owner: 'A' })).json.controller, true);
  assert.equal((await call('POST', 'lease', { ...scope, owner: 'B' })).json.controller, false);
  assert.equal((await call('POST', 'lease', { ...scope, owner: 'A' })).json.controller, true);
});
await t('simultaneous tab claims resolve to exactly one controller', async () => {
  const raceScope = { ...scope, account: 'RACE1' };
  const results = await Promise.all(['tab-A', 'tab-B', 'tab-C'].map((owner) => call('POST', 'lease', { ...raceScope, owner })));
  assert.equal(results.filter((r) => r.json.controller).length, 1);
});
await t('releasing hands the lease over; another account is independent', async () => {
  await call('POST', 'lease', { ...scope, owner: 'A', release: true });
  assert.equal((await call('POST', 'lease', { ...scope, owner: 'B' })).json.controller, true);
  assert.equal((await call('POST', 'lease', { ...scope, account: 'VRTC2', owner: 'A' })).json.controller, true);
});
await t('trades: publish, update by id, read back per account', async () => {
  await call('POST', 'trades', { ...scope, trade: { id: 't1', status: 'open' } });
  await call('POST', 'trades', { ...scope, trade: { id: 't1', status: 'won' } });
  await call('POST', 'trades', { ...scope, trade: { id: 't2', status: 'open' } });
  const q = new URLSearchParams(scope);
  const r = await call('GET', 'trades?' + q);
  assert.deepEqual(r.json.trades.map((x) => [x.id, x.status]), [['t1', 'won'], ['t2', 'open']]);
  assert.deepEqual((await call('GET', 'trades?' + new URLSearchParams({ ...scope, account: 'VRTC2' }))).json.trades, []);
});
await t('bad requests refused', async () => {
  assert.equal((await call('POST', 'lease', { platform: 'binary' })).status, 400);
  assert.equal((await call('POST', 'trades', { ...scope, trade: [1] })).status, 400);
});
console.log(`${n} passed`); srv.close();
