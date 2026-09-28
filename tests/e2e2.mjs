import { chromium } from '/home/claude/.npm-global/lib/node_modules/playwright/index.mjs';
import { createServer } from '../tools/devserver.mjs';
const mode = process.argv[2] || 'fast', secs = Number(process.argv[3] || 60);
const srv = createServer().listen(3130 + (mode.length));
const port = srv.address().port;
const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome' });
const page = await browser.newPage({ viewport: { width: 1440, height: 950 } });
const errors = [];
page.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message));
page.on('console', (m) => { if (m.type() === 'error' && !/403/.test(m.text())) errors.push(m.text()); });
await page.goto(`http://localhost:${port}/deriv/?sim=${mode}#dashboard`);
await page.waitForTimeout(1500);
await page.click('[data-do="show-pat"]'); await page.fill('#pat', 'sim-token-123456'); await page.click('[data-do="link-pat"]');
await page.waitForTimeout(4000);
await page.evaluate(() => nexus.startBot());
for (let t = 0; t < secs; t += 15) {
  await page.waitForTimeout(15000);
  const s = await page.evaluate(() => { const sum = nexus.scanner.summary(); const rs = nexus.engine.rs; return { t: Math.round(performance.now() / 1000), ready: sum.ready, proving: sum.proving, blocked: sum.blocked, proven: sum.proven, provable: sum.provable, z: sum.zUsed?.toFixed(2), shadows: sum.shadowResolved, live: sum.liveQuotes, bands: nexus.scanner.accuB.size, probation: sum.probation, seed: `${sum.seed.state} ${sum.seed.markets}/${sum.seed.total} ${sum.seed.outcomes}`, src: sum.quoteSource, gap: sum.priceGapAvgPct, placed: rs.placed, pl: rs.sessionPL, stopped: rs.stopped, blockedWhy: nexus.engine.stats.blocked }; });
  console.log(JSON.stringify(s));
}
const r = await page.evaluate(() => ({
  trades: nexus.ledger.trades.map((t) => `[${t.role}] ${t.symbol} ${t.label} ${t.status} ${t.profit} pays+${t.payout_profit_pct}% proof ${t.proof_status} ${t.proof_win_pct}%/${t.proof_n}`),
  mkt: nexus.scanner.marketBoard(5).map((m) => `${m.symbol} ${m.label} ${m.status} n=${m.n} win=${(m.winRate * 100).toFixed(1)} lb=${(m.lb * 100).toFixed(1)} be=${(m.breakeven * 100).toFixed(1)}`),
  fam: Object.entries(nexus.scanner.shadow.reduce((a, x) => { a[x.family] = (a[x.family] || 0) + 1; return a; }, {})),
}));
console.log('trades:', r.trades.length, r.trades.slice(-10));
console.log('market board:', r.mkt);
console.log('shadow mix by family:', JSON.stringify(r.fam));
for (const p of ['automation', 'performance', 'scanner']) { await page.evaluate((h) => { location.hash = h; }, p); await page.waitForTimeout(1200); await page.screenshot({ path: `/tmp/v11-${mode}-${p}.png`, fullPage: true }); }
await browser.close(); srv.close();
console.log('ERRORS:', errors.length ? errors.join('\n') : 'none');
