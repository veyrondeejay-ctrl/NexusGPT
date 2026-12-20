// Portfolio & risk arbiter: decides whether a PRIME shot is affordable, safe and non-duplicative.

// Exposure factors per market (signed by direction). Conservative: shared factors limit stacking.
const FX = /^([A-Z]{3})([A-Z]{3})$/;
const FACTOR = {
  GOLD: ['METALS', '-USD'], SILVER: ['METALS', '-USD'], OIL_CRUDE: ['ENERGY'], OIL_BRENT: ['ENERGY'], NATURALGAS: ['ENERGY'],
  US500: ['US_EQUITY'], US100: ['US_EQUITY'], US30: ['US_EQUITY'], US2000: ['US_EQUITY'], DE40: ['EU_EQUITY'], UK100: ['EU_EQUITY'], FR40: ['EU_EQUITY'], EU50: ['EU_EQUITY'], J225: ['ASIA_EQUITY'], HK50: ['ASIA_EQUITY'],
  BTCUSD: ['CRYPTO', '-USD'], ETHUSD: ['CRYPTO', '-USD'],
};
export function factors(epic, dir) {
  let f = FACTOR[epic];
  if (!f) { const m = epic.match(FX); f = m ? [m[1], `-${m[2]}`] : [epic]; }
  return f.map((x) => (x.startsWith('-') ? { k: x.slice(1), s: -dir } : { k: x, s: dir }));
}

export function exposureCheck(openPositions, epic, dir, cap = 2) {
  const tally = {};
  for (const p of openPositions) for (const { k, s } of factors(p.epic, p.dir)) tally[k] = (tally[k] || 0) + s;
  for (const { k, s } of factors(epic, dir)) {
    const next = (tally[k] || 0) + s;
    if (Math.abs(next) > cap) return { ok: false, reason: 'CORRELATED_EXPOSURE', detail: `${k} exposure would reach ${Math.abs(next)} (cap ${cap})` };
  }
  return { ok: true };
}

export function nettingCheck(openPositions, epic, dir, hedgingMode) {
  const same = openPositions.filter((p) => p.epic === epic);
  if (same.some((p) => p.dir === dir)) return { ok: false, reason: 'DUPLICATE_EXPOSURE' };
  if (same.some((p) => p.dir === -dir)) return { ok: false, reason: hedgingMode ? 'OPPOSING_POSITION_OPEN' : 'ACCOUNT_MODE_NETTING_CONFLICT' };
  return { ok: true };
}

export function hasStrategySlot({ open, mode, normalLimit, scalpEnabled, scalpOpen }) {
  const limit = mode === 'SCALP' && scalpEnabled ? Math.max(6, normalLimit) : normalLimit;
  return open < limit && (mode !== 'SCALP' || (scalpEnabled && scalpOpen < 6));
}

// Size so that a stop-out loses about `riskAmount` (account currency).
// perPoint: account-currency value of a 1-point move for size 1 (learned per market after the first fill).
export function sizeFor({ riskAmount, stopDistance, perPoint = 1, rules = {}, maxOverRisk = 1.5 }) {
  const min = rules.minDealSize ?? 0.01, inc = rules.minSizeIncrement ?? min, max = rules.maxDealSize ?? Infinity;
  if (!(stopDistance > 0) || !(perPoint > 0)) return { ok: false, reason: 'INVALID_STOP' };
  let size = riskAmount / (stopDistance * perPoint);
  size = Math.floor(size / inc + 1e-9) * inc;
  size = Math.min(size, max);
  if (size < min) {
    const minRisk = min * stopDistance * perPoint;
    if (minRisk > riskAmount * maxOverRisk) return { ok: false, reason: 'MIN_SIZE_EXCEEDS_RISK', detail: `minimum size risks ${minRisk.toFixed(2)} vs budget ${riskAmount.toFixed(2)}` };
    size = min;
  }
  const dp = Math.max(0, -Math.floor(Math.log10(inc)));
  size = +size.toFixed(dp);
  return { ok: true, size, risk: size * stopDistance * perPoint };
}

export function marginCheck({ size, price, marginPct = 5, perPoint = 1, available, maxShare = 0.5 }) {
  const need = size * price * perPoint * (marginPct / 100);
  return need <= available * maxShare ? { ok: true, need } : { ok: false, reason: 'INSUFFICIENT_MARGIN', need };
}

// Repeated failed thesis: same market+direction+mode lost twice without a structural reset.
export function failedThesis(history, shot, withinMs = 24 * 3600e3, now = Date.now()) {
  const recent = history.filter((h) => h.epic === shot.epic && h.dir === shot.dir && h.mode === shot.mode && h.outcome === 'loss' && now - h.closedAt < withinMs);
  if (recent.length < 2) return { ok: true };
  if (recent.some((h) => h.fingerprint !== shot.fingerprint) && recent.at(-1).fingerprint !== shot.fingerprint) return { ok: true }; // structure has reset
  return { ok: false, reason: 'REPEATED_FAILED_THESIS' };
}

// Strategy Health per asset class × mode × version.
export function health(trades, minN = 30) {
  const groups = {};
  for (const t of trades) {
    if (t.status !== 'closed' || t.realizedR == null) continue;
    const k = `${t.assetClass}|${t.mode}|${t.version}`;
    (groups[k] ||= []).push(t.realizedR);
  }
  return Object.entries(groups).map(([k, rs]) => {
    const n = rs.length, avg = rs.reduce((a, b) => a + b, 0) / n;
    const recent = rs.slice(-20), rAvg = recent.reduce((a, b) => a + b, 0) / recent.length;
    let state = 'VALIDATING';
    if (n >= minN) state = avg > 0.1 ? 'HEALTHY' : avg > -0.1 ? 'WATCH' : avg > -0.35 ? 'DEGRADED' : 'QUARANTINED';
    if (n >= minN && state === 'HEALTHY' && rAvg < -0.4) state = 'WATCH'; // recent change
    const [assetClass, mode, version] = k.split('|');
    return { key: k, assetClass, mode, version, n, avgR: avg, recentAvgR: rAvg, winRate: rs.filter((r) => r > 0).length / n, state };
  });
}

export function dailyBreaker(trades, balance, limitPct, now = Date.now()) {
  const d = new Date(now), start = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  const pl = trades.filter((t) => t.status === 'closed' && t.closedAt >= start).reduce((a, t) => a + (t.pl || 0), 0);
  return { pl, tripped: pl < 0 && -pl >= balance * limitPct / 100 };
}

// Adding to a winner (pyramiding), safely. Only when the first position is already in profit by `stepR` × its risk
// for each add (0.5R, then 1R, …), at most `maxAdds` times. Before an add, the whole group's stop goes to break-even
// (the first entry + spread), so the first position can no longer lose; each add gets the same stop and risks at most
// `addRiskShare` of the first position's risk amount (and never more than today's remaining loss room). The group's
// total risk is therefore never more than what the first position risked on its own.
export function addPlan({ plan, bid, ask, adds = 0, s = {}, perPoint = 1, rules = {}, dailyRoom = Infinity, trendDir = null, now = Date.now() }) {
  const o = { maxAdds: 2, stepR: 0.5, addRiskShare: 0.5, minGapS: 60, ...s };
  const d = plan.dir, px = d > 0 ? ask : bid, exitPx = d > 0 ? bid : ask, spread = Math.abs(ask - bid);
  if (adds >= o.maxAdds) return { ok: false, reason: 'MAX_ADDS' };
  const R = ((exitPx - plan.entry) * d) / plan.risk;
  const need = o.stepR * (adds + 1);
  if (!(R >= need)) return { ok: false, reason: 'NOT_ENOUGH_PROFIT', R, need };
  if (trendDir != null && trendDir !== d) return { ok: false, reason: 'TREND_NO_LONGER_ALIGNED' };
  if (plan.lastAddAt && now - plan.lastAddAt < o.minGapS * 1000) return { ok: false, reason: 'TOO_SOON' };
  const be = plan.entry + d * spread; // group stop: break-even on the first position
  const stop = plan.stopNow != null && (plan.stopNow - be) * d > 0 ? plan.stopNow : be; // never loosen a better stop
  const stopDistance = (px - stop) * d;
  if (!(stopDistance > spread * 2)) return { ok: false, reason: 'TOO_CLOSE_TO_STOP' };
  const budget = Math.min((plan.riskAmount || 0) * o.addRiskShare, dailyRoom);
  if (!(budget > 0)) return { ok: false, reason: 'NO_RISK_ROOM' };
  const sz = sizeFor({ riskAmount: budget, stopDistance, perPoint, rules, maxOverRisk: 1 });
  if (!sz.ok) return { ok: false, reason: sz.reason };
  return { ok: true, stop, size: sz.size, risk: sz.risk, entry: px, R, addN: adds + 1 };
}
