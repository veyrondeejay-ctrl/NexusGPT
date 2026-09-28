// Pure statistics helpers. No DOM, no network — covered by unit tests.

export function clamp(x, lo, hi) { return Math.min(hi, Math.max(lo, x)); }

// Wilson score interval for a binomial proportion.
export function wilson(successes, n, z = 1.96) {
  if (!n) return { p: NaN, lo: 0, hi: 1 };
  const p = successes / n;
  const z2 = z * z;
  const denom = 1 + z2 / n;
  const centre = (p + z2 / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / denom;
  return { p, lo: Math.max(0, centre - half), hi: Math.min(1, centre + half) };
}

// Beta-binomial style shrinkage toward a prior probability p0 with weight k.
export function shrink(successes, n, p0, k) {
  return (successes + k * p0) / (n + k);
}

// Binomial z-score of observed successes versus expected p0.
export function zScore(successes, n, p0) {
  if (!n) return 0;
  const sd = Math.sqrt(n * p0 * (1 - p0));
  return sd ? (successes - n * p0) / sd : 0;
}

// Deriv pip size can arrive as a fraction (0.01) or as a decimals count (2).
export function decimalsFromPip(pip) {
  if (pip == null || Number.isNaN(Number(pip))) return 2;
  const v = Number(pip);
  if (v >= 1 && Number.isInteger(v)) return v;
  if (v <= 0) return 2;
  return Math.max(0, Math.round(-Math.log10(v)));
}

// Last digit of a quote rendered at the symbol's display precision.
export function lastDigit(quote, decimals) {
  const s = Number(quote).toFixed(decimals);
  return Number(s[s.length - 1]);
}

export function percentile(values, pct) {
  if (!values.length) return NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = clamp((pct / 100) * (sorted.length - 1), 0, sorted.length - 1);
  const lo = Math.floor(idx), hi = Math.ceil(idx);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

export function maxDrawdown(pnlSeries) {
  let peak = 0, equity = 0, mdd = 0;
  for (const x of pnlSeries) {
    equity += x;
    peak = Math.max(peak, equity);
    mdd = Math.max(mdd, peak - equity);
  }
  return mdd;
}

export function round2(x) { return Math.round((x + Number.EPSILON) * 100) / 100; }
export function ceil2(x) { return Math.ceil(x * 100 - 1e-9) / 100; }

// Small stable hash for settings snapshots.
export function hashString(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

// Inverse standard normal CDF (Acklam's approximation, |error| < 1.2e-9).
export function normInv(p) {
  if (p <= 0) return -Infinity; if (p >= 1) return Infinity;
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const pl = 0.02425, ph = 1 - pl;
  let q, r;
  if (p < pl) { q = Math.sqrt(-2 * Math.log(p)); return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
  if (p <= ph) { q = p - 0.5; r = q * q; return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1); }
  q = Math.sqrt(-2 * Math.log(1 - p)); return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
}
