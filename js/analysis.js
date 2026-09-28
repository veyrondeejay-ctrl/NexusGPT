// Nexus analysis layer — pure functions, unit tested.
//
// The model is deliberately conservative. Deriv synthetic indices are produced by an
// audited random number generator, so every estimate is shrunk toward the fair
// probability (p0) and only moves when the recent data disagrees strongly and
// consistently. Quality is the estimated edge measured in standard errors, not a
// win probability.

import { WINDOWS, PRIOR_WEIGHT } from './config.js';
import { shrink, wilson, zScore, clamp } from './stats.js';

export function specKey(spec) {
  if (spec.type === 'ACCU') return `ACCU|g${Math.round(spec.growth * 100)}|tp${spec.tpPct}`;
  return `${spec.type}|${spec.barrier ?? '-'}|${spec.duration}`;
}

export function buildSpecs(settings) {
  const specs = [];
  const f = settings.families || {};
  const dds = Array.isArray(settings.digitDurations) && settings.digitDurations.length ? settings.digitDurations : [settings.digitDuration || 1];
  const add = (s) => specs.push({ ...s, key: specKey(s) });
  if (f.risefall) {
    for (const d of settings.riseFallDurations || [1, 3, 5]) {
      add({ family: 'risefall', type: 'CALL', barrier: null, duration: d, p0: 0.5, label: `Rise ${d}t` });
      add({ family: 'risefall', type: 'PUT', barrier: null, duration: d, p0: 0.5, label: `Fall ${d}t` });
    }
  }
  // Digit contracts at each chosen length; 1-tick keeps the plain name ("Even"), longer ones say so ("Even 3t").
  for (const dd of dds) {
    const t = dd === 1 ? '' : ` ${dd}t`;
    if (f.evenodd) {
      add({ family: 'evenodd', type: 'DIGITEVEN', barrier: null, duration: dd, p0: 0.5, label: `Even${t}` });
      add({ family: 'evenodd', type: 'DIGITODD', barrier: null, duration: dd, p0: 0.5, label: `Odd${t}` });
    }
    if (f.overunder) {
      for (let b = 1; b <= 7; b++) add({ family: 'overunder', type: 'DIGITOVER', barrier: String(b), duration: dd, p0: (9 - b) / 10, label: `Over ${b}${t}` });
      for (let b = 2; b <= 8; b++) add({ family: 'overunder', type: 'DIGITUNDER', barrier: String(b), duration: dd, p0: b / 10, label: `Under ${b}${t}` });
    }
  }
  if (f.accu) {
    // Accumulators: hit-and-run. Win = price stays inside Deriv's band for k ticks until take-profit.
    for (const g of settings.accuGrowths || [1, 2, 3, 5]) {
      for (const tp of settings.accuTps || [20, 50]) {
        const growth = g / 100;
        const k = Math.max(1, Math.ceil(Math.log(1 + tp / 100) / Math.log(1 + growth)));
        const ratio = (1 + growth) ** k;
        add({ family: 'accu', type: 'ACCU', barrier: null, growth, tpPct: tp, duration: k, ratio, p0: 1 / ratio, label: `Accu ${g}% · TP +${tp}%` });
      }
    }
  }
  if (f.matchdiff) {
    for (const dd of dds) {
      const t = dd === 1 ? '' : ` ${dd}t`;
      for (let d = 0; d <= 9; d++) add({ family: 'matchdiff', type: 'DIGITMATCH', barrier: String(d), duration: dd, p0: 0.1, label: `Matches ${d}${t}` });
      for (let d = 0; d <= 9; d++) add({ family: 'matchdiff', type: 'DIGITDIFF', barrier: String(d), duration: dd, p0: 0.9, label: `Differs ${d}${t}` });
    }
  }
  return specs;
}

export function familyOf(contractType) {
  if (contractType === 'CALL' || contractType === 'PUT') return 'risefall';
  if (contractType === 'DIGITEVEN' || contractType === 'DIGITODD') return 'evenodd';
  if (contractType === 'DIGITOVER' || contractType === 'DIGITUNDER') return 'overunder';
  if (contractType === 'DIGITMATCH' || contractType === 'DIGITDIFF') return 'matchdiff';
  if (contractType === 'ACCU') return 'accu';
  return 'other';
}

// Does a digit satisfy the contract condition?
export function digitWins(type, barrier, digit) {
  const b = Number(barrier);
  switch (type) {
    case 'DIGITEVEN': return digit % 2 === 0;
    case 'DIGITODD': return digit % 2 === 1;
    case 'DIGITOVER': return digit > b;
    case 'DIGITUNDER': return digit < b;
    case 'DIGITMATCH': return digit === b;
    case 'DIGITDIFF': return digit !== b;
    default: return false;
  }
}

// Histogram of the last w digits.
export function digitHistogram(digits, w) {
  const h = new Array(10).fill(0);
  const start = Math.max(0, digits.length - w);
  for (let i = start; i < digits.length; i++) h[digits[i]]++;
  return { h, n: digits.length - start };
}

function digitSuccesses(type, barrier, hist) {
  let s = 0;
  for (let d = 0; d < 10; d++) if (digitWins(type, barrier, d)) s += hist.h[d];
  return s;
}

// Up/down counts for a d-tick horizon using NON-overlapping windows inside the last w ticks.
// (Overlapping windows share ticks, which would overstate the sample size by ~d times.)
export function moveCounts(quotes, d, w) {
  let up = 0, down = 0, n = 0;
  const end = quotes.length - 1;
  const start = Math.max(0, end - w);
  for (let j = end - d; j >= start; j -= d) {
    const a = quotes[j], b = quotes[j + d];
    if (b > a) up++; else if (b < a) down++;
    n++;
  }
  return { up, down, n };
}

// Accumulator survival: non-overlapping runs of k tick-steps inside ±b (fraction of the previous spot).
export function accuCounts(quotes, b, k, w) {
  let ok = 0, n = 0;
  const end = quotes.length - 1;
  const start = Math.max(0, end - w);
  for (let j = end - k; j >= start; j -= k) {
    let alive = true;
    for (let i = j + 1; i <= j + k; i++) { if (Math.abs(quotes[i] - quotes[i - 1]) >= quotes[i - 1] * b) { alive = false; break; } }
    if (alive) ok++;
    n++;
  }
  return { ok, n };
}

// Window statistics for every spec on one symbol.
export function evaluateSymbol(buf, specs, accuBarrier = () => null) {
  const { digits, quotes } = buf;
  const hs = digitHistogram(digits, WINDOWS.short);
  const hm = digitHistogram(digits, WINDOWS.mid);
  const hl = digitHistogram(digits, WINDOWS.long);
  const moveCache = new Map();
  const moves = (d, w) => {
    const k = `${d}:${w}`;
    if (!moveCache.has(k)) moveCache.set(k, moveCounts(quotes, d, w));
    return moveCache.get(k);
  };
  const out = [];
  for (const spec of specs) {
    let r;
    if (spec.family === 'accu') {
      const b = accuBarrier(spec.growth);
      if (!b) { out.push({ spec, nS: 0, sS: 0, nM: 0, sM: 0, nL: 0, sL: 0, noBarrier: true }); continue; }
      const cs = accuCounts(quotes, b, spec.duration, Math.max(WINDOWS.short, spec.duration * 30));
      const cm = accuCounts(quotes, b, spec.duration, Math.max(WINDOWS.mid, spec.duration * 60));
      const cl = accuCounts(quotes, b, spec.duration, quotes.length - 1);
      r = { nS: cs.n, sS: cs.ok, nM: cm.n, sM: cm.ok, nL: cl.n, sL: cl.ok, b };
    } else if (spec.family === 'risefall') {
      const pick = (m) => (spec.type === 'CALL' ? m.up : m.down);
      const ms = moves(spec.duration, WINDOWS.short), mm = moves(spec.duration, WINDOWS.mid), ml = moves(spec.duration, WINDOWS.long);
      r = { nS: ms.n, sS: pick(ms), nM: mm.n, sM: pick(mm), nL: ml.n, sL: pick(ml) };
    } else {
      r = {
        nS: hs.n, sS: digitSuccesses(spec.type, spec.barrier, hs),
        nM: hm.n, sM: digitSuccesses(spec.type, spec.barrier, hm),
        nL: hl.n, sL: digitSuccesses(spec.type, spec.barrier, hl),
      };
    }
    out.push({ spec, ...r });
  }
  return out;
}

// Assumed payout ratio before a live quote exists (roughly Deriv's typical margin).
export function provisionalRatio(spec) {
  if (spec.family === 'accu') return spec.ratio;
  if (spec.family === 'risefall') return 1.95;
  return 0.955 / spec.p0;
}

// z used for the conservative estimate when M candidates are scanned at once.
// The best of M fair candidates sits about sqrt(2 ln M) standard errors high by chance,
// so the edge gate must clear that before it can be treated as real.
export function multipleTestingZ(m) {
  return Math.max(1, Math.sqrt(2 * Math.log(Math.max(2, m))));
}

// Score one candidate. payoutRatio = payout / stake. zCons = z for the conservative bound.
export function scoreCandidate(stat, payoutRatio, zCons = 1.0) {
  const { spec, nS, sS, nM, sM, nL, sL } = stat;
  const p0 = spec.p0;
  const K = PRIOR_WEIGHT;
  const pL = shrink(sL, nL, p0, K);
  const pS = shrink(sS, nS, p0, K);
  const pHat = 0.7 * pL + 0.3 * pS;
  const dir = Math.sign(pHat - p0);
  const hits = [nS ? sS / nS : p0, nM ? sM / nM : p0, nL ? sL / nL : p0];
  const consistency = dir === 0 ? 0 : hits.filter((h) => Math.sign(h - p0) === dir).length / 3;
  const nEff = nL + K;
  const se = Math.sqrt(Math.max(pHat * (1 - pHat), 1e-6) / nEff);
  const breakeven = 1 / payoutRatio;
  const t = (pHat - breakeven) / se;
  let quality = t > 0 ? 50 + 15 * t * (0.6 + 0.4 * consistency) : 50 + 15 * t;
  const minSample = Math.floor(WINDOWS.mid / spec.duration) || 1;
  if (nL < minSample) quality *= Math.max(0.2, nL / minSample);
  quality = clamp(Math.round(quality), 0, 100);
  const pCons = wilson(pHat * nEff, nEff, zCons).lo;
  // Signal strength: how far recent ticks lean toward this setup versus FAIR odds (payout-free).
  const tFair = (pHat - p0) / se;
  let signal = 50 + 15 * tFair * (tFair > 0 ? 0.6 + 0.4 * consistency : 1);
  if (nL < minSample) signal *= Math.max(0.2, nL / minSample);
  signal = clamp(Math.round(signal), 0, 100);
  return {
    pHat,
    pCons,
    breakeven,
    edge: pHat * payoutRatio - 1,
    edgeCons: pCons * payoutRatio - 1,
    lift: (pHat - p0) * 100,
    z: zScore(sL, nL, p0),
    consistency,
    tStat: t,
    quality,
    signal,
    sample: nL,
    minSample,
    hitShort: hits[0],
    hitLong: hits[2],
  };
}

// Assign READY / WATCH / WAIT.
// ctx: { requireEdge, qualityThreshold, minEdgePct, evidenceThreshold, evidenceFloor, warm }
export function classify(c, ctx) {
  if (c.sample < c.minSample) return { state: 'WAIT', reason: 'insufficient_sample' };
  if (ctx.requireEdge) {
    if (c.quality >= ctx.qualityThreshold && !c.provisional && c.edgeCons * 100 >= ctx.minEdgePct) return { state: 'READY', reason: 'edge_confirmed' };
    if (c.quality >= ctx.qualityThreshold && c.provisional) return { state: 'WATCH', reason: 'awaiting_quote' };
    if (c.quality >= ctx.qualityThreshold) return { state: 'WATCH', reason: 'edge_below_floor' };
    if (c.quality >= ctx.qualityThreshold - 15) return { state: 'WATCH', reason: 'quality_below_gate' };
    return { state: 'WAIT', reason: 'quality_below_gate' };
  }
  if (!ctx.warm) return { state: 'WATCH', reason: 'evidence_warmup' };
  const gate = Math.max(ctx.evidenceFloor, ctx.evidenceThreshold);
  if (c.quality >= gate) return { state: 'READY', reason: 'top_ranked' };
  if (c.quality >= ctx.evidenceFloor) return { state: 'WATCH', reason: 'below_percentile' };
  return { state: 'WAIT', reason: 'below_floor' };
}

// Resolve a hypothetical contract bought right after absolute tick index `signalAbs`.
// Convention: entry = next tick, exit = entry + duration ticks.
// buf: { base, quotes, digits }. Returns true/false, or null when not yet resolvable.
export function resolveOutcome(spec, buf, signalAbs, b = null) {
  const entry = signalAbs + 1 - buf.base;
  const exit = entry + spec.duration;
  if (entry < 0) return false;
  if (exit >= buf.quotes.length) return null;
  if (spec.family === 'accu') {
    for (let i = entry + 1; i <= exit; i++) if (Math.abs(buf.quotes[i] - buf.quotes[i - 1]) >= buf.quotes[i - 1] * b) return false;
    return true;
  }
  if (spec.family === 'risefall') {
    const a = buf.quotes[entry], b = buf.quotes[exit];
    return spec.type === 'CALL' ? b > a : b < a;
  }
  return digitWins(spec.type, spec.barrier, buf.digits[exit]);
}
