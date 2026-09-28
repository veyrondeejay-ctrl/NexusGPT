import { chromium } from '/home/claude/.npm-global/lib/node_modules/playwright/index.mjs';
import { createServer } from '../tools/devserver.mjs';
const srv = createServer().listen(3125);
const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome' });
const page = await browser.newPage({ viewport: { width: 1440, height: 950 } });
const errors = [];
page.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message));
page.on('console', (m) => { if (m.type() === 'error' && !/403/.test(m.text())) errors.push(m.text()); });
await page.goto('http://localhost:3125/?sim=fastedge#dashboard');
await page.waitForTimeout(2000);
await page.click('[data-do="show-pat"]'); await page.fill('#pat', 'sim-token-123456'); await page.click('[data-do="link-pat"]');
await page.waitForTimeout(3000);
await page.evaluate(() => nexus.startBot());
for (let i = 1; i <= 16; i++) {
  await page.waitForTimeout(15000);
  const s = await page.evaluate(() => {
    const sum = nexus.scanner.summary(); const rs = nexus.engine.rs;
    const mb = nexus.scanner.marketBoard(3).map((r) => `${r.symbol} ${r.label} ${r.status} n${r.n} w${(r.winRate*100).toFixed(0)} lb${(r.lb*100).toFixed(1)} be${(r.breakeven*100).toFixed(1)}`);
    const trades = nexus.ledger.trades.filter((t) => t.session_id === nexus.engine.session?.id);
    const by = {}; for (const t of trades) { const k = `${t.symbol} ${t.label}`; by[k] = (by[k] || 0) + 1; }
    return { ready: sum.ready, proven: sum.proven, shadows: sum.shadowResolved, pl: rs?.sessionPL, placed: rs?.placed, stopped: rs?.stopped, running: nexus.engine.running, by, mb, blocked: nexus.engine.stats.blocked };
  });
  console.log(`t+${i * 15}s`, JSON.stringify(s));
  if (s.stopped) break;
}
for (const p of ['automation', 'performance', 'scanner']) { await page.evaluate((h) => { location.hash = h; }, p); await page.waitForTimeout(1500); await page.screenshot({ path: `/tmp/v11-${p}.png`, fullPage: true }); }
await browser.close(); srv.close();
console.log('ERRORS:', errors.length ? errors.slice(0, 8).join('\n') : 'none');
