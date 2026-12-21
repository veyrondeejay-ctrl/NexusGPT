import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// js/ws.js and js/log.js are browser modules; give them the tiny slice of DOM they touch.
globalThis.window = globalThis.window || { addEventListener() {}, };
globalThis.location = globalThis.location || { pathname: '/deriv/' };
globalThis.localStorage = globalThis.localStorage || { getItem: () => null, setItem() {}, removeItem() {} };

// The rate-limit constants are read straight from the source so they can never drift from the docs:
// Deriv's WebSocket buckets are 80/min for proposal/proposal_open_contract/buy/sell and 220/min for
// everything else (30/min portfolio, 80/min balance). The client must stay under the trade budget,
// otherwise the broker answers "Rate limited on proposal".
test('trade budget respects Deriv proposal/buy/sell limits', async () => {
  const cfg = await readFile('js/config.js', 'utf8');
  const trade = Number(cfg.match(/TRADE_BUDGET_PER_MIN\s*=\s*(\d+)/)?.[1]);
  const other = Number(cfg.match(/OTHER_BUDGET_PER_MIN\s*=\s*(\d+)/)?.[1]);
  assert.ok(trade > 0 && trade <= 80, `TRADE_BUDGET_PER_MIN must be <= 80, got ${trade}`);
  assert.ok(other > 0 && other <= 220, `OTHER_BUDGET_PER_MIN must be <= 220, got ${other}`);
});

test('limiter paces calls and backs off after a server RateLimit', async () => {
  const { RateLimiter } = await import('../js/ws.js');
  const l = new RateLimiter();
  assert.equal(l.wait('proposal'), 0, 'nothing used yet, no wait');
  l.take('proposal');
  // One call per 60s/max is enforced so a burst can't hit the broker's per-minute window.
  const pause = l.wait('proposal');
  assert.ok(pause > 900 && pause <= 1000, `expected even pacing (~1s for 60/min), got ${pause}`);
  l.penalize('proposal', 20_000);
  assert.ok(l.wait('proposal') > 19_000, 'after a RateLimit the row must pause ~20s');
  // ping/forget are exempt
  assert.equal(l.wait('ping'), 0);
  assert.equal(l.wait('forget'), 0);
});

test('send refuses to queue a trade while the socket is closed', async () => {
  const { DerivSocket } = await import('../js/ws.js');
  const s = new DerivSocket('Market', 'wss://api.derivws.com/trading/v1/options/ws/public');
  // A socket that never opened is closed; the trade must be refused before the limiter is consulted.
  assert.equal(s.isOpen, false);
  await assert.rejects(() => s.send({ proposal: 1 }), /socket is not open/);
  // A closed socket must not consume a slot from the trade budget either.
  assert.equal(s.limiter.used('trade'), 0);
});

test('scanner never spends more than half the trade budget on payout probes', async () => {
  const src = await readFile('js/scanner.js', 'utf8');
  const quotes = Number(src.match(/limiter\.used\('trade'\)\s*>\s*(\d+)/)?.[1]);
  assert.ok(quotes > 0 && quotes <= 40, `quote guard must leave most of the budget for orders, got ${quotes}`);
});

test('market restart cannot leave two feeds subscribing (generation guard)', async () => {
  const src = await readFile('js/market.js', 'utf8');
  assert.match(src, /generation/, 'market feed must track connection generations');
  assert.match(src, /current\(gen, sock\)/, 'market feed must ignore a stale socket');
  assert.match(src, /this\.current\(gen, sock\)/, 'subscribe loop must bail out when superseded');
  assert.match(src, /prev\.close\(\)|prev && prev !== sock/, 'a previous feed must be closed');
  // A socket that drops mid-loop must stop the loop quietly instead of logging one error per market.
  assert.match(src, /!sock\?\.isOpen/, 'a closed socket must be detected before subscribing');
  assert.match(src, /!sock\.isOpen\) return; \/\/ a socket that dropped/, 'the feed must not claim to be live on a dead socket');
});

test('trading connection reconnect cannot race a fresh open', async () => {
  const src = await readFile('js/connection.js', 'utf8');
  assert.match(src, /this\.generation\+\+/, 'open must bump the generation');
  assert.match(src, /gen !== this\.generation/, 'a stale reconnect must not open a second socket');
});

test('capital GETs are retried once on a dropped connection, writes never are', async () => {
  const src = await readFile('capital/js/capi.js', 'utf8');
  assert.match(src, /method === 'GET' \? 2 : 1/, 'only reads may be retried');
  assert.match(src, /if \(i \+ 1 >= attempts \|\| !network\) throw e;/, 'non-network errors must not be retried');
});

test('a transient lease fetch failure does not immediately stop automation', async () => {
  const src = await readFile('js/shared.js', 'utf8');
  assert.match(src, /leaseConflict/, 'shared must distinguish a server conflict from a network blip');
  assert.match(src, /this\.expiresAt <= Date\.now\(\)/, 'a timeout only drops the lease after its server-issued expiry');
  assert.doesNotMatch(src, /if \(was\) this\.onLost\?\.\(\)/, 'transport errors must not be reported as another_device');
});
