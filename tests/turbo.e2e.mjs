import { chromium } from '/home/claude/.npm-global/lib/node_modules/playwright/index.mjs';
import { createServer } from '../tools/devserver.mjs';
const srv = createServer().listen(3150);
const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome' });
const errors = [];
// ---- Nexus Deriv
const d = await browser.newPage({ viewport: { width: 1440, height: 950 } });
d.on('pageerror', (e) => errors.push('DERIV ' + e.message));
await d.goto('http://localhost:3150/deriv/?sim=fast#dashboard'); await d.waitForTimeout(1500);
if (await d.$('[data-do="show-pat"]')) { await d.click('[data-do="show-pat"]'); await d.fill('#pat', 'sim-token-123456'); await d.click('[data-do="link-pat"]'); }
await d.waitForTimeout(4000);
await d.evaluate(() => { nexus.settings.update({ turbo: true, turboEveryS: 15 }); nexus.startBot(); });
await d.waitForTimeout(50000);
const dr = await d.evaluate(() => ({ ai: nexus.engine.ai && { summary: nexus.engine.ai.summary, n: nexus.engine.ai.decisions?.length }, origins: nexus.ledger.trades.reduce((a, t) => { a[t.origin || 'none'] = (a[t.origin || 'none'] || 0) + 1; return a; }, {}), turboNet: nexus.engine.rs?.turboNet, logs: nexus.log.events.filter((e) => e.cat === 'turbo').slice(-3).map((e) => e.msg) }));
console.log('DERIV', JSON.stringify(dr, null, 1));
await d.evaluate(() => { location.hash = 'performance'; }); await d.waitForTimeout(1500); await d.screenshot({ path: '/tmp/turbo-deriv-perf.png', fullPage: true });
await d.evaluate(() => { location.hash = 'dashboard'; }); await d.waitForTimeout(1200); await d.screenshot({ path: '/tmp/turbo-deriv-dash.png' });
// ---- Nexus Capital
const c = await browser.newPage({ viewport: { width: 1500, height: 950 } });
c.on('pageerror', (e) => errors.push('CAPITAL ' + e.message));
await c.goto('http://localhost:3150/capital/?sim=fast'); await c.waitForTimeout(1200);
if (await c.$('#lf')) { await c.fill('[name=identifier]', 'a@b.c'); await c.fill('[name=apiKey]', 'K'); await c.fill('[name=password]', 'p'); await c.click('#lf [type=submit]'); }
await c.waitForTimeout(3000);
await c.click('[data-auto="auto"]'); await c.click('#turbo');
await c.evaluate(() => window.nexusCapital.saveSettings({ turboEveryS: 15 }));
await c.waitForTimeout(50000);
const cr = await c.evaluate(() => { const E = window.nexusCapital; return { turbo: E.s.turbo, ai: E.ai && { summary: E.ai.summary, n: E.ai.decisions?.length, err: E.ai.error }, verdicts: E.aiVerdict.size, trades: E.trades.map((t) => `${t.origin} ${t.epic} ${t.status}`), logs: window.nexusCapital && [] }; });
console.log('CAPITAL', JSON.stringify(cr, null, 1));
await c.screenshot({ path: '/tmp/turbo-capital.png' });
await browser.close(); srv.close();
console.log('ERRORS:', errors.length ? errors.join('\n') : 'none');
