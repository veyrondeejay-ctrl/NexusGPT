// Capital.com simulator (?sim=1): fake markets with trend/range regimes, bid/ask, candles for every
// resolution, orders with confirmations, stops/targets that trigger. Nothing touches Capital.com.
const TF = { MINUTE: 60, MINUTE_5: 300, MINUTE_15: 900, MINUTE_30: 1800, HOUR: 3600, HOUR_4: 14400, DAY: 86400 };
const SPEED = new URLSearchParams(location.search).get('sim') === 'fast' ? 10 : 1;
const SPECS = [
  ['EURUSD', 'EUR/USD', 'CURRENCIES', 1.085, 0.00008, 0.0006, 5, 100], ['GBPUSD', 'GBP/USD', 'CURRENCIES', 1.27, 0.00012, 0.0007, 5, 100],
  ['USDJPY', 'USD/JPY', 'CURRENCIES', 149.5, 0.012, 0.07, 3, 100], ['AUDUSD', 'AUD/USD', 'CURRENCIES', 0.66, 0.0001, 0.0005, 5, 100],
  ['GOLD', 'Gold', 'COMMODITIES', 2650, 0.3, 2.2, 2, 0.1], ['SILVER', 'Silver', 'COMMODITIES', 31, 0.02, 0.05, 3, 1],
  ['OIL_CRUDE', 'US Crude Oil', 'COMMODITIES', 72, 0.03, 0.12, 2, 1], ['US500', 'US 500', 'INDICES', 5700, 0.4, 3.5, 1, 0.1],
  ['US100', 'US Tech 100', 'INDICES', 20100, 1.2, 12, 1, 0.1], ['DE40', 'Germany 40', 'INDICES', 19200, 1.2, 9, 1, 0.1],
  ['BTCUSD', 'Bitcoin', 'CRYPTOCURRENCIES', 64000, 30, 110, 2, 0.001], ['ETHUSD', 'Ethereum', 'CRYPTOCURRENCIES', 2600, 1.8, 8, 2, 0.01],
];
const t0 = Date.now();
const nowS = () => Math.floor(t0 / 1000 + (Date.now() - t0) / 1000 * SPEED);
const mk = new Map();
for (const [epic, name, type, price, spread, vol1m, dec, minSize] of SPECS) {
  mk.set(epic, { epic, name, type, spread, vol: vol1m, dec, minSize, price, drift: 0, regimeUntil: 0, series: new Map() });
}
function regime(m, t) {
  if (t > m.regimeUntil) {
    // Mostly continue the prevailing trend in legs, with pullback legs and occasional ranges.
    m.trend = m.trend || (Math.random() < 0.5 ? 1 : -1);
    if (Math.random() < 0.1) m.trend = -m.trend;
    const r = Math.random();
    m.drift = r < 0.55 ? m.trend * m.vol * 0.35 : r < 0.85 ? -m.trend * m.vol * 0.3 : 0;
    m.regimeUntil = t + (600 + Math.random() * 1800);
  }
  return m.drift;
}
// History before start is synthetic; after start every candle is built from the recorded live price path,
// so candles and quotes always agree (no artificial jumps).
const START = nowS();
function series(m, res) {
  const step = TF[res], now = nowS();
  let hist = m.series.get(res);
  const sq = Math.sqrt(step / 60);
  if (!hist) {
    hist = []; let p = m.price0; const d = (m.drift0 || m.vol * 0.3) * sq;
    const first = Math.floor(START / step) * step - step;
    for (let i = 0; i < 300; i++) {
      const leg = (i % 13) < 8 ? 1 : -0.85; // trend legs with pullbacks, like real markets
      const t = first - i * step; const c = p; const o = c - (d * leg + (Math.random() - 0.5) * m.vol * sq * 1.2);
      hist.unshift({ t, o, h: Math.max(o, c) + Math.random() * m.vol * sq * 0.4, l: Math.min(o, c) - Math.random() * m.vol * sq * 0.4, c }); p = o;
    }
    m.series.set(res, hist);
  }
  const live = [];
  for (const pt of m.tape) {
    const t = Math.floor(pt.t / step) * step;
    const b = live.at(-1);
    if (!b || b.t !== t) live.push({ t, o: b ? b.c : pt.p, h: pt.p, l: pt.p, c: pt.p });
    else { b.h = Math.max(b.h, pt.p); b.l = Math.min(b.l, pt.p); b.c = pt.p; }
  }
  const lastHist = hist.at(-1).t;
  return hist.concat(live.filter((b) => b.t > lastHist));
}
for (const m of mk.values()) { m.price0 = m.price; m.trend = Math.random() < 0.5 ? -1 : 1; m.drift0 = m.trend * m.vol * 0.3; m.tape = [{ t: START, p: m.price }]; }
setInterval(() => {
  const t = nowS();
  for (const m of mk.values()) {
    // per real second = SPEED simulated seconds: scale drift and noise to match the history's 1-minute volatility
    const simMin = SPEED / 60;
    m.price += regime(m, t) * simMin + (Math.random() - 0.5) * 2 * m.vol * Math.sqrt(simMin) * 0.7;
    m.tape.push({ t, p: m.price }); if (m.tape.length > 20000) m.tape.shift();
  }
  checkStops();
}, 1000);

import { simBalance, keepSimBalance, mountSimBalance } from '/js/sim-balance.js';
const acct = { balance: simBalance('cfds'), deposit: simBalance('cfds') };
keepSimBalance('cfds', () => acct.balance); mountSimBalance('cfds', () => acct.balance);
const positions = new Map(); const confirms = new Map(); let seq = 1;
const q = (m) => ({ bid: +(m.price - m.spread / 2).toFixed(m.dec), offer: +(m.price + m.spread / 2).toFixed(m.dec) });
const upl = (p) => { const m = mk.get(p.epic); const x = q(m); return ((p.dir > 0 ? x.bid : x.offer) - p.level) * p.dir * p.size; };
const closedLog = new Map();
function closePos(p, why) { acct.balance += upl(p); positions.delete(p.dealId); p.closedWhy = why; closedLog.set(p.dealId, why); }
function checkStops() {
  for (const p of [...positions.values()]) {
    const x = q(mk.get(p.epic)); const px = p.dir > 0 ? x.bid : x.offer;
    if (p.stopLevel != null && (px - p.stopLevel) * p.dir <= 0) closePos(p, 'SL');
    else if (p.profitLevel != null && (px - p.profitLevel) * p.dir >= 0) closePos(p, 'TP');
  }
}
const marketJson = (m) => ({ epic: m.epic, instrumentName: m.name, instrumentType: m.type, ...q(m), marketStatus: 'TRADEABLE', percentageChange: +(((m.price - (series(m, 'HOUR').at(-25)?.c ?? m.price)) / m.price) * 100).toFixed(2), high: m.price * 1.004, low: m.price * 0.996 });
const ok = (json) => ({ status: 200, json });
const bad = (status, errorCode) => ({ status, json: { errorCode } });
let signedIn = localStorage.getItem('nexus.capsim') === '1';

window.__capAuth = async (path, body) => {
  if (path === 'status') return { ok: true, signedIn, env: 'demo' };
  if (path === 'login') { if (!body.apiKey) throw Object.assign(new Error('Missing API key'), { status: 400 }); signedIn = true; localStorage.setItem('nexus.capsim', '1'); return { ok: true, env: 'demo', session: { currentAccountId: 'SIM-USD' } }; }
  if (path === 'logout') { signedIn = false; localStorage.removeItem('nexus.capsim'); return { ok: true }; }
};
window.__capApi = async (method, path, body) => {
  await new Promise((r) => setTimeout(r, 30 + Math.random() * 60));
  const [p, qs] = path.split('?'); const params = new URLSearchParams(qs || '');
  const bal = () => ({ balance: +acct.balance.toFixed(2), deposit: acct.deposit, profitLoss: +[...positions.values()].reduce((a, x) => a + upl(x), 0).toFixed(2), available: +(acct.balance - [...positions.values()].reduce((a, x) => a + x.level * x.size * 0.05, 0)).toFixed(2) });
  if (p === '/api/v1/accounts') return ok({ accounts: [{ accountId: 'SIM-USD', accountName: 'USD (simulated)', preferred: true, currency: 'USD', balance: bal() }] });
  if (p === '/api/v1/accounts/preferences') return ok({ hedgingMode: false });
  if (p === '/api/v1/session') return ok({ accountId: 'SIM-USD', currency: 'USD' });
  if (p === '/api/v1/markets') { const eps = (params.get('epics') || '').split(',').filter(Boolean); return ok({ markets: eps.filter((e) => mk.has(e)).map((e) => marketJson(mk.get(e))) }); }
  if (p.startsWith('/api/v1/markets/')) { const m = mk.get(decodeURIComponent(p.split('/').pop())); if (!m) return bad(404, 'error.not-found.epic'); return ok({ instrument: { epic: m.epic, name: m.name, type: m.type, currency: 'USD', marginFactor: 5, marginFactorUnit: 'PERCENTAGE' }, dealingRules: { minDealSize: { value: m.minSize }, minSizeIncrement: { value: m.minSize }, maxDealSize: { value: 1e6 } }, snapshot: { ...q(m), marketStatus: 'TRADEABLE', decimalPlacesFactor: m.dec } }); }
  if (p.startsWith('/api/v1/prices/')) {
    const m = mk.get(decodeURIComponent(p.split('/').pop())); if (!m) return bad(404, 'error.not-found.epic');
    const s = series(m, params.get('resolution') || 'MINUTE').slice(-(Number(params.get('max')) || 10));
    const pr = (x) => ({ bid: +(x - m.spread / 2).toFixed(m.dec), ask: +(x + m.spread / 2).toFixed(m.dec) });
    return ok({ prices: s.map((c) => ({ snapshotTimeUTC: new Date(c.t * 1000).toISOString().slice(0, 19), openPrice: pr(c.o), closePrice: pr(c.c), highPrice: pr(c.h), lowPrice: pr(c.l), lastTradedVolume: 100 })) });
  }
  if (p === '/api/v1/positions' && method === 'GET') return ok({ positions: [...positions.values()].map((x) => { const m = mk.get(x.epic); return { position: { dealId: x.dealId, direction: x.dir > 0 ? 'BUY' : 'SELL', size: x.size, level: x.level, stopLevel: x.stopLevel, profitLevel: x.profitLevel, upl: +upl(x).toFixed(2), currency: 'USD', createdDateUTC: x.created }, market: { epic: m.epic, instrumentName: m.name, ...q(m) } }; }) });
  if (p === '/api/v1/positions' && method === 'POST') {
    const m = mk.get(body.epic); if (!m) return bad(404, 'error.not-found.epic');
    const ref = `o_sim${seq}`, dealId = `SIMDEAL-${seq++}`; const x = q(m); const dir = body.direction === 'BUY' ? 1 : -1;
    if (body.size < m.minSize) { confirms.set(ref, { dealStatus: 'REJECTED', reason: 'MINIMUM_ORDER_SIZE_ERROR' }); return ok({ dealReference: ref }); }
    const pos = { dealId, epic: m.epic, dir, size: body.size, level: dir > 0 ? x.offer : x.bid, stopLevel: body.stopLevel ?? null, profitLevel: body.profitLevel ?? null, created: new Date().toISOString().slice(0, 23) };
    positions.set(dealId, pos);
    confirms.set(ref, { dealStatus: 'ACCEPTED', status: 'OPEN', dealReference: ref, dealId, epic: m.epic, level: pos.level, size: pos.size, direction: body.direction, affectedDeals: [{ dealId, status: 'OPENED' }] });
    return ok({ dealReference: ref });
  }
  if (p === '/api/v1/history/activity') { const id = params.get('dealId'); const x = closedLog.get(id); return ok({ activities: x ? [{ dealId: id, source: x, type: 'POSITION', status: 'EXECUTED' }] : [] }); }
  if (p.startsWith('/api/v1/confirms/')) { const c = confirms.get(decodeURIComponent(p.split('/').pop())); return c ? ok(c) : bad(404, 'error.not-found.dealReference'); }
  if (p.startsWith('/api/v1/positions/') && method === 'PUT') { const x = positions.get(p.split('/').pop()); if (!x) return bad(404, 'error.not-found.dealId'); if (body.stopLevel != null) x.stopLevel = body.stopLevel; if (body.profitLevel != null) x.profitLevel = body.profitLevel; return ok({ dealReference: `p_${x.dealId}` }); }
  if (p.startsWith('/api/v1/positions/') && method === 'DELETE') { const x = positions.get(p.split('/').pop()); if (!x) return bad(404, 'error.not-found.dealId'); closePos(x, 'USER'); return ok({ dealReference: `p_${x.dealId}` }); }
  return bad(404, 'error.not-found');
};
window.__capTimeScale = SPEED; // test hook: candle refresh keeps pace with simulated time
console.info(`[Nexus CFDs Trader] Simulator active (${SPEED}×) — nothing touches Capital.com`);
