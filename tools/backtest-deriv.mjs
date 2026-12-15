// Nexus Binary — headless strategy backtest on fair random ticks (Deriv says its volatility indices come from a
// cryptographically secure RNG, so this is the feed the strategies really face).
// Compares the OLD strategy gate (trade unless benched) with the NEW proof gate (shadow-only until proven).
//   node tools/backtest-deriv.mjs [ticksPerMarket=20000] [markets=4] [seed=1]
import { evaluateStrategies } from '../js/strategies.js';
import { ProofBook, zCorrected } from '../js/proof.js';
import { strategyGate } from '../js/strategy-gate.js';

const TICKS = +(process.argv[2] || 20000), MARKETS = +(process.argv[3] || 4);
let seed = +(process.argv[4] || 1);
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());

// Payout ratio (payout / stake) from the house cut per contract, measured on Deriv demo (Dec 2026 replay study).
const CUT = { risefall: 0.054, evenodd: 0.04, overunder: 0.027, DIGITMATCH: 0.167, DIGITDIFF: 0.02 };
const ratioOf = (sp) => (1 - (CUT[sp.type] ?? CUT[sp.family] ?? 0.04)) / sp.p0;

function winOf(sp, P, D, i) { // signal at i, entry i+1, exit i+1+h
  const h = sp.duration, e = i + 1, x = i + 1 + h, d = D[x], b = +sp.barrier;
  switch (sp.type) {
    case 'CALL': return P[x] > P[e]; case 'PUT': return P[x] < P[e];
    case 'DIGITEVEN': return d % 2 === 0; case 'DIGITODD': return d % 2 === 1;
    case 'DIGITOVER': return d > b; case 'DIGITUNDER': return d < b;
    case 'DIGITMATCH': return d === b; default: return d !== b;
  }
}

const res = { old: { n: 0, pl: 0, staked: 0 }, neu: { n: 0, pl: 0, staked: 0 }, signals: 0 };
const bookOld = new ProofBook({ window: 300 }), bookNew = new ProofBook({ window: 300 });
const t0 = Date.now();
for (let m = 0; m < MARKETS; m++) {
  const P = [1000], D = [0];
  for (let i = 1; i < TICKS; i++) { P.push(+(P[i - 1] * (1 + 0.0005 * gauss())).toFixed(2)); D.push(Math.round(P[i] * 100) % 10); }
  const pending = [];
  for (let i = 1000; i < TICKS - 12; i += 3) {
    for (let k = pending.length - 1; k >= 0; k--) { // settle shadows whose exit tick has arrived
      const p = pending[k]; if (p.i + 1 + p.sp.duration > i) continue;
      const won = winOf(p.sp, P, D, p.i);
      bookOld.record(p.sp, won, p.r, 0, p.sk); bookNew.record(p.sp, won, p.r, 0, p.sk); pending.splice(k, 1);
    }
    const sigs = evaluateStrategies({ quotes: P.slice(i - 999, i + 1), digits: D.slice(i - 999, i + 1) });
    for (const g of sigs) {
      if (!g.agree) continue;
      res.signals++;
      const sp = g.spec, r = ratioOf(sp), sk = `S:${g.strat}|${sp.key}`;
      if (r - 1 < 0.05) continue;
      const evCons = g.pCons * r - 1;
      // OLD gate: trade unless this setup's shadow record is already losing.
      const ro = bookOld.stats(sk, { minN: 30, liveRatio: r, z: 1.2816 });
      const benched = ro.n >= 30 && ro.netPerStake < 0 && ro.winRate < 1 / r;
      const won = winOf(sp, P, D, i);
      if (!benched && evCons * 100 >= 0.5) { res.old.n++; res.old.staked++; res.old.pl += won ? r - 1 : -1; }
      // NEW gate: only when the setup's own shadow record is proven (corrected for every strategy setup tested).
      const z = zCorrected(95, Math.max(1, bookNew.book.size));
      const gate = strategyGate({ rec: bookNew.stats(sk, { minN: 60, liveRatio: r, z, confirmN: 30 }), evCons, edgePct: 0.5 });
      if (gate.trade) { res.neu.n++; res.neu.staked++; res.neu.pl += won ? r - 1 : -1; }
      pending.push({ sp, r, sk, i });
    }
  }
}
const pct = (o) => (o.staked ? ((o.pl / o.staked) * 100).toFixed(2) + '%' : 'n/a');
console.log(JSON.stringify({ ticksPerMarket: TICKS, markets: MARKETS, signals: res.signals, seconds: (Date.now() - t0) / 1000,
  oldGate: { trades: res.old.n, netPerDollar: pct(res.old), netAt035: +(res.old.pl * 0.35).toFixed(2) },
  newGate: { trades: res.neu.n, netPerDollar: pct(res.neu), netAt035: +(res.neu.pl * 0.35).toFixed(2) } }, null, 1));
