import assert from 'node:assert/strict';
import { derivDay, nairobiDayStart } from '../server/api/_lib/daily.js';

const now = Date.parse('2026-11-07T10:00:00Z');
assert.equal(new Date(nairobiDayStart(now)).toISOString(), '2026-11-06T21:00:00.000Z');
const trade = (id, profit, at = now - 1000) => ({ id, status: profit > 0 ? 'won' : 'lost', profit, placed_at: new Date(at - 5000).toISOString(), settled_at: new Date(at).toISOString() });
assert.equal(derivDay([trade('a', 1), trade('b', 1.1)], now).reason, 'daily_target');
assert.equal(derivDay([trade('a', -1), trade('b', -1.1)], now).reason, 'daily_loss');
assert.equal(derivDay(Array.from({ length: 12 }, (_, i) => trade(String(i), 0.01)), now).reason, 'daily_trades');
assert.equal(derivDay([trade('old', 10, nairobiDayStart(now) - 1000)], now).pl, 0);
console.log('Deriv daily close passed: Nairobi day boundary, profit target, loss stop and trade cap');
