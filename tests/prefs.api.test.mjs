// Saved preferences: keyed to the Deriv login, not the device.
import assert from 'node:assert/strict';
process.env.NEXUS_SESSION_SECRET = 'test-secret-that-is-long-enough';
process.env.NEXUS_ACCOUNT_GATE = 'off'; // these tests cover the platform APIs; tests/account.api.test.mjs covers the PIN gate
const { createServer } = await import('../tools/devserver.mjs');
const { seal, unseal } = await import('../server/api/_lib/session.js');
const { userKeyFrom } = await import('../server/api/prefs.js');
const realFetch = globalThis.fetch; let derivCalls = 0;
globalThis.fetch = async (url, opts = {}) => {
  if (String(url).startsWith('http://localhost')) return realFetch(url, opts);
  derivCalls++;
  return new Response(JSON.stringify({ data: [{ account_id: 'CR900', account_type: 'real' }, { account_id: 'VRTC555', account_type: 'demo' }] }), { status: 200 });
};
const srv = createServer().listen(0); const base = `http://localhost:${srv.address().port}`;
const call = async (method, cookie, body) => { const r = await realFetch(`${base}/api/prefs`, { method, headers: { 'Content-Type': 'application/json', 'X-Nexus': '1', ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, json: await r.json(), setCookie: r.headers.getSetCookie() }; };
let n = 0; const t = async (name, f) => { await f(); n++; console.log('ok -', name); };
const A = `nexus_s0=${seal({ kind: 'pat', at: 'a', uk: 'deriv-userA' })}`, B = `nexus_s0=${seal({ kind: 'pat', at: 'b', uk: 'deriv-userB' })}`;

await t('not signed in → 401', async () => { assert.equal((await call('GET')).status, 401); });
await t('first visit: nothing saved yet', async () => { const r = await call('GET', A); assert.equal(r.status, 200); assert.equal(r.json.prefs, null); });
await t('save then load comes back identical (any browser with the same login)', async () => {
  const prefs = { v: 1, settings: { stake: 0.5, turbo: true, turboEngine: 'split' }, accountType: 'demo', page: 'automation', running: true };
  const s = await call('POST', A, { prefs }); assert.equal(s.status, 200); assert.ok(s.json.savedAt > 0);
  const g = await call('GET', A); assert.deepEqual(g.json.prefs, prefs); assert.equal(g.json.savedAt, s.json.savedAt);
});
await t('another Deriv user never sees them', async () => { assert.equal((await call('GET', B)).json.prefs, null); });
await t('bad or oversized bodies refused', async () => {
  assert.equal((await call('POST', A, { prefs: [1, 2] })).status, 400);
  assert.equal((await call('POST', A, { prefs: { junk: 'x'.repeat(30000) } })).status, 413);
});
await t('the key comes from the Deriv login (demo account id), same for demo and real', async () => {
  assert.equal(userKeyFrom([{ account_id: 'CR900' }, { account_id: 'VRTC555' }]), userKeyFrom([{ account_id: 'VRTC555' }]));
  assert.notEqual(userKeyFrom([{ account_id: 'VRTC555' }]), userKeyFrom([{ account_id: 'VRTC556' }]));
});
await t('older sessions without a key: looked up once from Deriv, then remembered in the cookie', async () => {
  derivCalls = 0; const C = `nexus_s0=${seal({ kind: 'pat', at: 'c' })}`;
  const r = await call('GET', C); assert.equal(r.status, 200); assert.equal(derivCalls, 1);
  const cookie = r.setCookie.map((c) => c.split(';')[0]).filter((c) => !c.endsWith('=')).join('; ');
  assert.equal(unseal(cookie.split('=')[1]).uk, userKeyFrom([{ account_id: 'VRTC555' }]));
  await call('GET', cookie); assert.equal(derivCalls, 1, 'no second Deriv lookup');
});
const pcall = async (method, cookie, body) => { const r = await realFetch(`${base}/api/proof`, { method, headers: { 'Content-Type': 'application/json', 'X-Nexus': '1', ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, json: await r.json() }; };
await t('shadow proof backup: per Deriv login, validated, restorable into a proof book', async () => {
  assert.equal((await pcall('GET')).status, 401);
  assert.equal((await pcall('GET', A)).json.proof, null);
  const { ProofBook } = await import('../js/proof.js');
  const pb = new ProofBook({ window: 500 }); const spec = { key: 'CALL|-|1', label: 'Rise 1t', family: 'risefall', p0: 0.5 };
  for (let i = 0; i < 80; i++) pb.record(spec, i % 3 !== 0, 1.9);
  const proof = { pooled: [...pb.toCompact(20), { k: 'bad', w: 'xyz', r: 1 }], market: [] };
  const s = await pcall('POST', A, { proof }); assert.equal(s.status, 200); assert.equal(s.json.books, 1, 'invalid record dropped');
  assert.equal((await pcall('GET', B)).json.proof, null, 'another login sees nothing');
  const g = await pcall('GET', A); const fresh = new ProofBook({ window: 500 });
  assert.equal(fresh.mergeCompact(g.json.proof.pooled), 1);
  assert.equal(fresh.stats('CALL|-|1', { minN: 60 }).n, 80);
  assert.equal(pb.mergeCompact(g.json.proof.pooled), 0, 'a device that knows as much keeps its own');
  assert.equal((await pcall('POST', A, { proof: { pooled: 'x' } })).status, 400);
});
await t('shared tick archive: signed-in only, merges by time, keeps order, rejects wild prices', async () => {
  const tcall = async (method, cookie, body, q = '') => { const r = await realFetch(`${base}/api/ticks${q}`, { method, headers: { 'Content-Type': 'application/json', 'X-Nexus': '1', ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, json: await r.json() }; };
  assert.equal((await tcall('GET', null, null, '?sym=R_50')).status, 401);
  const b1 = { sym: 'R_50', dec: 4, t0: 1000, dt: [0, 1, 1], p: [1000000, 1000100, 1000050] };
  assert.equal((await tcall('POST', A, b1)).json.n, 3);
  const b2 = { sym: 'R_50', dec: 4, t0: 1002, dt: [0, 1, 2], p: [1000050, 1000200, 1000300] }; // overlaps one tick
  assert.equal((await tcall('POST', B, b2)).json.n, 5, 'shared between logins, merged by time');
  const wild = { sym: 'R_50', dec: 4, t0: 2000, dt: [0], p: [5000000] };
  assert.equal((await tcall('POST', A, wild)).json.n, 5, 'a 5x price jump is ignored');
  const g = await tcall('GET', A, null, '?sym=R_50'); const a = g.json.archive;
  const times = a.dt.reduce((acc, d, i) => (acc.push(i ? acc[i - 1] + d : a.t0), acc), []);
  assert.deepEqual(times, [1000, 1001, 1002, 1003, 1005]); assert.equal(a.p[4], 1000300);
  assert.equal((await tcall('GET', A, null, '?sym=../x')).status, 400);
});
srv.close(); console.log(`\n${n} Preferences API tests passed`);
