// Trade ledger: every contract Nexus places, persisted on this device, exportable as CSV.
import { db } from './db.js';
import { Emitter, stamp, download } from './util.js';
import { toCSV, USER_COLUMNS, forUser } from './csv.js';
import { log } from './log.js';

export class Ledger extends Emitter {
  constructor() {
    super();
    this.trades = [];
    this.byId = new Map();
  }

  async load(strict=false) {
    const all = (await db.allTrades(strict)) || [];
    // Keep a result already received from the broker while a background sync is in flight.
    const current = this.byId;
    for (let i = 0; i < all.length; i++) {
      const live = current.get(all[i].id);
      if (live && live.status !== 'open' && all[i].status === 'open') all[i] = live;
    }
    const loaded = new Set(all.map(t => t.id));
    for (const t of current.values()) if (!loaded.has(t.id)) all.push(t);
    all.sort((a, b) => String(a.placed_at).localeCompare(String(b.placed_at)));
    const countChanged = this.trades.length !== all.length;
    this.trades = all;
    this.byId = new Map(all.map((t) => [t.id, t]));
    if (countChanged) log.info('ledger', `Loaded ${all.length} saved trades`);
    this.emit('change');
  }

  add(t) {
    this.trades.push(t);
    this.byId.set(t.id, t);
    db.putTrade(t).catch((e) => log.error('ledger', `Save failed: ${e.message}`));
    this.emit('change', t);
  }

  update(t) {
    // A background refresh replaces the array's objects every 12 seconds. Contract
    // stream handlers can still hold the earlier object, so replace the visible row
    // by ID as well as writing IndexedDB.
    const i = this.trades.findIndex((x) => x.id === t.id);
    if (i >= 0) this.trades[i] = t;
    this.byId.set(t.id, t);
    db.putTrade(t).catch((e) => log.error('ledger', `Save failed: ${e.message}`));
    this.emit('change', t);
  }

  open() { return this.trades.filter((t) => t.status === 'open'); }
  forAccount(type) { return this.trades.filter((t) => !type || t.account_type === type); }
  forSession(id) { return this.trades.filter((t) => t.session_id === id); }

  exportCSV(filter = {}) {
    let rows = filter.rows || this.trades;
    if (filter.accountType) rows = rows.filter((t) => t.account_type === filter.accountType);
    if (filter.sessionId) rows = rows.filter((t) => t.session_id === filter.sessionId);
    const name = `nexus-trades_${filter.date || filter.accountType || 'all'}_${stamp()}${filter.cached ? '-cached' : ''}.csv`;
    const admin = window.nexusAccount ? !!window.nexusAccount.admin : true;
    download(name, admin ? toCSV(rows) : toCSV(rows.map(forUser), USER_COLUMNS));
    log.info('ledger', `Exported ${rows.length} trades to ${name}`);
    return rows.length;
  }

  async clear(accountType) {
    const gone = this.trades.filter((t) => t.status !== 'open' && (!accountType || t.account_type === accountType));
    await db.deleteTrades(gone.map((t) => t.id));
    const ids = new Set(gone.map((t) => t.id));
    this.trades = this.trades.filter((t) => !ids.has(t.id));
    this.byId = new Map(this.trades.map((t) => [t.id, t]));
    log.warn('ledger', `Cleared ${gone.length} ${accountType || ''} trades from this device`);
    this.emit('change');
  }
}
