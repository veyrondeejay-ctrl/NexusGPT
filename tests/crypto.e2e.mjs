import { chromium } from '/home/claude/.npm-global/lib/node_modules/playwright/index.mjs';
import { createServer } from '../tools/devserver.mjs';
const srv = createServer().listen(3161);
const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome' });
const errors = []; const page = await browser.newPage({ viewport: { width: 1500, height: 950 } });
page.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message)); page.on('console', (m) => { if (m.type() === 'error' && !/403|Failed to load resource/.test(m.text())) errors.push(m.text()); });
await page.goto('http://localhost:3161/'); await page.waitForTimeout(700); await page.screenshot({ path: '/tmp/landing3.png' });
await page.goto('http://localhost:3161/crypto/?sim=1'); await page.waitForTimeout(4000);
await page.waitForSelector('#nxload', { state: 'detached', timeout: 20000 }).catch(() => {}); await page.click('.x-auto'); await page.evaluate(() => window.nexusCrypto.save({ minHoldS: 5, minConf: 0.7 }));
for (let i = 0; i < 6; i++) { await page.waitForTimeout(10000); console.log(JSON.stringify(await page.evaluate(() => { const E = window.nexusCrypto; return { coin: E.coin, by: E.coinBy, bias: E.bias.dir, calls: E.calls.length, shadow: E.shadow.n, pos: E.position.size, order: !!E.order, trades: E.trades.map((t) => `${t.side} ${t.coin} ${t.status} ${t.pl ?? ''}`), eq: E.equity && +E.equity.toFixed(2) }; }))); }
const acts = await page.evaluate(() => [...new Set(window.nexusCrypto.calls.map((c) => c.action.split('(')[0].trim()))].slice(0, 8));
console.log('actions seen:', acts);
await page.screenshot({ path: '/tmp/crypto.png' });
await browser.close(); srv.close(); console.log('ERRORS:', errors.length ? errors.join('\n') : 'none');
