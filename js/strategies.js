// Nexus strategies — rule-based binary strategies: the walk-forward engine of Nexus Stable v1.1.2 plus new ones.
// Each strategy reads the latest ~1,000 ticks of one market, chooses its setup (and tick horizon) on the OLDER two
// thirds only, and must be confirmed on the NEWER third it never saw. Its cautious held-out win rate is compared with
// the live payout's break-even: a strategy signal trades only when that cautious rate beats it. Every signal is also
// shadow-traded (scanner.proofStrat), so a strategy/setup whose record turns negative is benched automatically.
// Pure functions — no DOM, no network — unit tested.

export const STRATEGIES = [
  { id: 'trend', name: 'Trend rider', desc: 'Rise/Fall with the EMA 8/21 trend while ADX says the market is trending (v1.1.2).' },
  { id: 'range', name: 'Range parity', desc: 'Even/Odd while the market is ranging — RSI 40–60 and ADX under 25 (v1.1.2).' },
  { id: 'skew', name: 'Digit skew', desc: 'Over/Under on the high-probability side when digits lean that way (v1.1.2).' },
  { id: 'hotcold', name: 'Hot & cold digits', desc: 'Matches the most frequent digit, or Differs from the rarest (v1.1.2).' },
  { id: 'revert', name: 'Band reversal', desc: 'Rise after the price stretches 2 deviations below its 20-tick average, Fall after 2 above.' },
  { id: 'streak', name: 'Streak fade', desc: 'After 4 or more ticks in a row the same way, bet on the turn.' },
  { id: 'momentum', name: 'Momentum burst', desc: 'Rise/Fall with a strong one-way burst over the last 10 ticks.' },
  { id: 'parityrun', name: 'Parity run', desc: 'After 4 or more odd (or even) last digits in a row, bet on the other side.' },
  { id: 'rebound', name: 'Digit rebound', desc: 'Over 2 after two low digits (0–2) in a row, Under 7 after two high ones (7–9) — the popular DBot pattern.' },
];
export const STRATEGY_NAME = Object.fromEntries(STRATEGIES.map((s) => [s.id, s.name]));
const HORIZONS = [1, 2, 3, 5, 8, 10];
const COND_HORIZONS = [1, 2, 3, 5];

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);

// ---------- indicators (ported from v1.1.2)
export function ema(values, period) {
  if (!values.length) return 0;
  const k = 2 / (period + 1); let e = values[0];
  for (let i = 1; i < values.length; i++) e = values[i] * k + e * (1 - k);
  return e;
}
export function candles5(prices) {
  const out = [];
  for (let i = 0; i < prices.length; i++) {
    const b = Math.floor(i / 5), p = prices[i];
    if (!out[b]) out[b] = { open: p, high: p, low: p, close: p };
    else { const c = out[b]; c.high = Math.max(c.high, p); c.low = Math.min(c.low, p); c.close = p; }
  }
  return out;
}
export function rsi(values, period = 14) {
  const t = values.slice(-(period + 1)); if (t.length < period + 1) return 50;
  let g = 0, l = 0;
  for (let i = 1; i < t.length; i++) { const m = t[i] - t[i - 1]; if (m > 0) g += m; else l -= m; }
  if (!l) return g ? 100 : 50;
  return 100 - 100 / (1 + g / l);
}
export function bollinger(values, period = 20) {
  const t = values.slice(-period), c = mean(t), dev = Math.sqrt(mean(t.map((v) => (v - c) ** 2))), last = t[t.length - 1] ?? c;
  return { width: c ? (4 * dev) / Math.abs(c) : 0, position: dev ? clamp((last - c) / (dev * 2), -1.5, 1.5) : 0 };
}
export function adx(cs, period = 14) {
  const t = cs.slice(-(period + 1)); if (t.length < period + 1) return 0;
  let tr = 0, pdm = 0, ndm = 0;
  for (let i = 1; i < t.length; i++) {
    const c = t[i], p = t[i - 1];
    tr += Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close));
    const up = c.high - p.high, dn = p.low - c.low;
    if (up > dn && up > 0) pdm += up; if (dn > up && dn > 0) ndm += dn;
  }
  if (!tr) return 0;
  const pdi = (pdm / tr) * 100, ndi = (ndm / tr) * 100;
  return pdi + ndi ? (Math.abs(pdi - ndi) / (pdi + ndi)) * 100 : 0;
}
const tailStreak = (arr, test) => { let s = 0; for (let i = arr.length - 1; i >= 0 && test(arr[i]); i--) s++; return s; };

// ---------- walk-forward helpers (v1.1.2)
// Outcome of a trade signalled at index i with horizon h (entry i+1, exit i+1+h, as Deriv settles): win(i, h).
function rateOver(from, to, h, win, cond) {
  let n = 0, w = 0, n1 = 0, w1 = 0; const mid = from + Math.floor((to - from) / 2); const rec = []; // rec: recent outcomes
  for (let i = from; i < to - h - 1; i++) { // Deriv: entry is the next tick (i+1), exit h ticks after it
    if (cond && !cond(i)) continue;
    const ok = win(i, h) ? 1 : 0; n++; w += ok; if (i < mid) { n1++; w1 += ok; } rec.push(ok);
  }
  const n2 = n - n1, w2 = w - w1;
  return { n, rate: n ? w / n : 0, first: n1 ? w1 / n1 : 0, second: n2 ? w2 / n2 : 0, recent: rec.length ? mean(rec.slice(-24)) : 0 };
}
// Pick the horizon on the training part only; the held-out part confirms or rejects it.
function selectHorizon({ n, split, win, baseline, horizons = HORIZONS, cond = null, start = 30 }) {
  const rows = horizons.map((h) => {
    const tr = rateOver(start, split, h, win, cond), va = rateOver(split, n, h, win, cond);
    const trRecent = rateOver(Math.max(start, split - 120), split, h, win, cond).rate;
    const stab = clamp(1 - Math.abs(tr.rate - trRecent) * 2.5, 0, 1);
    return { h, tr, va, score: Math.max(0, tr.rate - baseline) * 3 + stab * 0.18 - h * 0.0005 };
  });
  const sel = rows.slice().sort((a, b) => b.score - a.score)[0];
  const agree = rows.filter((r) => r.tr.rate > baseline && r.va.rate > baseline && Math.min(r.va.first, r.va.second) >= baseline).length / rows.length;
  return { ...sel, horizonAgreement: agree };
}
// Cautious held-out win rate: shrunk toward the fair rate, capped by the training/validation agreement, with a
// one-sided haircut — v1.1.2's conservativeHeldOutRate.
export function cautiousRate({ baseline, trainRate, valRate, valN, agree, prior }) {
  if (!agree || valN < 1) return baseline;
  const pw = prior ?? Math.max(50, valN * 0.8);
  const post = (valRate * valN + baseline * pw) / (valN + pw);
  const cap = (trainRate + valRate) / 2 + 0.01;
  const se = Math.sqrt(Math.max(0, post * (1 - post)) / Math.max(1, valN + pw));
  return clamp(Math.max(baseline, Math.min(post - se * 0.35, valRate, cap)), 0, 1);
}

const digitWin = (type, barrier, d) => (type === 'DIGITEVEN' ? d % 2 === 0 : type === 'DIGITODD' ? d % 2 === 1 : type === 'DIGITOVER' ? d > barrier : type === 'DIGITUNDER' ? d < barrier : type === 'DIGITMATCH' ? d === barrier : d !== barrier);
const spec = (family, type, barrier, duration, p0, label) => ({ family, type, barrier: barrier == null ? null : String(barrier), duration, p0, label, key: `${type}|${barrier ?? '-'}|${duration}` });

// Evaluate every enabled strategy on one market's buffer. Returns signals (agree = the strategy's rules all pass now).
export function evaluateStrategies(buf, enabled = {}) {
  const P = buf.quotes.slice(-1000), D = buf.digits.slice(-1000), n = P.length;
  if (n < 300) return [];
  const split = Math.floor((n * 2) / 3);
  const cs = candles5(P), closes = cs.map((c) => c.close);
  const R = rsi(closes), B = bollinger(closes), A = adx(cs);
  const moves = []; for (let i = 1; i < n; i++) moves.push(P[i] - P[i - 1]);
  const avgMove = mean(moves.map(Math.abs)) || 1e-9;
  const fast = ema(P.slice(-55), 8), slow = ema(P.slice(-55), 21), up = fast >= slow;
  const trendStrength = clamp(Math.abs(fast - slow) / Math.max(avgMove * 4, 1e-9), 0, 1);
  const pm = moves.slice(-24), pressure = clamp(pm.reduce((a, b) => a + b, 0) / Math.max(pm.reduce((a, b) => a + Math.abs(b), 0), 1e-9), -1, 1);
  const on = (id) => enabled[id] !== false;
  const out = [];
  const push = (id, sp, s, agree, reason, prior) => {
    const pCons = cautiousRate({ baseline: sp.p0, trainRate: s.tr.rate, valRate: s.va.rate, valN: s.va.n, agree, prior });
    const stability = clamp(1 - Math.abs(s.tr.rate - s.va.rate) * 2 - Math.abs(s.va.first - s.va.second) * 1.1, 0, 1);
    out.push({ strat: id, spec: sp, agree, pCons, trainRate: s.tr.rate, valRate: s.va.rate, valN: s.va.n, trainN: s.tr.n, first: s.va.first, second: s.va.second, recent: s.va.recent, horizonAgreement: s.horizonAgreement ?? 1, stability, rsi: R, adx: A, reason });
  };
  const upWin = (i, h) => P[i + 1 + h] > P[i + 1], dnWin = (i, h) => P[i + 1 + h] < P[i + 1];

  // 1) Trend rider — v1.1.2 Rise/Fall
  if (on('trend')) for (const o of [{ t: 'CALL', up: true, w: upWin, l: 'Rise' }, { t: 'PUT', up: false, w: dnWin, l: 'Fall' }]) {
    const s = selectHorizon({ n, split, win: o.w, baseline: 0.5 });
    const streak = tailStreak(moves, (m) => (o.up ? m > 0 : m < 0)), streakRisk = clamp((streak - 4) / 5, 0, 1);
    const stab = clamp(1 - Math.abs(s.tr.rate - s.va.rate) * 2 - Math.abs(s.va.first - s.va.second) * 1.1, 0, 1);
    const agree = o.up === up && A >= 20 && trendStrength >= 0.18 && s.tr.rate >= 0.53 && s.va.rate >= 0.555 && Math.min(s.va.first, s.va.second) >= 0.515 && s.va.recent >= 0.55 && s.horizonAgreement >= 0.5 && stab >= 0.5 && streakRisk < 0.8;
    push('trend', spec('risefall', o.t, null, s.h, 0.5, `${o.l} ${s.h}t`), s, agree, `EMA 8/21 ${up ? 'up' : 'down'}, ADX ${A.toFixed(0)}`, 30);
  }
  // 2) Range parity — v1.1.2 Even/Odd (ranging market)
  if (on('range')) for (const t of ['DIGITEVEN', 'DIGITODD']) {
    const s = selectHorizon({ n, split, win: (i, h) => digitWin(t, 0, D[i + 1 + h]), baseline: 0.5 });
    const streak = tailStreak(D, (d) => digitWin(t, 0, d)), streakRisk = clamp((streak - 3) / 5, 0, 1);
    const stab = clamp(1 - Math.abs(s.tr.rate - s.va.rate) * 2.2 - Math.abs(s.va.first - s.va.second) * 1.25, 0, 1);
    const ranging = R >= 40 && R <= 60 && A < 25;
    const agree = ranging && s.tr.rate >= 0.515 && s.va.rate >= 0.545 && Math.min(s.va.first, s.va.second) >= 0.515 && s.va.recent >= 0.52 && s.horizonAgreement >= 0.5 && stab >= 0.55 && streakRisk < 0.8;
    push('range', spec('evenodd', t, null, s.h, 0.5, `${t === 'DIGITEVEN' ? 'Even' : 'Odd'}${s.h > 1 ? ` ${s.h}t` : ''}`), s, agree, `RSI ${R.toFixed(0)}, ADX ${A.toFixed(0)} (ranging)`);
  }
  // 3) Digit skew — v1.1.2 Over/Under, high-probability side only
  if (on('skew')) {
    const best = {};
    for (let b = 1; b <= 8; b++) for (const t of ['DIGITOVER', 'DIGITUNDER']) {
      const base = t === 'DIGITOVER' ? (9 - b) / 10 : b / 10; if (base < 0.5) continue;
      const trainD = D.slice(0, split), r = mean(trainD.map((d) => (digitWin(t, b, d) ? 1 : 0))), rr = mean(trainD.slice(-40).map((d) => (digitWin(t, b, d) ? 1 : 0)));
      const sc = Math.max(0, r - base) * 2.5 + clamp(1 - Math.abs(r - rr) * 2, 0, 1) * 0.12 + clamp((base - 0.5) / 0.3, 0, 1) * 0.08;
      if (!best[t] || sc > best[t].sc) best[t] = { b, base, sc };
    }
    for (const [t, x] of Object.entries(best)) {
      const s = selectHorizon({ n, split, win: (i, h) => digitWin(t, x.b, D[i + 1 + h]), baseline: x.base });
      const z = (s.va.rate - x.base) / Math.sqrt(Math.max(1e-4, x.base * (1 - x.base)) / Math.max(1, s.va.n));
      const stab = clamp(1 - Math.abs(s.tr.rate - s.va.rate) * 2 - Math.abs(s.va.first - s.va.second) * 1.2, 0, 1);
      const agree = s.tr.rate >= x.base + 0.015 && s.va.rate > x.base && z >= 1 && Math.min(s.va.first, s.va.second) >= x.base + 0.01 && s.va.recent >= x.base && s.horizonAgreement >= 0.5 && stab >= 0.52;
      push('skew', spec('overunder', t, x.b, s.h, x.base, `${t === 'DIGITOVER' ? 'Over' : 'Under'} ${x.b}${s.h > 1 ? ` ${s.h}t` : ''}`), s, agree, `digits lean ${t === 'DIGITOVER' ? 'high' : 'low'} (z ${z.toFixed(1)})`);
    }
  }
  // 4) Hot & cold digits — v1.1.2 Matches / Differs
  if (on('hotcold')) {
    const cnt = Array(10).fill(0); for (let i = 0; i < split; i++) cnt[D[i]]++;
    const hot = cnt.indexOf(Math.max(...cnt)), cold = cnt.indexOf(Math.min(...cnt));
    for (const o of [{ t: 'DIGITMATCH', d: hot, base: 0.1, l: `Matches ${hot}` }, { t: 'DIGITDIFF', d: cold, base: 0.9, l: `Differs ${cold}` }]) {
      const s = selectHorizon({ n, split, win: (i, h) => digitWin(o.t, o.d, D[i + 1 + h]), baseline: o.base });
      const z = (s.va.rate - o.base) / Math.sqrt(Math.max(1e-4, o.base * (1 - o.base)) / Math.max(1, s.va.n));
      const recent100 = D.slice(-100).filter((d) => d === hot).length / 100;
      const stab = clamp(1 - Math.abs(s.tr.rate - s.va.rate) * 2 - Math.abs(s.va.first - s.va.second) * 1.2, 0, 1);
      const agree = s.tr.rate >= o.base + 0.005 && s.va.rate > o.base && z >= 1 && Math.min(s.va.first, s.va.second) >= o.base && s.va.recent >= o.base && s.horizonAgreement >= 0.5 && stab >= 0.5
        && (o.t !== 'DIGITMATCH' || recent100 > 0.115); // Matches: the hot digit is still >15% above its mean in the last 100 ticks
      push('hotcold', spec('matchdiff', o.t, o.d, s.h, o.base, `${o.l}${s.h > 1 ? ` ${s.h}t` : ''}`), s, agree, o.t === 'DIGITMATCH' ? `digit ${hot} at ${(recent100 * 100).toFixed(0)}% of the last 100` : `digit ${cold} rarest`);
    }
  }
  // Conditional strategies: the condition must have occurred enough times in both parts, win above the fair rate in
  // both, and be true right now.
  const conditional = (id, sp0, cond, win, now, reason, baseline = 0.5) => {
    const s = selectHorizon({ n, split, win, baseline, horizons: COND_HORIZONS, cond, start: 25 });
    const agree = now && s.tr.n >= 20 && s.va.n >= 10 && s.tr.rate >= baseline + 0.02 && s.va.rate >= baseline + 0.02 && Math.min(s.va.first, s.va.second) >= baseline;
    const lbl = sp0.family === 'risefall' ? `${sp0.label} ${s.h}t` : `${sp0.label}${s.h > 1 ? ` ${s.h}t` : ''}`;
    push(id, spec(sp0.family, sp0.type, sp0.barrier, s.h, baseline, lbl), s, agree, reason, 40);
  };
  // 5) Band reversal — price stretched 2 deviations from its 20-tick mean
  if (on('revert')) {
    const zAt = (i) => { if (i < 20) return 0; const w = P.slice(i - 19, i + 1), m = mean(w), sd = Math.sqrt(mean(w.map((v) => (v - m) ** 2))); return sd ? (P[i] - m) / sd : 0; };
    const zs = P.map((_, i) => zAt(i)), zNow = zs[n - 1];
    conditional('revert', { family: 'risefall', type: 'CALL', label: 'Rise' }, (i) => zs[i] <= -2, upWin, zNow <= -2, `price ${zNow.toFixed(1)} deviations below its 20-tick mean`);
    conditional('revert', { family: 'risefall', type: 'PUT', label: 'Fall' }, (i) => zs[i] >= 2, dnWin, zNow >= 2, `price ${zNow.toFixed(1)} deviations above its 20-tick mean`);
  }
  // 6) Streak fade — 4+ ticks one way, bet on the turn
  if (on('streak')) {
    const runUp = (i) => i >= 4 && P[i] > P[i - 1] && P[i - 1] > P[i - 2] && P[i - 2] > P[i - 3] && P[i - 3] > P[i - 4];
    const runDn = (i) => i >= 4 && P[i] < P[i - 1] && P[i - 1] < P[i - 2] && P[i - 2] < P[i - 3] && P[i - 3] < P[i - 4];
    conditional('streak', { family: 'risefall', type: 'PUT', label: 'Fall' }, runUp, dnWin, runUp(n - 1), `${tailStreak(moves, (m) => m > 0)} rising ticks in a row`);
    conditional('streak', { family: 'risefall', type: 'CALL', label: 'Rise' }, runDn, upWin, runDn(n - 1), `${tailStreak(moves, (m) => m < 0)} falling ticks in a row`);
  }
  // 7) Momentum burst — strong one-way pressure over the last 10 ticks, bet on continuation
  if (on('momentum')) {
    const pr = (i) => { if (i < 10) return 0; let s = 0, a = 0; for (let k = i - 9; k <= i; k++) { const m = P[k] - P[k - 1]; s += m; a += Math.abs(m); } return a ? s / a : 0; };
    const prs = P.map((_, i) => pr(i)), now = prs[n - 1];
    conditional('momentum', { family: 'risefall', type: 'CALL', label: 'Rise' }, (i) => prs[i] >= 0.6, upWin, now >= 0.6, `one-way pressure ${(now * 100).toFixed(0)}% up`);
    conditional('momentum', { family: 'risefall', type: 'PUT', label: 'Fall' }, (i) => prs[i] <= -0.6, dnWin, now <= -0.6, `one-way pressure ${(-now * 100).toFixed(0)}% down`);
  }
  // 8) Parity run — 4+ odd (even) last digits in a row, bet on the other side
  if (on('parityrun')) {
    const run = (i, odd) => i >= 3 && [0, 1, 2, 3].every((k) => D[i - k] % 2 === (odd ? 1 : 0));
    conditional('parityrun', { family: 'evenodd', type: 'DIGITEVEN', barrier: null, label: 'Even' }, (i) => run(i, true), (i, h) => D[i + 1 + h] % 2 === 0, run(n - 1, true), `${tailStreak(D, (d) => d % 2 === 1)} odd digits in a row`);
    conditional('parityrun', { family: 'evenodd', type: 'DIGITODD', barrier: null, label: 'Odd' }, (i) => run(i, false), (i, h) => D[i + 1 + h] % 2 === 1, run(n - 1, false), `${tailStreak(D, (d) => d % 2 === 0)} even digits in a row`);
  }
  // 9) Digit rebound — popular DBot "Over 2 / Under 7" bots, but only traded when the walk-forward test backs it
  if (on('rebound')) {
    const low2 = (i) => i >= 1 && D[i] <= 2 && D[i - 1] <= 2, high2 = (i) => i >= 1 && D[i] >= 7 && D[i - 1] >= 7;
    conditional('rebound', { family: 'overunder', type: 'DIGITOVER', barrier: 2, label: 'Over 2' }, low2, (i, h) => D[i + 1 + h] > 2, low2(n - 1), `two low digits (${D[n - 2]}, ${D[n - 1]})`, 0.7);
    conditional('rebound', { family: 'overunder', type: 'DIGITUNDER', barrier: 7, label: 'Under 7' }, high2, (i, h) => D[i + 1 + h] < 7, high2(n - 1), `two high digits (${D[n - 2]}, ${D[n - 1]})`, 0.7);
  }
  return out;
}
