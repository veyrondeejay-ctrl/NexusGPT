import assert from 'node:assert/strict';
import { DEFAULT_SETTINGS } from '../js/config.js';
import * as R from '../js/risk.js';
import * as S from '../js/stats.js';
import * as A from '../js/analysis.js';
import { toCSV, csvEscape } from '../js/csv.js';
import { summarize, calibration, dailyPL } from '../js/perf.js';
let n=0; const t=(name,fn)=>{fn(); n++; console.log('ok -',name);};

t('stats basics', ()=>{
  assert.equal(S.round2(0.1+0.2),0.3); assert.equal(S.ceil2(0.3325/0.95),0.35);
  assert.equal(S.decimalsFromPip(0.01),2); assert.equal(S.decimalsFromPip(3),3); assert.equal(S.decimalsFromPip(0.001),3);
  assert.equal(S.lastDigit(1234.5,2),0); assert.equal(S.lastDigit(1234.57,2),7);
  const w=S.wilson(50,100); assert.ok(w.lo<0.5&&w.hi>0.5);
  assert.equal(S.maxDrawdown([1,-2,-1,3]),3);
});

t('risk: stop loss room and entry checks', ()=>{
  const st={...DEFAULT_SETTINGS}; const rs=R.createRiskState();
  assert.equal(R.roomToStop(st,rs),5);
  R.applyEntry(rs,0.35); R.applyEntry(rs,0.35);
  assert.equal(R.roomToStop(st,rs),4.3);
  assert.equal(R.checkEntry(st,rs,0.35,4).reason,'slots_full');
  rs.sessionPL=-4.5; assert.equal(R.checkEntry(st,rs,0.35,2).reason,'stop_loss_room');
});

t('risk: settlement stops', ()=>{
  const st={...DEFAULT_SETTINGS}; let rs=R.createRiskState();
  R.applyEntry(rs,5); assert.equal(R.applySettlement(st,rs,{profit:10.2,stake:5}),'target');
  rs=R.createRiskState(); R.applyEntry(rs,5); assert.equal(R.applySettlement(st,rs,{profit:-5,stake:5}),'stop_loss');
  rs=R.createRiskState(); rs.sessionPL=5.8; rs.peak=6.5; R.applyEntry(rs,3);
  assert.equal(R.applySettlement(st,rs,{profit:-2,stake:3}),'profit_lock'); // 3.8 < 60% of 6.5
  rs=R.createRiskState(); let stop=null;
  for(let i=0;i<8;i++){R.applyEntry(rs,0.35); stop=R.applySettlement({...st,stopLoss:50},rs,{profit:-0.35,stake:0.35});}
  assert.equal(stop,'loss_streak');
});

t('risk: smart recovery ladder at $0.35 hits -$5 within 4 losses', ()=>{
  const st={...DEFAULT_SETTINGS,recoveryEnabled:true,recoveryMaxSteps:10};
  const lad=R.recoveryLadder(st,0.95);
  console.log('   ladder', lad.rows.slice(0,5).map(r=>`${r.stake}/${r.cumulative}`).join('  '));
  assert.equal(lad.lossesBeforeStop,3);
  // one win after a loss recovers the loss plus base profit
  const rs=R.createRiskState(); R.applyEntry(rs,0.35); R.applySettlement(st,rs,{profit:-0.35,stake:0.35});
  const nx=R.nextStake(st,rs,{profitRatio:0.95}); assert.equal(nx.step,1);
  assert.ok(nx.stake*0.95 >= 0.35+0.35*0.95-0.011);
});

t('analysis: digit wins and specs', ()=>{
  assert.ok(A.digitWins('DIGITOVER','5',6)); assert.ok(!A.digitWins('DIGITOVER','5',5));
  assert.ok(A.digitWins('DIGITDIFF','3',4)); assert.ok(A.digitWins('DIGITEVEN',null,0));
  const specs=A.buildSpecs(DEFAULT_SETTINGS); assert.equal(specs.length,6+2+14+20+8); assert.equal(specs.filter(x=>x.family==='accu').length,8);
  assert.equal(new Set(specs.map(s=>s.key)).size,specs.length);
});

t('analysis: fair RNG rarely produces confirmed edge (strict mode)', ()=>{
  // simulate uniform digits and random walk; count READY in strict mode
  let seed=7; const rnd=()=>((seed=(seed*1103515245+12345)%2147483648)/2147483648);
  const quotes=[],digits=[]; let q=1000;
  for(let i=0;i<1200;i++){ q+= (rnd()-0.5); quotes.push(q); digits.push(Math.floor(rnd()*10)); }
  const specs=A.buildSpecs(DEFAULT_SETTINGS);
  const stats=A.evaluateSymbol({quotes,digits},specs);
  let ready=0, maxQ=0;
  for(const st of stats){ const c=A.scoreCandidate(st,A.provisionalRatio(st.spec)*0.99); c.provisional=false;
    maxQ=Math.max(maxQ,c.quality);
    if(A.classify(c,{requireEdge:true,qualityThreshold:75,minEdgePct:0.5}).state==='READY') ready++; }
  console.log('   strict READY on fair data:',ready,' max quality:',maxQ);
  assert.ok(ready<=1);
});

t('analysis: resolveOutcome convention', ()=>{
  const buf={base:0,quotes:[1,2,3,2],digits:[1,2,3,2]};
  assert.equal(A.resolveOutcome({family:'risefall',type:'CALL',duration:1},buf,0),true); // entry idx1=2, exit idx2=3
  assert.equal(A.resolveOutcome({family:'risefall',type:'CALL',duration:2},buf,0),false);
  assert.equal(A.resolveOutcome({family:'evenodd',type:'DIGITEVEN',barrier:null,duration:1},buf,2),null);
});

t('csv + perf', ()=>{
  assert.equal(csvEscape('a,b'),'"a,b"'); assert.equal(csvEscape('x"y'),'"x""y"');
  const trades=[{status:'won',profit:0.33,stake:0.35,settled_at:'2026-09-25T10:00:00Z',account_type:'demo',est_win_pct:50,breakeven_pct:51},
                {status:'lost',profit:-0.35,stake:0.35,settled_at:'2026-09-25T10:01:00Z',account_type:'demo',est_win_pct:50,breakeven_pct:51}];
  const s=summarize(trades); assert.equal(s.count,2); assert.equal(s.net,-0.02); assert.equal(s.winRate,0.5);
  assert.ok(toCSV(trades).split('\n').length===3);
  assert.equal(calibration([{quality:80,pHat:.55,breakeven:.51,won:true}]).find(r=>r.n).observed,1);
  assert.equal([...dailyPL(trades).values()][0].demo,-0.02);
});
t('rise/fall uses non-overlapping windows', () => {
  const q = Array.from({ length: 1001 }, (_, i) => i); // strictly rising
  const m = A.moveCounts(q, 5, 1000); assert.equal(m.n, 200); assert.equal(m.up, 200);
  const m1 = A.moveCounts(q, 1, 1000); assert.equal(m1.n, 1000);
});
t('fair random walk: rise/fall quality stays modest across many seeds', () => {
  let worst = 0;
  for (let seed = 1; seed <= 40; seed++) {
    let x = seed * 7919; const rnd = () => ((x = (x * 1103515245 + 12345) % 2147483648) / 2147483648);
    const quotes = [], digits = []; let q = 1000;
    for (let i = 0; i < 1200; i++) { q += rnd() - 0.5; quotes.push(q); digits.push(Math.floor(rnd() * 10)); }
    for (const st of A.evaluateSymbol({ quotes, digits }, A.buildSpecs(DEFAULT_SETTINGS).filter((s) => s.family === 'risefall'))) {
      const c = A.scoreCandidate(st, 1.95); worst = Math.max(worst, c.edgeCons);
    }
  }
  console.log('   worst conservative edge on fair data:', (worst * 100).toFixed(2) + '%');
  assert.ok(worst * 100 < 0.5, 'strict gate (0.5%) must not pass on fair data');
});
import { ProofBook, zCorrected } from '../js/proof.js';
t('proof book: fair odds never get proven; real edge does', () => {
  let x = 99; const rnd = () => ((x = (x * 1103515245 + 12345) % 2147483648) / 2147483648);
  const spec = { key: 'CALL|-|1', label: 'Rise 1t', family: 'risefall', p0: 0.5 };
  let falseProofs = 0;
  for (let trial = 0; trial < 400; trial++) {
    const pb = new ProofBook({ window: 200 });
    for (let i = 0; i < 200; i++) pb.record(spec, rnd() < 0.5, 1.95);
    if (pb.stats(spec.key, { conf: 95, minN: 60, z: zCorrected(95, 8) }).proven) falseProofs++;
  }
  console.log('   false proofs on fair Rise/Fall (400 trials, 95% corrected for 8 setups):', falseProofs);
  assert.ok(falseProofs <= 6);
  assert.ok(Math.abs(zCorrected(95, 1) - 1.6449) < 1e-3 && Math.abs(zCorrected(95, 8) - 2.4977) < 2e-3);
  const pb = new ProofBook({ window: 200 });
  for (let i = 0; i < 200; i++) pb.record(spec, rnd() < 0.62, 1.95);
  assert.equal(pb.stats(spec.key, { conf: 95, minN: 60, z: zCorrected(95, 8) }).status, 'PROVEN');
  // demotion: a run of losses rolls the record below break-even
  for (let i = 0; i < 120; i++) pb.record(spec, rnd() < 0.40, 1.95);
  assert.notEqual(pb.stats(spec.key, { conf: 95, minN: 60 }).status, 'PROVEN');
});
t('fresh live evidence can prove a setup that history did not find (strict test, no permanent veto)', () => {
  let x = 7; const rnd = () => ((x = (x * 1103515245 + 12345) % 2147483648) / 2147483648);
  const spec = { key: 'CALL|-|3', label: 'Rise 3t', family: 'risefall', p0: 0.5 };
  const pb = new ProofBook({ window: 200 });
  for (let i = 0; i < 400; i++) pb.record(spec, rnd() < 0.49, 1.95, 0, spec.key, 'hist'); // history: nothing there
  const opts = { conf: 95, minN: 60, z: zCorrected(95, 8), confirmN: 30 };
  assert.equal(pb.stats(spec.key, opts).proven, false);
  for (let i = 0; i < 60; i++) pb.record(spec, rnd() < 0.5, 1.95); // live, fair: still not proven
  assert.equal(pb.stats(spec.key, opts).proven, false);
  for (let i = 0; i < 200; i++) pb.record(spec, rnd() < 0.68, 1.95); // live, strong and sustained
  const st = pb.stats(spec.key, opts);
  assert.equal(st.status, 'PROVEN'); assert.equal(st.stage, 'live-proven');
  // fair live data on top of empty history must (almost) never pass
  let falseProofs = 0;
  for (let trial = 0; trial < 300; trial++) {
    const b = new ProofBook({ window: 200 });
    for (let i = 0; i < 300; i++) b.record(spec, rnd() < 0.5, 1.95, 0, spec.key, 'hist');
    for (let i = 0; i < 200; i++) b.record(spec, rnd() < 0.5, 1.95);
    if (b.stats(spec.key, opts).proven) falseProofs++;
  }
  console.log('   false live proofs on fair data (300 trials):', falseProofs);
  assert.ok(falseProofs <= 5);
});
globalThis.localStorage ||= { m: new Map(), getItem(k) { return this.m.get(k) ?? null; }, setItem(k, v) { this.m.set(k, String(v)); }, removeItem(k) { this.m.delete(k); } };
const { sanitize } = await import('../js/settings.js');
t('digit contracts at several lengths get their own setups and names; settings migrate', () => {
  const one = A.buildSpecs(DEFAULT_SETTINGS), two = A.buildSpecs({ ...DEFAULT_SETTINGS, digitDurations: [1, 3] });
  const digit = (l) => l.filter((x) => ['evenodd', 'overunder', 'matchdiff'].includes(x.family));
  assert.equal(digit(two).length, digit(one).length * 2);
  assert.ok(two.some((x) => x.key === 'DIGITEVEN|-|3' && x.label === 'Even 3t') && two.some((x) => x.key === 'DIGITEVEN|-|1' && x.label === 'Even'));
  assert.equal(new Set(two.map((x) => x.key)).size, two.length, 'keys unique');
  const old = sanitize({ digitDuration: 3, probation: true, probationOnReal: false, seedPages: 2 });
  assert.deepEqual(old.digitDurations, [3]); assert.equal(old.probation, false); assert.equal(old.probationOnReal, false); assert.equal(old.strategyProof, true); // v2.10: unproven = shadow only assert.equal(old.probationPerHour, 60); assert.equal(old.seedPages, 4);
  const cur = sanitize({ ...old, probation: true, probationOnReal: false }); // after migrating, the user's own choice sticks
  assert.equal(cur.probation, true); assert.equal(cur.probationOnReal, false);
});
const ST = await import('../js/strategies.js');
t('strategies: fair random ticks rarely agree; a planted pattern is found and confirmed on unseen ticks', () => {
  let x = 91; const rnd = () => ((x = (x * 1103515245 + 12345) % 2147483648) / 2147483648);
  const make = (fn) => { let q = 1000; const quotes = [], digits = []; for (let i = 0; i < 1200; i++) { q = fn(q, i, quotes); quotes.push(+q.toFixed(2)); digits.push(Math.round(q * 100) % 10); } return { quotes, digits }; };
  let agreeFair = 0, total = 0;
  for (let k = 0; k < 40; k++) { const r = ST.evaluateStrategies(make((q) => q + (rnd() - 0.5) * 0.4)); total += r.length; agreeFair += r.filter((s) => s.agree && s.pCons > s.spec.p0 + 0.02).length; }
  console.log(`   fair data: ${agreeFair} strong agreeing signals out of ${total}`);
  assert.ok(agreeFair / total < 0.05);
  // planted: after 4 rises, the move after the entry tick falls 75% of the time → Streak fade should find it
  const m = make((q, i, Q) => { const n = Q.length; const run = n >= 6 && [2, 3, 4, 5].every((k) => Q[n - k] > Q[n - k - 1]); return q + (run ? (rnd() < 0.75 ? -1 : 1) : (rnd() - 0.5)) * 0.2; }); // the tick after entry turns down
  const r = ST.evaluateStrategies(m).filter((s) => s.strat === 'streak' && s.spec.type === 'PUT');
  assert.ok(r.length && r[0].valRate > 0.6, 'streak fade sees the planted reversal on held-out ticks');
});
t('cloud restore: a history-only record restores on a fresh device (no crash), and history can be held back', () => {
  const spec = { key: 'CALL|-|1', label: 'Rise 1t', family: 'risefall', p0: 0.5 };
  const a = new ProofBook({ window: 200 }); for (let i = 0; i < 50; i++) a.record(spec, i % 2 === 0, 1.9, 0, spec.key, 'hist');
  const c = a.toCompact(20, true); assert.equal(c.length, 1); assert.equal(c[0].w, '');
  const fresh = new ProofBook({ window: 200 }); assert.equal(fresh.mergeCompact(c), 1); assert.equal(fresh.book.get(spec.key).hist.length, 50);
  const busy = new ProofBook({ window: 200 }); assert.equal(busy.mergeCompact(c, { hist: false }), 0, 'history skipped while this device replays');
});
t('matches at $0.35 real payout (2.33) is rejected even with 12% wins', () => {
  const pb = new ProofBook({ window: 200 }); const spec = { key: 'DIGITMATCH|5|1', label: 'Matches 5', family: 'matchdiff', p0: 0.1 };
  for (let i = 0; i < 200; i++) pb.record(spec, i % 25 < 3, 2.33 / 0.35);
  const s = pb.stats(spec.key, { conf: 95, minN: 60 });
  assert.ok(!s.proven && s.netPerStake < 0);
});
console.log(`\n${n} tests passed`);

t('accumulator specs, survival counts and shadow resolution', () => {
  const sp = A.buildSpecs(DEFAULT_SETTINGS).find((x) => x.key === 'ACCU|g3|tp20');
  assert.equal(sp.duration, 7); // 1.03^7 = 1.2299 ≥ 1.20
  assert.ok(Math.abs(sp.ratio - 1.03 ** 7) < 1e-9);
  const q = [100, 100.01, 100.02, 100.03, 100.2, 100.21, 100.22];
  assert.deepEqual(A.accuCounts(q, 0.0005, 2, 6), { ok: 2, n: 3 });
  const buf = { base: 0, quotes: [100, 100.01, 100.02, 100.03, 100.04, 100.05, 100.06, 100.07, 100.08], digits: [] };
  assert.equal(A.resolveOutcome(sp, buf, 0, 0.0005), true);
  const buf2 = { ...buf, quotes: [...buf.quotes] }; buf2.quotes[4] = 101;
  assert.equal(A.resolveOutcome(sp, buf2, 0, 0.0005), false);
  assert.equal(A.resolveOutcome(sp, { ...buf, quotes: buf.quotes.slice(0, 5) }, 0, 0.0005), null);
});
console.log(`\n${n} tests passed`);

t('two-stage proof: discover on history, confirm live; re-pricing at the true price', () => {
  let x = 7; const rnd = () => ((x = (x * 1103515245 + 12345) % 2147483648) / 2147483648);
  const spec = { key: 'DIGITEVEN|-|1', label: 'Even', family: 'evenodd', p0: 0.5 };
  const z = zCorrected(95, 30);
  // fair history → never discovered
  let pb = new ProofBook({ window: 500 });
  for (let i = 0; i < 2000; i++) pb.record(spec, rnd() < 0.5, 1.886, 0, spec.key, 'hist');
  let st = pb.stats(spec.key, { minN: 60, z, liveRatio: 1.886 });
  assert.equal(st.discovered, false); assert.notEqual(st.status, 'PROVEN');
  // real edge in history, live not yet confirmed → PROVING (confirming); then confirmed → PROVEN
  pb = new ProofBook({ window: 500 });
  for (let i = 0; i < 2000; i++) pb.record(spec, rnd() < 0.62, 1.886, 0, spec.key, 'hist');
  st = pb.stats(spec.key, { minN: 60, z, liveRatio: 1.886, confirmN: 30 });
  assert.equal(st.discovered, true); assert.equal(st.status, 'PROVING'); assert.equal(st.stage, 'confirming');
  for (let i = 0; i < 80; i++) pb.record(spec, rnd() < 0.66, 1.886);
  st = pb.stats(spec.key, { minN: 60, z, liveRatio: 1.886, confirmN: 30 });
  assert.equal(st.status, 'PROVEN');
  // same record, but the TRUE price is worse (1.78): must no longer be proven
  st = pb.stats(spec.key, { minN: 60, z, liveRatio: 1.60, confirmN: 30 });
  assert.notEqual(st.status, 'PROVEN');
  // discovered on history but live collapses → not proven
  const pb2 = new ProofBook({ window: 500 });
  for (let i = 0; i < 2000; i++) pb2.record(spec, rnd() < 0.62, 1.886, 0, spec.key, 'hist');
  for (let i = 0; i < 80; i++) pb2.record(spec, rnd() < 0.45, 1.886);
  assert.notEqual(pb2.stats(spec.key, { minN: 60, z, liveRatio: 1.886, confirmN: 30 }).status, 'PROVEN');
});
t('history replay speed: every setup on every tick for 11,200 ticks', () => {
  let x = 3; const rnd = () => ((x = (x * 1103515245 + 12345) % 2147483648) / 2147483648);
  const quotes = [], digits = []; let q = 5000;
  for (let i = 0; i < 11200; i++) { q += rnd() - 0.5; quotes.push(q); digits.push(Math.floor(rnd() * 10)); }
  const specs = A.buildSpecs(DEFAULT_SETTINGS).filter((s) => s.family !== 'accu');
  const t0 = performance.now();
  for (let t = 300; t < quotes.length - 6; t++) {
    const from = Math.max(0, t - 1199);
    A.evaluateSymbol({ base: from, quotes: quotes.slice(from, t + 1), digits: digits.slice(from, t + 1) }, specs);
  }
  const ms = performance.now() - t0;
  console.log(`   one market: ${(ms / 1000).toFixed(1)}s → 13 markets ≈ ${(ms * 13 / 1000).toFixed(0)}s (runs in the background)`);
});
console.log(`\n${n} tests passed`);

// ---------- v2.10: strategy proof gate + daily guard-rails
const { strategyGate } = await import('../js/strategy-gate.js');
const Rk = await import('../js/risk.js');
t('strategy gate: unproven strategy setups stay in shadow; proven ones trade; losing ones are benched', () => {
  const base = { breakeven: 0.52, n: 10, winRate: 0.6, netPerStake: 0.1, lb: 0.4, proven: false, status: 'PROVING' };
  assert.equal(strategyGate({ rec: base, evCons: 0.05 }).trade, false);
  assert.equal(strategyGate({ rec: base, evCons: 0.05 }).state, 'PROVING');
  assert.equal(strategyGate({ rec: { ...base, n: 80, winRate: 0.45, netPerStake: -0.12 }, evCons: 0.05 }).state, 'BENCHED');
  assert.equal(strategyGate({ rec: { ...base, n: 200, lb: 0.55, proven: true, status: 'PROVEN' }, evCons: 0.03 }).trade, true);
  assert.equal(strategyGate({ rec: { ...base, n: 200, lb: 0.521, proven: true, status: 'PROVEN' }, evCons: 0.03, edgePct: 0.5 }).state, 'WATCH');
  assert.equal(strategyGate({ rec: base, evCons: 0.05, requireProof: false }).trade, true); // old behaviour when switched off
});
t('daily guard-rails: loss limit, sessions per day, rest after a stop, new day resets', () => {
  const S = { dailyLossLimit: 10, maxSessionsPerDay: 2, cooldownAfterStopMin: 30 };
  const t0 = new Date(2026, 11, 15, 10, 0).getTime();
  let d = Rk.dailySession(null, t0);
  assert.equal(Rk.dailyCheck(S, d, t0).ok, true);
  d = Rk.dailyAdd(d, -4, t0); assert.equal(Rk.dailyRoom(S, d, t0), 6);
  d = Rk.dailyStopped(d, 'stop_loss', t0);
  const c = Rk.dailyCheck(S, d, t0 + 10 * 60e3); assert.equal(c.reason, 'cooldown'); assert.equal(c.waitMin, 20);
  assert.equal(c.lastStop, 'stop_loss'); assert.equal(c.lastStopAt, t0); // the dashboard needs these to say why it is resting
  assert.equal(Rk.dailyCheck(S, d, t0 + 31 * 60e3).ok, true);
  d = Rk.dailySession(d, t0 + 31 * 60e3); assert.equal(Rk.dailyCheck(S, d, t0 + 40 * 60e3).reason, 'daily_sessions');
  d = Rk.dailyAdd({ ...d, sessions: 0 }, -6, t0); assert.equal(Rk.dailyCheck(S, d, t0 + 40 * 60e3).reason, 'daily_loss');
  assert.equal(Rk.dailyCheck(S, d, new Date(2026, 11, 16, 9).getTime()).ok, true); // tomorrow
  assert.equal(Rk.dailyRoom({ dailyLossLimit: 0 }, d, t0), Infinity);
});
