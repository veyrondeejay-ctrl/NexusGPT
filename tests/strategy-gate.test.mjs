import assert from 'node:assert/strict';
import { strategyGate } from '../js/strategy-gate.js';

const base = { agree: true, payoutOk: true, provisional: false, ratio: 1.9, conservativeRate: 0.62, minEdgePct: 0.5 };
const pending = { n: 20, proven: false, lb: 0.6, netPerStake: 0.1, winRate: 0.6 };
assert.equal(strategyGate({ ...base, proof: pending }).state, 'WATCH');
const proven = { ...pending, n: 70, proven: true, lb: 0.58 };
assert.equal(strategyGate({ ...base, proof: proven }).state, 'SIGNAL');
assert.equal(strategyGate({ ...base, provisional: true, proof: proven }).state, 'WATCH');
assert.equal(strategyGate({ ...base, proof: { ...proven, lb: 0.52 } }).state, 'WATCH');
assert.equal(strategyGate({ ...base, proof: { ...pending, n: 40, netPerStake: -0.2, winRate: 0.4 } }).state, 'BENCHED');
console.log('Deriv strategy gate passed: forward proof, executable payout and conservative expectancy required');
