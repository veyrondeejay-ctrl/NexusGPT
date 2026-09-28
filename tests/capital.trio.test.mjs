import assert from 'node:assert/strict';
import { test } from 'node:test';
import { capitalConsensus, askCapital } from '../js/turbo.js';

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
