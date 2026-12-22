import assert from 'node:assert/strict';
import { test } from 'node:test';
import { capitalConsensus, askCapital, askTurbo } from '../js/turbo.js';

const candidates = [{ id: 'gold' }, { id: 'silver' }];
const positions = [{ id: 'open-1' }];
const vote = (brain, id, closes = []) => ({ brain, take: id ? { id, confidence: 80 } : null, closes });

test('Capital combined AI needs two votes for the same shot', () => {
  assert.equal(capitalConsensus([vote('jev', 'gold'), vote('groq', 'silver'), vote('gemini', 'gold')], candidates, positions).take?.id, 'gold');
  assert.equal(capitalConsensus([vote('jev', 'gold'), vote('groq', 'silver'), vote('gemini', null)], candidates, positions).take, null);
  assert.equal(capitalConsensus([vote('jev', 'gold')], candidates, positions).take, null);
  assert.equal(capitalConsensus([vote('jev', 'invented'), vote('gemini', 'invented')], candidates, positions).take, null);
});

test('Capital combined AI needs two independent close votes for a known position', () => {
  const close = { id: 'open-1', reason: 'broken thesis' };
  const agreed = capitalConsensus([vote('jev', null, [close, close]), vote('gemini', null, [close])], candidates, positions);
  assert.deepEqual(agreed.closes.map(c => c.id), ['open-1']);
  assert.equal(capitalConsensus([vote('jev', null, [close, close])], candidates, positions).closes.length, 0);
  assert.equal(capitalConsensus([vote('jev', null, [{ id: 'unknown' }]), vote('gemini', null, [{ id: 'unknown' }])], candidates, positions).closes.length, 0);
});

test('Jev empty answers and timeouts become SKIP decisions without throwing', async () => {
  const cands = [{ id: 'D1', market: 'Volatility 100', setup: 'Over 3', family: 'overunder', signal: 60, shadowN: 30, shadowWin: 0.6, breakeven: 0.55 }];
  globalThis.window = { __jevApi: async () => ({}) };
  try {
    const empty = await askTurbo('deriv', cands, {}, 'jev');
    assert.deepEqual(empty.decisions.map(x => x.action), ['SKIP']);
    assert.match(empty.summary, /no usable answer/);
    globalThis.window.__jevApi = async () => { throw Object.assign(new Error('Jev timed out'), { name: 'TimeoutError', status: 504 }); };
    const timed = await askTurbo('deriv', cands, {}, 'jev');
    assert.deepEqual(timed.decisions.map(x => x.action), ['SKIP']);
    assert.match(timed.summary, /no trade this round/);
  } finally { delete globalThis.window; }
});

test('Turbo timeout becomes SKIP even when Jev answered, without rejecting the decision loop', async () => {
  const cands = [{ id: 'D1', market: 'Volatility 100', setup: 'Over 3', family: 'overunder', signal: 60, shadowN: 30, shadowWin: 0.6, breakeven: 0.55 }];
  globalThis.window = {
    __jevApi: async () => ({ answers: { pick: { choice: 'trade_1', probs: { trade_1: 0.65 } } }, ms: 2 }),
    __turboApi: async () => { throw Object.assign(new Error('Turbo AI timed out'), { status: 504, code: 'TurboTimeout' }); },
  };
  try {
    const result = await askTurbo('deriv', cands, { mode: 'takeover' }, 'both');
    assert.deepEqual(result.decisions.map(x => x.action), ['SKIP']);
    assert.match(result.summary, /no trade this round/);
  } finally { delete globalThis.window; }
});

test('AI provider failures fail closed without throwing or stalling the decision loop', async () => {
  globalThis.window = { __turboApi: async () => { throw new Error('signal timed out'); } };
  try {
    const d = await askTurbo('deriv', [{ id: 'D1' }, { id: 'D2' }], {}, 'gemini');
    assert.deepEqual(d.decisions.map(x => x.action), ['SKIP', 'SKIP']);
    const g = await askTurbo('deriv', [{ id: 'D1' }], {}, 'groq');
    assert.equal(g.decisions[0].action, 'SKIP');
    const c = await askCapital('gemini', [{ id: 'C1' }], [], { slots: 1 });
    assert.equal(c.take, null); assert.deepEqual(c.closes, []);
  } finally { delete globalThis.window; }
});

test('Capital combined lane consults Jev, Groq and Gemini before taking a shot', async () => {
  let calls = 0;
  globalThis.localStorage = { getItem: () => null, setItem: () => {} };
  globalThis.window = {
    __jevApi: async () => ({ answers: { pick: { choice: 'trade_1', probs: { trade_1: 0.8 } } }, ms: 40 }),
    __turboApi: async (_, options) => { calls++; return { model: 'sim-ai', decisions: options.map(c => ({ id: c.id, action: 'TAKE', confidence: 75, reason: 'clean setup' })), closes: [] }; },
  };
  try {
    const cands = [{ id: 'gold', market: 'Gold', mode: 'DAY', dir: 'SHORT', state: 'PRIME', score: 92, rr: 2.3, spreadRiskPct: 8, regime: 'trending', extATR: 0.1 }];
    const decision = await askCapital('trio', cands, [], { slots: 1 });
    assert.equal(calls, 2);
    assert.equal(decision.take?.id, 'gold');
    assert.equal(decision.brain, 'jev+groq+gemini');
  } finally { delete globalThis.window; delete globalThis.localStorage; }
});
