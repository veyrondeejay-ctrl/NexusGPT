// Shadow proof book: every signalled setup trades virtually at Deriv's real payout.
// A setup (contract type + barrier + duration, pooled across markets) earns real money
// only when its recent shadow record beats break-even with statistical confidence.
import { wilson, shrink, normInv } from './stats.js';

export const Z_FOR = { 80: 0.8416, 85: 1.0364, 90: 1.2816, 95: 1.6449, 97.5: 1.96, 99: 2.3263 };
export const zFor = (conf) => Z_FOR[conf] ?? 1.2816;
// z for a one-sided test at `conf`% corrected for testing `tests` setups at once (Bonferroni).
export const zCorrected = (conf, tests = 1) => normInv(1 - (1 - conf / 100) / Math.max(1, tests));

export class ProofBook {
  constructor({ window = 200 } = {}) {
    this.window = window;
    this.book = new Map(); // specKey -> { label, family, p0, outcomes: [{w, r, t}] }
  }

  setWindow(w) { this.window = w; for (const b of this.book.values()) if (b.outcomes.length > w) b.outcomes.splice(0, b.outcomes.length - w); }
  clearHist() { for (const b of this.book.values()) b.hist = []; }

  // src: 'live' (shadow trades as they happen) or 'hist' (replayed from Deriv tick history at startup).
  record(spec, won, ratio, t = Date.now(), key = spec.key, src = 'live') {
    let b = this.book.get(key);
    if (!b) { b = { key, label: spec.label, family: spec.family, p0: spec.p0, outcomes: [], hist: [] }; this.book.set(key, b); }
    if (!b.hist) b.hist = [];
    const arr = src === 'hist' ? b.hist : b.outcomes;
    arr.push({ w: won ? 1 : 0, r: ratio, t });
    const cap = src === 'hist' ? this.window * 6 : this.window;
    if (arr.length > cap) arr.splice(0, arr.length - cap);
  }

  // Aggregate a list of outcomes, re-priced at `ratio` when the true current price is known.
  static agg(arr, ratio, z) {
    const n = arr.length;
    if (!n) return { n: 0, wins: 0, winRate: NaN, lb: 0, hi: 1, net: 0 };
    let wins = 0, net = 0;
    for (const o of arr) { const r = ratio ?? o.r; wins += o.w; net += o.w ? r - 1 : -1; }
    const ci = wilson(wins, n, z);
    return { n, wins, winRate: wins / n, lb: ci.lo, hi: ci.hi, net: net / n };
  }

  // Two-stage test when history exists: DISCOVER on history (strict, corrected for many setups),
  // then CONFIRM on fresh live shadow trades the history never saw. Without history: live only,
  // with the most recent half required to hold up on its own.
  stats(specKey, { conf = 90, minN = 50, liveRatio = null, z = null, confirmN = 30, zConfirm = 0.8416 } = {}) {
    const zz = z ?? zFor(conf);
    const b = this.book.get(specKey);
    const live = b?.outcomes || [], hist = b?.hist || [];
    const beOf = (arr) => (liveRatio ? 1 / liveRatio : arr.length ? arr.reduce((a, o) => a + 1 / o.r, 0) / arr.length : NaN);
    if (!live.length && !hist.length) return { n: 0, wins: 0, winRate: NaN, lb: 0, breakeven: beOf([]), netPerStake: 0, proven: false, status: 'NO_DATA', histN: 0, liveN: 0 };
    if (hist.length >= minN) {
      const be = beOf(hist.length ? hist : live);
      const d = ProofBook.agg(hist, liveRatio, zz);
      const c = ProofBook.agg(live, liveRatio, zConfirm);
      const discovered = d.lb > be && d.net > 0;
      const confirmed = c.n >= confirmN && c.lb > be && c.net > 0;
      // Fresh live evidence can also prove a setup on its own, at the full strict test (same z, same minimum, recent
      // half must hold up) — so history that didn't find it can't veto it forever.
      const la = ProofBook.agg(live, liveRatio, zz), lh = ProofBook.agg(live.slice(Math.floor(live.length / 2)), liveRatio, zz);
      const liveProven = live.length >= minN && la.lb > be && la.net > 0 && lh.n > 0 && lh.winRate > be && lh.net > 0;
      let status = 'PROVING';
      if ((discovered && confirmed) || liveProven) status = 'PROVEN';
      else if (d.hi < be || (c.n >= confirmN * 2 && c.hi < be)) status = 'REJECTED';
      const all = ProofBook.agg([...hist, ...live], liveRatio, zz);
      return {
        n: all.n, wins: all.wins, winRate: all.winRate, lb: liveProven && !(discovered && confirmed) ? la.lb : discovered && c.n ? Math.min(d.lb, c.lb) : d.lb, breakeven: be, netPerStake: all.net,
        recentWinRate: c.n ? c.winRate : NaN, proven: status === 'PROVEN', status, stage: liveProven && !(discovered && confirmed) ? 'live-proven' : discovered ? 'confirming' : 'discovering', liveProven,
        histN: d.n, histWin: d.winRate, histLb: d.lb, histNet: d.net, discovered,
        liveN: c.n, liveWin: c.winRate, liveLb: c.lb, liveNet: c.net, confirmed,
      };
    }
    const n = live.length;
    const be = beOf(live);
    const a = ProofBook.agg(live, liveRatio, zz);
    const half = live.slice(Math.floor(n / 2));
    const h = ProofBook.agg(half, liveRatio, zz);
    const recentOk = h.n > 0 && h.winRate > be && h.net > 0;
    let status = 'PROVING';
    if (n >= minN && a.lb > be && a.net > 0 && recentOk) status = 'PROVEN';
    else if (n >= minN && a.hi < be) status = 'REJECTED';
    return { n, wins: a.wins, winRate: a.winRate, lb: a.lb, breakeven: be, netPerStake: a.net, recentWinRate: h.n ? h.winRate : NaN, proven: status === 'PROVEN', status, stage: 'live-only', histN: hist.length, liveN: n };
  }

  // Posterior win probability of a signal from this setup, shrunk toward the fair odds.
  pSignal(spec, k = 50, key = spec.key) {
    const b = this.book.get(key);
    const all = b ? [...(b.hist || []), ...b.outcomes] : [];
    const n = all.length;
    const wins = all.reduce((a, o) => a + o.w, 0);
    return shrink(wins, n, spec.p0, k);
  }

  // Compact backup of LIVE shadow records (history is re-replayed anyway): one character per result.
  // withHist: also the replayed history (so another device can skip the replay).
  toCompact(minN = 20, withHist = false) {
    const out = [], bits = (a) => a.map((x) => (x.w ? '1' : '0')).join(''), avg = (a) => (a.length ? +(a.reduce((s, x) => s + x.r, 0) / a.length).toFixed(4) : 1);
    for (const b of this.book.values()) {
      const o = b.outcomes || [], h = withHist ? b.hist || [] : [];
      if (o.length < minN && h.length < minN) continue;
      out.push({ k: b.key, l: b.label, f: b.family, p0: b.p0, w: bits(o), r: avg(o), t: o[o.length - 1]?.t || 0, ...(h.length ? { hw: bits(h), hr: avg(h) } : {}) });
    }
    return out;
  }
  // Restore from a backup, only where the backup knows more than this device.
  mergeCompact(arr, { hist: useHist = true } = {}) {
    let n = 0;
    for (const c of Array.isArray(arr) ? arr : []) {
      if (!c?.k || typeof c.w !== 'string' || !/^[01]*$/.test(c.w)) continue;
      const b = this.book.get(c.k);
      const moreLive = c.w.length > (b?.outcomes?.length || 0);
      const moreHist = useHist && typeof c.hw === 'string' && /^[01]+$/.test(c.hw) && c.hw.length > (b?.hist?.length || 0);
      if (!moreLive && !moreHist) continue;
      const outcomes = moreLive ? [...c.w].slice(-this.window).map((ch) => ({ w: ch === '1' ? 1 : 0, r: Number(c.r) || 1, t: c.t || 0 })) : (b?.outcomes || []);
      const hist = moreHist ? [...c.hw].slice(-this.window * 6).map((ch) => ({ w: ch === '1' ? 1 : 0, r: Number(c.hr) || 1, t: 0 })) : b?.hist || [];
      this.book.set(c.k, { key: c.k, label: c.l || b?.label || c.k, family: c.f || b?.family, p0: c.p0 ?? b?.p0, outcomes, hist });
      n++;
    }
    return n;
  }

  toJSON() { return [...this.book.values()].map((b) => ({ ...b, outcomes: b.outcomes.slice(-this.window), hist: (b.hist || []).slice(-this.window * 6) })); }
  load(arr) { if (!Array.isArray(arr)) return; for (const b of arr) if (b?.key && Array.isArray(b.outcomes)) this.book.set(b.key, b); }
  clear() { this.book.clear(); }
}
