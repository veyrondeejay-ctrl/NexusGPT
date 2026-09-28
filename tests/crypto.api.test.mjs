import assert from 'node:assert/strict';
process.env.NEXUS_NO_BUILTIN_KEYS = '1';
import crypto from 'node:crypto';
process.env.NEXUS_SESSION_SECRET = 'test-secret-that-is-long-enough';
process.env.NEXUS_ACCOUNT_GATE = 'off'; // these tests cover the platform APIs; tests/account.api.test.mjs covers the PIN gate
const { createServer } = await import('../tools/devserver.mjs');
const realFetch = globalThis.fetch; const calls = [];
globalThis.fetch = async (url, opts = {}) => {
  const u = String(url);
  if (u.startsWith('http://localhost')) return realFetch(url, opts);
  calls.push({ u, opts });
  if (u.startsWith('https://ai-gateway.vercel.sh')) return new Response(JSON.stringify({ answers: { side: { choice: 'buy', probabilities: { buy: 0.88, sell: 0.12 } } }, model: 'jev-x' }), { status: 200 });
  return new Response(JSON.stringify({ retCode: 0, retMsg: 'OK', result: { list: [] } }), { status: 200 });
};
const srv = createServer().listen(0); const base = `http://localhost:${srv.address().port}`;
let jar = [];
const req = async (path, body, method = 'POST') => {
  const r = await realFetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Nexus': '1', ...(jar.length ? { Cookie: jar.join('; ') } : {}) }, body: method === 'GET' ? undefined : JSON.stringify(body || {}) });
  const sc = r.headers.getSetCookie?.() || []; if (sc.length) jar = sc.map((c) => c.split(';')[0]).filter((c) => !c.endsWith('='));
  return { status: r.status, json: await r.json() };
};
let n = 0; const t = async (name, fn) => { await fn(); n++; console.log('ok -', name); };
await t('no login step: public market data works with no session at all', async () => {
  jar = []; const r = await req('/api/crypto/proxy', { method: 'GET', path: '/v5/market/tickers', params: { category: 'linear' } }); assert.equal(r.status, 200);
});
await t('withdrawals / transfers / unknown endpoints are refused', async () => {
  for (const p of ['/v5/asset/withdraw/create', '/v5/asset/transfer/inter-transfer', '/v5/account/set-margin-mode']) assert.equal((await req('/api/crypto/proxy', { method: 'POST', path: p, params: {} })).status, 403);
});
await t('private call without keys → clear message', async () => { delete process.env.BYBIT_API_KEY; const r = await req('/api/crypto/proxy', { method: 'GET', path: '/v5/position/list', params: { category: 'linear' } }); assert.equal(r.status, 503); assert.match(r.json.error, /not linked/); assert.equal(r.json.code, 'NoKeys'); });
await t('signed order goes to the DEMO host with a correct HMAC signature', async () => {
  process.env.BYBIT_API_KEY = 'KEY1'; process.env.BYBIT_API_SECRET = 'SECRET1'; process.env.BYBIT_MODE = 'demo'; calls.length = 0;
  const body = { category: 'linear', symbol: 'DOGEUSDT', side: 'Buy', orderType: 'Limit', qty: '50', price: '0.1', timeInForce: 'PostOnly' };
  const r = await req('/api/crypto/proxy', { method: 'POST', path: '/v5/order/create', params: body }); assert.equal(r.status, 200);
  const c = calls.at(-1); assert.equal(c.u, 'https://api-demo.bybit.com/v5/order/create');
  const h = c.opts.headers; const expect = crypto.createHmac('sha256', 'SECRET1').update(`${h['X-BAPI-TIMESTAMP']}KEY1${h['X-BAPI-RECV-WINDOW']}${c.opts.body}`).digest('hex');
  assert.equal(h['X-BAPI-SIGN'], expect); assert.equal(h['X-BAPI-API-KEY'], 'KEY1');
});
await t('GET signing uses the query string; market data from mainnet unsigned', async () => {
  calls.length = 0; await req('/api/crypto/proxy', { method: 'GET', path: '/v5/position/list', params: { category: 'linear', symbol: 'DOGEUSDT' } });
  const c = calls.at(-1); assert.ok(c.u.startsWith('https://api-demo.bybit.com/v5/position/list?category=linear&symbol=DOGEUSDT'));
  calls.length = 0; await req('/api/crypto/proxy', { method: 'GET', path: '/v5/market/kline', params: { category: 'linear', symbol: 'BTCUSDT', interval: 5 } });
  assert.ok(calls.at(-1).u.startsWith('https://api.bybit.com/v5/market/kline') && !calls.at(-1).opts.headers['X-BAPI-SIGN']);
});
await t('live mode uses the live host', async () => { process.env.BYBIT_MODE = 'live'; calls.length = 0; await req('/api/crypto/proxy', { method: 'POST', path: '/v5/order/cancel-all', params: { category: 'linear' } }); assert.ok(calls.at(-1).u.startsWith('https://api.bybit.com/')); process.env.BYBIT_MODE = 'demo'; });
await t('Jev answers are normalised', async () => {
  process.env.AI_GATEWAY_API_KEY = 'gw'; const r = await req('/api/ai/jev', { state: { x: 1 }, questions: { side: { type: 'choice', instructions: 'buy or sell?', criteria: { buy: null, sell: null } } } });
  assert.equal(r.status, 200); assert.equal(r.json.answers.side.choice, 'buy'); assert.ok(Math.abs(r.json.answers.side.probs.buy - 0.88) < 1e-9);
  assert.equal(JSON.parse(calls.at(-1).opts.body).model, 'typesafe-ai/jev');
});
// ---- Keys linked on the site (encrypted HttpOnly cookie) ----
await t('site link: bad formats are refused, nothing stored', async () => {
  jar = [];
  assert.equal((await req('/api/crypto/link', { bybitKey: 'bad key!', bybitSecret: 'SECRETSECRET' })).status, 400);
  assert.equal((await req('/api/crypto/link', { bybitKey: 'SITEKEY123', bybitSecret: 'x' })).status, 400);
  assert.equal((await req('/api/crypto/link', { bybitKey: 'SITEKEY123', bybitSecret: 'SITESECRET123', mode: 'moon' })).status, 400);
  assert.equal(jar.length, 0);
});
await t('site link: keys stored in an HttpOnly cookie and take priority over server keys', async () => {
  jar = []; process.env.BYBIT_API_KEY = 'SERVERKEY'; process.env.BYBIT_API_SECRET = 'SERVERSECRET'; process.env.BYBIT_MODE = 'live';
  const r = await req('/api/crypto/link', { bybitKey: 'SITEKEY123', bybitSecret: 'SITESECRET123', mode: 'demo' });
  assert.equal(r.status, 200); assert.equal(r.json.bybitSource, 'site'); assert.equal(r.json.keyHint, '…Y123'); assert.equal(r.json.mode, 'demo');
  assert.ok(jar.length >= 1 && jar[0].startsWith('nexus_x0='));
  assert.ok(!JSON.stringify(r.json).includes('SITESECRET123'), 'secret never echoed');
  const st = await req('/api/crypto/proxy?status=1', null, 'GET'); assert.equal(st.json.bybitSource, 'site'); assert.equal(st.json.mode, 'demo');
  calls.length = 0; const body = { category: 'linear', symbol: 'DOGEUSDT', side: 'Sell', orderType: 'Market', qty: '50' };
  assert.equal((await req('/api/crypto/proxy', { method: 'POST', path: '/v5/order/create', params: body })).status, 200);
  const c = calls.at(-1), h = c.opts.headers; assert.equal(c.u, 'https://api-demo.bybit.com/v5/order/create'); assert.equal(h['X-BAPI-API-KEY'], 'SITEKEY123');
  assert.equal(h['X-BAPI-SIGN'], crypto.createHmac('sha256', 'SITESECRET123').update(`${h['X-BAPI-TIMESTAMP']}SITEKEY123${h['X-BAPI-RECV-WINDOW']}${c.opts.body}`).digest('hex'));
});
await t('site link: another browser (no cookie) still uses the server keys', async () => {
  const keep = jar; jar = []; const st = await req('/api/crypto/proxy?status=1', null, 'GET'); assert.equal(st.json.bybitSource, 'server'); assert.equal(st.json.mode, 'live'); jar = keep;
});
await t('site link: Jev key saved alongside, used for Jev calls, Bybit keys kept', async () => {
  delete process.env.AI_GATEWAY_API_KEY;
  const r = await req('/api/crypto/link', { jevKey: 'vck_site_gateway_key_0123456789' }); assert.equal(r.json.jevSource, 'site'); assert.equal(r.json.bybitSource, 'site');
  calls.length = 0; const j = await req('/api/ai/jev', { state: { x: 1 }, questions: { side: { type: 'choice', instructions: 'buy or sell?', criteria: { buy: null, sell: null } } } });
  assert.equal(j.status, 200); assert.equal(calls.at(-1).opts.headers.Authorization, 'Bearer vck_site_gateway_key_0123456789');
});
await t('site link: unlink Bybit keeps Jev; unlink all clears the cookie', async () => {
  let r = await req('/api/crypto/link', { unlink: 'bybit' }); assert.equal(r.json.bybitSource, 'server'); assert.equal(r.json.jevSource, 'site');
  delete process.env.BYBIT_API_KEY; delete process.env.BYBIT_API_SECRET;
  r = await req('/api/crypto/link', { unlink: 'all' }); assert.equal(r.json.bybitConfigured, false); assert.equal(r.json.jev, false);
  jar = []; const st = await req('/api/crypto/proxy?status=1', null, 'GET'); assert.equal(st.json.bybitConfigured, false);
});
await t('Jev key: LangSmith/Groq keys are refused with a clear message; OpenRouter keys accepted', async () => {
  jar = []; assert.equal((await req('/api/crypto/link', { jevKey: 'sk-or-v1-abcdef0123456789abcdef' })).status, 200); jar = [];
  jar = []; const r = await req('/api/crypto/link', { jevKey: 'lsv2_pt_d3ef5647b7bb477394fde7e07f53166e_x' }); assert.equal(r.status, 400); assert.match(r.json.error, /LangSmith key/);
  assert.equal((await req('/api/crypto/link', { jevKey: 'gsk_abcdefghijklmnopqrstuvwxyz' })).status, 400);
});
await t('site link: a tampered cookie is ignored, not trusted', async () => {
  jar = ['nexus_x0=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA']; const st = await req('/api/crypto/proxy?status=1', null, 'GET'); assert.equal(st.json.bybitConfigured, false); jar = [];
});
srv.close(); console.log(`\n${n} Crypto API tests passed`);
