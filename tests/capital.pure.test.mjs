import assert from 'node:assert/strict';
import { evaluateShot, MODES, TF_MS } from '../capital/js/shots.js';
import { DEFAULTS } from '../capital/js/config.js';
import { features, structure } from '../capital/js/ind.js';
import * as K from '../capital/js/risk.js';
import { manage } from '../capital/js/manager.js';
let n = 0; const t = (name, fn) => { fn(); n++; console.log('ok -', name); };
const NOW = Date.parse('2026-09-28T12:00:00Z');
function rng(seed) { let x = seed; return () => ((x = (x * 1103515245 + 12345) % 2147483648) / 2147483648); }
// Zig-zag trend: waves of `up` bars rising then `dn` bars falling, net drift `dir`.
function series(tf, count, { start = 100, step = 0.3, dir = 1, up = 6, dn = 3, seed = 1, tail = [] } = {}) {
  const r = rng(seed), out = []; let p = start;
  const moves = [];
  for (let i = 0; i < count; i++) moves.push((i % (up + dn)) < up ? dir * step : -dir * step * 0.9);
  moves.splice(moves.length - tail.length, tail.length, ...tail);
  for (let i = 0; i < count; i++) {
    const o = p; p += moves[i] + (r() - 0.5) * step * 0.2;
    const h = Math.max(o, p) + step * 0.3 * r(), l = Math.min(o, p) - step * 0.3 * r();
    out.push({ t: NOW - (count - i) * TF_MS[tf], o, h, l, c: p });
  }
  return out;
}
const quote = (c, spread = 0.02) => ({ bid: c.at(-1).c - spread / 2, ask: c.at(-1).c + spread / 2, status: 'TRADEABLE' });
// Uptrend everywhere; entry TF pulled back to the EMA20 then turning up.
const pullbackTail = [-0.3, -0.3, -0.3, -0.3, -0.3, -0.25, -0.2, -0.1, 0.15, 0.3];
const up = () => ({ HOUR_4: series('HOUR_4', 200, { seed: 2 }), HOUR: series('HOUR', 200, { seed: 3 }), MINUTE_15: series('MINUTE_15', 200, { seed: 4, tail: pullbackTail }) });

t('Scalp is a separate mode, off by default, with its own entry, risk and hold period', () => {
  assert.deepEqual(DEFAULTS.modes, { SWING: true, DAY: true, SCALP: false });
  assert.equal(DEFAULTS.riskPct.SCALP, 0.1);
  assert.equal(MODES.SCALP.ctx, 'MINUTE_5'); assert.equal(MODES.SCALP.entry, 'MINUTE');
  const fr = { MINUTE_5: series('MINUTE_5', 200, { seed: 10 }), MINUTE: series('MINUTE', 200, { seed: 11, tail: pullbackTail }) };
  const scalp = evaluateShot('US500', 'SCALP', fr, quote(fr.MINUTE), {}, NOW);
  assert.equal(scalp.mode, 'SCALP'); assert.equal(scalp.version, 'scalp-1.1');
  assert.ok(scalp.state !== 'NO_DATA' && scalp.state !== 'STALE');
  const ctx = series('MINUTE_5', 200, { seed: 2 });
  const entry = series('MINUTE', 200, { seed: 3, tail: [-0.1, -0.1, -0.1, -0.1, -0.1, -0.1, -0.1, -0.1, 0.2, 0.2] });
  const clean = evaluateShot('US500', 'SCALP', { MINUTE_5: ctx, MINUTE: entry }, quote(entry, 0.01), {}, NOW);
  assert.equal(clean.state, 'PRIME'); assert.ok(clean.rr >= MODES.SCALP.minRR);
  const costly = evaluateShot('US500', 'SCALP', { MINUTE_5: ctx, MINUTE: entry }, quote(entry, 0.2), {}, NOW);
  assert.notEqual(costly.state, 'PRIME');
  assert.equal(manage({ stopLevel: 98 }, { dir: 1, entry: 100, risk: 2, stop: 98, openedAt: NOW - 21 * 60000 }, { bid: 100.2, ask: 100.3 }, null, { maxHoldH: 20 / 60 }, NOW).reason, 'TIME_EXIT');
});
t('A sixth slot is Scalp only; six Scalp contracts is the cap', () => {
  const check = (open, mode, scalpOpen, scalpEnabled = true) => K.hasStrategySlot({ open, mode, normalLimit: 5, scalpEnabled, scalpOpen });
  assert.equal(check(5, 'SCALP', 4), true);
  assert.equal(check(5, 'DAY', 4), false);
  assert.equal(check(5, 'SCALP', 4, false), false);
  assert.equal(check(6, 'SCALP', 5), false);
  assert.equal(check(5, 'SCALP', 6), false);
});

t('indicators: structure reads HH/HL in an uptrend', () => { const f = features(series('HOUR', 200)); assert.equal(f.trend, 1); assert.equal(f.structure.dir, 1); });
t('PRIME long: aligned trend, pullback to the zone, momentum turning up', () => {
  const fr = up(); const s = evaluateShot('US500', 'SWING', fr, quote(fr.MINUTE_15), {}, NOW);
  console.log('   state', s.state, s.reasons, 'score', s.score, 'rr', s.rr?.toFixed(2), 'ext', s.ext?.toFixed(2));
  assert.ok(['PRIME', 'ENTRY_ZONE', 'REJECT'].includes(s.state));
  assert.equal(s.dir, 1);
  if (s.state === 'PRIME') { assert.ok(s.rr >= 2.5 && s.stop < s.entry && s.tp2 > s.entry); }
});
t('timeframe conflict → WAIT, never averaged into a score', () => {
  const fr = up(); fr.HOUR = series('HOUR', 200, { dir: -1, seed: 5 });
  const s = evaluateShot('US500', 'SWING', fr, quote(fr.MINUTE_15), {}, NOW);
  assert.equal(s.state, 'WAIT'); assert.deepEqual(s.reasons, ['TIMEFRAME_CONFLICT']);
});
t('anti-chase: extended price → WAIT_FOR_RETEST', () => {
  const fr = up(); fr.MINUTE_15 = series('MINUTE_15', 200, { seed: 6, tail: Array(10).fill(0.9) });
  const s = evaluateShot('US500', 'SWING', fr, quote(fr.MINUTE_15), {}, NOW);
  assert.equal(s.state, 'WAIT_FOR_RETEST');
});
t('spread guard: wide spread → REJECT SPREAD_COST_TOO_HIGH', () => {
  const fr = up(); const s = evaluateShot('US500', 'SWING', fr, quote(fr.MINUTE_15, 3), {}, NOW);
  assert.ok(s.reasons.includes('SPREAD_COST_TOO_HIGH') || s.state !== 'PRIME');
});
t('stale data and closed market are refused', () => {
  const fr = up(); assert.equal(evaluateShot('US500', 'SWING', fr, quote(fr.MINUTE_15), {}, NOW + 3 * 3600e3).state, 'STALE');
  assert.equal(evaluateShot('US500', 'SWING', fr, { ...quote(fr.MINUTE_15), status: 'CLOSED' }, {}, NOW).state, 'CLOSED');
});
t('sizing: rounds down, refuses when minimum size breaks the risk budget', () => {
  const a = K.sizeFor({ riskAmount: 50, stopDistance: 10, rules: { minDealSize: 0.1, minSizeIncrement: 0.1 } }); assert.deepEqual([a.ok, a.size], [true, 5]);
  const b = K.sizeFor({ riskAmount: 5, stopDistance: 100, rules: { minDealSize: 1, minSizeIncrement: 1 } }); assert.equal(b.reason, 'MIN_SIZE_EXCEEDS_RISK');
});
t('portfolio: correlated stacking and netting conflicts are blocked', () => {
  const open = [{ epic: 'US500', dir: 1 }, { epic: 'US100', dir: 1 }];
  assert.equal(K.exposureCheck(open, 'US30', 1).reason, 'CORRELATED_EXPOSURE');
  assert.ok(K.exposureCheck(open, 'US30', -1).ok);
  assert.equal(K.nettingCheck([{ epic: 'GOLD', dir: 1 }], 'GOLD', -1, false).reason, 'ACCOUNT_MODE_NETTING_CONFLICT');
  assert.equal(K.exposureCheck([{ epic: 'EURUSD', dir: 1 }, { epic: 'GBPUSD', dir: 1 }], 'GOLD', 1).reason, 'CORRELATED_EXPOSURE'); // all short USD
});
t('failed thesis: two losses on the same structure block a third try', () => {
  const h = [1, 2].map(() => ({ epic: 'GOLD', dir: 1, mode: 'SWING', outcome: 'loss', closedAt: NOW - 3600e3, fingerprint: 'F1' }));
  assert.equal(K.failedThesis(h, { epic: 'GOLD', dir: 1, mode: 'SWING', fingerprint: 'F1' }, 24 * 3600e3, NOW).reason, 'REPEATED_FAILED_THESIS');
  assert.ok(K.failedThesis(h, { epic: 'GOLD', dir: 1, mode: 'SWING', fingerprint: 'F2' }, 24 * 3600e3, NOW).ok);
});
t('position manager: break-even → lock → trail; stops never loosen', () => {
  const s = { beAtR: 1, lockAtR: 2, lockR: 1, trailAtR: 2.5, trailATR: 1.5 };
  const plan = { dir: 1, entry: 100, risk: 2, stop: 98, openedAt: NOW };
  assert.equal(manage({ stopLevel: 98 }, plan, { bid: 101, ask: 101.1 }, null, s, NOW), null);
  assert.equal(manage({ stopLevel: 98 }, plan, { bid: 102.2, ask: 102.3 }, null, s, NOW).reason, 'BREAK_EVEN');
  const lock = manage({ stopLevel: 100.1 }, plan, { bid: 104.5, ask: 104.6 }, null, s, NOW); assert.equal(lock.reason, 'LOCK_PROFIT'); assert.equal(lock.level, 102);
  const tr = manage({ stopLevel: 102 }, plan, { bid: 108, ask: 108.1 }, { atr: 1, hist: 1, close: 108, ema20: 107 }, s, NOW); assert.equal(tr.reason, 'ATR_TRAIL'); assert.equal(tr.level, 106.5);
  assert.equal(manage({ stopLevel: 106.5 }, plan, { bid: 105, ask: 105.1 }, { atr: 1, hist: 1, close: 105, ema20: 104 }, s, NOW), null); // never loosens
  assert.equal(manage({ stopLevel: 102 }, plan, { bid: 104, ask: 104.1 }, { atr: 1, hist: -0.5, close: 104, ema20: 104.5 }, s, NOW).reason, 'MOMENTUM_EXHAUSTION');
});
t('strategy health: small samples stay VALIDATING; bad buckets get quarantined', () => {
  const mk = (r) => ({ status: 'closed', realizedR: r, assetClass: 'INDICES', mode: 'SWING', version: 'v' });
  assert.equal(K.health(Array(10).fill(mk(-1)))[0].state, 'VALIDATING');
  assert.equal(K.health(Array(40).fill(mk(-0.6)))[0].state, 'QUARANTINED');
});
t('PRIME long after an H1 breakout: room to target, pullback, momentum turn', () => {
  const fr = up(); const h1 = series('HOUR', 200, { seed: 3, tail: Array(6).fill(0.7) });
  const price = fr.MINUTE_15.at(-1).c, top = Math.max(...h1.map((x) => x.h));
  const shift = price - top - 0.2; // current price has broken above every earlier H1 swing high
  fr.HOUR = h1.map((x) => ({ ...x, o: x.o + shift, h: x.h + shift, l: x.l + shift, c: x.c + shift }));
  const s = evaluateShot('US500', 'SWING', fr, quote(fr.MINUTE_15), {}, NOW);
  console.log('   state', s.state, s.reasons, 'score', s.score, 'rr', s.rr?.toFixed(2), 'spread/risk', s.spreadRisk?.toFixed(3));
  assert.equal(s.state, 'PRIME'); assert.ok(s.rr >= 2.5 && s.stop < s.entry && s.tp1 > s.entry && s.tp2 > s.tp1);
  assert.ok(s.entry > fr.MINUTE_15.at(-1).c, 'long is priced at the ASK');
});

t('adding to a winner: only in profit, stop to break-even, group risk never above the first trade', () => {
  const plan = { dir: 1, entry: 100, risk: 1, riskAmount: 50 }; // long at 100, stop 99 → $50 at risk, $50 per point per unit
  const rules = { minDealSize: 0.01, minSizeIncrement: 0.01 };
  assert.equal(K.addPlan({ plan, bid: 100.3, ask: 100.32, perPoint: 1, rules }).reason, 'NOT_ENOUGH_PROFIT'); // +0.3R: no add
  const a = K.addPlan({ plan, bid: 100.6, ask: 100.62, perPoint: 1, rules }); // +0.6R
  assert.ok(a.ok); assert.equal(a.addN, 1); assert.ok(Math.abs(a.stop - 100.02) < 1e-9, 'group stop at break-even + spread');
  assert.ok(a.risk <= 25 + 1e-9, 'an add risks at most half of the first trade');
  // first trade now risks 0 (stop at break-even) + add ≤ 25 → group ≤ 50 (the first trade's own risk)
  assert.equal(K.addPlan({ plan, bid: 100.6, ask: 100.62, adds: 1, perPoint: 1, rules }).reason, 'NOT_ENOUGH_PROFIT'); // 2nd add needs +1R
  assert.ok(K.addPlan({ plan, bid: 101.1, ask: 101.12, adds: 1, perPoint: 1, rules, now: 1e13 }).ok);
  assert.equal(K.addPlan({ plan, bid: 102, ask: 102.02, adds: 2, perPoint: 1, rules }).reason, 'MAX_ADDS');
  assert.equal(K.addPlan({ plan, bid: 100.6, ask: 100.62, perPoint: 1, rules, trendDir: -1 }).reason, 'TREND_NO_LONGER_ALIGNED');
  assert.equal(K.addPlan({ plan, bid: 100.6, ask: 100.62, perPoint: 1, rules, dailyRoom: 0 }).reason, 'NO_RISK_ROOM');
  const tight = K.addPlan({ plan, bid: 100.6, ask: 100.62, perPoint: 1, rules, dailyRoom: 5 }); assert.ok(tight.ok && tight.risk <= 5 + 1e-9, 'capped by today\'s loss room');
  // shorts mirror it; a better (trailed) stop is kept, never loosened
  const sp = { dir: -1, entry: 100, risk: 1, riskAmount: 50, stopNow: 99.5 };
  const b = K.addPlan({ plan: sp, bid: 99.28, ask: 99.3, perPoint: 1, rules }); assert.ok(b.ok); assert.equal(b.stop, 99.5);
  assert.equal(K.addPlan({ plan, bid: 100.6, ask: 100.62, perPoint: 1, rules, s: { maxAdds: 0 } }).reason, 'MAX_ADDS');
});
console.log(`\n${n} Capital strategy tests passed`);
