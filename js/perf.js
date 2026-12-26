import {validSettlement} from './settlement-time.js';
// Performance summaries — pure.
import { wilson, maxDrawdown, round2 } from './stats.js';

export function summarize(trades) {
  const settled = trades.filter((t) => t.status === 'won' || t.status === 'lost' || t.status === 'sold');
  const wins = settled.filter((t) => t.profit > 0);
  const losses = settled.filter((t) => t.profit <= 0);
  const gross = wins.reduce((a, t) => a + t.profit, 0);
  const grossLoss = -losses.reduce((a, t) => a + t.profit, 0);
  const net = round2(settled.reduce((a, t) => a + t.profit, 0));
  const ordered = settled.filter(t=>validSettlement(t.settled_at,t.placed_at)).sort((a, b) => String(a.settled_at).localeCompare(String(b.settled_at)));
  const ci = wilson(wins.length, settled.length);
  const staked = settled.reduce((a, t) => a + (t.stake || 0), 0);
  return {
    count: settled.length,
    open: trades.filter((t) => t.status === 'open').length,
    wins: wins.length,
    losses: losses.length,
    winRate: settled.length ? wins.length / settled.length : NaN,
    ciLo: ci.lo, ciHi: ci.hi,
    net,
    profitFactor: grossLoss > 0 ? gross / grossLoss : (gross > 0 ? Infinity : NaN),
    maxDrawdown: round2(maxDrawdown(ordered.map((t) => t.profit))),
    avgReturn: staked ? net / staked : NaN,
    staked: round2(staked),
    predicted: settled.length ? settled.reduce((a, t) => a + (Number(t.est_win_pct) || 0), 0) / settled.length / 100 : NaN,
    breakeven: settled.length ? settled.reduce((a, t) => a + (Number(t.breakeven_pct) || 0), 0) / settled.length / 100 : NaN,
  };
}

export function groupBy(trades, keyFn) {
  const m = new Map();
  for (const t of trades) {
    const k = keyFn(t);
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(t);
  }
  return [...m.entries()].map(([k, list]) => ({ key: k, ...summarize(list) })).sort((a, b) => b.count - a.count);
}

export const QUALITY_BUCKETS = [[0, 40], [40, 55], [55, 70], [70, 85], [85, 101]];
export function bucketOf(q) {
  const b = QUALITY_BUCKETS.find(([lo, hi]) => q >= lo && q < hi) || QUALITY_BUCKETS[0];
  return `${b[0]}–${Math.min(b[1], 100)}`;
}

// Shadow calibration: signals = [{quality, pHat, breakeven, won}]
export function calibration(signals) {
  const m = new Map();
  for (const s of signals) {
    const k = bucketOf(s.quality);
    if (!m.has(k)) m.set(k, { key: k, n: 0, wins: 0, pred: 0, be: 0 });
    const r = m.get(k);
    r.n++; r.wins += s.won ? 1 : 0; r.pred += s.pHat; r.be += s.breakeven;
  }
  return QUALITY_BUCKETS.map(([lo, hi]) => `${lo}–${Math.min(hi, 100)}`).map((k) => {
    const r = m.get(k) || { key: k, n: 0, wins: 0, pred: 0, be: 0 };
    const ci = wilson(r.wins, r.n);
    return { key: k, n: r.n, observed: r.n ? r.wins / r.n : NaN, ciLo: ci.lo, ciHi: ci.hi, predicted: r.n ? r.pred / r.n : NaN, breakeven: r.n ? r.be / r.n : NaN };
  });
}

// Daily P/L by local date and account type.
export function dailyPL(trades) {
  const m = new Map();
  for (const t of trades) {
    if (t.status === 'open' || !validSettlement(t.settled_at,t.placed_at) || !['demo','real'].includes(t.account_type)) continue;
    const d = new Date(t.settled_at);
    const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    if (!m.has(k)) m.set(k, { demo: 0, real: 0, demoN: 0, realN: 0 });
    const r = m.get(k);
    r[t.account_type] = round2(r[t.account_type] + t.profit);
    r[t.account_type + 'N'] += 1;
  }
  return m;
}
