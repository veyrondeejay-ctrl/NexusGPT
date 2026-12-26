// IndexedDB storage for trades and small key-value data, with a localStorage fallback.
const DB_NAME = location.pathname.startsWith('/capital') ? 'nexus-capital' : location.pathname.startsWith('/crypto') ? 'nexus-crypto' : 'nexus';
const DB_VER = 1;
import { shared } from './shared.js';
import { missingTradeBatch } from './trade-backfill.js';

let dbp = null;
let activeDb = null;
// Historical reconciliation is lower priority than the controller heartbeat.
// Never fan out hundreds of writes (each server write can rewrite the ledger).
let backfillFlight = null;
let nextBackfillAt = 0;
function backfill(own, remote, scope, corrections=[]) {
  if (!shared.scope || shared.scope !== scope || backfillFlight || Date.now() < nextBackfillAt) return;
  const rows = [...corrections.slice(0,5), ...missingTradeBatch(own,remote,Math.max(0,5-corrections.length))];
  if (!rows.length) return;
  nextBackfillAt = Date.now()+12000;
  backfillFlight = (async () => {
    for (const row of rows) {
      if (shared.scope !== scope) break;
      await shared.publish(row);
      await new Promise(r=>setTimeout(r,200));
    }
  })().catch(()=>{}).finally(()=>{backfillFlight=null;});
}


function clearCachedDb(db = null) {
  if (db && activeDb && db !== activeDb) return;
  const current = activeDb;
  activeDb = null;
  dbp = null;
  if (current) {
    try { current.close(); } catch { /* already closed */ }
  }
}

function attachLifecycleHandlers(db) {
  db.onversionchange = () => clearCachedDb(db);
  // Some browsers fire "close" when the connection is closed unexpectedly.
  db.onclose = () => {
    if (activeDb === db) {
      activeDb = null;
      dbp = null;
    }
  };
}

function open() {
  if (activeDb) return Promise.resolve(activeDb);
  if (dbp) return dbp;
  if (!('indexedDB' in window)) return Promise.resolve(null);

  dbp = new Promise((resolve) => {
    let request;
    try {
      request = indexedDB.open(DB_NAME, DB_VER);
    } catch {
      dbp = null;
      resolve(null);
      return;
    }

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('trades')) db.createObjectStore('trades', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
    };

    request.onsuccess = () => {
      const db = request.result;
      activeDb = db;
      attachLifecycleHandlers(db);
      resolve(db);
    };

    request.onerror = () => {
      activeDb = null;
      dbp = null;
      resolve(null);
    };
  });

  return dbp;
}

function runTransaction(db, store, mode, fn) {
  return new Promise((resolve, reject) => {
    let t;
    let s;
    let result;
    let fnSettled = false;
    let settled = false;

    const rejectOnce = (err) => {
      if (settled) return;
      settled = true;
      reject(err || new Error('IndexedDB transaction failed'));
    };

    try {
      t = db.transaction(store, mode);
      s = t.objectStore(store);
    } catch (err) {
      rejectOnce(err);
      return;
    }

    Promise.resolve()
      .then(() => fn(s))
      .then((value) => {
        result = value;
        fnSettled = true;
      })
      .catch((err) => {
        try { t.abort(); } catch { /* transaction may already be inactive */ }
        rejectOnce(err);
      });

    t.oncomplete = () => {
      if (settled) return;
      settled = true;
      // Request success callbacks run before transaction completion, so result is normally ready here.
      resolve(fnSettled ? result : undefined);
    };
    t.onerror = () => rejectOnce(t.error);
    t.onabort = () => rejectOnce(t.error || new DOMException('IndexedDB transaction aborted', 'AbortError'));
  });
}

function isConnectionError(err) {
  const name = String(err?.name || '');
  const message = String(err?.message || '').toLowerCase();
  return name === 'InvalidStateError'
    || name === 'AbortError'
    || message.includes('database connection is closing')
    || message.includes('database connection is closed')
    || message.includes('connection is closing')
    || message.includes('connection is closed');
}

async function tx(store, mode, fn, attempt = 0) {
  const db = await open();
  if (!db) return fn(null);

  try {
    return await runTransaction(db, store, mode, fn);
  } catch (err) {
    if (!isConnectionError(err)) throw err;

    clearCachedDb(db);

    if (attempt < 1) {
      return tx(store, mode, fn, attempt + 1);
    }

    // Storage problems must never stop the trading loop. Use the existing localStorage path
    // after a failed reconnect so reads/writes can continue until IndexedDB becomes available again.
    return fn(null);
  }
}

const req = (r) => new Promise((res, rej) => {
  r.onsuccess = () => res(r.result);
  r.onerror = () => rej(r.error);
});

export const db = {
  async putTrade(trade) {
    const result = await tx('trades', 'readwrite', (s) => {
      if (!s) {
        const all = lsGet('nexus.trades', {});
        all[trade.id] = trade;
        lsSet('nexus.trades', all);
        return;
      }
      s.put(trade);
    });
    // A broker fill must never wait on the shared ledger; failures are retried by the next sync.
    shared.publish(trade).catch(() => {});
    return result;
  },

  async allTrades(strict=false) {
    const local = await tx('trades', 'readonly', (s) => (s ? req(s.getAll()) : Object.values(lsGet('nexus.trades', {}))));
    if (!shared.scope && !shared.viewScope) return local;
    try {
      const scope = shared.scope||shared.viewScope;
      const remote = await shared.trades();
      if (scope !== (shared.scope||shared.viewScope) || !Array.isArray(remote)){if(strict)throw Error('Account changed');return local;}
      const changes = [];
      const own = local.filter(t => scope.platform === 'binary'
        ? String(t.account_id) === scope.account && t.account_type === scope.environment
        : String(t.accountId) === scope.account && t.env === scope.environment);
      const corrections = [];
      const all = new Map(own.map(t => [t.id, t]));
      for (const t of remote) {
        const saved = all.get(t.id);
        // A lagging cloud copy of an open trade must not roll back a local settlement.
        if (saved?.status && saved.status !== 'open' && t.status === 'open') {
          corrections.push(saved);
          continue;
        }
        all.set(t.id, t);
        if (!saved || JSON.stringify(saved) !== JSON.stringify(t)) changes.push(t);
      }
      backfill(own, remote, scope, corrections);
      // The worker's fallback is a synchronous SQLite JSON blob. Write it once per sync.
      if (changes.length) await tx('trades', 'readwrite', (s) => {
        if (s) { for (const t of changes) s.put(t); return; }
        const records = Object.assign(Object.create(null), lsGet('nexus.trades', {}));
        for (const t of changes) {
          const latest = records[t.id];
          if (latest?.status && latest.status !== 'open' && t.status === 'open') {
            all.set(t.id, latest);
            continue;
          }
          records[t.id] = t;
        }
        lsSet('nexus.trades', records);
      });
      return [...all.values()];
    } catch (error) {
      if(strict)throw error;
      return local;
    }
  },

  async deleteTrades(ids) {
    return tx('trades', 'readwrite', (s) => {
      if (!s) {
        const all = lsGet('nexus.trades', {});
        ids.forEach((id) => delete all[id]);
        lsSet('nexus.trades', all);
        return;
      }
      ids.forEach((id) => s.delete(id));
    });
  },

  async get(key, fallback = null) {
    const v = await tx('kv', 'readonly', (s) => (s ? req(s.get(key)) : lsGet(`nexus.kv.${key}`, undefined)));
    return v === undefined ? fallback : v;
  },

  async set(key, value) {
    return tx('kv', 'readwrite', (s) => {
      if (!s) return lsSet(`nexus.kv.${key}`, value);
      s.put(value, key);
    });
  },
};

function lsGet(k, d) {
  try {
    const v = localStorage.getItem(k);
    return v == null ? d : JSON.parse(v);
  } catch {
    return d;
  }
}

function lsSet(k, v) {
  try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* quota */ }
}

