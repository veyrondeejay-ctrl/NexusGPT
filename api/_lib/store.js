// Small durable key-value store for per-account preferences.
// On Netlify it's Netlify Blobs (free, built in). Anywhere it isn't available (local dev, tests), it falls back to
// memory for the life of the process and reports persistent: false, so callers can say so honestly.
const mem = new Map();
const memoryStore = { persistent: false, async get(k) { return mem.has(k) ? JSON.parse(mem.get(k)) : null; }, async set(k, v) { mem.set(k, JSON.stringify(v)); }, async list(prefix = '') { return [...mem.keys()].filter((k) => k.startsWith(prefix)); } };
let blobs = null; // the @netlify/blobs module (or false when it isn't available)
let postgres = null;

async function postgresStore() {
  if (!postgres) {
    const { neon } = await import('@neondatabase/serverless');
    const sql = neon(process.env.DATABASE_URL);
    postgres = {
      persistent: true,
      async get(key) {
        const rows = await sql`SELECT value FROM nexus_kv WHERE key = ${key}`;
        return rows[0]?.value ?? null;
      },
      async set(key, value) {
        if (value === null) await sql`DELETE FROM nexus_kv WHERE key = ${key}`;
        else await sql`INSERT INTO nexus_kv (key, value) VALUES (${key}, ${JSON.stringify(value)}::jsonb)
          ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`;
      },
      async list(prefix = '') {
        const rows = await sql`SELECT key FROM nexus_kv WHERE left(key, length(${prefix})) = ${prefix} ORDER BY key`;
        return rows.map((row) => row.key);
      },
    };
  }
  return postgres;
}

// A fresh Blobs client on every call: Netlify gives each function invocation its own short-lived access token, so a
// client kept from an earlier invocation fails with "Failed to decode token: Token expired". Creating one is cheap.
export async function prefsStore() {
  if (globalThis.__nexusStore) return globalThis.__nexusStore; // test hook
  if (process.env.DATABASE_URL) return postgresStore();
  if (process.env.VERCEL_ENV) throw Object.assign(new Error('Nexus database is not configured'), { code: 'NoDatabase', status: 503 });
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
