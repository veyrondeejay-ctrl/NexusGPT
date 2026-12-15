import test from 'node:test';
import assert from 'node:assert/strict';
import { wilson, shrink, decimalsFromPip, lastDigit, percentile, maxDrawdown, ceil2 } from '../js/stats.js';
import { buildSpecs, evaluateSymbol, scoreCandidate, classify, resolveOutcome, digitWins, moveCounts, provisionalRatio, multipleTestingZ } from '../js/analysis.js';
import { createRiskState, nextStake, checkEntry, applyEntry, applySettlement, recoveryLadder, roomToStop } from '../js/risk.js';
import { toCSV, csvEscape } from '../js/csv.js';
import { summarize, calibration, dailyPL } from '../js/perf.js';
import { DEFAULT_SETTINGS } from '../js/config.js';

const S = (o = {}) => ({ ...DEFAULT_SETTINGS, ...o });

test('pip size and last digit keep trailing zeros', () => {
  assert.equal(decimalsFromPip(0.01), 2);
  assert.equal(decimalsFromPip(0.001), 3);
  assert.equal(decimalsFromPip(2), 2);
  assert.equal(lastDigit(1234.5, 2), 0);
  assert.equal(lastDigit(1234.57, 2), 7);
  assert.equal(lastDigit(9691.1, 3), 0);
});

test('wilson interval brackets the proportion', () => {
  const w = wilson(55, 100);
  assert.ok(w.lo < 0.55 && w.hi > 0.55);
  assert.ok(Math.abs(w.lo - 0.452) < 0.01);
  assert.equal(shrink(0, 0, 0.5, 400), 0.5);
});

test('percentile, drawdown, ceil2', () => {
  assert.equal(percentile([1, 2, 3, 4, 5], 50), 3);
  assert.equal(maxDrawdown([1, -2, -1, 3]), 3);
  assert.equal(ceil2(0.7181), 0.72);
  assert.equal(ceil2(0.72), 0.72);
});

test('spec catalogue covers all families', () => {
  const specs = buildSpecs(S());
  assert.equal(specs.filter((s) => s.family === 'risefall').length, 6);
  assert.equal(specs.filter((s) => s.family === 'evenodd').length, 2);
  assert.equal(specs.filter((s) => s.family === 'overunder').length, 14);
  assert.equal(specs.filter((s) => s.family === 'matchdiff').length, 20);
  assert.ok(specs.every((s) => s.p0 > 0 && s.p0 < 1));
  const only = buildSpecs(S({ families: { evenodd: true } }));
  assert.equal(only.length, 2);
});

test('digit conditions', () => {
  assert.ok(digitWins('DIGITOVER', '5', 6));
  assert.ok(!digitWins('DIGITOVER', '5', 5));
  assert.ok(digitWins('DIGITUNDER', '5', 4));
  assert.ok(digitWins('DIGITDIFF', '3', 4));
  assert.ok(!digitWins('DIGITMATCH', '3', 4));
});

function rngBuf(n, seed = 7) {
  let x = seed; const r = () => ((x = (x * 1103515245 + 12345) % 2147483648) / 2147483648);
  const quotes = [], digits = []; let q = 1000;
  for (let i = 0; i < n; i++) { q = Math.round((q + (r() - 0.5)) * 100) / 100; quotes.push(q); digits.push(lastDigit(q, 2)); }
  return { base: 0, quotes, digits };
}

test('fair data never clears the corrected edge gate across 15 symbols', () => {
  const specs = buildSpecs(S());
  const z = multipleTestingZ(specs.length * 15);
  assert.ok(z > 3.4 && z < 3.8);
  let ready = 0;
  for (let sym = 0; sym < 60; sym++) {
    const stats = evaluateSymbol(rngBuf(1100, 11 + sym * 97), specs);
    for (const st of stats) {
      const c = { ...scoreCandidate(st, provisionalRatio(st.spec), z), provisional: false };
      assert.ok(c.quality >= 0 && c.quality <= 100);
      if (classify(c, { requireEdge: true, qualityThreshold: 75, minEdgePct: 0.5 }).state === 'READY') ready++;
    }
  }
  assert.equal(ready, 0, 'random data must not look like an edge');
});

test('a strong persistent bias is detected', () => {
  const quotes = [], digits = [];
  for (let i = 0; i < 1100; i++) { const d = i % 10 < 7 ? 8 : i % 10; quotes.push(1000 + i + d / 100); digits.push(d); }
  const spec = buildSpecs(S({ families: { overunder: true } })).find((s) => s.type === 'DIGITOVER' && s.barrier === '7');
  const [st] = evaluateSymbol({ base: 0, quotes, digits }, [spec]);
  const c = scoreCandidate(st, provisionalRatio(spec), multipleTestingZ(630));
  assert.ok(c.quality >= 90, `quality ${c.quality}`);
  assert.ok(c.edge > 0.2);
  assert.equal(classify({ ...c, provisional: false }, { requireEdge: true, qualityThreshold: 75, minEdgePct: 0.5 }).state, 'READY');
  assert.equal(classify({ ...c, provisional: true }, { requireEdge: true, qualityThreshold: 75, minEdgePct: 0.5 }).state, 'WATCH');
});

test('evidence mode uses the percentile gate', () => {
  const c = { quality: 60, sample: 1000, edgeCons: -0.03 };
  assert.equal(classify(c, { requireEdge: false, warm: true, evidenceThreshold: 55, evidenceFloor: 35 }).state, 'READY');
  assert.equal(classify(c, { requireEdge: false, warm: true, evidenceThreshold: 65, evidenceFloor: 35 }).state, 'WATCH');
  assert.equal(classify(c, { requireEdge: false, warm: false, evidenceThreshold: 10, evidenceFloor: 35 }).state, 'WATCH');
});

test('rise/fall move counts and outcome resolution', () => {
  const quotes = [1, 2, 3, 2, 5, 5, 4];
  const m = moveCounts(quotes, 1, 100);
  assert.deepEqual([m.up, m.down, m.n], [3, 2, 6]);
  const spec = { family: 'risefall', type: 'CALL', duration: 1 };
  const buf = { base: 10, quotes, digits: quotes.map((q) => q % 10) };
  assert.equal(resolveOutcome(spec, buf, 10), true);   // entry idx1=2 exit idx2=3
  assert.equal(resolveOutcome(spec, buf, 12), true);   // entry 2 -> exit 5
  assert.equal(resolveOutcome(spec, buf, 15), null);   // exit beyond buffer
  const dspec = { family: 'evenodd', type: 'DIGITEVEN', duration: 1 };
  assert.equal(resolveOutcome(dspec, buf, 10), false); // exit digit 3
});

test('recovery stake recovers losses plus base profit', () => {
  const st = S({ recoveryEnabled: true, recoveryMode: 'smart', recoveryMaxSteps: 3 });
  const rs = createRiskState();
  rs.recoveryLoss = 0.35;
  const n = nextStake(st, rs, { profitRatio: 0.95 });
  assert.equal(n.stake, 0.72);
  assert.equal(n.step, 1);
  rs.recoveryStep = 3;
  assert.equal(nextStake(st, rs, { profitRatio: 0.95 }).resetRecovery, true);
  assert.equal(nextStake(S(), createRiskState(), {}).stake, 0.35);
});

test('ladder shows the -5 stop is exceeded on the 4th consecutive loss', () => {
  const st = S({ recoveryEnabled: true, recoveryMaxSteps: 10 });
  const { rows, lossesBeforeStop } = recoveryLadder(st, 0.95);
  assert.equal(lossesBeforeStop, 3);
  assert.deepEqual(rows.slice(0, 4).map((r) => r.stake), [0.35, 0.72, 1.48, 3.04]);
});

test('entry checks honour slots, trade cap and stop-loss room', () => {
  const st = S();
  const rs = createRiskState();
  assert.ok(checkEntry(st, rs, 0.35, 0).ok);
  assert.equal(checkEntry(st, rs, 0.35, st.maxConcurrent ?? st.slots ?? 4).reason, 'slots_full');
  rs.sessionPL = -4.8;
  assert.equal(checkEntry(st, rs, 0.35, 0).reason, 'stop_loss_room');
  rs.sessionPL = -4; applyEntry(rs, 0.35); applyEntry(rs, 0.35);
  assert.equal(roomToStop(st, rs), 0.3);
});

test('settlement triggers target, stop and profit lock', () => {
  const st = S();
  let rs = createRiskState();
  applyEntry(rs, 5); assert.equal(applySettlement(st, rs, { profit: 10.2, stake: 5 }), 'target');
  rs = createRiskState(); applyEntry(rs, 5); assert.equal(applySettlement(st, rs, { profit: -5, stake: 5 }), 'stop_loss');
  rs = createRiskState(); rs.sessionPL = 6.5; rs.peak = 6.5; applyEntry(rs, 4);
  assert.equal(applySettlement(st, rs, { profit: -4, stake: 4 }), 'profit_lock');
  rs = createRiskState();
  for (let i = 0; i < st.lossStreakStop - 1; i++) { applyEntry(rs, 0.35); assert.equal(applySettlement(st, rs, { profit: -0.35, stake: 0.35 }), null); }
  applyEntry(rs, 0.35); assert.equal(applySettlement(st, rs, { profit: -0.35, stake: 0.35 }), 'loss_streak');
});

test('csv escaping and summary maths', () => {
  assert.equal(csvEscape('a,b'), '"a,b"');
  assert.equal(csvEscape('say "hi"'), '"say ""hi"""');
  const csv = toCSV([{ a: 1, b: 'x,y' }], ['a', 'b']);
  assert.equal(csv, 'a,b\n1,"x,y"');
  const trades = [
    { status: 'won', profit: 0.33, stake: 0.35, settled_at: '2026-09-25T10:00:00Z', account_type: 'demo', est_win_pct: 50, breakeven_pct: 51 },
    { status: 'lost', profit: -0.35, stake: 0.35, settled_at: '2026-09-25T10:01:00Z', account_type: 'demo', est_win_pct: 50, breakeven_pct: 51 },
    { status: 'open', profit: 0, stake: 0.35, account_type: 'demo' },
  ];
  const s = summarize(trades);
  assert.equal(s.count, 2); assert.equal(s.open, 1); assert.equal(s.net, -0.02); assert.equal(s.winRate, 0.5);
  const cal = calibration([{ quality: 80, pHat: 0.5, breakeven: 0.51, won: true }, { quality: 82, pHat: 0.5, breakeven: 0.51, won: false }]);
  assert.equal(cal.find((c) => c.key === '70–85').n, 2);
  assert.equal(dailyPL(trades).size, 1);
});
