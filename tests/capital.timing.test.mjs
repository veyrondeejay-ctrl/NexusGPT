import assert from 'node:assert/strict';
import * as T from '../capital/js/timing.js';
import { loadCalendar } from '../server/calendar.js';
let n = 0; const t = async (name, fn) => { await fn(); n++; console.log('ok -', name); };
const at = (iso) => Date.parse(iso);
const ev = T.normaliseEvents([
  { title: 'CPI m/m', country: 'USD', date: '2026-12-16T13:30:00Z', impact: 'High' },
  { title: 'Retail Sales', country: 'GBP', date: '2026-12-16T07:00:00Z', impact: 'Medium' },
  { title: 'ECB Rate', country: 'EUR', date: '2026-12-17T13:15:00Z', impact: 'High' },
]);
await t('calendar keeps only high-impact events', () => assert.equal(ev.length, 2));
await t('news filter blocks markets that move on that currency, around the release only', () => {
  assert.equal(T.newsBlock('US500', ev, at('2026-12-16T13:10:00Z')).reason, 'HIGH_IMPACT_NEWS');
  assert.equal(T.newsBlock('EURUSD', ev, at('2026-12-16T13:50:00Z')).reason, 'HIGH_IMPACT_NEWS');
  assert.equal(T.newsBlock('GOLD', ev, at('2026-12-16T12:30:00Z')).ok, true); // 60 min before
  assert.equal(T.newsBlock('GBPJPY', ev, at('2026-12-16T13:30:00Z')).ok, true); // no USD/GBP high event then
  assert.equal(T.newsBlock('DE40', ev, at('2026-12-17T13:00:00Z')).ok, false);
});
await t('entry window: rollover, weekend gap, thin FX hours; crypto exempt', () => {
  assert.equal(T.entryWindow('EURUSD', 'FOREX', 'DAY', at('2026-12-15T21:00:00Z')).reason, 'ROLLOVER_SPREADS');
  assert.equal(T.entryWindow('BTCUSD', 'CRYPTO', 'DAY', at('2026-12-15T21:00:00Z')).ok, true);
  assert.equal(T.entryWindow('US500', 'INDICES', 'SWING', at('2026-12-18T19:30:00Z')).reason, 'WEEKEND_GAP_RISK'); // Friday
  assert.equal(T.entryWindow('EURUSD', 'FOREX', 'DAY', at('2026-12-15T03:00:00Z')).reason, 'THIN_SESSION');
  assert.equal(T.entryWindow('EURUSD', 'FOREX', 'SWING', at('2026-12-15T03:00:00Z')).ok, true);
  assert.equal(T.entryWindow('GOLD', 'COMMODITIES', 'DAY', at('2026-12-15T12:00:00Z')).ok, true);
});
await t('DAY trades go flat before the rollover and the weekend; SWING and crypto stay', () => {
  assert.equal(T.sessionExit({ mode: 'DAY', epic: 'US500' }, 'INDICES', at('2026-12-15T20:45:00Z')), 'BEFORE_ROLLOVER');
  assert.equal(T.sessionExit({ mode: 'SWING', epic: 'US500' }, 'INDICES', at('2026-12-15T20:45:00Z')), null);
  assert.equal(T.sessionExit({ mode: 'DAY', epic: 'BTCUSD' }, 'CRYPTO', at('2026-12-15T20:45:00Z')), null);
  assert.equal(T.sessionExit({ mode: 'DAY', epic: 'US500' }, 'INDICES', at('2026-12-15T12:00:00Z')), null);
});
await t('overnight funding in R: only costs count', () => {
  assert.ok(Math.abs(T.fundingR({ rate: -0.0188, price: 2200, risk: 10, nights: 3 }) - 0.12408) < 1e-6);
  assert.equal(T.fundingR({ rate: 0.01, price: 2200, risk: 10 }), 0);
});
await t('calendar endpoint caches and survives a feed outage', async () => {
  const ok = async () => ({ ok: true, json: async () => [{ title: 'NFP', country: 'USD', date: '2026-12-18T13:30:00Z', impact: 'High' }, { title: 'x', country: 'USD', date: '2026-12-18T10:00:00Z', impact: 'Low' }] });
  const a = await loadCalendar(ok, 1e12); assert.equal(a.events.length, 1);
  const b = await loadCalendar(async () => { throw new Error('down'); }, 1e12 + 31 * 60e3); assert.equal(b.stale, true); assert.equal(b.events.length, 1);
});
console.log(`\n${n} timing tests passed`);
