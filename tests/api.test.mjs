// API tests with Deriv mocked at the fetch level.
import assert from 'node:assert/strict';
process.env.NEXUS_SESSION_SECRET = 'test-secret-that-is-long-enough';
process.env.NEXUS_ACCOUNT_GATE = 'off'; // these tests cover the platform APIs; tests/account.api.test.mjs covers the PIN gate
const { createServer } = await import('../tools/devserver.mjs');

const realFetch = globalThis.fetch;
const calls = [];
let hangCalls = 0;
globalThis.fetch = async (url, opts = {}) => {
  const u = String(url);
  if (u.startsWith('http://localhost')) return realFetch(url, opts);
  calls.push({ u, opts });
  const J = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  if (u === 'https://auth.deriv.com/oauth2/token') {
    const p = new URLSearchParams(opts.body);
    if (p.get('grant_type') === 'authorization_code') return p.get('code') === 'good' ? J(200, { access_token: 'AT1', refresh_token: 'RT1', expires_in: 3600 }) : J(400, { error: 'invalid_grant' });
    if (p.get('grant_type') === 'refresh_token') return J(200, { access_token: 'AT2', expires_in: 3600 });
  }
  const auth = opts.headers?.Authorization;
  if (u.endsWith('/trading/v1/options/accounts')) {
    if (auth === 'Bearer HANG-TOKEN-1') { hangCalls++; throw Object.assign(new Error('simulated request timeout'), { name: 'TimeoutError' }); }
    if (auth === 'Bearer EXPIRED') return J(401, { errors: [{ status: 401, code: 'Unauthorized', message: 'expired' }] });
    if (auth === 'Bearer PAT-OK-123456' && opts.headers['Deriv-App-ID'] !== '34ev3fQ2Pzu1MnaQtHvuf') return J(401, { errors: [{ message: 'Deriv-App-ID header is required for PAT tokens' }] });
    return J(200, { data: [{ account_id: 'DOT90000635', balance: 976.96, currency: 'USD', account_type: 'demo', status: 'active', group: 'row' }] });
  }
  if (u.includes('/otp')) return J(200, { data: { url: 'wss://api.derivws.com/trading/v1/options/ws/demo?otp=abc' } });
  return J(404, {});
};

const srv = createServer().listen(0);
const base = `http://localhost:${srv.address().port}`;
let jar = [];
const req = async (path, { method = 'GET', body, header = true } = {}) => {
  const headers = { 'Content-Type': 'application/json' };
  if (header) headers['X-Nexus'] = '1';
  if (jar.length) headers.Cookie = jar.join('; ');
  const r = await realFetch(base + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const sc = r.headers.getSetCookie?.() || [];
  if (sc.length) jar = sc.map((c) => c.split(';')[0]).filter((c) => !c.endsWith('='));
  return { status: r.status, json: await r.json(), setCookie: sc };
};
let n = 0; const t = async (name, fn) => { await fn(); n++; console.log('ok -', name); };

await t('health reports secret configured', async () => {
  const r = await req('/api/health'); assert.equal(r.json.secretConfigured, true); assert.equal(r.json.signedIn, false);
});
await t('POST without X-Nexus header is refused', async () => {
  const r = await req('/api/auth/pat', { method: 'POST', body: { token: 'PAT-OK' }, header: false }); assert.equal(r.status, 403);
});
await t('accounts without session → 401', async () => { assert.equal((await req('/api/deriv/accounts')).status, 401); });
await t('PAT link sends Deriv-App-ID and stores remembered HttpOnly cookie', async () => {
  const r = await req('/api/auth/pat', { method: 'POST', body: { token: 'PAT-OK-123456', remember: true } });
  assert.equal(r.status, 200); assert.equal(r.json.accounts[0].account_type, 'demo');
  const c = r.setCookie.find((x) => x.startsWith('nexus_s0='));
  assert.ok(c.includes('HttpOnly') && c.includes('Max-Age=2592000') && c.includes('SameSite=Lax'));
  assert.ok(!c.includes('PAT-OK-123456'), 'token must be encrypted');
});
await t('accounts + otp with saved PAT session', async () => {
  const a = await req('/api/deriv/accounts'); assert.equal(a.status, 200); assert.equal(a.json.kind, 'pat');
  const o = await req('/api/deriv/otp', { method: 'POST', body: { accountId: 'DOT90000635' } });
  assert.equal(o.status, 200); assert.ok(o.json.url.startsWith('wss://api.derivws.com/'));
  const bad = await req('/api/deriv/otp', { method: 'POST', body: { accountId: '../x' } }); assert.equal(bad.status, 400);
});
await t('logout clears session', async () => {
  await req('/api/auth/logout', { method: 'POST' }); jar = []; assert.equal((await req('/api/deriv/accounts')).status, 401);
});
await t('OAuth code exchange: redirect must be this site; bad code rejected', async () => {
  const host = new URL(base).host;
  assert.equal((await req('/api/auth/token', { method: 'POST', body: { code: 'good', code_verifier: 'v', redirect_uri: 'https://evil.com/' } })).status, 400);
  assert.equal((await req('/api/auth/token', { method: 'POST', body: { code: 'bad', code_verifier: 'v', redirect_uri: `http://${host}/` } })).status, 400);
  const r = await req('/api/auth/token', { method: 'POST', body: { code: 'good', code_verifier: 'v', redirect_uri: `http://${host}/`, remember: false } });
  assert.equal(r.status, 200);
  assert.ok(!r.setCookie.find((x) => x.startsWith('nexus_s0=')).includes('Max-Age'), 'session cookie when not remembered');
  const a = await req('/api/deriv/accounts'); assert.equal(a.json.kind, 'oauth');
  const last = calls.filter((c) => c.u.endsWith('/accounts')).pop();
  assert.equal(last.opts.headers.Authorization, 'Bearer AT1'); assert.equal(last.opts.headers['Deriv-App-ID'], undefined);
});
await t('OAuth refresh on 401', async () => {
  const { seal } = await import('../server/_lib/session.js');
  jar = [`nexus_s0=${seal({ kind: 'oauth', at: 'EXPIRED', rt: 'RT1', remember: true })}`];
  const a = await req('/api/deriv/accounts'); assert.equal(a.status, 200);
  assert.ok(calls.some((c) => c.u.includes('oauth2/token') && String(c.opts.body).includes('refresh_token')));
});
await t('Deriv not responding → clear 504 instead of hanging forever', async () => {
  const { seal } = await import('../server/_lib/session.js');
  jar = [`nexus_s0=${seal({ kind: 'pat', at: 'HANG-TOKEN-1', remember: true })}`];
  const t0 = Date.now();
  const a = await req('/api/deriv/accounts');
  assert.equal(a.status, 504); assert.match(a.json.error, /did not respond within 20s/);
  assert.equal(hangCalls, 2, 'timed-out safe GET is retried once, not indefinitely');
  assert.ok(Date.now() - t0 < 12000);
});
srv.close();
console.log(`\n${n} API tests passed`);
