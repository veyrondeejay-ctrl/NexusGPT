// Simulator (?sim): fake Bybit feed + exchange + Jev, so the panel can be tested without keys.
import { UNIVERSE } from './config.js';
const P = { BTCUSDT: [64000, 0.1, 0.001, 5], ETHUSDT: [2600, 0.01, 0.01, 5], SOLUSDT: [150, 0.01, 0.1, 5], XRPUSDT: [0.6, 0.0001, 1, 5], DOGEUSDT: [0.12, 0.00001, 1, 5], BNBUSDT: [580, 0.1, 0.01, 5], HYPEUSDT: [30, 0.001, 0.1, 5], SUIUSDT: [2, 0.0001, 1, 5], ADAUSDT: [0.4, 0.0001, 1, 5], LINKUSDT: [13, 0.001, 0.1, 5], AVAXUSDT: [28, 0.001, 0.1, 5], LTCUSDT: [70, 0.01, 0.1, 5] };
const mk = {}; for (const s of UNIVERSE) { const [px, tick, minQty] = P[s]; mk[s] = { px, tick, minQty, drift: (Math.random() - 0.5) * 0.0004, kl: [] }; let p = px; for (let i = 0; i < 200; i++) { const o = p; p *= 1 + mk[s].drift * 5 + (Math.random() - 0.5) * 0.004; mk[s].kl.unshift([Date.now() - (200 - i) * 300e3, o, Math.max(o, p) * 1.001, Math.min(o, p) * 0.999, p, 100, 100 * p]); } mk[s].px = p; }
setInterval(() => { for (const m of Object.values(mk)) { m.px *= 1 + m.drift + (Math.random() - 0.5) * 0.0012; } }, 1000);
import { simBalance, keepSimBalance, mountSimBalance } from '/js/sim-balance.js';
const acct = { eq: simBalance('crypto') };
keepSimBalance('crypto', () => acct.eq); mountSimBalance('crypto', () => acct.eq); let pos = null; const orders = new Map(); let seq = 1; const execs = [];
const ok = (result) => ({ retCode: 0, retMsg: 'OK', result });
const simKeys = () => { try { return JSON.parse(localStorage.getItem('nexus.cryptosim.keys') || '{}'); } catch { return {}; } };
window.__cryptoStatus = async () => { const k = simKeys(); return { ok: true, bybitConfigured: true, mode: k.mode || 'demo', bybitSource: k.bk ? 'site' : 'server', keyHint: k.bk ? '…' + k.bk.slice(-4) : '…SIM1', jev: true, jevSource: k.jev ? 'site' : 'server' }; };
window.__cryptoLink = async (b) => { const k = simKeys(); if (b.unlink === 'bybit' || b.unlink === 'all') { delete k.bk; delete k.mode; } if (b.unlink === 'jev' || b.unlink === 'all') delete k.jev; if (b.bybitKey) { k.bk = b.bybitKey; k.mode = b.mode || 'demo'; } if (b.jevKey) k.jev = '1'; localStorage.setItem('nexus.cryptosim.keys', JSON.stringify(k)); return window.__cryptoStatus(); };
window.__jevApi = async (state, q) => {
  await new Promise((r) => setTimeout(r, 350));
  const qid = Object.keys(q)[0], opts = Object.keys(q[qid].criteria);
  if (qid === 'coin') { const best = opts.sort((a, b) => (state[b].trend_efficiency - state[a].trend_efficiency))[0]; return { answers: { coin: { choice: best, probs: Object.fromEntries(opts.map((o) => [o, o === best ? 0.6 : 0.4 / (opts.length - 1)])) } }, ms: 350 }; }
  const lean = (state.return_30s_bps || 0) + (state.top_of_book_imbalance || 0) * 3; const pb = Math.min(0.97, Math.max(0.03, 0.5 + lean / 8 + (Math.random() - 0.5) * 0.3));
  return { answers: { side: { choice: pb >= 0.5 ? 'buy' : 'sell', probs: { buy: pb, sell: 1 - pb } } }, ms: 300 + Math.round(Math.random() * 200) };
};
window.__cryptoApi = async (method, path, p) => {
  await new Promise((r) => setTimeout(r, 40));
  const m = mk[p.symbol];
  if (path === '/v5/market/instruments-info') return ok({ list: [{ lotSizeFilter: { minOrderQty: String(m.minQty), qtyStep: String(m.minQty), minNotionalValue: '5' }, priceFilter: { tickSize: String(m.tick) } }] });
  if (path === '/v5/market/kline') { // the simulator keeps 5-minute candles; other timeframes are built from them
    m.kl[0][4] = m.px; const n = { 1: 1, 5: 1, 15: 3, 60: 12, 240: 48, D: 288 }[p.interval] || 1;
    if (n === 1) return ok({ list: m.kl.map((k) => k.map(String)) });
    const out = []; for (let i = 0; i + n <= m.kl.length; i += n) { const g = m.kl.slice(i, i + n); out.push([g[g.length - 1][0], g[g.length - 1][1], Math.max(...g.map((k) => k[2])), Math.min(...g.map((k) => k[3])), g[0][4], g.reduce((a, k) => a + k[5], 0), g.reduce((a, k) => a + k[6], 0)]); }
    return ok({ list: out.map((k) => k.map(String)) }); }
  if (path === '/v5/account/wallet-balance') return ok({ list: [{ totalEquity: String(acct.eq + (pos ? (mk[pos.sym].px - pos.avg) * pos.size : 0)) }] });
  if (path === '/v5/order/create') {
    const id = `sim-${seq++}`; const px = p.orderType === 'Market' ? m.px : +p.price; const o = { id, sym: p.symbol, side: p.side, qty: +p.qty, px, status: 'New', t: Date.now(), reduceOnly: p.reduceOnly };
    orders.set(id, o); if (p.orderType === 'Market' || Math.random() < 0.8) setTimeout(() => fill(o), p.orderType === 'Market' ? 50 : 1500); return ok({ orderId: id });
  }
  if (path === '/v5/order/realtime') { const o = orders.get(p.orderId); return ok({ list: o ? [{ orderStatus: o.status, cumExecQty: String(o.status === 'Filled' ? o.qty : 0), avgPrice: String(o.px) }] : [] }); }
  if (path === '/v5/order/cancel' || path === '/v5/order/cancel-all') { for (const o of orders.values()) if (o.status === 'New') o.status = 'Cancelled'; return ok({}); }
  if (path === '/v5/position/trading-stop') { if (pos) { pos.sl = +p.stopLoss; pos.tp = +p.takeProfit; } return ok({}); }
  if (path === '/v5/position/list') { checkStops(); return ok({ list: pos && pos.sym === p.symbol ? [{ size: String(Math.abs(pos.size)), side: pos.size > 0 ? 'Buy' : 'Sell', avgPrice: String(pos.avg), unrealisedPnl: String(((mk[pos.sym].px - pos.avg) * pos.size).toFixed(4)), stopLoss: String(pos.sl || ''), takeProfit: String(pos.tp || '') }] : [] }); }
  if (path === '/v5/execution/list') return ok({ list: execs.filter((x) => x.symbol === p.symbol) });
  return ok({ list: [] });
};
function fill(o) {
  if (o.status !== 'New') return; o.status = 'Filled'; const d = o.side === 'Buy' ? 1 : -1;
  execs.push({ symbol: o.sym, side: o.side, execPrice: String(o.px), execQty: String(o.qty), execFee: String(o.qty * o.px * 0.0002) });
  if (!pos) pos = { sym: o.sym, size: d * o.qty, avg: o.px }; else { acct.eq += (o.px - pos.avg) * pos.size; pos = null; }
}
function checkStops() { if (!pos || !pos.sl) return; const px = mk[pos.sym].px, d = Math.sign(pos.size); if ((px - pos.sl) * d <= 0 || (px - pos.tp) * d >= 0) fill({ id: 'stop', sym: pos.sym, side: d > 0 ? 'Sell' : 'Buy', qty: Math.abs(pos.size), px, status: 'New' }); }
class FakeWS { constructor() { this.readyState = 0; this.subs = new Set(); setTimeout(() => { this.readyState = 1; this.onopen?.(); }, 50); this.timer = setInterval(() => this.push(), 250); }
  send(s) { const m = JSON.parse(s); if (m.op === 'subscribe') m.args.forEach((a) => this.subs.add(a)); if (m.op === 'unsubscribe') m.args.forEach((a) => this.subs.delete(a)); }
  push() { for (const a of this.subs) { const sym = a.split('.').pop(), x = mk[sym]; if (!x) continue; const sp = x.px * 0.00008;
    if (a.startsWith('tickers.')) this.onmessage?.({ data: JSON.stringify({ topic: a, data: { lastPrice: String(x.px), bid1Price: String(x.px - sp), ask1Price: String(x.px + sp), turnover24h: String(1e8 * (1 + Math.random())), price24hPcnt: String(x.drift * 200), fundingRate: '0.0001', highPrice24h: String(x.px * 1.021), lowPrice24h: String(x.px * 0.974), volume24h: String(1e6), openInterestValue: String(3e8 * (0.8 + Math.random() * 0.01)) } }) });
    if (a.startsWith('orderbook.1.')) this.onmessage?.({ data: JSON.stringify({ topic: a, data: { b: [[String(x.px - sp), String(10 * Math.random())]], a: [[String(x.px + sp), String(10 * Math.random())]] } }) });
    if (a.startsWith('publicTrade.') && Math.random() < 0.5) this.onmessage?.({ data: JSON.stringify({ topic: a, data: [{ T: Date.now(), S: Math.random() < 0.5 + x.drift * 500 ? 'Buy' : 'Sell', p: String(x.px), v: '1' }] }) }); } }
  close() { clearInterval(this.timer); } }
window.__bybitWS = () => new FakeWS();
console.info('[Nexus Crypto Trader] Simulator active — nothing touches Bybit');

// Groq stand-in for Crypto (the other traders use the shared Turbo simulator): leans with order flow and the trend.
import { installTurboSim } from '/js/turbo.js';
installTurboSim();
const turboBase = window.__turboApi;
window.__turboApi = async (platform, cands, ctx = {}) => {
  if (platform !== 'crypto') return turboBase(platform, cands, ctx);
  await new Promise((r) => setTimeout(r, 500));
  const b = ctx.book || {}, lean = (b.return_30s_bps || 0) + (b.top_of_book_imbalance || 0) * 3 + (ctx.trend === 'up' ? 1.5 : ctx.trend === 'down' ? -1.5 : 0) + (Math.random() - 0.5);
  let side = lean > 0.5 ? 'buy' : lean < -0.5 ? 'sell' : null;
  if (!ctx.free && side && (ctx.trend === 'none' || (side === 'buy') !== (ctx.trend === 'up'))) side = null;
  const conf = side ? Math.round(Math.min(92, 62 + Math.abs(lean) * 6)) : 0;
  return { ok: true, model: 'sim-groq', latencyMs: 500, usage: { total_tokens: 500 }, summary: side ? `Simulated Groq: ${side}` : 'Simulated Groq: no clear side',
    decisions: cands.map((c) => ({ id: c.id, action: c.id === side ? 'TAKE' : 'SKIP', confidence: c.id === side ? conf : 0, reason: c.id === side ? 'Order flow and trend agree (sim)' : '' })) };
};
