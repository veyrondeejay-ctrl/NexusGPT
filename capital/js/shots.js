// NEXUS SHOTS — proposes opportunities; validators and the risk engine decide what is executable.
import { features } from './ind.js';

export const STRATEGY_VERSION = 'shots-1.2';
export const MODES = {
  SWING: { ctx: 'HOUR_4', setup: 'HOUR', entry: 'MINUTE_15', minRR: 2.5, maxHoldH: null },
  DAY: { ctx: 'MINUTE_15', setup: 'MINUTE_5', entry: 'MINUTE', minRR: 1.8, maxHoldH: 6 },
  SCALP: { ctx: 'MINUTE_5', setup: 'MINUTE', entry: 'MINUTE', minRR: 1.4, maxHoldH: 35 / 60, version: 'scalp-1.1' },
};
export const TF_MS = { MINUTE: 60e3, MINUTE_5: 300e3, MINUTE_15: 900e3, MINUTE_30: 1800e3, HOUR: 3600e3, HOUR_4: 14400e3, DAY: 86400e3 };

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

// frames: { [resolution]: candles[] } ; quote: { bid, ask, status } ; opts: thresholds
export function evaluateShot(epic, mode, frames, quote, opts = {}, now = Date.now()) {
  const M = MODES[mode];
  const o = { chaseATR: 1.0, deepATR: 1.6, maxSpreadRisk: 0.15, minScore: 70, stopMinATR: 1.0, stopMaxATR: 3.0, ...opts };
  if (mode === 'SCALP') { o.maxSpreadRisk = Math.min(o.maxSpreadRisk, 0.14); o.minScore = Math.max(o.minScore, 70); o.stopMinATR = 1.2; o.stopMaxATR = 2.5; }
  const sameSetup = M.setup === M.entry; // SCALP: use ctx (5m) for structure/regime/swings instead of noisy 1m entry candles
  const base = { id: `${epic}|${mode}`, epic, mode, version: M.version || STRATEGY_VERSION, at: now, tfs: [M.ctx, M.setup, M.entry] };
  const cc = frames[M.ctx], sc = frames[M.setup], ec = frames[M.entry];
  if (!cc || !sc || !ec || cc.length < 60 || sc.length < 60 || ec.length < 60) return { ...base, state: 'NO_DATA', reasons: ['Loading candles'] };
  if (now - ec.at(-1).t > 3 * TF_MS[M.entry] + 60e3) return { ...base, state: 'STALE', reasons: ['Entry candles are stale (market closed or feed paused)'] };
  if (quote?.status && quote.status !== 'TRADEABLE') return { ...base, state: 'CLOSED', reasons: [`Market ${quote.status.toLowerCase()}`] };

  const C = features(cc), S = features(sc), E = features(ec);
  const ref = sameSetup ? C : S;
  const d = C.trend;
  const common = { ...base, ctx: C, setup: S, entryF: E, regime: ref.regime };
  if (!d) return { ...common, state: 'IDLE', dir: 0, reasons: [`No ${M.ctx.replace('_', ' ')} trend`] };
  const dirTxt = d > 0 ? 'LONG' : 'SHORT';

  // 1) Timeframe hierarchy: context and setup must agree — no averaging a conflict into a score.
  // When setup === entry (SCALP), requiring 1m trend to stay intact during a 1m pullback contradicts entry timing,
  // so verify higher-timeframe (context) structure instead.
  if (sameSetup) {
    if (C.structure.dir === -d) return { ...common, dir: d, state: 'WAIT', reasons: ['TIMEFRAME_CONFLICT'], note: `${M.ctx} ${dirTxt} vs structure (${C.structure.label})` };
  } else if (S.trend !== d || S.structure.dir === -d) {
    return { ...common, dir: d, state: 'WAIT', reasons: ['TIMEFRAME_CONFLICT'], note: `${M.ctx} ${dirTxt} vs ${M.setup} ${S.trend > 0 ? 'bullish' : S.trend < 0 ? 'bearish' : 'flat'} (${S.structure.label})` };
  }
  // 2) Regime: trend-following needs a market that is actually trending.
  if (ref.regime === 'RANGING') return { ...common, dir: d, state: 'WAIT', reasons: ['REGIME_NOT_TRENDING'], note: `${sameSetup ? M.ctx : M.setup} efficiency ${ref.er.toFixed(2)}` };

  // 3) Location / anti-chase on the entry timeframe.
  // Location uses the LIVE mid price, not the last candle close.
  const livePx = quote?.bid != null && quote?.ask != null ? (quote.bid + quote.ask) / 2 : E.close;
  const ext = ((livePx - E.ema20) * d) / (E.atr || 1);
  if (ext > o.chaseATR) return { ...common, dir: d, state: 'WAIT_FOR_RETEST', ext, reasons: ['PRICE_EXTENDED'], note: `${ext.toFixed(2)} ATR beyond the entry zone — no chasing` };
  if (ext < -o.deepATR) return { ...common, dir: d, state: 'WATCH', ext, reasons: ['PULLBACK_TOO_DEEP'] };

  // 4) Momentum recovery in the trade direction.
  // "Momentum recovers" = turning, not already positive: a lagging MACD sign would only confirm
  // after price had left the entry zone, making the anti-chase rule block every entry.
  const histTurn = (E.hist - E.histPrev) * d > 0;
  const rsiOk = d > 0 ? E.rsi > 45 && E.rsi > E.rsiPrev : E.rsi < 55 && E.rsi < E.rsiPrev;
  const prev = ec.at(-2), last = ec.at(-1);
  const reclaim = d > 0 ? Math.max(last.c, livePx) > prev.h : Math.min(last.c, livePx) < prev.l;
  const votes = (histTurn ? 1 : 0) + (rsiOk ? 1 : 0) + (reclaim ? 1 : 0);
  const momentum = votes === 3 ? 1 : votes === 2 ? 0.5 : 0;

  // 5) Executable economics: LONG at ASK, SHORT at BID.
  const bid = quote?.bid ?? E.close, ask = quote?.ask ?? E.close;
  const entry = d > 0 ? ask : bid, spread = Math.max(0, ask - bid);
  const recent = ec.slice(-12);
  const structural = d > 0 ? Math.min(...recent.map((x) => x.l)) - 0.25 * E.atr : Math.max(...recent.map((x) => x.h)) + 0.25 * E.atr;
  let risk = Math.abs(entry - structural);
  risk = clamp(risk, o.stopMinATR * E.atr, o.stopMaxATR * E.atr);
  const stop = entry - d * risk;
  // Target: nearest opposing swing level that actually offers >= minRR after padding; otherwise a measured move.
  // (Previously using opp[0] let minor pullback swings reject valid trend continuations with RR_TOO_LOW.)
  const opp = (d > 0 ? ref.structure.highs : ref.structure.lows).map((x) => x.price).filter((p) => (p - entry) * d > 0).sort((a, b) => (a - b) * d);
  const nearest = opp[0];
  const pad = 0.1 * ref.atr;
  const farEnough = opp.find((p) => Math.abs(p - entry) - pad >= M.minRR * risk);
  const measured = entry + d * risk * (M.minRR + (mode === 'SCALP' ? 0.4 : 0.5));
  const target = farEnough != null ? farEnough - d * pad : measured;
  const rrToNearest = nearest != null ? Math.abs(nearest - entry) / risk : null;
  const tp1 = entry + d * risk;
  const tp2 = target;
  const rr = tp2 != null ? Math.abs(tp2 - entry) / risk : 0;
  const tp3 = tp2 != null ? entry + d * risk * (rr + 1.5) : null;
  const spreadRisk = spread / risk;
  const breakevenP = 1 / (1 + rr);

  // 6) Transparent score.
  const comp = {
    trend: C.trend === d && (sameSetup || S.trend === d) ? 25 : 0,
    structure: ref.structure.dir === d ? 20 : 10,
    momentum: Math.round(momentum * 15),
    location: ext <= 0.5 && ext >= -1.0 ? 15 : Math.round(15 * clamp(1 - Math.abs(ext - 0.25) / 1.5, 0, 1)),
    volatility: E.volRatio >= 0.6 && E.volRatio <= 1.8 ? 10 : 4,
    rr: Math.round(clamp(rr / (M.minRR * 1.6), 0, 1) * 15),
  };
  const score = Object.values(comp).reduce((a, b) => a + b, 0);
  const plan = { dir: d, dirTxt, entry, stop, risk, tp1, tp2, tp3, rr, spread, spreadRisk, breakevenP, ext, atr: E.atr, score, comp, rrToNearest };

  const blockers = [];
  if (target == null) blockers.push('RR_TOO_LOW');
  else if (rr < M.minRR) blockers.push('RR_TOO_LOW');
  if (spreadRisk > o.maxSpreadRisk) blockers.push('SPREAD_COST_TOO_HIGH');
  if (score < o.minScore) blockers.push('SCORE_BELOW_THRESHOLD');
  if (blockers.length) return { ...common, ...plan, state: 'REJECT', reasons: blockers, note: blockers.includes('RR_TOO_LOW') && rrToNearest != null ? `Opposing ${sameSetup ? M.ctx : M.setup} level only ${rrToNearest.toFixed(1)}R away` : undefined };
  if (momentum < 1) return { ...common, ...plan, state: 'ENTRY_ZONE', reasons: ['AWAITING_MOMENTUM_CONFIRMATION'] };
  return {
    ...common, ...plan, state: 'PRIME', reasons: [`${dirTxt} · ${sameSetup ? M.ctx : `${M.ctx}/${M.setup}`} aligned · ${ref.structure.label} · momentum recovering · ${rr.toFixed(1)}R after spread`],
    fingerprint: `${epic}|${mode}|${d}|${(ref.structure.lastLow ?? 0).toPrecision(6)}|${(ref.structure.lastHigh ?? 0).toPrecision(6)}`,
  };
}
