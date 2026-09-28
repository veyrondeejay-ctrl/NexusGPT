import { chromium } from '/home/claude/.npm-global/lib/node_modules/playwright/index.mjs';
import { createServer } from '../tools/devserver.mjs';
const srv = createServer().listen(3140);
const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome' });
const errors = [];
const page = await browser.newPage({ viewport: { width: 1500, height: 950 } });
page.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message));
page.on('console', (m) => { if (m.type() === 'error' && !/403|Failed to load resource/.test(m.text())) errors.push(m.text()); });
await page.goto('http://localhost:3140/');
await page.waitForTimeout(800);
await page.screenshot({ path: '/tmp/landing.png' });
await page.goto('http://localhost:3140/capital/?sim=fast');
await page.waitForTimeout(1200);
await page.screenshot({ path: '/tmp/cap-login.png' });
await page.fill('[name=identifier]', 'me@example.com'); await page.fill('[name=apiKey]', 'SIMKEY'); await page.fill('[name=password]', 'x');
await page.click('#lf [type=submit]');
await page.waitForTimeout(3000);
await page.click('[data-auto="auto"]');
for (let i = 0; i < 6; i++) {
  await page.waitForTimeout(8000);
  const s = await page.evaluate(() => { const E = window.nexusCapital; const st = {}; for (const x of E.shots.values()) st[x.state] = (st[x.state] || 0) + 1; return { markets: E.markets.size, candles: E.candles.size, shots: st, open: E.positions.length, trades: E.trades.length, closed: E.trades.filter((t) => t.status === 'closed').length, cand: E.candidates.length, api: E.api.stats.calls, err: E.api.stats.errors }; });
  console.log(`t+${(i + 1) * 8}s`, JSON.stringify(s));
}
// Exercise execution → broker confirmation → position manager directly on the best available shot.
const forced = await page.evaluate(async () => {
  const E = window.nexusCapital; const s = [...E.shots.values()].filter((x) => x.entry && x.risk).sort((a, b) => (b.score || 0) - (a.score || 0))[0];
  if (!s) return 'no shot with a plan';
  const t = await E.execute(s, { manual: true }); return t ? `executed ${t.epic} ${t.dir > 0 ? 'BUY' : 'SELL'} size ${t.size} risk $${t.riskAmount.toFixed(2)} fill ${t.entry}` : 'blocked';
});
console.log('forced:', forced);
for (let i = 0; i < 5; i++) { await page.waitForTimeout(6000); console.log('pm', JSON.stringify(await page.evaluate(() => { const E = window.nexusCapital; return E.positions.map((p) => ({ epic: p.epic, upl: p.upl, stop: p.stopLevel, managed: p.managed, acts: E.plans.get(p.dealId)?.actions.map((a) => a.type) })); }))); }
await page.screenshot({ path: '/tmp/cap-desk.png' });
const tr = await page.evaluate(() => window.nexusCapital.trades.map((t) => `${t.epic} ${t.mode} ${t.dir > 0 ? 'BUY' : 'SELL'} size ${t.size} ${t.expectedR?.toFixed(1)}R ${t.status} ${t.exitReason || ''} actions:${t.actions.map((a) => a.type).join('>')}`));
console.log('trades', tr.slice(0, 8));
console.log('ext sample', (await page.evaluate(() => [...window.nexusCapital.shots.values()].filter((x) => x.ext != null).slice(0, 10).map((x) => x.epic + '/' + x.mode + ' ' + x.state + ' ' + x.ext.toFixed(2)))).join(' | '));
const acts = await page.evaluate(() => window.nexusCapital.candidates.filter((c) => c.decision).slice(-6).map((c) => `${c.epic} ${c.decision} ${c.reasons.join(',')}`));
console.log('decisions', acts);
for (const t of ['history', 'telemetry', 'health']) { await page.click(`[data-dt="${t}"]`); await page.waitForTimeout(600); }
await page.click('[data-dt="positions"]');
const mob = await browser.newPage({ viewport: { width: 390, height: 844 } });
await mob.goto('http://localhost:3140/capital/?sim=fast'); await mob.waitForTimeout(6000); await mob.screenshot({ path: '/tmp/cap-mobile.png' });
const d = await browser.newPage({ viewport: { width: 1440, height: 950 } });
d.on('pageerror', (e) => errors.push('DERIV ' + e.message));
await d.goto('http://localhost:3140/?sim=fast'); await d.waitForTimeout(2500);
console.log('deriv url after forward:', d.url());
if (await d.$('[data-do="show-pat"]')) { await d.click('[data-do="show-pat"]'); await d.fill('#pat', 'sim-token-123456'); await d.click('[data-do="link-pat"]'); }
await d.waitForTimeout(6000); await d.screenshot({ path: '/tmp/deriv-new.png' });
await browser.close(); srv.close();
console.log('ERRORS:', errors.length ? errors.join('\n') : 'none');
