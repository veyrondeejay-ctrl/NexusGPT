// Small durable key-value store for per-account preferences.
// 1) Upstash Redis over REST (Vercel: add the Upstash Redis integration from the Marketplace; it sets
//    KV_REST_API_URL + KV_REST_API_TOKEN, or UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN). No SDK needed.
// 2) Netlify Blobs (free, built in on Netlify).
// 3) Anywhere neither is available (local dev, tests), memory for the life of the process, persistent: false,
//    so callers can say so honestly.
const mem = new Map();
const memoryStore = { persistent: false, async get(k) { return mem.has(k) ? JSON.parse(mem.get(k)) : null; }, async set(k, v) { mem.set(k, JSON.stringify(v)); }, async list(prefix = '') { return [...mem.keys()].filter((k) => k.startsWith(prefix)); } };
let blobs = null; // the @netlify/blobs module (or false when it isn't available)

// ---- Upstash Redis (REST). One command per request: POST the command as a JSON array, read { result }.
const env = (k) => String(globalThis.process?.env?.[k] || '').trim();
export const redisConfig = () => {
  const url = (env('UPSTASH_REDIS_REST_URL') || env('KV_REST_API_URL')).replace(/\/+$/, '');
  const token = env('UPSTASH_REDIS_REST_TOKEN') || env('KV_REST_API_TOKEN');
  return url && token ? { url, token } : null;
};
const KEY_PREFIX = 'nexus:';
const globEscape = (s) => s.replace(/[\\*?[\]]/g, '\\$&');
export function redisStore({ url, token }) {
  const cmd = async (...args) => {
    const r = await fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(args), signal: AbortSignal.timeout(15000) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.error) throw new Error(`Redis: ${j.error || r.status}`);
    return j.result;
  };
  return {
    persistent: true,
    async get(k) { const v = await cmd('GET', KEY_PREFIX + k); if (v == null) return null; try { return JSON.parse(v); } catch { return null; } },
    async set(k, v) { if (v === null) await cmd('DEL', KEY_PREFIX + k); else await cmd('SET', KEY_PREFIX + k, JSON.stringify(v)); },
    async list(prefix = '') {
      const out = []; let cursor = '0';
      do {
        const [next, keys] = await cmd('SCAN', cursor, 'MATCH', KEY_PREFIX + globEscape(prefix) + '*', 'COUNT', 500);
        for (const k of keys) out.push(k.slice(KEY_PREFIX.length));
        cursor = String(next);
      } while (cursor !== '0');
      return [...new Set(out)];
    },
  };
}

// A fresh Blobs client on every call: Netlify gives each function invocation its own short-lived access token, so a
// client kept from an earlier invocation fails with "Failed to decode token: Token expired". Creating one is cheap.
export async function prefsStore() {
  if (globalThis.__nexusStore) return globalThis.__nexusStore; // test hook
  const rc = redisConfig(); if (rc) return redisStore(rc);
  if (blobs === null) {
    try { blobs = await import('@netlify/blobs'); }
    catch (e) { if (!/Cannot find (package|module)|ERR_MODULE_NOT_FOUND/.test(String(e?.message || e))) console.warn(`[nexus] Netlify Blobs unavailable: ${e?.message || e}`); blobs = false; }
  }
  if (!blobs) return memoryStore;
  let s;
  try { s = blobs.getStore({ name: 'nexus-prefs', consistency: 'strong' }); }
  catch (e) { console.warn(`[nexus] Netlify Blobs unavailable: ${e?.message || e}`); return memoryStore; }
  const retry = async (fn) => { try { return await fn(s); } catch (e) { if (!/token|expired|401|403/i.test(String(e?.message))) throw e; s = blobs.getStore({ name: 'nexus-prefs', consistency: 'strong' }); return fn(s); } };
  return { persistent: true, get: (k) => retry(async (x) => (await x.get(k, { type: 'json' })) ?? null), set: (k, v) => retry((x) => (v === null ? x.delete(k) : x.setJSON(k, v))),
    list: (prefix = '') => retry(async (x) => ((await x.list({ prefix })).blobs || []).map((b) => b.key)) }; // key names only
}
export const _resetStore = () => { mem.clear(); };
