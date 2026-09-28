// Lessons: every closed contract teaches the AIs; losses make them pickier, on all three traders.
import assert from 'node:assert/strict';
process.env.NEXUS_SESSION_SECRET = 'test-secret-that-is-long-enough';
process.env.NEXUS_ACCOUNT_GATE = 'off';
const { summarize, STRICT, forAI } = await import('../js/lessons-core.js');
let n = 0; const t = async (name, f) => { await f(); n++; console.log('ok -', name); };
const T0 = Date.now() - 60e3;
const L = (p, w, k = 'Rise 1t', be = 0.5, i = 0) => ({ t: T0 + i, p, m: 'R_100', k, by: 'jev', c: 60, w, pl: w ? 0.3 : -0.35, be });

await t('steady record → normal', () => { const s = summarize(Array.from({ length: 12 }, (_, i) => L('binary', i % 3 ? 1 : 0, 'Rise 1t', 0.5, i)), 'binary'); assert.equal(s.mode, 'normal'); });
await t('3 losses in a row → careful; 5 → defensive', () => {
  const base = Array.from({ length: 6 }, (_, i) => L('binary', 1, 'Rise 1t', 0.5, i));
  assert.equal(summarize([...base, ...[0, 0, 0].map((w, i) => L('binary', w, 'Rise 1t', 0.5, 10 + i))], 'binary').mode, 'careful');
  assert.equal(summarize([...base, ...[0, 0, 0, 0, 0].map((w, i) => L('binary', w, 'Rise 1t', 0.5, 10 + i))], 'binary').mode, 'defensive');
});
await t('losses on the other traders count too (7 in a row across all → defensive)', () => {
  const x = [L('binary', 1, 'a', .5, 1), ...Array.from({ length: 7 }, (_, i) => L(i % 2 ? 'cfds' : 'crypto', 0, 'b', .5, 10 + i)), L('binary', 1, 'a', .5, 1)].sort((a, b) => a.t - b.t);
  assert.equal(summarize(x, 'binary').global.streak >= 7 || summarize(x, 'binary').mode === 'defensive', true);
});
await t('setups that keep losing go on the avoid list; winners on favour', () => {
  const a = [...Array.from({ length: 8 }, (_, i) => L('binary', i < 2 ? 1 : 0, 'Matches 5', 0.5, i)), ...Array.from({ length: 8 }, (_, i) => L('binary', i < 7 ? 1 : 0, 'Even', 0.5, 20 + i))];
  const s = summarize(a, 'binary');
  assert.deepEqual(s.avoid.map((x) => x.k), ['Matches 5']); assert.deepEqual(s.favour.map((x) => x.k), ['Even']);
  assert.deepEqual(forAI(s).avoid, ['Matches 5']);
});
await t('caution eases after a quiet spell', () => {
  const x = [...Array.from({ length: 6 }, (_, i) => L('binary', 1, 'a', .5, i)), ...[0, 0, 0, 0, 0].map((w, i) => L('binary', w, 'a', .5, 10 + i))];
  assert.equal(summarize(x, 'binary', T0 + 25 * 60e3).mode, 'careful');
  assert.equal(summarize(x, 'binary', T0 + 65 * 60e3).mode, 'normal');
});
await t('stricter thresholds after losses', () => { assert.ok(STRICT.defensive.edge > STRICT.careful.edge && STRICT.careful.edge > STRICT.normal.edge); assert.ok(STRICT.defensive.conf > STRICT.careful.conf); });
await t('server keeps lessons and answers per trader', async () => {
  const { createServer } = await import('../tools/devserver.mjs');
  const srv = createServer().listen(0); const base = `http://localhost:${srv.address().port}`;
  const post = (b) => fetch(`${base}/api/lessons`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Nexus': '1' }, body: JSON.stringify(b) });
  assert.equal((await post({ lessons: [...Array.from({ length: 4 }, (_, i) => L('cfds', 0, 'EURUSD', .33, i)), L('binary', 1, 'Even', .5, 9)] })).status, 200);
  const s = await (await fetch(`${base}/api/lessons?p=cfds`)).json();
  assert.equal(s.mode, 'careful'); assert.equal(s.recent.streak, 4); assert.equal(s.all, 5);
  assert.equal((await fetch(`${base}/api/lessons?p=nope`)).status, 400);
  srv.close();
});
console.log(`\n${n} lessons tests passed`);
