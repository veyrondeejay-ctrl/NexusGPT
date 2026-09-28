// IndexedDB storage for trades and small key-value data, with a localStorage fallback.
const DB_NAME = location.pathname.startsWith('/capital') ? 'nexus-capital' : location.pathname.startsWith('/crypto') ? 'nexus-crypto' : 'nexus';
const DB_VER = 1;
import { shared } from './shared.js';
let dbp = null;

function open() {
  if (dbp) return dbp;
  dbp = new Promise((resolve) => {
    if (!('indexedDB' in window)) return resolve(null);
    const r = indexedDB.open(DB_NAME, DB_VER);
    r.onupgradeneeded = () => {
      const db = r.result;
      if (!db.objectStoreNames.contains('trades')) db.createObjectStore('trades', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => resolve(null);
  });
  return dbp;
}

function tx(store, mode, fn) {
  return open().then((db) => new Promise((resolve, reject) => {
    if (!db) return resolve(fn(null));
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    let result;
    Promise.resolve(fn(s)).then((r) => { result = r; });
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
  }));
}

const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

export const db = {
  async putTrade(trade) {
    const result = await tx('trades', 'readwrite', (s) => {
      if (!s) { const all = lsGet('nexus.trades', {}); all[trade.id] = trade; lsSet('nexus.trades', all); return; }
      s.put(trade);
    });
    // A broker fill must never wait on the shared ledger; failures are retried by the next sync.
    shared.publish(trade).catch(() => {});
    return result;
  },
  async allTrades() {
    const local = await tx('trades', 'readonly', (s) => (s ? req(s.getAll()) : Object.values(lsGet('nexus.trades', {}))));
    if (!shared.scope) return local;
    try {
      const remote = await shared.trades();
      const own = local.filter(t => shared.scope.platform === 'binary' ? String(t.account_id) === shared.scope.account && t.account_type === shared.scope.environment : shared.scope.platform === 'capital' ? String(t.accountId) === shared.scope.account && t.env === shared.scope.environment : String(t.accountId) === shared.scope.account && t.env === shared.scope.environment);
      for (const t of own) if (!remote.some(r => r.id === t.id)) shared.publish(t).catch(() => {});
      const all = new Map(own.map(t => [t.id, t]));
      for (const t of remote) {
        const saved = all.get(t.id);
        // A lagging cloud copy of an open trade must not roll back a local settlement.
        if (saved?.status && saved.status !== 'open' && t.status === 'open') {
          shared.publish(saved).catch(() => {});
          continue;
        }
        all.set(t.id, t);
        await tx('trades', 'readwrite', s => s ? s.put(t) : lsSet('nexus.trades', { ...lsGet('nexus.trades', {}), [t.id]: t }));
      }
      return [...all.values()];
    } catch { return local; }
  },
  async deleteTrades(ids) {
    return tx('trades', 'readwrite', (s) => {
      if (!s) { const all = lsGet('nexus.trades', {}); ids.forEach((id) => delete all[id]); lsSet('nexus.trades', all); return; }
      ids.forEach((id) => s.delete(id));
    });
  },
  async get(key, fallback = null) {
    const v = await tx('kv', 'readonly', (s) => (s ? req(s.get(key)) : lsGet(`nexus.kv.${key}`, undefined)));
    return v === undefined ? fallback : v;
  },
  async set(key, value) {
    return tx('kv', 'readwrite', (s) => { if (!s) return lsSet(`nexus.kv.${key}`, value); s.put(value, key); });
  },
};

function lsGet(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } }
function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* quota */ } }
