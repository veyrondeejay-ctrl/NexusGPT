// Nexus's cloud memory (saved against your Deriv login on the Nexus server):
//   • the shadow proof book — live results, the replayed history and every strategy's record — backed up every
//     10 minutes and restored on a device that has less, with the replay's timestamp so a fresh device can skip it;
//   • a shared tick archive per market (public market data), so analysis starts from far more history than Deriv
//     hands back at startup, and grows day by day.
import { getProof, saveProof, getTicks, saveTicks } from './auth.js';
import { log } from './log.js';
import { db } from './db.js';

const LIMIT = 2.5 * 1024 * 1024;
export class ProofSync {
  constructor(scanner) { this.scanner = scanner; this.started = false; this.last = ''; this.savedAt = 0; this.error = null; this.timer = null; this.pushed = new Map(); this.archiveOn = true; }
  async start() {
    if (this.started) return; this.started = true;
    const sc = this.scanner;
    try {
      const r = await getProof();
      this.savedAt = r.savedAt || 0;
      const p = r.proof;
      if (p) {
        // while this device is replaying history itself, take only live results (no double-counted history)
        const o = { hist: sc.seed?.state !== 'running' };
        const n = sc.proof.mergeCompact(p.pooled, o) + sc.proofMkt.mergeCompact(p.market, o) + (sc.proofStrat ? sc.proofStrat.mergeCompact(p.strat || [], o) : 0);
        if (o.hist && p.seedMeta?.at && (!sc.seedMeta || sc.seedMeta.at < p.seedMeta.at)) { sc.seedMeta = p.seedMeta; db.set('seedMeta', p.seedMeta); }
        if (n) {
          db.set('proofbook', sc.proof.toJSON()); db.set('proofbookMkt', sc.proofMkt.toJSON()); if (sc.proofStrat) db.set('proofbookStrat', sc.proofStrat.toJSON());
          log.ok('scanner', `Restored ${n} shadow record(s) from your cloud backup (${new Date(r.savedAt).toLocaleString('en-GB', { hour12: false })})`);
        }
      }
    } catch (e) { this.error = e.message; log.debug('scanner', `Cloud backup unavailable: ${e.message}`); }
    // Tick archive (set up by the app from the start): topped up with fresh ticks every 15 minutes.
    this.timer = setInterval(() => this.save(), 10 * 60e3);
    setInterval(() => this.pushLive().catch(() => {}), 15 * 60e3);
    setTimeout(() => this.save(), 90e3);
  }
  snapshot() {
    const sc = this.scanner;
    const proof = { pooled: sc.proof.toCompact(20, true), market: sc.proofMkt.toCompact(30, true).sort((a, b) => (b.w.length + (b.hw?.length || 0)) - (a.w.length + (a.hw?.length || 0))), strat: sc.proofStrat ? sc.proofStrat.toCompact(20, true) : [], seedMeta: sc.seedMeta || null };
    const size = () => JSON.stringify(proof).length;
    while (size() > LIMIT && proof.market.length) proof.market.pop(); // keep the deepest records
    return proof;
  }
  async save() {
    const proof = this.snapshot(), j = JSON.stringify(proof);
    if (j === this.last || (!proof.pooled.length && !proof.market.length && !proof.strat.length)) return;
    try { const r = await saveProof(proof); this.last = j; this.savedAt = r.savedAt || Date.now(); this.error = null; }
    catch (e) { this.error = e.message; log.debug('scanner', `Cloud backup failed: ${e.message}`); }
  }
  // ---- tick archive
  // → { times, quotes } (oldest first) or null
  async get(sym) {
    if (!this.archiveOn) return null;
    try {
      const a = (await getTicks(sym)).archive; if (!a || !a.p?.length) return null;
      const times = [], quotes = [], k = 10 ** a.dec; let t = a.t0;
      for (let i = 0; i < a.p.length; i++) { t += i ? a.dt[i] : 0; times.push(t); quotes.push(a.p[i] / k); }
      this.pushed.set(sym, times[times.length - 1]);
      return { times, quotes, dec: a.dec };
    } catch (e) { log.debug('scanner', `Tick archive for ${sym} unavailable: ${e.message}`); return null; }
  }
  // Upload ticks newer than what the archive has (from a replay's series or the live buffer).
  async push(sym, times, quotes, dec) {
    if (!this.archiveOn || !times?.length) return;
    const from = this.pushed.get(sym) || 0, k = 10 ** dec;
    let i = times.findIndex((t) => t > from); if (i < 0) return;
    const T = times.slice(i).slice(-20000), Q = quotes.slice(i).slice(-20000);
    try {
      const r = await saveTicks({ sym, dec, t0: T[0], dt: T.map((t, j) => (j ? t - T[j - 1] : 0)), p: Q.map((q) => Math.round(q * k)) });
      this.pushed.set(sym, r.last || T[T.length - 1]);
    } catch (e) { log.debug('scanner', `Tick archive upload for ${sym} failed: ${e.message}`); }
  }
  async pushLive() {
    for (const [sym, buf] of this.scanner.market.buffers) { await this.push(sym, buf.epochs, buf.quotes, buf.decimals); await new Promise((r) => setTimeout(r, 300)); }
  }
}
