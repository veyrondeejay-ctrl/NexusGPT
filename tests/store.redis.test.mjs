// Redis (Upstash REST) store: round trips, prefix listing, delete, config precedence, and the real point of it —
// an account made on one server instance is still there on a brand-new instance (empty caches), like on Vercel.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
const TEST_PIN = '4826'; // dummy PIN for this test only
process.env.NEXUS_ADMIN_PIN = TEST_PIN; process.env.NEXUS_SESSION_SECRET = 'test-secret-test-secret-0123456789';
const realFetch = globalThis.fetch;
const data = new Map(); let calls = 0, lastAuth = '';
const globRe = (g) => new RegExp('^' + g.replace(/\\(.)/g, (_, c) => '\u0000' + c.charCodeAt(0) + '\u0001').replace(/[.+^${}()|]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.').replace(/\u0000(\d+)\u0001/g, (_, n) => '\\' + String.fromCharCode(+n)) + '$');
globalThis.fetch = async (url, init) => {
  if (!String(url).startsWith('https://fake-redis.example')) return realFetch(url, init);
  calls++; lastAuth = init.headers.Authorization;
  assert.ok(init.signal, 'Redis REST requests must have a timeout signal');
  const [c, ...a] = JSON.parse(init.body); let result = null;
  if (c === 'GET') result = data.has(a[0]) ? data.get(a[0]) : null;
  else if (c === 'SET') { data.set(a[0], a[1]); result = 'OK'; }
  else if (c === 'DEL') result = data.delete(a[0]) ? 1 : 0;
  else if (c === 'SCAN') { const re = globRe(a[2]); result = ['0', [...data.keys()].filter((k) => re.test(k))]; }
  else return new Response(JSON.stringify({ error: 'ERR unknown command' }), { status: 400 });
  return new Response(JSON.stringify({ result }), { status: 200 });
};
let n = 0; const t = async (name, fn) => { try { await fn(); n++; console.log('ok  -', name); } catch (e) { console.error('FAIL -', name, '\n', e); process.exitCode = 1; } };

const { redisConfig, redisStore, prefsStore, sqliteStore } = await import('../server/_lib/store.js');
for (const k of ['KV_REST_API_URL', 'KV_REST_API_TOKEN', 'UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN']) delete process.env[k];

await t('no Redis env → no config, and the store is the in-memory one (persistent: false)', async () => {
  assert.equal(redisConfig(), null);
  assert.equal((await prefsStore()).persistent, false);
});
await t('Vercel/Upstash env names are both understood; Upstash names win; trailing slash trimmed', async () => {
  process.env.KV_REST_API_URL = 'https://kv.example/'; process.env.KV_REST_API_TOKEN = 'kv';
  assert.deepEqual(redisConfig(), { url: 'https://kv.example', token: 'kv' });
  process.env.UPSTASH_REDIS_REST_URL = 'https://fake-redis.example'; process.env.UPSTASH_REDIS_REST_TOKEN = 'tok';
  assert.deepEqual(redisConfig(), { url: 'https://fake-redis.example', token: 'tok' });
});
await t('prefsStore uses Redis when configured, and get/set/delete round-trip JSON', async () => {
  const s = await prefsStore(); assert.equal(s.persistent, true);
  await s.set('a', { x: 1, list: [1, 2] }); assert.deepEqual(await s.get('a'), { x: 1, list: [1, 2] });
  assert.equal(await s.get('missing'), null);
  await s.set('a', null); assert.equal(await s.get('a'), null);
  assert.equal(lastAuth, 'Bearer tok');
});
await t('list() filters by prefix and treats glob characters literally', async () => {
  const s = await prefsStore();
  await s.set('pin-1', 1); await s.set('pin-2', 2); await s.set('other', 3); await s.set('we*rd', 4);
  assert.deepEqual((await s.list('pin-')).sort(), ['pin-1', 'pin-2']);
  assert.deepEqual(await s.list('we*'), ['we*rd']);
  assert.equal((await s.list('')).length >= 4, true);
});
await t('a Redis failure surfaces as an error (never silently "not found")', async () => {
  const bad = redisStore({ url: 'https://fake-redis.example', token: 'x' });
  const f = globalThis.fetch; globalThis.fetch = async () => new Response(JSON.stringify({ error: 'WRONGPASS' }), { status: 401 });
  await assert.rejects(() => bad.get('a'), /WRONGPASS/); globalThis.fetch = f;
});
await t('local SQLite store persists values and lists prefixed keys', async () => {
  if (Number(process.versions.node.split('.')[0]) < 22) { console.log('skip - node:sqlite requires Node 22+'); return; }
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'nexus-kv-'));
  try {
    const s = await sqliteStore(path.join(dir, 'state.sqlite'));
    assert.equal(s.driver, 'sqlite'); assert.equal(s.persistent, true);
    await s.set('lease-a', { owner: 'A', expiresAt: 123 }); await s.set('trade-a', [{ id: 't1' }]);
    assert.deepEqual(await s.get('lease-a'), { owner: 'A', expiresAt: 123 });
    assert.deepEqual(await s.list('lease-'), ['lease-a']);
    assert.deepEqual(await (await sqliteStore(path.join(dir, 'state.sqlite'))).get('trade-a'), [{ id: 't1' }]);
    const contenders = await Promise.all([
      s.claimLease('lease-race', 'tab-A', 1000, 41000),
      s.claimLease('lease-race', 'tab-B', 1000, 41000),
    ]);
    assert.equal(contenders.filter((x) => x.controller).length, 1, 'concurrent tabs must never both claim');
    assert.equal((await s.claimLease('lease-race', 'other', 1001, 41001)).controller, false);
    const winner = contenders[0].controller ? 'tab-A' : 'tab-B';
    assert.equal((await s.claimLease('lease-race', winner, 1002, 41002)).controller, true, 'same owner renews');
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});
await t('admin PIN login survives a fresh server instance (the Vercel logout bug)', async () => {
  const acct = await import('../server/_lib/account.js');
  const opened = await acct.openPin({ headers: { 'x-forwarded-for': '9.9.9.9' } }, TEST_PIN);
  assert.equal(opened.rec.admin, true);
  const idBefore = opened.id;
  acct._reset();                       // a new instance: empty pepper + record caches
  const again = await acct.openPin({ headers: { 'x-forwarded-for': '9.9.9.8' } }, TEST_PIN);
  assert.equal(again.id, idBefore);    // same account, found in Redis — not re-made, not "wrong PIN"
  assert.ok(await acct.getRecord(idBefore));
  assert.ok(calls > 0);
});
console.log(`\n${n} store tests passed`);
