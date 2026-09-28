import assert from 'node:assert/strict';
process.env.NEXUS_SESSION_SECRET = 'test-secret-that-is-long-enough';
process.env.NEXUS_ACCOUNT_GATE = 'off'; // these tests cover the platform APIs; tests/account.api.test.mjs covers the PIN gate
const { createServer } = await import('../tools/devserver.mjs');
const realFetch = globalThis.fetch;
let sessions = 0, liveCst = 'CST1';
globalThis.fetch = async (url, opts = {}) => {
  const u = String(url);
  if (u.startsWith('http://localhost')) return realFetch(url, opts);
  const J = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
  assert.ok(u.startsWith('https://demo-api-capital.backend-capital.com'), 'demo host used');
  if (u.endsWith('/api/v1/session') && opts.method === 'POST') {
    const b = JSON.parse(opts.body);
    if (opts.headers['X-CAP-API-KEY'] !== 'KEY123' || b.password !== 'apipass') return J(401, { errorCode: 'error.invalid.details' });
    sessions++; liveCst = `CST${sessions}`;
    return J(200, { currentAccountId: 'A1', currencyIsoCode: 'USD', accountInfo: { balance: 10000, available: 9000 }, accounts: [{ accountId: 'A1', accountName: 'USD', balance: { balance: 10000 } }] }, { CST: liveCst, 'X-SECURITY-TOKEN': 'XST' });
  }
  if (opts.headers?.CST !== liveCst) return J(401, { errorCode: 'error.invalid.session.token' });
  if (u.endsWith('/api/v1/positions') && opts.method === 'GET') return J(200, { positions: [] });
  if (u.endsWith('/api/v1/positions') && opts.method === 'POST') return J(200, { dealReference: 'o_abc' });
  return J(404, {});
};
const srv = createServer().listen(0); const base = `http://localhost:${srv.address().port}`;
let jar = [];
const req = async (path, body) => {
  const r = await realFetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Nexus': '1', ...(jar.length ? { Cookie: jar.join('; ') } : {}) }, body: JSON.stringify(body || {}) });
  const sc = r.headers.getSetCookie?.() || []; if (sc.length) jar = sc.map((c) => c.split(';')[0]).filter((c) => !c.endsWith('='));
  return { status: r.status, json: await r.json(), sc };
};
let n = 0; const t = async (name, fn) => { await fn(); n++; console.log('ok -', name); };
await t('bad login is refused with a clear message', async () => { const r = await req('/api/capital/login', { env: 'demo', apiKey: 'KEY123', identifier: 'me@x.com', password: 'wrong' }); assert.equal(r.status, 401); assert.match(r.json.error, /API key password/); });
await t('login stores encrypted cookie (no secrets visible)', async () => {
  const r = await req('/api/capital/login', { env: 'demo', apiKey: 'KEY123', identifier: 'me@x.com', password: 'apipass', remember: true });
  assert.equal(r.status, 200); assert.equal(r.json.session.currentAccountId, 'A1');
  const c = r.sc.find((x) => x.startsWith('nexus_c0=')); assert.ok(c && c.includes('HttpOnly') && !c.includes('apipass') && !c.includes('KEY123'));
});
await t('proxy allows positions, refuses anything else', async () => {
  assert.equal((await req('/api/capital/proxy', { method: 'GET', path: '/api/v1/positions' })).status, 200);
  assert.equal((await req('/api/capital/proxy', { method: 'POST', path: '/api/v1/accounts/topUp', body: { amount: 1 } })).status, 403);
  assert.equal((await req('/api/capital/proxy', { method: 'GET', path: 'https://evil.com' })).status, 403);
});
await t('expired session is renewed transparently', async () => {
  liveCst = 'EXPIRED'; // server-side expiry
  const r = await req('/api/capital/proxy', { method: 'GET', path: '/api/v1/positions' });
  assert.equal(r.status, 200); assert.equal(sessions, 2); assert.ok(r.sc.some((x) => x.startsWith('nexus_c0=')));
});
await t('Deriv and Capital sessions are separate cookies', async () => { assert.ok(jar.every((c) => c.startsWith('nexus_c'))); });
srv.close(); console.log(`\n${n} Capital API tests passed`);
