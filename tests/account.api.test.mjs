// Nexus access: PIN only, PINs made by the admin, 3-day unlock, restore anywhere, one broker account per user PIN,
// admin PIN change/reset by Telegram (or email) code.
import assert from 'node:assert/strict';
process.env.NEXUS_SESSION_SECRET = 'test-secret-that-is-long-enough';
delete process.env.NEXUS_ACCOUNT_GATE;
process.env.NEXUS_ADMIN_PIN = '0000';
process.env.TELEGRAM_BOT_TOKEN = 'bot-token-test'; process.env.TELEGRAM_CHAT_ID = '555';
process.env.RESEND_API_KEY = 're_test'; process.env.OWNER_EMAIL = 'owner@example.com';
const { createServer } = await import('../tools/devserver.mjs');
const { seal, unseal } = await import('../server/api/_lib/session.js');
const { UNLOCK_SEC } = await import('../server/api/_lib/account.js');
const netlify = (await import('../netlify/functions/api.mjs')).default;

// Outside services: Deriv (accounts for a PAT), Capital.com (login), Telegram / Resend (codes).
const realFetch = globalThis.fetch; const sent = []; let telegramDown = false;
const DERIV_USERS = { 'tok-A-123456': 'VRTC1000001', 'tok-B-123456': 'VRTC2000002' };
globalThis.fetch = async (url, opts = {}) => {
  const u = String(url);
  if (u.startsWith('http://localhost')) return realFetch(url, opts);
  if (u.includes('api.telegram.org')) { if (telegramDown) return new Response('down', { status: 502 }); sent.push({ via: 'telegram', text: JSON.parse(opts.body).text }); return new Response('{"ok":true}'); }
  if (u.includes('api.resend.com')) { sent.push({ via: 'email', text: JSON.parse(opts.body).text }); return new Response('{"id":"x"}'); }
  if (u.includes('/trading/v1/options/accounts')) { const tok = String(opts.headers?.Authorization || '').replace('Bearer ', ''); const id = DERIV_USERS[tok]; return id ? new Response(JSON.stringify({ data: [{ account_id: id }] }), { status: 200 }) : new Response('{"errors":[{"code":"Unauthorized"}]}', { status: 401 }); }
  if (u.includes('/api/v1/session')) return new Response(JSON.stringify({ currentAccountId: 'A1', accounts: [] }), { status: 200, headers: { CST: 'c', 'X-SECURITY-TOKEN': 'x' } });
  throw new Error(`unexpected fetch ${u}`);
};
const lastCode = () => /(\d{6})/.exec(sent.at(-1).text)[1];

const srv = createServer().listen(0); const base = `http://localhost:${srv.address().port}`;
const device = (ip) => {
  const jar = new Map();
  const cookie = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
  const take = (r) => { for (const c of r.headers.getSetCookie()) { const [kv, ...attrs] = c.split(';'); const i = kv.indexOf('='); const k = kv.slice(0, i), v = kv.slice(i + 1); if (!v || attrs.some((a) => /max-age=0\b/i.test(a))) jar.delete(k); else jar.set(k, v); } };
  const call = async (path, body, method = body ? 'POST' : 'GET') => { const r = await realFetch(`${base}/api/${path}`, { method, headers: { 'Content-Type': 'application/json', 'X-Nexus': '1', Cookie: cookie(), ...(ip ? { 'x-forwarded-for': ip } : {}) }, body: body ? JSON.stringify(body) : undefined }); take(r); return { status: r.status, json: await r.json().catch(() => ({})), setCookie: r.headers.getSetCookie() }; };
  return { jar, call, set: (k, v) => jar.set(k, v) };
};
let n = 0; const t = async (name, f) => { await f(); n++; console.log('ok -', name); };

const owner = device('10.0.0.1');
let userPin, userId;
await t('locked by default; version and PIN entry stay open; no self sign-up', async () => {
  assert.equal((await owner.call('prefs')).json.code, 'NexusLocked');
  assert.equal((await owner.call('version')).status, 200);
  assert.equal((await owner.call('account/create', { name: 'x', pin: '1234' })).status, 404);
  assert.equal((await netlify(new Request('https://x.netlify.app/api/ai/jev'))).status, 401);
});
await t('the admin PIN signs the owner in (3 days) and opens admin settings', async () => {
  const r = await owner.call('account/unlock', { pin: '0000' });
  assert.equal(r.status, 200); assert.equal(r.json.admin, true); assert.equal(r.json.name, 'Admin/Founder');
  assert.match(r.setCookie.find((c) => c.startsWith('nexus_a0=')), new RegExp(`Max-Age=${UNLOCK_SEC}`));
  const l = await owner.call('account/admin'); assert.equal(l.status, 200); assert.equal(l.json.pins[0].owner, true);
});
await t('admin generates a named 6-digit user PIN with a time limit', async () => {
  const r = await owner.call('account/admin', { action: 'create', name: 'Brian', days: 7 });
  assert.equal(r.status, 200); assert.match(r.json.pin, /^\d{6}$/); assert.notEqual(r.json.pin, '0000');
  userPin = r.json.pin; const p = r.json.pins.find((x) => x.name === 'Brian'); userId = p.id;
  assert.equal(p.admin, false); assert.equal(p.access, 'active'); assert.equal(p.pin, userPin);
  assert.ok(p.expiresAt > Date.now() + 6.9 * 864e5 && p.expiresAt < Date.now() + 7.1 * 864e5);
});
const phone = device('10.0.0.2');
await t('a user PIN unlocks, but has no admin access', async () => {
  const r = await phone.call('account/unlock', { pin: userPin }); assert.equal(r.status, 200); assert.equal(r.json.admin, false);
  assert.equal((await phone.call('account/admin')).status, 403);
  assert.equal((await phone.call('account/admin', { action: 'create', name: 'Evil' })).status, 403);
});
await t('the first Deriv account a user PIN logs into is captured; a different one is refused', async () => {
  const a = await phone.call('auth/pat', { token: 'tok-A-123456', remember: true }); assert.equal(a.status, 200);
  const b = await phone.call('auth/pat', { token: 'tok-B-123456', remember: true });
  assert.equal(b.status, 403); assert.match(b.json.error, /tied to the Deriv account VRTC…001/);
  assert.equal((await phone.call('auth/pat', { token: 'tok-A-123456', remember: true })).status, 200); // same account again is fine
  const l = await owner.call('account/admin'); assert.match(l.json.pins.find((x) => x.id === userId).bound.deriv.label, /VRTC…001/);
});
await t('Capital.com: same rule', async () => {
  assert.equal((await phone.call('capital/login', { env: 'demo', apiKey: 'k1', identifier: 'brian@x.com', password: 'p' })).status, 200);
  const r = await phone.call('capital/login', { env: 'demo', apiKey: 'k2', identifier: 'other@x.com', password: 'p' });
  assert.equal(r.status, 403); assert.match(r.json.error, /br\*\*\*@x\.com/);
});
await t('logins and settings come back with the PIN on another device', async () => {
  assert.equal((await phone.call('account/sync', { ls: { 'nexus.settings.v2': '{"stake":2}' } })).status, 200);
  const laptop = device('10.0.0.3');
  const r = await laptop.call('account/unlock', { pin: userPin });
  assert.deepEqual(r.json.restored.sort(), ['capital', 'deriv']);
  assert.equal(r.json.ls['nexus.settings.v2'], '{"stake":2}');
  assert.equal(unseal(laptop.jar.get('nexus_s0')).at, 'tok-A-123456');
});
await t('admin reset frees the captured account; the old login stops working', async () => {
  const r = await owner.call('account/admin', { action: 'reset', id: userId, part: 'deriv' }); assert.equal(r.status, 200);
  assert.equal(r.json.pins.find((x) => x.id === userId).bound.deriv, undefined);
  const otp = await phone.call('deriv/otp', { accountId: 'VRTC1000001' }); assert.equal(otp.status, 401); // login from before the reset
  assert.equal((await phone.call('auth/pat', { token: 'tok-B-123456', remember: true })).status, 200); // now a different account is OK
});
await t('revoke signs the PIN out everywhere; restore brings it back', async () => {
  await owner.call('account/admin', { action: 'revoke', id: userId });
  assert.equal((await phone.call('account/status')).json.unlocked, false);
  const r = await device('10.0.0.4').call('account/unlock', { pin: userPin }); assert.equal(r.status, 403); assert.match(r.json.error, /switched off/);
  await owner.call('account/admin', { action: 'restore', id: userId });
  assert.equal((await device('10.0.0.4').call('account/unlock', { pin: userPin })).status, 200);
});
await t('an expired PIN is refused', async () => {
  const { getRecord } = await import('../server/api/_lib/account.js');
  const rec = await getRecord(userId, true); const store = globalThis.__nexusStore || (await import('../server/api/_lib/store.js')).prefsStore;
  const s = typeof store === 'function' ? await store() : store; await s.set(userId, { ...rec, expiresAt: Date.now() - 1000 });
  (await import('../server/api/_lib/account.js'))._reset();
  const r = await device('10.0.0.5').call('account/unlock', { pin: userPin }); assert.equal(r.status, 403); assert.match(r.json.error, /access has ended/);
  await owner.call('account/admin', { action: 'days', id: userId, days: 30 });
  assert.equal((await device('10.0.0.5').call('account/unlock', { pin: userPin })).status, 200);
});
await t('admin can make another PIN an admin', async () => {
  const r = await owner.call('account/admin', { action: 'create', name: 'Partner', admin: true });
  const d = device('10.0.0.6'); await d.call('account/unlock', { pin: r.json.pin });
  assert.equal((await d.call('account/admin')).status, 200);
  const own = r.json.pins.find((x) => x.owner);
  assert.equal((await d.call('account/admin', { action: 'revoke', id: own.id })).status, 400); // the owner can't be switched off
});
await t('wrong PINs: 5 per network address, then 15 minutes', async () => {
  const x = device('10.9.9.9');
  let last; for (let i = 0; i < 5; i++) last = await x.call('account/unlock', { pin: '11112222' });
  assert.match(last.json.error, /locked for 15 minutes/);
  assert.equal((await x.call('account/unlock', { pin: userPin })).status, 429);
});
await t('admin gives a user a new PIN: generated, unique, old one stops, logins kept', async () => {
  const r = await owner.call('account/admin', { action: 'newpin', id: userId });
  assert.equal(r.status, 200); assert.match(r.json.pin, /^\d{6}$/); assert.notEqual(r.json.pin, userPin);
  assert.equal((await device('10.3.3.1').call('account/unlock', { pin: userPin })).status, 401);
  const d = device('10.3.3.2'); const u = await d.call('account/unlock', { pin: r.json.pin });
  assert.equal(u.status, 200); assert.ok(u.json.restored.includes('capital'));
  userPin = r.json.pin; userId = r.json.id;
  const all = r.json.pins.map((x) => x.pin); assert.equal(new Set(all).size, all.length); // no two PINs alike
  const own = r.json.pins.find((x) => x.owner); assert.equal(own.name, 'Admin/Founder');
  assert.equal((await owner.call('account/admin', { action: 'newpin', id: own.id })).status, 400); // founder's PIN only by code
});
let founderPin;
await t('replacing the Admin/Founder PIN needs a Telegram code; Nexus makes the new PIN', async () => {
  assert.equal((await phone.call('account/owner', { action: 'send', purpose: 'change' })).status, 403); // not the founder
  const s = await owner.call('account/owner', { action: 'send', purpose: 'change' });
  assert.equal(s.status, 200); assert.deepEqual(s.json.sentTo, ['Telegram']);
  assert.equal((await owner.call('account/owner', { action: 'set', code: '000000' })).status, 400);
  const r = await owner.call('account/owner', { action: 'set', code: lastCode() });
  assert.equal(r.status, 200); assert.match(r.json.pin, /^\d{6}$/); assert.notEqual(r.json.pin, '0000'); assert.notEqual(r.json.pin, userPin);
  founderPin = r.json.pin;
  assert.equal((await device('10.1.1.1').call('account/unlock', { pin: '0000' })).status, 401); // the old admin PIN is gone for good
  const d = device('10.1.1.2'); const u = await d.call('account/unlock', { pin: founderPin });
  assert.equal(u.json.admin, true); assert.equal(u.json.name, 'Admin/Founder');
});
await t('forgot admin PIN: code by email when Telegram is down, from the lock screen', async () => {
  telegramDown = true;
  const x = device('10.2.2.2');
  await new Promise((r) => setTimeout(r, 10));
  const store = (await import('../server/api/_lib/store.js')); const s = await store.prefsStore(); const st = await s.get('owner-code'); await s.set('owner-code', { ...st, sends: [] }); // skip the 1-minute wait
  const r = await x.call('account/owner', { action: 'send', purpose: 'forgot' });
  assert.equal(r.status, 200); assert.match(r.json.sentTo[0], /email ow\*\*\*@example\.com/); assert.equal(sent.at(-1).via, 'email');
  const set = await x.call('account/owner', { action: 'set', code: lastCode() });
  assert.equal(set.status, 200); assert.match(set.json.pin, /^\d{6}$/); assert.notEqual(set.json.pin, founderPin);
  assert.equal((await x.call('account/status')).json.admin, true);
  assert.equal((await device('10.2.2.3').call('account/unlock', { pin: founderPin })).status, 401);
  founderPin = set.json.pin;
  telegramDown = false;
});
await t('demo PIN 1234: simulation profile, never touches brokers or AIs, saves nothing, listed for the admin', async () => {
  const v = device('10.3.3.3');
  const u = await v.call('account/unlock', { pin: '1234', vid: 'demo-visitor-0001' });
  await device('10.3.3.9').call('account/unlock', { pin: '1234', vid: 'demo-visitor-0002' });
  await device('10.3.3.9').call('account/unlock', { pin: '1234', vid: 'demo-visitor-0002' });
  assert.equal(u.status, 200); assert.equal(u.json.demo, true); assert.equal(u.json.admin, false);
  const st = (await v.call('account/status')).json; assert.equal(st.unlocked, true); assert.equal(st.demo, true);
  for (const route of ['ai/turbo', 'ai/jev', 'auth/pat', 'capital/login', 'crypto/link', 'deriv/accounts', 'prefs', 'proof']) {
    const r = await v.call(route, route === 'deriv/accounts' || route === 'prefs' || route === 'proof' ? undefined : {});
    assert.equal(r.status, 403, route); assert.equal(r.json.code, 'Demo', route);
  }
  assert.deepEqual((await v.call('account/sync', { ls: { 'nexus.x': '1' } })).json.saved, []);
  assert.equal((await v.call('account/admin')).status, 403);
  const x = device('10.1.1.2'); await x.call('account/unlock', { pin: founderPin });
  const list = (await x.call('account/admin')).json;
  const demo = list.pins.find((p) => p.demo); assert.ok(demo); assert.equal(demo.name, 'DEMO');
  assert.equal(list.stats.demo.visits, 3); assert.equal(list.stats.demo.people, 2); assert.equal(list.stats.demo.today, 3);
  assert.equal((await x.call('account/admin', { action: 'delete', id: demo.id })).status, 400);
  assert.equal((await x.call('account/admin', { action: 'revoke', id: demo.id })).status, 200);
  assert.equal((await device('10.3.3.4').call('account/unlock', { pin: '1234' })).status, 403); // switched off
  assert.equal((await x.call('account/admin', { action: 'restore', id: demo.id })).status, 200);
});
await t('visitor stats: visits (unique per day) and who is active, shown to admins only', async () => {
  const guest = device('10.4.4.4');
  assert.equal((await guest.call('stats', { vid: 'visitor-aaaa-1111', kind: 'visit', page: 'home' })).status, 200);
  await guest.call('stats', { vid: 'visitor-aaaa-1111', kind: 'visit', page: 'home' });
  await device('10.4.4.5').call('stats', { vid: 'visitor-bbbb-2222', kind: 'visit', page: 'home' });
  assert.equal((await guest.call('stats', { vid: 'bad id!', kind: 'visit' })).status, 200); // ignored
  const x = device('10.1.1.2'); await x.call('account/unlock', { pin: founderPin });
  await x.call('stats', { vid: 'visitor-cccc-3333', kind: 'ping', page: 'deriv' });
  const s = (await x.call('account/admin')).json.stats;
  assert.equal(s.visitsToday, 3); assert.equal(s.uniqueToday, 2); assert.equal(s.activeNow, 3); assert.equal(s.signedInNow, 1); assert.deepEqual(s.namesNow, ['Admin/Founder']);
  assert.equal(s.days.length, 7);
});
srv.close(); console.log(`\n${n} account tests passed`);
