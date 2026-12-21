// Nexus access: PIN only. The admin (admin PIN) generates a named PIN for each person — user or admin — and can
// revoke it, restore it or give it a number of days. Unlocking sets a 3-day cookie; with it every Nexus API works.
//
// Each PIN has a vault (Netlify Blobs) with its logins (Deriv, Capital.com, Bybit/Jev) and settings, so the PIN
// restores everything on any device. Vault data is AES-256-GCM encrypted with a random data key, wrapped with a
// key derived from the PIN (scrypt + a random server pepper).
//
// One account per user PIN: the first Deriv, Capital.com and Bybit account a user PIN logs into is captured.
// Logging into a different one is refused until an admin resets that capture. Admin PINs are never restricted.
import crypto from 'node:crypto';
import { getSession, setSession, clearSession, sessionSecret } from './session.js';
import { prefsStore } from './store.js';
import { CAP_COOKIE } from './capital.js';
import { X_COOKIE } from './cryptokeys.js';
import { BUILTIN } from './builtin-keys.js';

export const A_COOKIE = 'nexus_a';
export const UNLOCK_SEC = 3 * 24 * 3600; // ask for the PIN again after 3 days
export const PIN_RE = /^\d{4,8}$/;
const GEN_DIGITS = 6;                     // generated PINs: 1,000,000 combinations
const IP_FAILS = 5, IP_LOCK_MS = 15 * 60e3;
const LOGINS = { deriv: 'nexus_s', capital: CAP_COOKIE, crypto: X_COOKIE };
export const PART_NAME = { deriv: 'Deriv', capital: 'Capital.com', bybit: 'Bybit' };

export const gateOn = () => (globalThis.process?.env?.NEXUS_ACCOUNT_GATE || '').toLowerCase() !== 'off';
// The demo profile: anyone with this PIN gets the whole Nexus experience in simulator mode (no real accounts, no AI).
export const demoPin = () => String(globalThis.process?.env?.NEXUS_DEMO_PIN || '1234');
export const adminPin = () => String(globalThis.process?.env?.NEXUS_ADMIN_PIN || BUILTIN.ADMIN_PIN || '');
const sameStr = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const now = () => Date.now();

// ---------------------------------------------------------------- storage
const S = () => prefsStore();
let pepperCache = null;
async function pepper() { // random, made once; not tied to any API key, so rotating keys never breaks PINs
  if (pepperCache) return pepperCache;
  const store = await S();
  let p = await store.get('acct-pepper');
  if (!p?.v) { p = { v: crypto.randomBytes(32).toString('base64'), at: now() }; await store.set('acct-pepper', p); }
  return (pepperCache = p.v);
}
export const _reset = () => { pepperCache = null; cache.clear(); };
const idFor = async (pin) => 'pin-' + crypto.createHmac('sha256', await pepper()).update(`nexus-pin|${pin}`).digest('hex').slice(0, 40);
const cache = new Map(); // id → { rec, at }: live checks re-read the record at most every 15 s
export async function getRecord(id, fresh = false) {
  const c = cache.get(id);
  if (!fresh && c && now() - c.at < 15e3) return c.rec;
  const rec = await (await S()).get(id);
  cache.set(id, { rec, at: now() });
  return rec;
}
async function putRecord(id, rec) { await (await S()).set(id, rec); cache.set(id, { rec, at: now() }); }
async function index() { return (await (await S()).get('pin-index')) || []; }
async function saveIndex(list) { await (await S()).set('pin-index', list); }

function kdf(pin, salt, pep) {
  const out = crypto.scryptSync(`${pin}|${pep}`, Buffer.from(salt, 'base64'), 32, { N: 16384, r: 8, p: 1 });
  return out;
}
const enc = (key, obj) => { const iv = crypto.randomBytes(12); const c = crypto.createCipheriv('aes-256-gcm', key, iv); const ct = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]); return Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64'); };
const dec = (key, b64) => { const b = Buffer.from(b64, 'base64'); const d = crypto.createDecipheriv('aes-256-gcm', key, b.subarray(0, 12)); d.setAuthTag(b.subarray(12, 28)); return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8')); };
// PINs are kept (encrypted with the server secret) so the admin can look one up again and pass it on.
const pinKey = () => crypto.createHash('sha256').update(`nexus-pin-reveal|${sessionSecret() || ''}`).digest();

// ---------------------------------------------------------------- PINs
export function accessOf(rec, t = now()) {
  if (!rec) return 'missing';
  if (rec.revoked) return 'revoked';
  if (rec.expiresAt && rec.expiresAt <= t) return 'expired';
  return 'active';
}

// A new PIN nobody has: checked against every PIN in the store, never the built-in admin PIN, no 000000-style repeats
// or simple runs. Nexus always makes PINs itself — people never type a new one — so two can't clash.
async function uniquePin() {
  const store = await S();
  for (let i = 0; i < 80; i++) {
    const p = String(crypto.randomInt(0, 10 ** GEN_DIGITS)).padStart(GEN_DIGITS, '0');
    if (p === adminPin() || p === demoPin() || /^(\d)\1+$/.test(p) || '0123456789'.includes(p) || '9876543210'.includes(p)) continue;
    if (!(await store.get(await idFor(p)))) return p;
  }
  throw new Error('Could not generate a PIN — try again');
}

export const FOUNDER = 'Admin/Founder';
export async function createPin({ name, admin = false, days = null, pin = null, owner = false, demo = false }) {
  const store = await S();
  if (!pin) pin = await uniquePin();
  const id = await idFor(pin);
  if (await store.get(id)) throw Object.assign(new Error('That PIN is already in use'), { status: 409 });
  const salt = crypto.randomBytes(16).toString('base64');
  const wrap = kdf(pin, salt, await pepper());
  const dk = crypto.randomBytes(32);
  const rec = {
    v: 2, name: String(name || 'Unnamed').trim().slice(0, 40), admin: !!admin, owner: !!owner, demo: !!demo, salt,
    wrapped: enc(wrap, { dk: dk.toString('base64') }), pinEnc: enc(pinKey(), { pin }),
    logins: null, ls: null, bind: {}, resetAt: {}, revoked: false, expiresAt: days ? now() + days * 864e5 : null,
    gen: 1, createdAt: now(), lastUsed: null,
    // The data key is also kept under the server secret, so when a PIN is replaced by a new one (admin reset, or the
    // founder's code reset) the person's saved logins and settings carry over.
    recover: enc(pinKey(), { dk: dk.toString('base64') }),
  };
  await putRecord(id, rec);
  if (owner) await store.set('owner-id', { id, at: now() });
  const list = await index(); list.push({ id, createdAt: rec.createdAt }); await saveIndex(list);
  return { id, rec, dk, pin };
}

// Network-address limiter for wrong PINs (5 wrong → 15 min), plus a site-wide brake.
const ipOf = (req) => String(req.headers?.['x-nf-client-connection-ip'] || req.headers?.['x-forwarded-for'] || '').split(',')[0].trim() || 'local';
async function limiter(req) {
  const store = await S();
  const key = 'pinfail-' + crypto.createHash('sha256').update(ipOf(req)).digest('hex').slice(0, 32);
  const r = (await store.get(key)) || { n: 0, until: 0 };
  return {
    blocked: r.until > now() ? Math.ceil((r.until - now()) / 60000) : 0,
    async fail() { r.n += 1; if (r.n >= IP_FAILS) { r.until = now() + IP_LOCK_MS; r.n = 0; } await store.set(key, r); return IP_FAILS - r.n; },
    async ok() { if (r.n || r.until) await store.set(key, { n: 0, until: 0 }); },
  };
}

// PIN → { id, rec, dk }. The admin PIN makes the owner's admin record on first use.
export async function openPin(req, pin) {
  const lim = await limiter(req);
  if (lim.blocked) throw Object.assign(new Error(`Too many wrong PINs — try again in ${lim.blocked} min`), { status: 429, code: 'Locked' });
  const id = await idFor(pin);
  let rec = await getRecord(id, true);
  if (!rec && adminPin() && sameStr(pin, adminPin()) && !(await (await S()).get('owner-id'))?.id) { const made = await createPin({ name: FOUNDER, admin: true, owner: true, pin }); rec = made.rec; }
  if (!rec && demoPin() && sameStr(pin, demoPin())) rec = (await ensureDemo()).rec;
  if (!rec) { kdf(pin, crypto.randomBytes(16).toString('base64'), await pepper()); const left = await lim.fail(); throw Object.assign(new Error(left > 0 && left < IP_FAILS ? `Wrong PIN (${left} ${left === 1 ? 'try' : 'tries'} left)` : 'Too many wrong PINs — locked for 15 minutes'), { status: 401, code: 'BadPin' }); }
  const acc = accessOf(rec);
  if (acc !== 'active') throw Object.assign(new Error(acc === 'expired' ? 'This PIN\'s access has ended — ask the admin to extend it' : 'This PIN has been switched off — ask the admin'), { status: 403, code: 'PinRevoked' });
  const dk = Buffer.from(dec(kdf(pin, rec.salt, await pepper()), rec.wrapped).dk, 'base64');
  await lim.ok();
  rec.lastUsed = now(); await putRecord(id, rec);
  return { id, rec, dk };
}

export function issue(req, res, { id, rec, dk }) {
  const a = { id, name: rec.name, dk: dk.toString('base64'), gen: rec.gen, exp: now() + UNLOCK_SEC * 1000, ...(rec.demo ? { demo: 1 } : {}) };
  setSession(req, res, a, A_COOKIE, UNLOCK_SEC);
  return a;
}

// The cookie alone (sync, no store read).
export function accountOf(req) {
  let a = null; try { a = getSession(req, A_COOKIE); } catch { return null; }
  return a && a.id && a.dk && a.exp > now() ? a : null;
}
// Cookie + the PIN is still switched on (revocations and expiry apply within 15 s).
// A scoped, in-process worker identity. Never populated from user-supplied cookies or JSON.
export const workerIdentity=Symbol('nexus worker');
export async function liveAccount(req) {
  if(req[workerIdentity]){
    const {id,gen}=req[workerIdentity];
    const rec=await getRecord(id);
    return rec?.admin&&!rec.demo&&rec.gen===gen&&accessOf(rec)==='active'?{a:{id,gen},rec}:null;
  }
  const a = accountOf(req); if (!a) return null;
  const rec = await getRecord(a.id);
  if (accessOf(rec) !== 'active' || rec.gen !== a.gen) return null;
  return { a, rec };
}

// ---------------------------------------------------------------- vault
const dkOf = (a) => Buffer.from(a.dk, 'base64');
export function vaultOf(a, rec) {
  const k = dkOf(a);
  return { logins: rec.logins ? dec(k, rec.logins) : {}, ls: rec.ls ? dec(k, rec.ls) : {} };
}
export async function syncVault(req, a, rec, { ls } = {}) {
  if (rec.demo) return []; // the demo profile is shared: nothing is saved to it
  const v = vaultOf(a, rec); const saved = [];
  for (const [part, cookie] of Object.entries(LOGINS)) {
    let s = null; try { s = getSession(req, cookie); } catch { /* */ }
    if (!s || stale(rec, part, s)) continue;
    if (JSON.stringify(s) !== JSON.stringify(v.logins[part])) { v.logins[part] = s; saved.push(part); }
  }
  const fresh = await getRecord(a.id, true);
  if (saved.length) fresh.logins = enc(dkOf(a), v.logins);
  if (ls && typeof ls === 'object') { fresh.ls = enc(dkOf(a), ls); saved.push('settings'); }
  if (saved.length) await putRecord(a.id, fresh);
  return saved;
}
export function restoreLogins(req, res, vault) {
  const out = [];
  for (const [part, cookie] of Object.entries(LOGINS)) { const s = vault.logins?.[part]; if (s) { setSession(req, res, { ...s, remember: true }, cookie); out.push(part); } }
  return out;
}
export function lock(req, res) { clearSession(req, res, A_COOKIE); }

// ---------------------------------------------------------------- one account per user PIN
const hashId = (x) => crypto.createHash('sha256').update(`nexus-bind|${String(x).toLowerCase()}`).digest('hex').slice(0, 32);
const partOfCookie = { deriv: 'deriv', capital: 'capital', crypto: 'bybit' };
// A login made before an admin reset no longer counts.
export function stale(rec, part, sess) { const p = partOfCookie[part] || part; return !!(rec?.resetAt?.[p] && (sess?.since || 0) < rec.resetAt[p]); }

// Called by every login endpoint once the broker has accepted the credentials. Returns { ok, error }.
export async function bindLogin(req, part, identity, label) {
  if (!gateOn()) return { ok: true };
  const live = await liveAccount(req); if (!live) return { ok: false, status: 401, error: 'Nexus is locked — enter your PIN' };
  const rec = await getRecord(live.a.id, true);
  if (rec.admin) return { ok: true };
  const b = rec.bind?.[part], h = hashId(identity);
  if (b && b.id !== h) return { ok: false, status: 403, error: `This PIN is tied to the ${PART_NAME[part]} account ${b.label}. Ask the admin to reset it before using a different account.` };
  if (!b) { rec.bind = { ...rec.bind, [part]: { id: h, label, at: now() } }; await putRecord(live.a.id, rec); }
  return { ok: true };
}
// For routes that use a saved login: is this browser's login still the captured one (and not from before a reset)?
export async function loginAllowed(req, part, identity, sess) {
  if (!gateOn()) return { ok: true };
  const live = await liveAccount(req); if (!live) return { ok: false, status: 401 };
  const { rec } = live;
  if (stale(rec, part, sess)) return { ok: false, status: 401, error: `Your ${PART_NAME[part]} login was reset by the admin — sign in again` };
  if (rec.admin || identity == null) return { ok: true };
  const b = rec.bind?.[part];
  if (b && b.id !== hashId(identity)) return { ok: false, status: 403, error: `This PIN is tied to the ${PART_NAME[part]} account ${b.label}` };
  return { ok: true };
}
export const mask = (s, keep = 3) => { s = String(s || ''); return s.length <= keep * 2 ? s : `${s.slice(0, keep)}…${s.slice(-keep)}`; };
export const maskEmail = (e) => { const [u, d] = String(e || '').split('@'); return d ? `${u.slice(0, 2)}***@${d}` : mask(e); };

// ---------------------------------------------------------------- admin
// The DEMO profile always exists (made on first need) so the admin can see it and switch it off or on.
export async function ensureDemo() {
  const id = await idFor(demoPin());
  const rec = await getRecord(id, true);
  if (rec) return { id, rec };
  const made = await createPin({ name: 'DEMO', pin: demoPin(), demo: true });
  return { id: made.id, rec: made.rec };
}
export async function listPins() {
  if (demoPin()) await ensureDemo().catch(() => {});
  const list = await index();
  const out = await Promise.all(list.map(async ({ id }) => {
    const r = await getRecord(id, true); if (!r) return null;
    let pin = null; try { pin = dec(pinKey(), r.pinEnc).pin; } catch { /* server secret changed */ }
    return { id, name: r.owner ? FOUNDER : r.name, admin: !!r.admin, owner: !!r.owner, demo: !!r.demo, access: accessOf(r), revoked: !!r.revoked, expiresAt: r.expiresAt, createdAt: r.createdAt, lastUsed: r.lastUsed, pin,
      bound: Object.fromEntries(Object.entries(r.bind || {}).map(([k, v]) => [k, { label: v.label, at: v.at }])), hasLogins: !!r.logins };
  }));
  return out.filter(Boolean).sort((a, b) => (b.owner - a.owner) || (b.demo - a.demo) || (b.admin - a.admin) || a.createdAt - b.createdAt);
}
export async function adminAction(actor, { action, id, name, days, admin, part }) {
  const r = id ? await getRecord(id, true) : null;
  if (action !== 'create' && !r) throw Object.assign(new Error('No such PIN'), { status: 404 });
  if (r?.owner && ['revoke', 'delete', 'role', 'days', 'newpin', 'rename'].includes(action)) throw Object.assign(new Error('The Admin/Founder PIN can\'t be switched off, removed, renamed or limited — use the Telegram code to replace it'), { status: 400 });
  if (r?.demo && ['delete', 'role', 'newpin', 'rename', 'reset'].includes(action)) throw Object.assign(new Error('The DEMO profile can only be switched off/on or given an end date'), { status: 400 });
  const d = days == null || days === '' ? null : Math.max(1, Math.min(3650, Math.round(Number(days))));
  switch (action) {
    case 'create': { const made = await createPin({ name, admin: !!admin, days: d }); return { pin: made.pin, id: made.id }; }
    case 'newpin': { const out = await rekey(id, r); return { pin: out.pin, id: out.id, name: r.name }; } // replaces the PIN; the old one stops working
    case 'revoke': r.revoked = true; r.gen += 1; break;       // signs that PIN out everywhere
    case 'restore': r.revoked = false; if (r.expiresAt && r.expiresAt <= now()) r.expiresAt = null; break;
    case 'days': r.expiresAt = d ? now() + d * 864e5 : null; break;
    case 'role': r.admin = !!admin; r.gen += 1; break;
    case 'rename': r.name = String(name || r.name).trim().slice(0, 40) || r.name; break;
    case 'reset': { // free the captured broker account(s) so the person can log into a different one
      const parts = part === 'all' || !part ? ['deriv', 'capital', 'bybit'] : [part];
      r.bind = { ...(r.bind || {}) }; r.resetAt = { ...(r.resetAt || {}) };
      for (const p of parts) { delete r.bind[p]; r.resetAt[p] = now(); }
      // Remove just those saved logins (the data key's recovery wrap lets the admin do this without the PIN).
      let k = null; try { k = Buffer.from(dec(pinKey(), r.recover).dk, 'base64'); } catch { /* older record */ }
      if (k && r.logins) { const L = dec(k, r.logins); for (const p of parts) delete L[p === 'bybit' ? 'crypto' : p]; r.logins = enc(k, L); }
      else r.logins = null;
      break;
    }
    case 'delete': await (await S()).set(id, null); cache.delete(id); await saveIndex((await index()).filter((x) => x.id !== id)); return {};
    default: throw Object.assign(new Error('Unknown action'), { status: 400 });
  }
  await putRecord(id, r);
  return {};
}

// ---------------------------------------------------------------- owner's admin PIN: change / forgot, by code
// A 6-digit code (10 minutes, 5 tries) goes to the owner's Telegram — or email if Telegram is down.
export async function ownerId() { return (await (await S()).get('owner-id'))?.id || null; }
export async function issueOwnerCode(req, purpose) {
  const store = await S();
  const st = (await store.get('owner-code')) || {};
  const recent = (st.sends || []).filter((t) => now() - t < 3600e3);
  if (recent.length && now() - recent.at(-1) < 60e3) throw Object.assign(new Error('A code was just sent — wait a minute before asking again'), { status: 429 });
  if (recent.length >= 5) throw Object.assign(new Error('Too many codes this hour — try again later'), { status: 429 });
  const code = String(crypto.randomInt(0, 1e6)).padStart(6, '0');
  const { sendOwner } = await import('./notify.js');
  const where = await sendOwner('Nexus admin PIN code', `Your code to ${purpose === 'change' ? 'change' : 'reset'} the Nexus admin PIN: <b>${code}</b>\nIt works for 10 minutes. If this wasn't you, ignore it — your PIN stays the same.\nRequested from ${ipOf(req)}.`);
  await store.set('owner-code', { h: crypto.createHash('sha256').update(`${code}|${await pepper()}`).digest('hex'), exp: now() + 10 * 60e3, tries: 0, purpose, sends: [...recent, now()] });
  return where;
}
async function useOwnerCode(code) {
  const store = await S();
  const st = await store.get('owner-code');
  if (!st?.h || st.exp < now()) throw Object.assign(new Error('The code has expired — ask for a new one'), { status: 400 });
  if (st.tries >= 5) throw Object.assign(new Error('Too many wrong codes — ask for a new one'), { status: 429 });
  if (!sameStr(crypto.createHash('sha256').update(`${String(code).trim()}|${await pepper()}`).digest('hex'), st.h)) { st.tries += 1; await store.set('owner-code', st); throw Object.assign(new Error(`Wrong code (${5 - st.tries} left)`), { status: 400 }); }
  await store.set('owner-code', { sends: st.sends });
}
// Moves a record to a freshly generated PIN (signs that PIN out everywhere). Saved logins and settings carry over
// when the record has its recovery wrap; older records without one start clean.
async function rekey(oldId, rec) {
  const store = await S();
  const pin = await uniquePin();
  const newId = await idFor(pin);
  let dk = null; try { dk = Buffer.from(dec(pinKey(), rec.recover).dk, 'base64'); } catch { /* no recovery wrap */ }
  if (!dk) { dk = crypto.randomBytes(32); rec.logins = null; rec.ls = null; }
  rec.salt = crypto.randomBytes(16).toString('base64');
  rec.wrapped = enc(kdf(pin, rec.salt, await pepper()), { dk: dk.toString('base64') });
  rec.recover = enc(pinKey(), { dk: dk.toString('base64') });
  rec.pinEnc = enc(pinKey(), { pin }); rec.gen = (rec.gen || 1) + 1; rec.pinChangedAt = now();
  await putRecord(newId, rec);
  await store.set(oldId, null); cache.delete(oldId);
  await saveIndex((await index()).map((x) => (x.id === oldId ? { ...x, id: newId } : x)));
  if (rec.owner) await store.set('owner-id', { id: newId, at: now() });
  return { id: newId, rec, dk, pin };
}
// The founder's new PIN, after the Telegram/email code. Nexus makes it and shows it once (it's also in Admin settings).
export async function setOwnerPin(code) {
  await useOwnerCode(code);
  const oldId = await ownerId(); const rec = oldId && await getRecord(oldId, true);
  if (!rec) throw Object.assign(new Error('No admin PIN set up yet — sign in with the admin PIN first'), { status: 400 });
  rec.name = FOUNDER;
  const out = await rekey(oldId, rec);
  const { sendOwner } = await import('./notify.js'); sendOwner('Nexus admin PIN changed', 'Your Nexus admin PIN was just replaced with a new one. Other devices have been signed out.').catch(() => {});
  return out;
}

// Which API routes work without an unlocked PIN.
export const OPEN_ROUTES = new Set(['health', 'version', 'stats', 'support', 'signup', 'account/status', 'account/unlock', 'account/lock', 'account/owner']);
// What the demo profile may never touch: broker logins and trading, and the paid AIs.
const DEMO_BLOCKED = /^(auth|deriv|capital|crypto|ai)\/|^(prefs|proof|ticks)$/;
export async function gate(route, req, res) {
  if (!gateOn() || OPEN_ROUTES.has(route)) return true;
  const remote = String(req.socket?.remoteAddress || '').replace(/^::ffff:/, '');
  if (route === 'deriv/status' && (remote === '127.0.0.1' || remote === '::1')) return true;
  const live = await liveAccount(req);
  if (live?.rec.demo && DEMO_BLOCKED.test(route)) { res.status(403).json({ error: 'This is the Nexus demo — it runs on simulated markets only', code: 'Demo' }); return false; }
  if (live) return true;
  res.status(401).json({ error: 'Nexus is locked — enter your PIN', code: 'NexusLocked' });
  return false;
}
