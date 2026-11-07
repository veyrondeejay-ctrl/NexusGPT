// Netlify packaging: the /api Function adapter, the Bybit Edge Function, the derived session key
// and the build script. Runs fully offline (fetch is stubbed).
import assert from 'node:assert/strict';
process.env.NEXUS_NO_BUILTIN_KEYS = '1';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

delete process.env.NEXUS_SESSION_SECRET;
for (const k of ['GROQ_API_KEY', 'LANGSMITH_API_KEY', 'AI_GATEWAY_API_KEY', 'BYBIT_API_SECRET', 'BYBIT_API_KEY', 'BYBIT_MODE']) delete process.env[k];

const calls = [];
let reply = () => new Response(JSON.stringify({ retCode: 0, retMsg: 'OK', result: { list: [] } }), { status: 200 });
globalThis.fetch = async (url, opts = {}) => { calls.push({ url: String(url), opts }); return reply(String(url), opts); };

const fn = (await import('../netlify/functions/api.mjs')).default;
const { config: fnConfig } = await import('../netlify/functions/api.mjs');
const edge = (await import('../netlify/edge-functions/bybit.js')).default;
const { config: edgeConfig } = await import('../netlify/edge-functions/bybit.js');
const { seal, sessionSecret } = await import('../server/api/_lib/session.js');
const { sign } = await import('../server/api/_lib/bybit.js');

const call = (path, { method = 'GET', body, headers = {} } = {}) => fn(new Request(`https://nexus.netlify.app${path}`, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined }));
const ecall = (path, { method = 'POST', body, headers = { 'X-Nexus': '1' } } = {}) => edge(new Request(`https://nexus.netlify.app${path}`, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined }));

let n = 0; const t = async (name, f) => { await f(); n++; console.log('ok -', name); };

await t('routing config: Function owns /api/*, Edge owns the Bybit proxy', async () => {
  assert.equal(fnConfig.path, '/api/*'); assert.equal(edgeConfig.path, '/api/crypto/proxy');
});
await t('no key at all → health says not configured, with a clear message on use', async () => {
  const h = await (await call('/api/health')).json(); assert.equal(h.secretConfigured, false);
  assert.throws(() => seal({ a: 1 }), /NEXUS_SESSION_SECRET/);
});
await t('no NEXUS_SESSION_SECRET needed: key is derived from an API key already set', async () => {
  process.env.GROQ_API_KEY = 'gsk_test_key_that_is_long_enough_123';
  assert.ok(sessionSecret()); const h = await (await call('/api/health')).json(); assert.equal(h.secretConfigured, true); assert.equal(h.signedIn, false);
});
await t('a sealed session cookie is read back through the adapter', async () => {
  const tok = seal({ kind: 'pat', remember: true });
  const h = await (await call('/api/health', { headers: { Cookie: `nexus_s0=${tok}` } })).json();
  assert.equal(h.signedIn, true); assert.equal(h.sessionKind, 'pat');
});
await t('explicit NEXUS_SESSION_SECRET still wins when set', async () => {
  process.env.NEXUS_SESSION_SECRET = 'my-own-secret-long-enough';
process.env.NEXUS_ACCOUNT_GATE = 'off'; // these tests cover the platform APIs; tests/account.api.test.mjs covers the PIN gate assert.equal(sessionSecret(), 'my-own-secret-long-enough'); delete process.env.NEXUS_SESSION_SECRET;
});
await t('/api/version reports the new versions + no-store', async () => {
  const r = await call('/api/version'); const v = await r.json();
  assert.equal(r.status, 200); assert.equal(v.platform, '1.31.0'); assert.equal(v.deriv, '2.9.0'); assert.equal(r.headers.get('cache-control'), 'no-store');
});
await t('logout sends every cookie chunk as its own Set-Cookie header', async () => {
  const r = await call('/api/auth/logout', { method: 'POST', body: {}, headers: { 'X-Nexus': '1' } });
  assert.equal(r.status, 200); const sc = r.headers.getSetCookie(); assert.equal(sc.length, 4);
  assert.ok(sc.every((c) => /HttpOnly/.test(c) && /Secure/.test(c) && /Max-Age=0/.test(c)));
});
await t('guards still apply (wrong method 405, missing X-Nexus 403)', async () => {
  assert.equal((await call('/api/auth/logout')).status, 405);
  assert.equal((await call('/api/auth/logout', { method: 'POST', body: {} })).status, 403);
});
await t('unknown routes and _lib internals are 404', async () => {
  for (const p of ['/api/nope', '/api/_lib/session', '/api/_lib/bybit', '/api/../package']) assert.equal((await call(p)).status, 404, p);
});
await t('query strings reach handlers (Node Bybit fallback status)', async () => {
  const j = await (await call('/api/crypto/proxy?status')).json(); assert.equal(j.ok, true); assert.equal(j.bybitConfigured, false);
});
await t('Edge: status works with no keys', async () => {
  const j = await (await edge(new Request('https://x/api/crypto/proxy?status'))).json();
  assert.deepEqual([j.ok, j.bybitConfigured, j.mode, j.runtime], [true, false, 'demo', 'edge']);
});
await t('Edge: public market data needs no keys and is not signed', async () => {
  calls.length = 0; const r = await ecall('/api/crypto/proxy', { body: { method: 'GET', path: '/v5/market/tickers', params: { category: 'linear', symbol: 'DOGEUSDT' } } });
  assert.equal(r.status, 200); assert.equal(calls[0].url, 'https://api.bybit.com/v5/market/tickers?category=linear&symbol=DOGEUSDT'); assert.equal(calls[0].opts.headers['X-BAPI-SIGN'], undefined);
});
await t('Edge: withdrawals/transfers refused, missing header refused, GET refused', async () => {
  for (const p of ['/v5/asset/withdraw/create', '/v5/asset/transfer/inter-transfer']) assert.equal((await ecall('/api/crypto/proxy', { body: { method: 'POST', path: p } })).status, 403);
  assert.equal((await ecall('/api/crypto/proxy', { body: { method: 'GET', path: '/v5/market/tickers' }, headers: {} })).status, 403);
  assert.equal((await edge(new Request('https://x/api/crypto/proxy'))).status, 405);
});
await t('Edge: private call without keys → 503 NoKeys', async () => {
  const r = await ecall('/api/crypto/proxy', { body: { method: 'GET', path: '/v5/position/list', params: { category: 'linear' } } });
  assert.equal(r.status, 503); assert.equal((await r.json()).code, 'NoKeys');
});
await t('Edge: signed order goes to DEMO with the same HMAC the Node version makes', async () => {
  process.env.BYBIT_API_KEY = 'KEY1'; process.env.BYBIT_API_SECRET = 'SECRET1_long_enough_for_tests'; process.env.BYBIT_MODE = 'demo'; calls.length = 0;
  const params = { category: 'linear', symbol: 'DOGEUSDT', side: 'Buy', orderType: 'Limit', qty: '50', price: '0.1', timeInForce: 'PostOnly' };
  const r = await ecall('/api/crypto/proxy', { body: { method: 'POST', path: '/v5/order/create', params } });
  assert.equal(r.status, 200); const c = calls[0]; const h = c.opts.headers;
  assert.equal(c.url, 'https://api-demo.bybit.com/v5/order/create'); assert.equal(c.opts.body, JSON.stringify(params));
  assert.equal(h['X-BAPI-SIGN'], sign('SECRET1_long_enough_for_tests', h['X-BAPI-TIMESTAMP'], 'KEY1', JSON.stringify(params)));
  const manual = crypto.createHmac('sha256', 'SECRET1_long_enough_for_tests').update(`${h['X-BAPI-TIMESTAMP']}KEY1${h['X-BAPI-RECV-WINDOW']}${JSON.stringify(params)}`).digest('hex');
  assert.equal(h['X-BAPI-SIGN'], manual);
});
await t('Edge: signed GET signs the query string; LIVE mode uses the live host', async () => {
  process.env.BYBIT_MODE = 'live'; calls.length = 0;
  await ecall('/api/crypto/proxy', { body: { method: 'GET', path: '/v5/position/list', params: { category: 'linear', symbol: 'DOGEUSDT' } } });
  const h = calls[0].opts.headers; assert.equal(calls[0].url, 'https://api.bybit.com/v5/position/list?category=linear&symbol=DOGEUSDT');
  assert.equal(h['X-BAPI-SIGN'], sign('SECRET1_long_enough_for_tests', h['X-BAPI-TIMESTAMP'], 'KEY1', 'category=linear&symbol=DOGEUSDT'));
  process.env.BYBIT_MODE = 'demo';
});
await t('Edge: Bybit business error → 400; region block → clear 502', async () => {
  reply = () => new Response(JSON.stringify({ retCode: 110007, retMsg: 'insufficient balance' }), { status: 200 });
  let r = await ecall('/api/crypto/proxy', { body: { method: 'GET', path: '/v5/position/list', params: {} } }); assert.equal(r.status, 400); assert.equal((await r.json()).retCode, 110007);
  reply = () => new Response('<html>blocked</html>', { status: 403 });
  r = await ecall('/api/crypto/proxy', { body: { method: 'GET', path: '/v5/market/tickers', params: {} } }); assert.equal(r.status, 502); assert.equal((await r.json()).code, 'RegionBlocked');
  reply = () => { throw Object.assign(new Error('t'), { name: 'TimeoutError' }); };
  r = await ecall('/api/crypto/proxy', { body: { method: 'GET', path: '/v5/market/tickers', params: {} } }); assert.equal(r.status, 504);
});
await t('Keys on the site: link through the Function → the Edge Function reads and uses them', async () => {
  delete process.env.BYBIT_API_KEY; delete process.env.BYBIT_API_SECRET; delete process.env.BYBIT_MODE; reply = () => new Response(JSON.stringify({ retCode: 0, result: {} }), { status: 200 });
  const r = await call('/api/crypto/link', { method: 'POST', body: { bybitKey: 'SITEKEY9876', bybitSecret: 'SITESECRET9876', mode: 'live', jevKey: 'vck_gateway_key_abcdefghijk' }, headers: { 'X-Nexus': '1' } });
  assert.equal(r.status, 200); const sc = r.headers.getSetCookie(); assert.ok(sc.length >= 1 && sc.every((c) => /HttpOnly/.test(c) && /Secure/.test(c)));
  const cookie = sc.map((c) => c.split(';')[0]).filter((c) => !c.endsWith('=')).join('; ');
  const st = await (await edge(new Request('https://x/api/crypto/proxy?status', { headers: { cookie } }))).json();
  assert.deepEqual([st.bybitConfigured, st.bybitSource, st.keyHint, st.mode, st.jev, st.jevSource], [true, 'site', '…9876', 'live', true, 'site']);
  calls.length = 0;
  const o = await ecall('/api/crypto/proxy', { body: { method: 'POST', path: '/v5/order/cancel-all', params: { category: 'linear' } }, headers: { 'X-Nexus': '1', cookie } });
  assert.equal(o.status, 200); const h = calls[0].opts.headers; assert.equal(calls[0].url, 'https://api.bybit.com/v5/order/cancel-all'); assert.equal(h['X-BAPI-API-KEY'], 'SITEKEY9876');
  assert.equal(h['X-BAPI-SIGN'], sign('SITESECRET9876', h['X-BAPI-TIMESTAMP'], 'SITEKEY9876', JSON.stringify({ category: 'linear' })));
});
await t('Keys on the site: Edge matches Node when NEXUS_SESSION_SECRET is set too', async () => {
  process.env.NEXUS_SESSION_SECRET = 'explicit-secret-for-edge-parity';
  const cookie = `nexus_x0=${seal({ bk: 'OTHERKEY1111', bs: 'OTHERSECRET1', mode: 'demo' })}`;
  const st = await (await edge(new Request('https://x/api/crypto/proxy?status', { headers: { cookie } }))).json();
  assert.equal(st.bybitSource, 'site'); assert.equal(st.keyHint, '…1111'); assert.equal(st.mode, 'demo');
  delete process.env.NEXUS_SESSION_SECRET;
  const st2 = await (await edge(new Request('https://x/api/crypto/proxy?status', { headers: { cookie } }))).json();
  assert.equal(st2.bybitConfigured, false, 'cookie sealed with another key is ignored');
});
await t('build script stamps the deploy and publishes only the public site', async () => {
  const keep = fs.readFileSync('server/api/_lib/buildinfo.js', 'utf8');
  try {
    execFileSync('node', ['tools/netlify-build.mjs'], { env: { ...process.env, COMMIT_REF: 'abcdef1234567', CONTEXT: 'production', DEPLOY_ID: 'd1' } });
    assert.match(fs.readFileSync('server/api/_lib/buildinfo.js', 'utf8'), /"commit":"abcdef1"/);
    for (const p of ['index.html', 'deriv/index.html', 'capital/index.html', 'crypto/index.html', 'js/app.js', 'css/nexus.css']) assert.ok(fs.existsSync(`dist/${p}`), p);
    for (const p of ['api', 'tests', 'tools', 'package.json', 'netlify.toml', 'README.md']) assert.ok(!fs.existsSync(`dist/${p}`), p);
  } finally { fs.writeFileSync('server/api/_lib/buildinfo.js', keep); fs.rmSync('dist', { recursive: true, force: true }); }
});
console.log(`\n${n} Netlify tests passed`);
