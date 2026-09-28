import { chromium } from '/home/claude/.npm-global/lib/node_modules/playwright/index.mjs';
import { createServer } from '../tools/devserver.mjs';
const srv = createServer().listen(3123);
const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome' });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message));
page.on('requestfailed', (r) => { if (!r.url().includes('fonts.')) errors.push('REQFAIL ' + r.url()); });
await page.goto('http://localhost:3123/?sim=fast#dashboard');
await page.waitForTimeout(2500);
await page.screenshot({ path: '/tmp/s1-signedout.png' });
await page.click('[data-do="show-pat"]');
await page.fill('#pat', 'sim-token-123456');
await page.click('[data-do="link-pat"]');
await page.waitForTimeout(4000);
const st = await page.evaluate(() => ({ conn: nexus.conn.state, type: nexus.conn.type, bal: nexus.conn.balance, market: nexus.market.state, sum: nexus.scanner.summary(), reconciled: nexus.engine.reconciled }));
console.log('after link', JSON.stringify(st));
await page.click('#d-core [data-act="start"]');
for (let i = 0; i < 9; i++) {
  await page.waitForTimeout(5000);
  const s = await page.evaluate(() => ({ running: nexus.engine.running, rs: nexus.engine.rs && { pl: nexus.engine.rs.sessionPL, placed: nexus.engine.rs.placed, settled: nexus.engine.rs.settled, w: nexus.engine.rs.wins, l: nexus.engine.rs.losses, stopped: nexus.engine.rs.stopped }, open: nexus.engine.open.size, blocked: nexus.engine.stats.blocked, ready: nexus.scanner.summary().ready, shadow: nexus.scanner.shadow.length }));
  console.log(`t+${(i + 1) * 5}s`, JSON.stringify(s));
}
await page.screenshot({ path: '/tmp/s2-dashboard.png', fullPage: true });
for (const p of ['scanner', 'manual', 'automation', 'performance', 'calendar', 'settings', 'activity']) {
  await page.goto(`http://localhost:3123/?sim=fast#${p}`); // reload? no: hash nav keeps state
}
await browser.close(); srv.close();
console.log('ERRORS:', errors.length ? errors.join('\n') : 'none');
