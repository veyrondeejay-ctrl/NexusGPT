// Indicators for Nexus Capital. Candles: { t, o, h, l, c, bid, ask } (o/h/l/c are mid prices).
export function ema(v, n) {
  const k = 2 / (n + 1), out = new Array(v.length);
  let e = v[0];
  for (let i = 0; i < v.length; i++) { e = i === 0 ? v[0] : v[i] * k + e * (1 - k); out[i] = e; }
  return out;
}

export function rsi(v, n = 14) {
  const out = new Array(v.length).fill(50);
  let g = 0, l = 0;
  for (let i = 1; i < v.length; i++) {
    const d = v[i] - v[i - 1];
    const up = Math.max(d, 0), dn = Math.max(-d, 0);
    if (i <= n) { g += up / n; l += dn / n; } else { g = (g * (n - 1) + up) / n; l = (l * (n - 1) + dn) / n; }
    out[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l);
  }
  return out;
}

export function macd(v, f = 12, s = 26, sig = 9) {
  const a = ema(v, f), b = ema(v, s);
  const line = v.map((_, i) => a[i] - b[i]);
  const signal = ema(line, sig);
  return { line, signal, hist: line.map((x, i) => x - signal[i]) };
}

export function atr(c, n = 14) {
  const out = new Array(c.length);
  let a = 0;
  for (let i = 0; i < c.length; i++) {
    const tr = i === 0 ? c[i].h - c[i].l : Math.max(c[i].h - c[i].l, Math.abs(c[i].h - c[i - 1].c), Math.abs(c[i].l - c[i - 1].c));
    a = i < n ? (a * i + tr) / (i + 1) : (a * (n - 1) + tr) / n;
    out[i] = a;
  }
  return out;
}

// Fractal swing points (confirmed: `w` candles on each side).
export function swings(c, w = 2) {
  const highs = [], lows = [];
  for (let i = w; i < c.length - w; i++) {
    let hi = true, lo = true;
    for (let j = 1; j <= w; j++) {
      if (c[i].h <= c[i - j].h || c[i].h < c[i + j].h) hi = false;
      if (c[i].l >= c[i - j].l || c[i].l > c[i + j].l) lo = false;
    }
    if (hi) highs.push({ i, price: c[i].h });
    if (lo) lows.push({ i, price: c[i].l });
  }
  return { highs, lows };
}

// Market structure from the last two swing highs/lows: +1 HH/HL, -1 LH/LL, 0 mixed.
export function structure(c) {
  const { highs, lows } = swings(c);
  const h = highs.slice(-2), l = lows.slice(-2);
  let dir = 0, label = 'MIXED';
  if (h.length === 2 && l.length === 2) {
    const hh = h[1].price > h[0].price, hl = l[1].price > l[0].price;
    if (hh && hl) { dir = 1; label = 'HH/HL'; } else if (!hh && !hl) { dir = -1; label = 'LH/LL'; }
  }
  const last = c[c.length - 1].c;
  const lastHigh = highs.at(-1)?.price, lastLow = lows.at(-1)?.price;
  const bos = lastHigh != null && last > lastHigh ? 1 : lastLow != null && last < lastLow ? -1 : 0;
  return { dir, label, lastHigh, lastLow, bos, highs, lows };
}

// Efficiency ratio: net move / path length (1 = straight trend, ~0 = chop).
export function efficiency(v, n = 30) {
  const s = v.slice(-n - 1);
  if (s.length < 3) return 0;
  let path = 0;
  for (let i = 1; i < s.length; i++) path += Math.abs(s[i] - s[i - 1]);
  return path ? Math.abs(s.at(-1) - s[0]) / path : 0;
}

export function median(a) { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : NaN; }

// Everything the strategy needs from one timeframe.
export function features(c) {
  const close = c.map((x) => x.c);
  const e20 = ema(close, 20), e50 = ema(close, 50);
  const r = rsi(close), m = macd(close), a = atr(c);
  const n = c.length - 1;
  const slope = (e50[n] - e50[Math.max(0, n - 5)]) / (a[n] || 1);
  let trend = 0;
  if (close[n] > e50[n] && e20[n] > e50[n] && slope > 0.05) trend = 1;
  else if (close[n] < e50[n] && e20[n] < e50[n] && slope < -0.05) trend = -1;
  const st = structure(c);
  const er = efficiency(close, 30);
  const atrMed = median(a.slice(-50));
  const volRatio = a[n] / (atrMed || a[n]);
  const regime = volRatio < 0.7 ? 'COMPRESSION' : volRatio > 1.8 ? 'EXPANSION' : er >= 0.3 ? 'TRENDING' : er < 0.15 ? 'RANGING' : 'MIXED';
  return {
    close: close[n], ema20: e20[n], ema50: e50[n], slope, trend, structure: st, rsi: r[n], rsiPrev: r[n - 1],
    hist: m.hist[n], histPrev: m.hist[n - 1], atr: a[n], atrMed, volRatio, er, regime, t: c[n].t, n: c.length,
  };
}
