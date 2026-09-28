import { chromium } from '/home/claude/.npm-global/lib/node_modules/playwright/index.mjs';
import { createServer } from '../tools/devserver.mjs';
const srv = createServer().listen(3124);
const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome' });
const errors = [];
async function run(vp, tag) {
  const page = await browser.newPage({ viewport: vp });
  page.on('pageerror', (e) => errors.push(`${tag} PAGEERROR ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/403/.test(m.text())) errors.push(`${tag} ${m.text()}`); });
  await page.goto('http://localhost:3124/?sim=fast#dashboard');
  await page.waitForTimeout(2000);
  if (await page.$('[data-do="show-pat"]')) { await page.click('[data-do="show-pat"]'); await page.fill('#pat', 'sim-token-123456'); await page.click('[data-do="link-pat"]'); }
  await page.waitForTimeout(3500);
  await page.evaluate(() => nexus.startBot());
  await page.waitForTimeout(25000);
  const pages = ['dashboard', 'scanner', 'manual', 'automation', 'performance', 'calendar', 'settings', 'activity'];
  for (const p of (tag === 'desk' ? pages : ['dashboard', 'scanner'])) {
    await page.evaluate((h) => { location.hash = h; }, p);
    await page.waitForTimeout(1300);
    await page.screenshot({ path: `/tmp/${tag}-${p}.png`, fullPage: tag === 'desk' });
  }
  const info = await page.evaluate(() => ({ rs: nexus.engine.rs, trades: nexus.ledger.trades.length }));
  console.log(tag, JSON.stringify({ pl: info.rs.sessionPL, placed: info.rs.placed, stopped: info.rs.stopped, trades: info.trades }));
  await page.close();
}
await run({ width: 1440, height: 950 }, 'desk');
await run({ width: 390, height: 844 }, 'mob');
await browser.close(); srv.close();
console.log('ERRORS:', errors.length ? errors.join('\n') : 'none');
