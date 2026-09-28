// Nexus Crypto Trader UI (2.1 redesign): top bar with sections, watchlist with coin icons, market header, multi-timeframe
// chart with Nexus lines and trade markers, the AI analysis panel (Nexus trend + Jev), positions dock, live ticker and the
// animated preloader. Same page for real and simulated accounts — only the data source differs.
import { esc, download, stamp } from '/js/util.js';
import { fx } from '/js/fx.js';
import { mountPilot } from '/js/pilot.js';
import { log } from '/js/log.js';
import { CryptoEngine } from './engine.js';
import { KeepAlive } from '/js/keepalive.js';
import { mountLiveGuard } from '/js/live-guard.js';
import { VERSION, UNIVERSE } from './config.js';
import * as api from './api.js';
import { scrub, isAdmin, scrubDom } from '/js/role.js';
import { sounds } from '/js/sound.js';
import { learningNote } from '/js/learn-note.js';
import { structure, efficiency, atr as atrOf, ema as emaArr } from '/capital/js/ind.js';
addEventListener('nexus:learning', (e) => { if (e.detail.platform !== 'crypto') return; const n = learningNote(e.detail); toast(n.text, n.kind); });

const SIM = new URLSearchParams(location.search).has('sim');
const E = new CryptoEngine(); window.nexusCrypto = E;
const liveGuardKeep = new KeepAlive(); liveGuardKeep.watchVisibility(); mountLiveGuard({ platform: 'crypto', keep: liveGuardKeep });
const $ = (s) => document.querySelector(s);
const LS = { get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage blocked */ } } };
let dirty = true, dtab = 'position', serverVer = null, view = 'trading', aiTab = 'analysis', wcat = 'all', viewSym = null, picked = false;
let tf = LS.get('nexus.crypto.tf', '5m'), chartMode = LS.get('nexus.crypto.chartMode', 'candles') === 'line' ? 'line' : 'candles';
let linesOn = LS.get('nexus.crypto.lines', true) !== false;
const ind = { e20: true, e50: true, e200: true, vol: true, ...LS.get('nexus.crypto.ind', {}) };
const favs = new Set(LS.get('nexus.crypto.fav', ['BTCUSDT', 'ETHUSDT']));
const fmt = (x, d = 2) => (x == null || !Number.isFinite(+x) ? '—' : (+x).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }));
const money = (x) => fx.fmt(x); // USD, or KES for display (Engine → Show amounts in)
const pdp = (p) => (p >= 1000 ? 2 : p >= 10 ? 3 : p >= 1 ? 4 : 5);
const big = (x) => (x == null || !Number.isFinite(+x) ? '—' : x >= 1e9 ? `${fmt(x / 1e9, 2)}B` : x >= 1e6 ? `${fmt(x / 1e6, 1)}M` : x >= 1e3 ? `${fmt(x / 1e3, 1)}K` : fmt(x, 0));
const sgn = (x) => (x > 0 ? '+' : x < 0 ? '−' : '');
const paint = (id, h) => { const el = document.getElementById(id); if (el && el.__h !== h) { el.innerHTML = scrub(h); el.__h = h; } };
const glide = (id) => { const el = document.getElementById(id); if (!el) return; el.classList.remove('cx-in'); void el.offsetWidth; el.classList.add('cx-in'); sounds.play('nav'); };
function toast(m, k = '') { const t = document.createElement('div'); t.className = `toast ${k}`; t.textContent = scrub(m); $('#toasts').append(t); setTimeout(() => t.remove(), 5000); }
const tk = (sym) => String(sym || '').replace('USDT', '');

// ---------------- coins: names, categories, icons
const NAME = { BTC: 'Bitcoin', ETH: 'Ethereum', SOL: 'Solana', XRP: 'XRP', DOGE: 'Dogecoin', BNB: 'BNB', HYPE: 'Hyperliquid', SUI: 'Sui', ADA: 'Cardano', LINK: 'Chainlink', AVAX: 'Avalanche', LTC: 'Litecoin' };
const CAT = { l1: ['BTC', 'ETH', 'SOL', 'XRP', 'BNB', 'HYPE', 'SUI', 'ADA', 'AVAX', 'LTC'], defi: ['LINK', 'HYPE'], meme: ['DOGE'] };
const COLOR = { BTC: '#f7931a', ETH: '#627eea', SOL: '#7b5cff', XRP: '#23292f', DOGE: '#c2a633', BNB: '#f3ba2f', HYPE: '#50d2c1', SUI: '#4da2ff', ADA: '#0033ad', LINK: '#2a5ada', AVAX: '#e84142', LTC: '#345d9d' };
// Coin badges: the icon is a CSS background (loaded once and cached), laid over a coloured disc. Rebuilding a row
// every price tick then repaints instantly — an <img> per row would re-load and flash its letter each time.
const ICONS = new Set(['BTC', 'ETH', 'SOL', 'XRP', 'DOGE', 'BNB', 'SUI', 'ADA', 'LINK', 'AVAX', 'LTC']);
for (const c of ICONS) { const im = new Image(); im.decoding = 'async'; im.src = `/assets/coins/${c}.webp`; }
const coinIcon = (sym, cls = '') => { const c = tk(sym), has = ICONS.has(c); return `<span class="coin-i ${cls}${has ? ' has' : ''}" style="--cc:${COLOR[c] || '#3a3f7a'}${has ? `;background-image:url(/assets/coins/${c}.webp)` : ''}" aria-hidden="true">${has ? '' : esc(c[0] || '?')}</span>`; };

// ---------------- display candles for any timeframe (5m for the traded universe comes from the engine)
const TF = { '1m': ['1', 60e3], '5m': ['5', 300e3], '15m': ['15', 900e3], '1h': ['60', 3600e3], '4h': ['240', 14400e3], '1D': ['D', 86400e3] };
const kc = new Map();
function candles(sym) {
  if (tf === '5m' && E.klines.get(sym)) return E.klines.get(sym);
  const key = `${sym}|${tf}`, c = kc.get(key), [iv, P] = TF[tf];
  if (!c || (Date.now() - c.at > Math.min(60e3, P) && !c.busy)) {
    const e = c || { at: 0, k: null }; e.busy = true; kc.set(key, e);
    api.bybit('GET', '/v5/market/kline', { category: 'linear', symbol: sym, interval: iv, limit: 200 })
      .then((r) => { const k = (r.result?.list || []).map((x) => ({ t: +x[0], o: +x[1], h: +x[2], l: +x[3], c: +x[4], v: +x[6] })).reverse(); if (k.length) e.k = k; })
      .catch(() => {}).finally(() => { e.at = Date.now(); e.busy = false; dirty = true; });
  }
  const k = kc.get(key)?.k; if (!k?.length) return null;
  const px = priceOf(sym), last = k.at(-1), now = Date.now(); // the newest candle follows the live price
  if (px) { if (now < last.t + P) { last.c = px; last.h = Math.max(last.h, px); last.l = Math.min(last.l, px); } else if (now - last.t < 3 * P) k.push({ t: last.t + Math.floor((now - last.t) / P) * P, o: last.c, h: Math.max(last.c, px), l: Math.min(last.c, px), c: px, v: 0 }); }
  return k;
}
const priceOf = (sym) => { if (sym === E.coin && E.book) return (E.book.bid + E.book.ask) / 2; const t = E.tick.get(sym); return t ? +t.lastPrice || null : null; };
// Nexus's trend check for any coin (the same rule the engine applies to the traded coin).
function biasOf(sym) {
  if (sym === E.coin) return E.bias || { dir: 0, reason: '' };
  const c = E.klines.get(sym); if (!c || c.length < 60) return { dir: 0, reason: 'waiting for data' };
  const closes = c.map((x) => x.c), e20 = emaArr(closes, 20), e50 = emaArr(closes, 50), n = closes.length - 1;
  const slope = (e50[n] - e50[n - 6]) / (atrOf(c).at(-1) || 1), er = efficiency(closes, 24);
  if (er < 0.2) return { dir: 0, reason: `choppy (efficiency ${er.toFixed(2)}) — stay out` };
  if (e20[n] > e50[n] && slope > 0.05) return { dir: 1, reason: `5m uptrend (EMA20 > EMA50, efficiency ${er.toFixed(2)})` };
  if (e20[n] < e50[n] && slope < -0.05) return { dir: -1, reason: `5m downtrend (EMA20 < EMA50, efficiency ${er.toFixed(2)})` };
  return { dir: 0, reason: 'no clear 5m trend — stay out' };
}

const WHO = (c) => (c?.agree ? 'Jev + Groq' : c?.src === 'nexus' ? 'Nexus Engine' : c?.src === 'gemini' ? 'Gemini AI' : c?.src === 'groq' ? 'Groq' : c?.src === 'manual' ? 'You' : 'Jev');
const CONF = (c) => c?.conf == null ? 'Rule based' : `${Math.round(c.conf * 100)}%`;
// ---------------- the verdict: what Nexus + Jev + Groq say about the coin on screen
function verdict(sym) {
  const b = biasOf(sym), traded = sym === E.coin, calls = E.calls.filter((c) => c.coin === sym), last = calls.at(-1);
  const recent = calls.slice(-5), agree = b.dir ? recent.filter((c) => (c.side === 'buy' ? 1 : -1) === b.dir).length : 0;
  const need = E.s.minConf, pos = traded && E.position.size ? Math.sign(E.position.size) : 0;
  let side = null, conf = null, head, sub;
  if (pos) { side = pos > 0 ? 'buy' : 'sell'; conf = last ? Math.round(last.conf * 100) : null; head = pos > 0 ? 'LONG' : 'SHORT'; sub = 'Position open — Nexus is managing it'; }
  else if (!b.dir) { head = 'WAIT'; sub = 'Nexus trend: standing aside'; conf = last ? Math.round(last.conf * 100) : null; }
  else if (last && (last.side === 'buy' ? 1 : -1) === b.dir && last.conf >= need && traded) { side = last.side; conf = Math.round(last.conf * 100); head = side.toUpperCase(); sub = `Nexus ${b.dir > 0 ? 'up' : 'down'}trend + ${WHO(last)} ${conf}%`; }
  else { side = b.dir > 0 ? 'buy' : 'sell'; head = b.dir > 0 ? 'BUY SIDE' : 'SELL SIDE'; sub = traded ? `Waiting for the AI (Jev ≥${Math.round(need * 100)}%, Groq ≥${Math.round(E.s.groqMinConf * 100)}%) on the ${b.dir > 0 ? 'buy' : 'sell'} side` : 'Nexus trend only — AI calls run on the traded coin'; conf = last && traded ? Math.round(last.conf * 100) : null; }
  const px = priceOf(sym) || 0, d = side === 'buy' ? 1 : side === 'sell' ? -1 : b.dir || 1;
  const t = E.tick.get(sym), bid = sym === E.coin && E.book ? E.book.bid : +(t?.bid1Price || px), ask = sym === E.coin && E.book ? E.book.ask : +(t?.ask1Price || px);
  const entry = d > 0 ? bid : ask, tp = entry * (1 + d * E.s.tpPct / 100), sl = entry * (1 - d * E.s.stopPct / 100);
  const spread = px ? (ask - bid) / px * 1e4 : null;
  const risk = E.halted ? `Blocked — ${E.halted}` : spread != null && spread > E.s.maxSpreadBps ? `Blocked — spread ${fmt(spread, 1)} bps` : !E.status.bybitConfigured ? 'Signals only — Bybit not linked' : 'Passed';
  return { b, traded, last, agree, recentN: recent.length, side, conf, head, sub, entry, tp, sl, rr: E.s.tpPct / E.s.stopPct, risk, spread, d };
}

// ---------------- render
function frame() {
  if (!dirty) return; dirty = false;
  try {
    if (!picked && E.coin && viewSym !== E.coin) { viewSym = E.coin; NX.key = ''; } if (!viewSym || !UNIVERSE.includes(viewSym)) viewSym = E.coin || UNIVERSE[0];
    topbar(); banner();
    if (view === 'trading') { watchlist(); mhead(); aiPanel(); dock('dock', dtab); moveInk(); }
    else page();
    ticker();
    document.querySelectorAll('[data-cmode]').forEach((b) => b.classList.toggle('on', b.dataset.cmode === chartMode));
    document.querySelectorAll('[data-nxlines]').forEach((b) => b.classList.toggle('on', linesOn));
    paint('tfs', Object.keys(TF).map((k) => `<button class="${k === tf ? 'on' : ''}" data-tf="${k}" type="button">${k}</button>`).join(''));
    const at = $('#autotog'); if (at) at.checked = E.s.automation === 'auto';
    const ca = document.querySelector('.x-closeall'); if (ca) ca.disabled = !E.position.size;
  } catch (e) { console.error(e); }
}
function topbar() {
  $('#env').className = `env ${E.mode === 'live' ? 'live' : 'demo'}`; $('#env').textContent = SIM ? 'SIMULATOR' : `BYBIT ${E.mode.toUpperCase()}`;
  const dayPl = E.equity != null && E.dayStart ? E.equity - E.dayStart.eq : null, upl = E.position.size ? E.position.upl : 0;
  const cl = (x) => (x > 0 ? 'up' : x < 0 ? 'down' : '');
  paint('metrics', [['Equity', money(E.equity)], ['Unrealised P/L', `<span class="${cl(upl)}">${sgn(upl)}${money(Math.abs(upl))}</span>`], ['Daily P/L', `<span class="${cl(dayPl)}">${dayPl == null ? '—' : sgn(dayPl) + money(Math.abs(dayPl))}</span>`]].map(([k, v]) => `<div class="m"><span>${k}</span><b>${v}</b></div>`).join(''));
  document.querySelectorAll('#xnav [data-view]').forEach((b) => b.classList.toggle('on', b.dataset.view === view));
  paint('ccy', fx.switchHTML());
  const on = E.s.automation === 'auto' || E.s.automation === 'confirm', linked = !!E.status.bybitConfigured;
  paint('xgo', !linked ? '' : on ? `<button class="x-go on" data-pilot="fab" type="button" title="Pause — keep the position, open nothing new"><span class="dot"></span>Trading<b>Pause</b></button>`
    : `<button class="x-go" data-pilot="fab" type="button" title="Start automatic trading"><svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M7 4.5v15l12-7.5z" fill="currentColor"/></svg>Start trading</button>`);
  const n = notes().filter((x) => x.t > LS.get('nexus.crypto.seen', 0)).length; $('#belldot').hidden = !n;
}
function banner() {
  const b = [], st = E.status;
  if (SIM) b.push('<div class="b info"><b>Simulator</b> Nothing touches Bybit — simulated prices, exchange and rule-based stand-ins for Jev and Groq.</div>');
  if (E.mode === 'live') b.push('<div class="b live"><b>BYBIT LIVE</b> Real money.</div>');
  if (!st.bybitConfigured && ('bybitConfigured' in E.status)) b.push('<div class="b warn"><b>Bybit not linked</b> Prices and signals work; to place orders, add your Bybit API key. <button class="btn sm" data-view="settings" type="button">Link Bybit</button></div>');
  if (!E.jevOk && ('bybitConfigured' in E.status)) b.push('<div class="b warn"><b>Jev not connected</b> Nexus picks coins alone and makes no fast calls until you add an AI Gateway key. <button class="btn sm" data-view="settings" type="button">Add key</button></div>');
  if (E.halted) b.push(`<div class="b warn"><b>Halted</b> ${esc(E.halted)} — trading resumes tomorrow.</div>`);
  if (serverVer?.crypto && serverVer.crypto !== VERSION) b.push(`<div class="b warn">Nexus Crypto Trader v${esc(serverVer.crypto)} is deployed — <a href="" style="color:inherit"><b>refresh</b></a>.</div>`);
  paint('banner', b.join(''));
}
function rows() {
  const rank = new Map(E.ranking.map((r, i) => [r.sym, { ...r, i }]));
  return UNIVERSE.map((sym) => { const t = E.tick.get(sym) || {}, r = rank.get(sym); return { sym, coin: tk(sym), px: priceOf(sym), chg: t.price24hPcnt != null ? +t.price24hPcnt * 100 : null, r, t }; })
    .sort((a, b) => (a.r?.i ?? 99) - (b.r?.i ?? 99));
}
function watchlist() {
  const all = rows(), q = ($('#coinq')?.value || '').trim().toUpperCase();
  const pick = all.filter((x) => (wcat === 'all' || (wcat === 'top' ? (x.r?.i ?? 99) < 5 : wcat === 'fav' ? favs.has(x.sym) : CAT[wcat]?.includes(x.coin))) && (!q || x.coin.includes(q) || (NAME[x.coin] || '').toUpperCase().includes(q)));
  paint('wcount', `${pick.length} of ${all.length}`);
  paint('ranking', pick.map((x, i) => `<div class="x-wrow ${x.sym === viewSym ? 'sel' : ''}" data-coin="${x.sym}" title="${x.r ? `Nexus score ${x.r.score} · 5m move ${fmt(x.r.cover, 1)}× fees · spread ${fmt(x.r.spreadBps, 1)} bps${x.r.ok ? '' : ' · skipped (spread or minimum order)'}` : ''}">
    <span class="rk">${i + 1}</span><div class="cn ${x.r && !x.r.ok ? 'off' : ''}">${coinIcon(x.sym)}<div style="min-width:0"><b>${x.coin}</b><small>${x.sym === E.coin ? '<span class="x-trad">● Trading</span>' : NAME[x.coin] || x.coin}</small></div></div>
    <span class="px">${x.px ? `$${fmt(x.px, pdp(x.px))}` : '—'}</span><span class="ch ${x.chg > 0 ? 'up' : x.chg < 0 ? 'down' : ''}">${x.chg == null ? '—' : `${sgn(x.chg)}${fmt(Math.abs(x.chg))}%`}</span>
    <button class="x-star ${favs.has(x.sym) ? 'on' : ''}" data-fav="${x.sym}" type="button" aria-label="Favourite">${favs.has(x.sym) ? '★' : '☆'}</button></div>`).join('') || `<div class="empty">${wcat === 'fav' ? 'Tap ☆ to add favourites.' : 'No coin matches.'}</div>`);
  paint('wnote', E.coin ? `Nexus is trading <b>${tk(E.coin)}</b> — chosen by ${E.coinBy === 'jev' ? 'Jev' : 'Nexus'} (${esc(E.coinReason || '')}). Tap any coin to view its chart and trend.` : 'Nexus is ranking the coins…');
}
let prevPx = null;
function mhead() {
  const sym = viewSym, t = E.tick.get(sym) || {}, px = priceOf(sym), chg = t.price24hPcnt != null ? +t.price24hPcnt * 100 : null, dp = pdp(px || 1);
  const abs = px && chg != null ? px - px / (1 + chg / 100) : null;
  const flash = px && prevPx && prevPx[0] === sym && px !== prevPx[1] ? (px > prevPx[1] ? 'fl-up' : 'fl-dn') : ''; prevPx = px ? [sym, px] : prevPx;
  const st = [['24h High', t.highPrice24h ? fmt(+t.highPrice24h, dp) : '—'], ['24h Low', t.lowPrice24h ? fmt(+t.lowPrice24h, dp) : '—'], ['24h Volume', big(+t.turnover24h)], ['Funding rate', t.fundingRate != null ? `<span class="${+t.fundingRate >= 0 ? 'up' : 'down'}">${fmt(+t.fundingRate * 100, 4)}%</span>` : '—'], ['Open interest', big(+t.openInterestValue)]];
  paint('mhead', `<div class="id">${coinIcon(sym, 'lg')}<div><h2>${esc(sym)}</h2><small>${NAME[tk(sym)] || tk(sym)} · USDT perpetual</small></div></div>
    <div class="pr"><b class="${flash}">${px ? fmt(px, dp) : '—'}</b>${chg != null ? `<span class="${chg > 0 ? 'up' : chg < 0 ? 'down' : ''}">${sgn(abs)}${fmt(Math.abs(abs), dp)} (${sgn(chg)}${fmt(Math.abs(chg))}%)</span>` : ''}</div>
    <div class="st">${st.map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`).join('')}</div>
    <div class="acts"><button class="x-star ${favs.has(sym) ? 'on' : ''}" data-fav="${sym}" type="button" aria-label="Favourite">${favs.has(sym) ? '★' : '☆'}</button></div>`);
}
const RI = { cons: '<path d="M4 6h16M4 12h10M4 18h13"/>', trend: '<path d="M3 17l5-5 4 3 8-9"/>', risk: '<path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6z"/>', setup: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/>', entry: '<circle cx="12" cy="12" r="8"/><path d="M12 8v8M8 12h8"/>', tp: '<circle cx="12" cy="12" r="8"/><path d="m8.5 12 2.5 2.5 4.5-5"/>', sl: '<circle cx="12" cy="12" r="8"/><path d="M8 12h8"/>', rr: '<path d="M5 20V10M12 20V4M19 20v-7"/>' };
const ico = (k) => `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${RI[k]}</svg>`;
function aiAnalysisHtml(sym, full = false) {
  const v = verdict(sym), dp = pdp(v.entry || 1), sh = E.shadow, jRight = sh.n ? Math.round(sh.right / sh.n * 100) : null;
  const j = E.calls.filter((c) => c.coin === sym && c.src === 'jev').at(-1), g = E.calls.filter((c) => c.coin === sym && c.src === 'groq').at(-1), m = E.calls.filter((c) => c.coin === sym && c.src === 'gemini').at(-1);
  const trend = v.b.dir > 0 ? '<span class="up">↗ Bullish</span>' : v.b.dir < 0 ? '<span class="down">↘ Bearish</span>' : '<span>Choppy — stay out</span>';
  const setup = v.b.dir ? `${v.b.dir > 0 ? 'Trend continuation long' : 'Trend continuation short'}` : 'None';
  const canExec = v.traded && v.side && !E.position.size && !E.order && E.status.bybitConfigured && !E.halted && !!E.book;
  const act = notes().slice(0, full ? 14 : 6);
  return `<div class="x-ai-in">
    <div class="x-aih"><img src="/assets/nexus-n-128.webp" alt=""><div><b>NEXUS AI ANALYSIS</b><small>Nexus trend + ${aiName()} for ${esc(sym)}${E.s.turbo ? ' · AI trades on its own' : ''}</small></div><span class="x-livep"><i></i>Live</span></div>
    <div class="x-verdict ${v.side || ''}">${coinIcon(sym, 'lg')}<div class="vs"><b>${v.head}</b><small>${esc(v.sub)}</small></div><div class="vc"><b>${v.conf != null ? `${v.conf}%` : '—'}</b><small>${v.last ? `${WHO(v.last)} confidence` : 'AI confidence'}</small></div></div>
    <div class="x-rows">
      <div class="r"><span class="k">${ico('cons')}AI consensus</span><span class="v">${v.b.dir && v.traded ? `<span class="x-bars">${[0, 1, 2, 3, 4].map((i) => `<i class="${i < v.agree ? 'on' : ''}"></i>`).join('')}</span>${v.agree}/${v.recentN || 5}` : '—'}</span></div>
      <div class="r"><span class="k">${ico('trend')}Trend analysis</span><span class="v">${trend}</span></div>
      <div class="r"><span class="k">${ico('risk')}Risk filter</span><span class="v ${v.risk === 'Passed' ? 'up' : 'down'}">${esc(v.risk)}</span></div>
      <div class="r"><span class="k">${ico('setup')}Trade setup</span><span class="v">${setup}</span></div>
      <div class="r"><span class="k">${ico('entry')}Entry</span><span class="v">${v.entry ? `${fmt(v.entry, dp)} <small class="dim">post-only</small>` : '—'}</span></div>
      <div class="r"><span class="k">${ico('tp')}Take profit</span><span class="v up">${v.entry ? fmt(v.tp, dp) : '—'} <small class="dim">+${fmt(E.s.tpPct, 1)}%</small></span></div>
      <div class="r"><span class="k">${ico('sl')}Stop loss</span><span class="v down">${v.entry ? fmt(v.sl, dp) : '—'} <small class="dim">−${fmt(E.s.stopPct, 1)}%</small></span></div>
      <div class="r"><span class="k">${ico('rr')}Risk / reward</span><span class="v">${fmt(v.rr, 1)} : 1</span></div>
    </div>
    <div class="x-voters">
      <div class="x-voter"><span class="vi"><img src="/assets/nexus-n-128.webp" alt=""></span><b class="${v.b.dir > 0 ? 'up' : v.b.dir < 0 ? 'down' : ''}">${v.b.dir > 0 ? 'BULLISH' : v.b.dir < 0 ? 'BEARISH' : 'NEUTRAL'}</b><small>Nexus trend</small></div>
      <div class="x-voter"><span class="vi">${JEV}</span><b class="${j?.side === 'buy' ? 'up' : j ? 'down' : ''}">${v.traded && j ? `${j.side === 'buy' ? 'BULLISH' : 'BEARISH'} ${Math.round(j.conf * 100)}%` : v.traded ? (!E.jevOk ? 'OFF' : !E.uses('jev') ? 'NOT USED' : 'THINKING') : 'NOT ON THIS COIN'}</b><small>Jev fast calls${jRight != null ? ` · ${jRight}% right` : ''}</small></div>
      <div class="x-voter"><span class="vi">${GROQ}</span><b class="${g?.side === 'buy' ? 'up' : g ? 'down' : ''}">${v.traded && g ? `${g.side === 'buy' ? 'BULLISH' : 'BEARISH'} ${Math.round(g.conf * 100)}%` : v.traded ? (!E.groqOk ? 'OFF' : !E.uses('groq') ? 'NOT USED' : E.groqBusy ? 'THINKING' : E.groqLast && !E.groqLast.side ? 'NO SIDE' : 'WAITING') : 'NOT ON THIS COIN'}</b><small>Groq calls</small></div>
      <div class="x-voter"><span class="vi">Gemini AI</span><b class="${m?.side === 'buy' ? 'up' : m ? 'down' : ''}">${v.traded && m ? `${m.side === 'buy' ? 'BULLISH' : 'BEARISH'} ${Math.round(m.conf * 100)}%` : v.traded ? (!E.geminiOk ? 'OFF' : !E.uses('gemini') ? 'NOT USED' : E.groqBusy ? 'THINKING' : 'WAITING') : 'NOT ON THIS COIN'}</b><small>Gemini AI calls</small></div>
    </div>
    <button class="x-exec ${E.mode === 'live' ? 'live' : ''}" data-do="exec" type="button" ${canExec ? '' : 'disabled'} title="${canExec ? 'Place a post-only limit order at the minimum size, with stop-loss and take-profit' : !v.traded ? 'Nexus trades the coin it chose — switch to it to trade' : E.position.size ? 'A position is already open' : !E.status.bybitConfigured ? 'Link Bybit first' : 'Nothing to trade right now'}">⚡ ${v.side ? `Execute ${v.side.toUpperCase()}` : 'Execute trade'} (${SIM ? 'Simulator' : E.mode === 'live' ? 'LIVE' : 'Demo'})</button>
    <div class="x-acth"><span>Recent AI activity</span>${full ? '' : '<button class="btn sm ghost" data-view="ai" type="button">View all</button>'}</div>
    <div class="x-act">${act.map((a) => `<div class="a"><span>${new Date(a.t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</span><i class="${a.c}">${a.i}</i><div>${esc(a.text)}</div></div>`).join('') || '<div class="empty">Activity appears here as Nexus works.</div>'}</div>
  </div>`;
}
const GROQ = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="#38bdf8" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l7.5 4.3v9.4L12 21l-7.5-4.3V7.3z"/><path d="M12 8v8M8.5 10l3.5 2 3.5-2"/></svg>';
const aiName = () => ({ both: 'Jev + Groq', jev: 'Jev', groq: 'Groq', gemini: 'Gemini AI', split: 'Jev ∥ Groq' })[E.brain()] || 'AI off';
const JEV = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="#b9a6ff" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.4" fill="#b9a6ff"/></svg>';
// Activity: Jev calls that acted, plus the engine's own notes (coin picks, orders, fills, closes, halts).
function notes() {
  const a = E.calls.slice(-40).filter((c) => /^(limit|close|signal|awaiting)/.test(c.action)).map((c) => ({ t: c.t, i: c.side === 'buy' ? '↗' : '↘', c: c.side === 'buy' ? 'g' : 'r', text: `${WHO(c)} ${c.side.toUpperCase()} ${CONF(c)} on ${tk(c.coin)} — ${c.action}` }));
  const b = log.events.filter((e) => e.cat === 'crypto' || e.cat === 'turbo').filter((e) => e.level !== 'debug').slice(-30).map((e) => ({ t: e.t, i: e.level === 'trade' ? '⚡' : e.level === 'warn' || e.level === 'error' ? '!' : '•', c: e.level === 'error' ? 'r' : e.level === 'trade' || e.level === 'ok' ? 'g' : '', text: e.msg }));
  return [...a, ...b].sort((x, y) => y.t - x.t);
}
let lastCallId = null;
function signalsHtml(limit = 60) {
  const newest = E.calls.at(-1), fresh = newest && newest.id !== lastCallId ? newest.id : null; if (newest) lastCallId = newest.id;
  const ap = E.pending ? `<div class="shot PRIME" style="margin:10px"><b>Approve ${E.pending.call.side.toUpperCase()} ${esc(tk(E.coin))}?</b><div class="why">${WHO(E.pending.call)} ${CONF(E.pending.call)}${E.pending.call.src === 'nexus' ? '' : E.s.turbo ? ' (AI on its own)' : ' + Nexus trend'} · minimum size</div><div class="row" style="margin-top:8px"><button class="btn buy sm" data-do="approve" type="button">Approve</button><button class="btn sm" data-do="dismiss" type="button">Dismiss</button></div></div>` : '';
  return ap + (E.calls.slice(-limit).reverse().map((c) => `<div class="feedrow ${c === newest ? 'newest' : ''} ${c.id === fresh ? 'fresh' : ''}"><span class="tm">${c === newest ? '<i class="live" aria-hidden="true"></i>' : ''}${new Date(c.t).toLocaleTimeString('en-GB', { hour12: false })}</span><span class="src ${c.agree ? 'duo' : c.src || 'jev'}">${WHO(c)}</span><b class="${c.side === 'buy' ? 'up' : 'down'}">${c.side.toUpperCase()}</b><span class="cf">${CONF(c)}</span><span class="tk">${esc(tk(c.coin))}</span><span class="act ${/^(limit|close|signal)/.test(c.action) ? 'trade' : ''}" title="${esc(c.action)}">${esc(c.action)}</span></div>`).join('') || `<div class="empty">${E.jevOk || E.groqOk || E.geminiOk ? 'AI calls appear here.' : 'No AI is connected — add the AI Gateway key in Settings.'}</div>`);
}
function aiPanel() { paint('aipanel', aiTab === 'signals' ? signalsHtml() : aiAnalysisHtml(viewSym)); document.querySelectorAll('[data-ai]').forEach((b) => b.classList.toggle('on', b.dataset.ai === aiTab)); }

// ---------------- dock (also used by the Portfolio / AI / Settings pages)
function posTable() {
  const p = E.position;
  const positions = E.positions?.length ? E.positions : p.size ? [{ symbol: E.coin, size: Math.abs(p.size), side: p.size > 0 ? 'Buy' : 'Sell', avgPrice: p.avg, unrealisedPnl: p.upl, liqPrice: p.liq, takeProfit: p.tp, stopLoss: p.sl }] : [];
  if (!positions.length) return `<div class="empty"><div>Flat. ${E.order ? `Limit ${esc(E.order.side)} ${E.order.qty} @ ${E.order.px} working…` : `Nexus waits for ${aiName()} (Jev ≥${Math.round(E.s.minConf * 100)}%, Groq ≥${Math.round(E.s.groqMinConf * 100)}% sure)${E.s.turbo ? '' : ' to agree with its trend'}.`}</div><div class="dim">No open position</div></div>`;
  return `<table><thead><tr><th>Symbol</th><th>Side</th><th class="num">Size</th><th class="num">Entry price</th><th class="num">Mark price</th><th class="num">Liq. price</th><th class="num">Unrealised P/L</th><th class="num">P/L %</th><th>TP / SL</th><th></th></tr></thead><tbody>${positions.map(x => {
    const sym = x.symbol, avg = +x.avgPrice || 0, upl = +x.unrealisedPnl || 0, size = +x.size || 0, mark = priceOf(sym), roi = avg && size ? upl / (avg * size) * 100 : null, dp = pdp(avg || 1);
    return `<tr><td><div class="x-sym">${coinIcon(sym, 'sm')}<div><b>${esc(sym)}</b><small>Perpetual</small></div></div></td><td><span class="x-pill ${x.side === 'Buy' ? 'long' : 'short'}">${x.side === 'Buy' ? 'LONG' : 'SHORT'}</span></td><td class="num">${size}</td><td class="num">${fmt(avg, dp)}</td><td class="num">${mark ? fmt(mark, dp) : '—'}</td><td class="num">${x.liqPrice ? fmt(+x.liqPrice, dp) : '—'}</td><td class="num ${upl > 0 ? 'up' : 'down'}">${money(upl)}</td><td class="num ${roi > 0 ? 'up' : 'down'}">${roi == null ? '—' : `${sgn(roi)}${fmt(Math.abs(roi))}%`}</td><td class="mono">${esc(x.takeProfit || '—')} / ${esc(x.stopLoss || '—')}</td><td><button class="btn sm" data-do="close" data-symbol="${esc(sym)}" type="button">Close</button></td></tr>`;
  }).join('')}</tbody></table>`;
}
function tradesTable(n = 200) {
  const t = E.trades.slice(-n).reverse();
  return `<div class="row" style="padding:8px 10px"><button class="btn sm" data-do="csv" type="button">Download trades CSV</button></div>` + (t.length ? `<table><thead><tr><th>Opened</th><th>Coin</th><th>Coin chosen by</th><th>Side</th><th class="num">Qty</th><th class="num">Entry</th><th class="num">Exit</th><th>Placed by</th><th class="num">AI</th><th class="num">P/L after fees</th><th>Exit reason</th></tr></thead><tbody>${t.map((x) => `<tr><td class="mono">${new Date(x.openedAt).toLocaleString('en-GB', { hour12: false })}</td><td><div class="x-sym">${coinIcon(x.coin, 'sm')}${esc(tk(x.coin))}</div></td><td><span class="who ${x.coinBy}">${x.coinBy === 'jev' ? 'Jev' : 'Nexus'}</span></td><td><span class="x-pill ${x.side === 'buy' ? 'long' : 'short'}">${x.side.toUpperCase()}</span></td><td class="num">${x.qty}</td><td class="num">${x.entry}</td><td class="num">${x.exit ?? '—'}</td><td>${esc(ORIGIN_T[x.origin] || 'Nexus + Jev')}</td><td class="num">${x.jevConf != null ? Math.round(x.jevConf * 100) + '%' : '—'}</td><td class="num ${x.pl > 0 ? 'up' : x.pl < 0 ? 'down' : ''}">${x.pl == null ? (x.status === 'open' ? 'open' : '—') : money(x.pl)}</td><td>${esc(x.exitReason || '')}</td></tr>`).join('')}</tbody></table>` : '<div class="empty"><div>No trades yet.</div></div>');
}
function jevTable() {
  const s = E.shadow;
  return `<div style="padding:12px"><p class="muted">Every Jev call is checked 30 seconds later against the real price. This is Jev's track record — whether it's worth trusting.</p><table><tbody>
    <tr><td>Calls scored</td><td class="num">${s.n}</td></tr><tr><td>Direction right (all calls)</td><td class="num">${s.n ? fmt(s.right / s.n * 100, 1) + '%' : '—'}</td></tr>
    <tr><td>Direction right (≥${Math.round(E.s.minConf * 100)}% sure)</td><td class="num">${s.hiN ? fmt(s.hiRight / s.hiN * 100, 1) + '% of ' + s.hiN : '—'}</td></tr>
    <tr><td>Average result per call after a round-trip fee</td><td class="num ${s.netBps > 0 ? 'up' : 'down'}">${s.n ? fmt(s.netBps / s.n, 2) + ' bps' : '—'}</td></tr></tbody></table>
    <p class="muted" style="margin-top:10px">50% = coin-flip. The number that matters is the last one: above zero means Jev's calls would beat the fees.</p></div>`;
}
const activityHtml = () => `<div class="log">${log.events.filter((e) => e.level !== 'debug').slice(-200).reverse().map((e) => `<div class="e ${e.level}"><span class="dim">${new Date(e.t).toLocaleTimeString('en-GB', { hour12: false })}</span><span>${e.level.toUpperCase()}</span><span>${esc(e.msg)}</span></div>`).join('')}</div>`;
function dock(id, tab) {
  const el = document.getElementById(id); if (!el) return;
  if (tab === 'position') paint(id, posTable());
  else if (tab === 'orders') paint(id, E.order ? `<table><thead><tr><th>Symbol</th><th>Side</th><th>Type</th><th class="num">Qty</th><th class="num">Price</th><th class="num">Working for</th></tr></thead><tbody><tr><td><div class="x-sym">${coinIcon(E.coin, 'sm')}${esc(E.coin)}</div></td><td><span class="x-pill ${E.order.side === 'buy' ? 'long' : 'short'}">${E.order.side.toUpperCase()}</span></td><td>Limit · post-only</td><td class="num">${E.order.qty}</td><td class="num">${E.order.px}</td><td class="num">${Math.round((Date.now() - E.order.t) / 1000)} s of ${E.s.makerWaitS}</td></tr></tbody></table>` : `<div class="empty"><div>No open orders.</div><div class="dim">Nexus places post-only limit orders; unfilled ones are cancelled after ${E.s.makerWaitS} s.</div></div>`);
  else if (tab === 'trades') paint(id, tradesTable());
  else if (tab === 'jev') paint(id, jevTable());
  else if (tab === 'activity') paint(id, activityHtml());
  else if (tab === 'keys' && el.__tab !== 'keys') { el.__h = null; el.innerHTML = keysHtml(); }
  else if (tab === 'settings' && el.__tab !== 'settings') { el.__h = null; el.innerHTML = settingsHtml(); }
  el.__tab = tab;
}
function keysHtml() {
  const st = E.status, src = (s) => (s === 'site' ? 'linked on this device' : s === 'server' ? 'set on the server (Netlify)' : 'not set');
  return `<div class="settings keys">
    <div class="keycard"><h4>Bybit</h4><p class="muted">Status: <b class="${st.bybitConfigured ? 'up' : ''}">${st.bybitConfigured ? `${src(st.bybitSource)} · key ${esc(st.keyHint || '')} · ${String(st.mode || 'demo').toUpperCase()}` : 'not linked'}</b></p>
      ${keyMsg ? `<div class="keymsg ${keyMsg.bad ? 'bad' : 'good'}">${keyMsg.text}</div>` : ''}
      <div class="field"><label>API key</label><input class="input" id="k-bk" autocomplete="off" spellcheck="false" placeholder="e.g. AbCd1234EfGh5678"></div>
      <div class="field"><label>API secret</label><input class="input" id="k-bs" type="password" autocomplete="new-password" spellcheck="false"></div>
      <div class="field"><label>Account</label><select class="input" id="k-mode"><option value="demo" ${st.mode !== 'live' ? 'selected' : ''}>Demo trading (api-demo.bybit.com)</option><option value="live" ${st.mode === 'live' ? 'selected' : ''}>Live — real money</option></select></div>
      <div class="row"><button class="btn primary" data-do="link-bybit" type="button">Save & test</button>${st.bybitSource === 'site' ? '<button class="btn sm ghost" data-do="unlink-bybit" type="button">Unlink Bybit</button>' : ''}</div>
      <p class="muted" style="font-size:11.5px">Create the key in Bybit (Demo Trading → API for demo keys) with <b>Contracts → Orders & Positions: Read-Write</b> only. Never tick Withdraw or Transfer.</p></div>
    ${(() => { const built = st.jev && (st.jevSource === 'builtin' || st.jevSource === 'server'), form = `<div class="field"><label>Your own Jev key (OpenRouter, TypeSafe or AI Gateway)</label><input class="input" id="k-jev" type="password" autocomplete="new-password" spellcheck="false" placeholder="sk-or-… or vck_…"></div>
      <div class="row"><button class="btn primary" data-do="link-jev" type="button">Save</button>${st.jevSource === 'site' ? '<button class="btn sm ghost" data-do="unlink-jev" type="button">Remove — use the built-in key</button>' : ''}</div>`;
      return `<div class="keycard"><h4>Jev, Groq &amp; Gemini AI</h4><p class="muted">Jev: <b class="${st.jev ? 'up' : 'down'}">${!st.jev ? 'not connected' : st.jevSource === 'builtin' ? 'built into Nexus — nothing to do' : st.jevSource === 'server' ? 'set on the server — nothing to do' : 'your own key, linked on this device'}</b><br>Groq: <b class="${E.groqOk ? 'up' : 'down'}">${E.groqOk ? 'built into Nexus — nothing to do' : 'not available right now'}</b><br>Gemini AI: <b class="${E.geminiOk ? 'up' : 'down'}">${E.geminiOk ? 'set on the server — ready' : 'not available right now'}</b></p>
      ${built ? `<details class="own"><summary class="muted" style="cursor:pointer">Use your own Jev key instead (optional)</summary>${form}</details>` : form}</div>`; })()}
    <p class="muted" style="grid-column:1/-1;font-size:11.5px">Keys you save here are encrypted and kept only in this browser (the page itself can't read them back); Netlify doesn't store them. Clearing site data or using another device means linking again. Keys linked here are used instead of any set on the server.</p></div>`;
}
const ORIGIN_T = { nexus: 'Nexus Engine', 'nexus+jev': 'Nexus + Jev', 'nexus+groq': 'Nexus + Groq', 'nexus+gemini': 'Nexus + Gemini AI', 'nexus+jev+groq': 'Nexus + Jev + Groq', jev: 'Jev AI', groq: 'Groq AI', gemini: 'Gemini AI', 'jev+groq': 'Jev + Groq', manual: 'You' };
function settingsHtml() {
  const s = E.s, f = (k, l, h, st = 'any') => `<div class="field"><label>${l}</label><input class="input" type="number" step="${st}" data-set="${k}" value="${s[k]}"><span class="muted" style="font-size:11px">${h}</span></div>`;
  const sel = (k, l, h, opts) => `<div class="field"><label>${l}</label><select class="input" data-sets="${k}">${opts.map(([v, t]) => `<option value="${v}" ${String(s[k]) === String(v) ? 'selected' : ''}>${t}</option>`).join('')}</select><span class="muted" style="font-size:11px">${h}</span></div>`;
  return `<div class="settings">${sel('nexusEnabled', 'Nexus Engine trades', 'On: Nexus scans and places its own qualified entries alongside the AI lanes.', [['true', 'On'], ['false', 'Off']])}${sel('brain', 'Which AI works with Nexus', `Jev: fast calls every few seconds. Groq or Gemini AI: a considered call every ${s.groqEveryS} s. Together: a call only trades if the other AI doesn't point the other way. Separately: each trades on its own, labelled.`, [['both', 'Jev + Groq together'], ['split', 'Jev and Groq separately'], ['jev', 'Jev only'], ['groq', 'Groq only'], ['gemini', 'Gemini AI only']])}${sel('turbo', 'How the AI trades', 'Help Nexus: an AI call only trades with Nexus\'s 5-minute trend. On its own: the AI trades any side it is sure of — your stop-loss, take-profit and daily loss limit still apply.', [['false', 'Help Nexus (with the trend)'], ['true', 'Trade on its own (Turbo)']])}${f('groqMinConf', 'Groq / Gemini AI conviction bar (0–1)', 'Only act when the selected AI is at least this sure', '0.01')}${f('groqEveryS', 'Seconds between Groq / Gemini AI calls', 'Groq is also paced to last its free daily budget', '1')}${f('minConf', 'Jev conviction bar (0–1)', 'Only act when Jev is at least this sure', '0.01')}${f('jevPaceS', 'Seconds between Jev calls', 'Lower = faster, uses more of your AI Gateway allowance', '1')}${f('minHoldS', 'Minimum seconds between trades', 'No flip-flopping', '1')}${f('stopPct', 'Stop-loss (% from entry)', 'Attached on Bybit immediately after the fill', '0.1')}${f('tpPct', 'Take-profit (% from entry)', 'Attached on Bybit immediately after the fill', '0.1')}${f('dailyLossUsd', 'Daily loss limit ($)', 'Halts trading for the day', '0.5')}${f('maxMinNotional', 'Skip coins with minimum order above ($)', 'Keeps trades at the smallest size', '1')}${f('reselectMin', 'Re-choose coin every (minutes)', 'Never while a trade is open', '1')}
    <div class="row" style="grid-column:1/-1"><span class="muted">Order size is always Bybit's minimum for the chosen coin. Nexus Crypto Trader v${VERSION}.</span></div></div>`;
}

// ---------------- pages
const autoSeg = () => `<div class="x-seg">${[['signals', 'Signals'], ['confirm', 'Confirm'], ['auto', 'Auto']].map(([k, l]) => `<button data-auto="${k}" class="${E.s.automation === k ? 'on' : ''}" type="button">${l}</button>`).join('')}</div>`;
function page() {
  const el = $('#page'); let h = '';
  if (view === 'markets') {
    const r = rows();
    h = `<div class="x-card"><h2>Markets</h2><p class="lead">Every coin Nexus watches, ranked by its score: steady trend, moves big enough to beat fees, tight spread and a small minimum order. Nexus trades the top coin (or Jev's pick from the top five).</p>
      <div class="table-wrap"><table><thead><tr><th>#</th><th>Coin</th><th class="num">Price</th><th class="num">24h %</th><th class="num">24h volume</th><th class="num">Funding</th><th class="num">Spread</th><th class="num">5m move ÷ fees</th><th class="num">Min order</th><th>Trend</th><th class="num">Nexus score</th><th></th></tr></thead><tbody>
      ${r.map((x, i) => `<tr><td>${i + 1}</td><td><div class="x-sym">${coinIcon(x.sym, 'sm')}<div><b>${x.coin}${x.sym === E.coin ? ' <span class="x-trad">TRADING</span>' : ''}</b><small>${NAME[x.coin] || ''}</small></div></div></td><td class="num">${x.px ? fmt(x.px, pdp(x.px)) : '—'}</td><td class="num ${x.chg > 0 ? 'up' : 'down'}">${x.chg == null ? '—' : `${sgn(x.chg)}${fmt(Math.abs(x.chg))}%`}</td><td class="num">${big(+x.t.turnover24h)}</td><td class="num">${x.t.fundingRate != null ? fmt(+x.t.fundingRate * 100, 4) + '%' : '—'}</td><td class="num">${x.r ? fmt(x.r.spreadBps, 1) + ' bps' : '—'}</td><td class="num">${x.r ? fmt(x.r.cover, 1) + '×' : '—'}</td><td class="num">${x.r ? money(x.r.minUsd) : '—'}</td><td class="${x.r?.trend > 0 ? 'up' : 'down'}">${x.r ? (x.r.trend > 0 ? '▲ up' : '▼ down') : '—'}</td><td class="num"><b>${x.r ? x.r.score : '—'}</b>${x.r && !x.r.ok ? ' <small class="dim">skipped</small>' : ''}</td><td><button class="btn sm" data-coin="${x.sym}" data-view="trading" type="button">Chart</button></td></tr>`).join('')}</tbody></table></div></div>`;
  } else if (view === 'ai') {
    h = `<div class="x-grid2"><div class="x-card">${aiAnalysisHtml(E.coin || viewSym, true)}</div><div class="x-card"><h2>Jev calls</h2><p class="lead">Jev's fast buy/sell calls on the traded coin, and what Nexus did with each.</p>${signalsHtml(150)}</div></div><div class="x-card"><h2>Jev scoreboard</h2>${jevTable()}</div>`;
  } else if (view === 'strategy') {
    const b = E.bias, r0 = E.ranking[0];
    h = `<div class="x-card"><h2>How Nexus trades crypto</h2><p class="lead">Five steps, each a filter. A trade happens only when every step agrees — at Bybit's minimum size, with a stop-loss and take-profit placed on Bybit straight after the fill.</p>
      <div class="x-flow">
        <div><b>Rank the coins</b><span>Nexus scores ${UNIVERSE.length} coins for trend, moves vs fees, spread and minimum order.</span><em>Top now: ${r0 ? `${r0.coin} · ${r0.score}` : '—'}</em></div>
        <div><b>Choose one</b><span>Jev picks from Nexus's top five (Nexus decides if Jev is off). Re-chosen every ${E.s.reselectMin} min, never mid-trade.</span><em>${E.coin ? `${tk(E.coin)} · by ${E.coinBy === 'jev' ? 'Jev' : 'Nexus'}` : '—'}</em></div>
        <div><b>Set the trend</b><span>5-minute EMA 20/50 plus a straightness check. No trend = no trades.</span><em class="${b.dir > 0 ? 'up' : b.dir < 0 ? 'down' : ''}">${b.dir > 0 ? 'Long only' : b.dir < 0 ? 'Short only' : 'Stay out'}</em></div>
        <div><b>Jev's fast call</b><span>Every ${E.s.jevPaceS} s Jev reads the order book and trades. Only calls with the trend and ≥${Math.round(E.s.minConf * 100)}% sure count.</span><em>${E.calls.at(-1) ? `${E.calls.at(-1).side.toUpperCase()} ${Math.round(E.calls.at(-1).conf * 100)}%` : '—'}</em></div>
        <div><b>Risk gates</b><span>Spread ≤ ${E.s.maxSpreadBps} bps, ${E.s.minHoldS} s between trades, daily loss limit $${E.s.dailyLossUsd}, post-only limit orders.</span><em>${E.halted ? `Halted — ${esc(E.halted)}` : 'Open'}</em></div>
      </div></div>
      <div class="x-card"><h2>Automation</h2><p class="lead"><b>Signals</b>: Nexus shows what it would do and places nothing. <b>Confirm</b>: each trade waits for your tap. <b>Auto</b>: Nexus places trades itself (the Auto Trade switch).</p>${autoSeg()}</div>`;
  } else if (view === 'portfolio') {
    const closed = E.trades.filter((x) => x.pl != null), net = closed.reduce((a, x) => a + x.pl, 0), wins = closed.filter((x) => x.pl > 0).length;
    h = `<div class="x-grid2"><div class="x-card"><h2>Account</h2><table><tbody><tr><td>Equity</td><td class="num"><b>${money(E.equity)}</b></td></tr><tr><td>Today</td><td class="num">${E.dayStart ? money(E.equity - E.dayStart.eq) : '—'}</td></tr><tr><td>Closed trades</td><td class="num">${closed.length}</td></tr><tr><td>Win rate</td><td class="num">${closed.length ? fmt(wins / closed.length * 100, 1) + '%' : '—'}</td></tr><tr><td>Net P/L after fees</td><td class="num ${net > 0 ? 'up' : net < 0 ? 'down' : ''}">${money(net)}</td></tr></tbody></table></div><div class="x-card"><h2>Position</h2>${posTable()}</div></div><div class="x-card"><h2>Trade history</h2>${tradesTable(500)}</div>`;
  } else if (view === 'settings') {
    if (el.__view !== 'settings' || el.__stale) { el.__view = 'settings'; el.__stale = false; el.__h = null; el.innerHTML = `<div class="x-card"><h2>Automation</h2>${autoSeg()}</div><div class="x-card"><h2>Trading settings</h2>${settingsHtml()}</div><div class="x-card"><h2>Keys</h2>${keysHtml()}</div><div class="x-card"><h2>Activity</h2>${activityHtml()}</div>`; scrubDom(el); }
    return;
  }
  el.__view = view; paint('page', h);
}
function ticker() {
  paint('tape', [0, 1].map(() => rows().map((x) => `<span>${coinIcon(x.sym, 'sm')}<b>${x.coin}</b><b>${x.px ? fmt(x.px, pdp(x.px)) : '—'}</b><em class="${x.chg > 0 ? 'up' : x.chg < 0 ? 'down' : ''}">${x.chg == null ? '' : `${sgn(x.chg)}${fmt(Math.abs(x.chg))}%`}</em></span>`).join('')).join(''));
  const on = E.ws?.readyState === 1; const n = $('#net'); n.classList.toggle('bad', !on); n.lastChild.nodeValue = on ? 'Network: Online' : 'Network: reconnecting';
  $('#clock').textContent = `${new Date().toISOString().slice(11, 19)} (UTC)`;
}
function moveInk() { const on = document.querySelector('#dtabs button[data-dt].on'), ink = document.getElementById('dink'); if (on && ink) { ink.style.width = `${on.offsetWidth}px`; ink.style.transform = `translateX(${on.offsetLeft}px)`; } }

// ---------------- chart
const CH = { up: '#16e0a0', dn: '#ff4d6d', e20: '#19c6ff', e50: '#7c5cff', e200: '#d946ef', cy: '#19e3cf', grid: 'rgba(128,118,255,.07)', txt: '#7c82b3' };
let hover = null;
const NX = { key: '', shown: null, from: null, to: null, moveAt: 0, sig: '', drawAt: 0 };
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
function nexusLines(g, { bars, X, Y, L, R, T, PB, cw, W, now, full, sym }) {
  const off = full.length - bars.length, n = bars.length;
  const st = structure(full.map((b, i) => (i === full.length - 1 ? bars.at(-1) : b)));
  const pts = [...st.highs.map((p) => ({ ...p, hi: true })), ...st.lows.map((p) => ({ ...p, hi: false }))].sort((a, b) => a.i - b.i);
  const zz = []; for (const p of pts) { const q = zz.at(-1); if (q && q.hi === p.hi) { if (p.hi ? p.price >= q.price : p.price <= q.price) zz[zz.length - 1] = p; } else zz.push(p); }
  let ph = null, pl = null; for (const p of zz) { if (p.hi) { p.tag = ph == null ? '' : p.price > ph ? 'HH' : 'LH'; ph = p.price; } else { p.tag = pl == null ? '' : p.price > pl ? 'HL' : 'LL'; pl = p.price; } }
  const vis = zz.filter((p) => p.i >= off).map((p) => ({ ...p, j: p.i - off }));
  const bias = biasOf(sym);
  const sig = `${sym}|${tf}|${vis.map((p) => `${p.i}${p.hi ? 'h' : 'l'}`).join(',')}|${bias.dir}`;
  if (sig !== NX.sig) { NX.sig = sig; NX.drawAt = now; }
  const prog = reduceMotion ? 1 : Math.min(1, (now - NX.drawAt) / 1100), pe = 1 - (1 - prog) ** 2;
  const MONO = '600 10px "JetBrains Mono", monospace';
  g.save(); g.beginPath(); g.rect(L, T, R - L, PB - T); g.clip(); g.textBaseline = 'alphabetic';
  if (!reduceMotion) { const sx = L + ((now % 4200) / 4200) * (R - L), gr = g.createLinearGradient(sx - 60, 0, sx, 0); gr.addColorStop(0, 'rgba(124,92,255,0)'); gr.addColorStop(1, 'rgba(124,92,255,.10)'); g.fillStyle = gr; g.fillRect(sx - 60, T, 60, PB - T); g.fillStyle = 'rgba(155,123,255,.28)'; g.fillRect(sx, T, 1, PB - T); }
  if (tf === '5m') { // the trend check Nexus scores: last 24 five-minute candles, least-squares line and a ±2σ channel
    const w = Math.min(24, n - 1), xs = [...Array(w + 1).keys()].map((k) => n - 1 - w + k), ys = xs.map((i) => bars[i].c);
    const mx = xs.reduce((a, b) => a + b, 0) / xs.length, my = ys.reduce((a, b) => a + b, 0) / ys.length;
    const sl = xs.reduce((a, x, k) => a + (x - mx) * (ys[k] - my), 0) / (xs.reduce((a, x) => a + (x - mx) ** 2, 0) || 1), ic = my - sl * mx;
    const sd = Math.sqrt(ys.reduce((a, y, k) => a + (y - (ic + sl * xs[k])) ** 2, 0) / ys.length);
    const er = efficiency(full.map((b) => b.c), 24), col = bias.dir > 0 ? '22,224,160' : bias.dir < 0 ? '255,77,109' : '124,130,179';
    const x0 = X(xs[0]) - cw / 2, x1 = X(n - 1) + cw / 2, xe = x0 + (x1 - x0) * pe, yAt = (x, d) => Y(ic + sl * ((x - L - cw / 2) / cw) + d);
    g.fillStyle = `rgba(${col},.06)`; g.beginPath(); g.moveTo(x0, yAt(x0, 2 * sd)); g.lineTo(xe, yAt(xe, 2 * sd)); g.lineTo(xe, yAt(xe, -2 * sd)); g.lineTo(x0, yAt(x0, -2 * sd)); g.closePath(); g.fill();
    g.strokeStyle = `rgba(${col},.45)`; g.setLineDash([4, 4]); for (const d of [2 * sd, -2 * sd]) { g.beginPath(); g.moveTo(x0, yAt(x0, d)); g.lineTo(xe, yAt(xe, d)); g.stroke(); } g.setLineDash([]);
    g.strokeStyle = `rgba(${col},.9)`; g.lineWidth = 1.6; g.beginPath(); g.moveTo(x0, yAt(x0, 0)); g.lineTo(xe, yAt(xe, 0)); g.stroke(); g.lineWidth = 1;
    g.font = MONO; g.fillStyle = `rgba(${col},.95)`; g.fillText(`TREND CHECK · efficiency ${er.toFixed(2)}`, Math.max(L + 4, x0 + 2), Math.max(T + 12, Math.min(yAt(x0, 2 * sd), yAt(x0, -2 * sd)) - 6));
  }
  g.font = MONO;
  for (const [p, c2, lab] of [[st.highs.at(-1), '255,77,109', 'RESISTANCE'], [st.lows.at(-1), '22,224,160', 'SUPPORT']]) {
    if (!p) continue; const y = Y(p.price), xa = Math.max(L, X(p.i - off));
    g.strokeStyle = `rgba(${c2},.5)`; g.setLineDash([6, 5]); g.beginPath(); g.moveTo(xa, y); g.lineTo(xa + (R - xa) * pe, y); g.stroke(); g.setLineDash([]);
    g.fillStyle = `rgba(${c2},.8)`; g.fillText(lab, Math.min(xa + 6, R - 80), y + (lab === 'SUPPORT' ? 13 : -5));
  }
  const a = atrOf(full).at(-1), lp = bars.at(-1).c;
  if (a) { g.strokeStyle = 'rgba(217,70,239,.35)'; g.setLineDash([1, 4]); for (const d of [a, -a]) { const y = Y(lp + d); g.beginPath(); g.moveTo(R - (R - L) * 0.18 * pe, y); g.lineTo(R, y); g.stroke(); } g.setLineDash([]); g.fillStyle = 'rgba(217,70,239,.8)'; g.fillText('±1 ATR', R - 52, Y(lp + a) - 4); }
  if (vis.length > 1) {
    const P2 = vis.map((p) => [X(p.j), Y(p.price)]); let tot = 0; const seg = []; for (let k = 1; k < P2.length; k++) { const s2 = Math.hypot(P2[k][0] - P2[k - 1][0], P2[k][1] - P2[k - 1][1]); seg.push(s2); tot += s2; }
    let rem = tot * pe; g.strokeStyle = 'rgba(96,200,255,.7)'; g.lineWidth = 1.3; g.beginPath(); g.moveTo(...P2[0]);
    for (let k = 1; k < P2.length && rem > 0; k++) { const f = Math.min(1, rem / seg[k - 1]); g.lineTo(P2[k - 1][0] + (P2[k][0] - P2[k - 1][0]) * f, P2[k - 1][1] + (P2[k][1] - P2[k - 1][1]) * f); rem -= seg[k - 1]; }
    g.stroke(); g.lineWidth = 1;
    vis.slice(0, Math.max(1, Math.floor(vis.length * pe + 0.001))).forEach((p) => { const x = X(p.j), y = Y(p.price); g.fillStyle = '#60c8ff'; g.beginPath(); g.arc(x, y, 2.3, 0, Math.PI * 2); g.fill();
      if (p.tag && W >= 420) { g.fillStyle = /HH|HL/.test(p.tag) ? 'rgba(22,224,160,.9)' : 'rgba(255,77,109,.9)'; const tw = g.measureText(p.tag).width; g.fillText(p.tag, x - tw / 2, p.hi ? y - 7 : y + 15); } });
  }
  g.restore();
  const vc = bias.dir > 0 ? '#16e0a0' : bias.dir < 0 ? '#ff4d6d' : '#7c82b3';
  let txt = `NEXUS · ${tk(sym)} · ${bias.dir > 0 ? 'BUY SIDE ONLY' : bias.dir < 0 ? 'SELL SIDE ONLY' : 'STANDING ASIDE'}${bias.reason ? ` — ${bias.reason}` : ''}`;
  g.font = MONO; while (g.measureText(txt).width > R - L - 40 && txt.length > 20) txt = `${txt.slice(0, -2)}…`;
  const y = PB - 12, pulse = reduceMotion ? 1 : 0.55 + 0.45 * Math.sin(now / 260), bw = g.measureText(txt).width + 30;
  g.fillStyle = 'rgba(8,10,30,.82)'; g.beginPath(); g.roundRect ? g.roundRect(L + 4, y - 12, bw, 20, 5) : g.rect(L + 4, y - 12, bw, 20); g.fill();
  g.globalAlpha = pulse; g.fillStyle = vc; g.beginPath(); g.arc(L + 15, y - 2, 3.5, 0, Math.PI * 2); g.fill(); g.globalAlpha = 1;
  g.fillStyle = '#e3e5ff'; g.fillText(txt, L + 24, y + 2); g.textBaseline = 'middle';
}
function flag(g, x, y, text, col, up) { // a price label on a stalk: BUY below the candle, SELL above
  g.font = '700 10.5px "JetBrains Mono", monospace'; const w = g.measureText(text).width + 12, h = 30, by = up ? y + 12 : y - 12 - h;
  g.fillStyle = col; g.beginPath(); g.moveTo(x, y + (up ? 3 : -3)); g.lineTo(x - 5, up ? by : by + h); g.lineTo(x + 5, up ? by : by + h); g.fill();
  g.beginPath(); g.roundRect ? g.roundRect(x - w / 2, by, w, h, 4) : g.rect(x - w / 2, by, w, h); g.fill();
  g.fillStyle = '#fff'; g.textAlign = 'center'; const [a, b] = text.split(' '); g.fillText(a, x, by + 10); g.fillText(b, x, by + 22); g.textAlign = 'left';
}
function chart() {
  const cv = $('#chart'); if (!cv || view !== 'trading') return;
  const W = cv.clientWidth, H = cv.clientHeight, dpr = devicePixelRatio || 1;
  if (!W || !H) return;
  if (!cv.__hov) { cv.__hov = 1; cv.addEventListener('mousemove', (e) => { const r = cv.getBoundingClientRect(); hover = { x: e.clientX - r.left, y: e.clientY - r.top }; }); cv.addEventListener('mouseleave', () => { hover = null; }); }
  if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
  const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
  const sym = viewSym, full = candles(sym);
  if (!full || full.length < 5) { g.fillStyle = CH.txt; g.font = '13px Inter'; g.fillText(sym ? 'Loading candles…' : 'Choosing a coin…', 20, H / 2); paint('legend', ''); return; }
  const P = TF[tf][1], k = full.slice(-Math.max(30, Math.floor((W - 80) / 9))), bars = k.map((c) => ({ ...c })), last = bars.at(-1);
  const mid = priceOf(sym); if (mid && Date.now() - last.t < P) { last.c = mid; last.h = Math.max(last.h, mid); last.l = Math.min(last.l, mid); }
  const now = performance.now(), key = `${sym}|${tf}`;
  if (NX.key !== key) { NX.key = key; NX.shown = NX.from = NX.to = last.c; NX.sig = ''; }
  else if (last.c !== NX.to) { NX.from = NX.shown ?? last.c; NX.to = last.c; NX.moveAt = now; }
  { const k2 = reduceMotion ? 1 : Math.min(1, (now - NX.moveAt) / 600); NX.shown = NX.from + (NX.to - NX.from) * (1 - (1 - k2) ** 3); last.c = NX.shown; last.h = Math.max(last.h, last.c); last.l = Math.min(last.l, last.c); }
  const closes = full.map((b) => b.c), off = full.length - bars.length, emaV = (n) => emaArr(closes, n).slice(off);
  const E20 = emaV(20), E50 = emaV(50), E200 = full.length >= 200 ? emaV(200) : null;
  const pos = sym === E.coin && E.position?.size ? E.position : null;
  const lines = pos ? [['Entry', +pos.avg, '#c4b5fd'], ['SL', +pos.sl, CH.dn], ['TP', +pos.tp, CH.up]].filter((l) => l[1]) : [];
  let hi = Math.max(...bars.map((b) => b.h), ...lines.map((l) => l[1])), lo = Math.min(...bars.map((b) => b.l), ...lines.map((l) => l[1]));
  const pad = (hi - lo) * 0.1 || 1; hi += pad; lo -= pad;
  const L = 10, R = W - 74, T = 12, TB = H - 22, VB = TB - 4, VH = ind.vol ? (TB - T) * 0.17 : 0, PB = VB - VH - (ind.vol ? 12 : 0);
  const cw = (R - L) / bars.length, X = (i) => L + i * cw + cw / 2, Y = (v) => T + (hi - v) / (hi - lo) * (PB - T);
  const dp = pdp(last.c);
  g.font = '10.5px "JetBrains Mono", monospace'; g.textBaseline = 'middle'; g.lineWidth = 1;
  const lyTag = Y(last.c);
  for (let i = 0; i <= 5; i++) { const v = lo + (hi - lo) * i / 5, y = Math.round(Y(v)) + 0.5; g.strokeStyle = CH.grid; g.beginPath(); g.moveTo(L, y); g.lineTo(R, y); g.stroke(); g.fillStyle = CH.txt; if (Math.abs(y - lyTag) > 14) g.fillText(fmt(v, dp), R + 8, y); }
  g.strokeStyle = 'rgba(128,118,255,.14)'; g.beginPath(); g.moveTo(R + 0.5, T); g.lineTo(R + 0.5, TB); g.stroke();
  const stepMin = [15, 30, 60, 120, 240, 480, 1440, 2880, 10080].find((m) => (m * 60e3 / P) * cw >= 70) || 10080, step = stepMin * 60e3, tzo = new Date().getTimezoneOffset() * 60e3;
  g.textAlign = 'center'; g.fillStyle = CH.txt;
  bars.forEach((b, i) => {
    if (!i || Math.floor((b.t - tzo) / step) === Math.floor((bars[i - 1].t - tzo) / step) || X(i) < L + 20 || X(i) > R - 20) return;
    const d = new Date(Math.floor((b.t - tzo) / step) * step + tzo);
    g.strokeStyle = CH.grid; g.beginPath(); g.moveTo(Math.round(X(i)) + 0.5, T); g.lineTo(Math.round(X(i)) + 0.5, VB); g.stroke();
    g.fillText(stepMin >= 1440 ? d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }), X(i), TB + 11);
  });
  g.textAlign = 'left';
  if (ind.vol) { // volume + its 9-bar average
    const vmax = Math.max(...bars.map((b) => b.v || 0)) || 1;
    bars.forEach((b, i) => { const h = (b.v || 0) / vmax * VH; g.fillStyle = b.c >= b.o ? 'rgba(22,224,160,.35)' : 'rgba(255,77,109,.35)'; g.fillRect(X(i) - cw * 0.32, VB - h, cw * 0.64, h); });
    g.strokeStyle = 'rgba(255,184,107,.8)'; g.lineWidth = 1.2; g.beginPath(); bars.forEach((b, i) => { const s = bars.slice(Math.max(0, i - 8), i + 1), m = s.reduce((a, x) => a + (x.v || 0), 0) / s.length, y = VB - m / vmax * VH; i ? g.lineTo(X(i), y) : g.moveTo(X(i), y); }); g.stroke(); g.lineWidth = 1;
    g.fillStyle = CH.txt; g.font = '10px "JetBrains Mono", monospace'; g.fillText(`Volume SMA 9  ${big(bars.slice(-9).reduce((a, x) => a + (x.v || 0), 0) / 9)}`, L + 4, VB - VH - 4);
  }
  for (const [arr, col, on] of [[E200, CH.e200, ind.e200], [E50, CH.e50, ind.e50], [E20, CH.e20, ind.e20]]) { if (!arr || !on) continue; g.strokeStyle = col; g.lineWidth = 1.6; g.shadowColor = col; g.shadowBlur = 6; g.beginPath(); arr.forEach((v, i) => (i ? g.lineTo(X(i), Y(v)) : g.moveTo(X(i), Y(v)))); g.stroke(); }
  g.shadowBlur = 0; g.lineWidth = 1;
  if (chartMode === 'line') {
    const grad = g.createLinearGradient(0, T, 0, PB); grad.addColorStop(0, 'rgba(124,92,255,.3)'); grad.addColorStop(1, 'rgba(124,92,255,0)');
    g.beginPath(); bars.forEach((b, i) => (i ? g.lineTo(X(i), Y(b.c)) : g.moveTo(X(i), Y(b.c)))); g.lineTo(X(bars.length - 1), PB); g.lineTo(X(0), PB); g.closePath(); g.fillStyle = grad; g.fill();
    g.strokeStyle = CH.cy; g.lineWidth = 1.8; g.shadowColor = CH.cy; g.shadowBlur = 8; g.beginPath(); bars.forEach((b, i) => (i ? g.lineTo(X(i), Y(b.c)) : g.moveTo(X(i), Y(b.c)))); g.stroke(); g.shadowBlur = 0; g.lineWidth = 1;
  } else {
    bars.forEach((b, i) => {
      const up = b.c >= b.o, col = up ? CH.up : CH.dn, x = Math.round(X(i)) + 0.5;
      g.strokeStyle = col; g.lineWidth = 1; g.beginPath(); g.moveTo(x, Y(b.h)); g.lineTo(x, Y(b.l)); g.stroke();
      const y1 = Y(Math.max(b.o, b.c)), y2 = Y(Math.min(b.o, b.c)); g.fillStyle = col;
      const w = Math.max(2, cw * 0.62); g.beginPath(); g.roundRect ? g.roundRect(x - w / 2, y1, w, Math.max(1.2, y2 - y1), 1.5) : g.rect(x - w / 2, y1, w, Math.max(1.2, y2 - y1)); g.fill();
      if (i === bars.length - 1) { g.shadowColor = col; g.shadowBlur = 12; g.fill(); g.shadowBlur = 0; }
    });
  }
  g.setLineDash([5, 4]);
  for (const [lab, v, col] of lines) { const y = Y(v); g.strokeStyle = col; g.beginPath(); g.moveTo(L, y); g.lineTo(R, y); g.stroke(); g.fillStyle = col; g.fillRect(R + 2, y - 8, 70, 16); g.fillStyle = '#060a14'; g.fillText(`${lab} ${fmt(v, dp)}`.slice(0, 11), R + 6, y); }
  g.setLineDash([]);
  if (linesOn) nexusLines(g, { bars, X, Y, L, R, T, PB, cw, W, now, full, sym });
  const t0 = bars[0].t, idx = (t) => Math.min(bars.length - 1, Math.max(0, Math.floor((t - t0) / P)));
  for (const c of E.calls.filter((c) => c.coin === sym && c.t >= t0).slice(-60)) { // Jev calls: small triangles
    const i = idx(c.t), x = X(i), strong = c.conf >= E.s.minConf, buy = c.side === 'buy';
    const y = buy ? Y(bars[i].l) + 9 : Y(bars[i].h) - 9; g.globalAlpha = strong ? 0.9 : 0.25; g.fillStyle = buy ? CH.up : CH.dn;
    g.beginPath(); if (buy) { g.moveTo(x, y - 4); g.lineTo(x - 3.5, y + 3); g.lineTo(x + 3.5, y + 3); } else { g.moveTo(x, y + 4); g.lineTo(x - 3.5, y - 3); g.lineTo(x + 3.5, y - 3); } g.fill();
  }
  g.globalAlpha = 1;
  for (const x of E.trades.filter((x) => x.coin === sym && x.openedAt >= t0).slice(-12)) { // real fills: labelled flags
    const i = idx(x.openedAt), buy = x.side === 'buy'; flag(g, X(i), buy ? Y(bars[i].l) : Y(bars[i].h), `${buy ? 'BUY' : 'SELL'} ${fmt(x.entry, dp)}`, buy ? '#10b981' : '#e11d48', buy);
  }
  const ly = Y(last.c);
  g.strokeStyle = 'rgba(255,77,109,.55)'; g.setLineDash([2, 3]); g.beginPath(); g.moveTo(L, ly); g.lineTo(R, ly); g.stroke(); g.setLineDash([]);
  const upDay = bars.at(-1).c >= bars[0].o, tagc = upDay ? '#10b981' : '#e11d48';
  g.shadowColor = tagc; g.shadowBlur = 12; g.fillStyle = tagc; g.beginPath(); g.roundRect ? g.roundRect(R + 2, ly - 10, 70, 20, 4) : g.rect(R + 2, ly - 10, 70, 20); g.fill(); g.shadowBlur = 0;
  g.fillStyle = '#fff'; g.font = '700 10.5px "JetBrains Mono", monospace'; g.fillText(fmt(last.c, dp), R + 7, ly);
  { const ph = reduceMotion ? 0.5 : (now % 1600) / 1600, lx = X(bars.length - 1); g.strokeStyle = `rgba(155,123,255,${0.6 * (1 - ph)})`; g.lineWidth = 1.5; g.beginPath(); g.arc(lx, ly, 3 + ph * 9, 0, Math.PI * 2); g.stroke(); g.lineWidth = 1; }
  let read = last;
  if (hover && hover.x < R && hover.x > L) {
    const ri = Math.max(0, Math.min(bars.length - 1, Math.floor((hover.x - L) / cw))); read = bars[ri];
    g.strokeStyle = 'rgba(255,255,255,.25)'; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(X(ri), T); g.lineTo(X(ri), VB); g.moveTo(L, hover.y); g.lineTo(R, hover.y); g.stroke(); g.setLineDash([]);
  }
  const chg = ((read.c - read.o) / read.o) * 100, dc = read.c - read.o, eAt = (arr) => (arr ? arr[bars.indexOf(read)] ?? arr.at(-1) : null);
  paint('legend', `<div class="lg-row"><span class="lg-t">${esc(sym)} · ${tf} · Nexus <i class="x-dotl"></i></span><span>O <b>${fmt(read.o, dp)}</b></span><span>H <b>${fmt(read.h, dp)}</b></span><span>L <b>${fmt(read.l, dp)}</b></span><span>C <b>${fmt(read.c, dp)}</b></span><span class="${chg >= 0 ? 'up' : 'down'}">${dc >= 0 ? '+' : '−'}${fmt(Math.abs(dc), dp)} (${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%)</span></div><div class="lg-row lg-k">${[['e20', 'EMA 20', CH.e20, E20], ['e50', 'EMA 50', CH.e50, E50], ['e200', 'EMA 200', CH.e200, E200]].filter(([k]) => ind[k]).map(([, l, c, a]) => `<span class="lg-e"><i style="background:${c}"></i>${l} <b style="color:${c}">${a ? fmt(eAt(a), dp) : '—'}</b></span>`).join('')}<span class="lg-e"><i class="tri up"></i>AI buy</span><span class="lg-e"><i class="tri dn"></i>AI sell</span></div>`);
}

// ---------------- preloader: real boot steps drive the bar
const LD = { t0: performance.now(), done: false };
function loader() {
  if (LD.done) return;
  const n = UNIVERSE.length, got = [...E.klines.keys()].length, inst = E.instr.size;
  const s0 = 1, s1 = Math.min(1, (got + inst) / (2 * n)), s2 = E.coin ? 1 : ('bybitConfigured' in E.status) ? 0.5 : 0, s3 = E.coin && E.klines.get(E.coin) && (E.book || E.tick.get(E.coin)) ? 1 : 0;
  const pct = Math.round((s0 * 0.1 + s1 * 0.45 + s2 * 0.25 + s3 * 0.2) * 100), stepAt = s3 ? 4 : s2 === 1 ? 3 : s1 === 1 ? 2 : 1;
  $('#nl-fill').style.width = `${pct}%`; $('#nl-pct').textContent = `${pct}%`;
  $('#nl-scan').textContent = $('#nl-scan2').textContent = `Analyzing ${got}/${n} pairs`;
  $('#nl-ai').textContent = E.coin ? `${E.coinBy === 'jev' ? 'Jev' : 'Nexus'} picked ${tk(E.coin)}` : E.jevOk ? 'Nexus + Jev' : 'Nexus (Jev off)';
  document.querySelectorAll('#nxload [data-step]').forEach((el) => { const i = +el.dataset.step; el.classList.toggle('ok', i < stepAt); el.classList.toggle('act', i === stepAt); });
  const el = performance.now() - LD.t0;
  if ((pct >= 100 && el > 1800) || el > 15000) { LD.done = true; $('#nl-fill').style.width = '100%'; $('#nl-pct').textContent = '100%'; setTimeout(() => $('#nxload').classList.add('done'), 350); setTimeout(() => $('#nxload')?.remove(), 1100); dirty = true; }
}
setInterval(loader, 120);

// ---------------- keys: checks a Bybit key and explains exactly what's wrong, in plain words
let keyMsg = null;
try { keyMsg = JSON.parse(sessionStorage.getItem('nexus.keymsg') || 'null'); sessionStorage.removeItem('nexus.keymsg'); } catch { keyMsg = null; }
const BYBIT_HINTS = {
  10003: 'Bybit says this API key doesn\'t exist on this account type.',
  10004: 'The API secret doesn\'t match the key — copy the secret again (it is shown only once when the key is created; if you lost it, create a new key).',
  10005: 'The key is missing permissions. Edit it in Bybit and tick <b>Contracts → Orders</b> and <b>Positions</b> (Read-Write).',
  10010: 'The key is locked to specific IP addresses. Edit it in Bybit and choose <b>No IP restriction</b> (Nexus runs on Netlify, whose address changes).',
  33004: 'The key has expired. Create a new one in Bybit.',
  10002: 'Bybit rejected the request time. Try again in a moment.',
  10001: 'Bybit refused the request. If the message below mentions the account type, switch your Bybit account to Unified Trading (Bybit → Account → Unified Trading Account).',
};
async function testBybitKey(bybitKey, bybitSecret, mode) {
  const other = mode === 'demo' ? 'live' : 'demo';
  const where = (m) => (m === 'demo' ? 'Demo Trading' : 'your main (real-money) Bybit account');
  const probe = async (m) => {
    await api.link({ bybitKey, bybitSecret, mode: m });
    try { await api.bybit('GET', '/v5/account/wallet-balance', { accountType: 'UNIFIED' }); } catch (err) { return { ok: false, err }; }
    let info = {}; try { info = (await api.bybit('GET', '/v5/user/query-api', {})).result || {}; } catch { /* not available on every account type */ }
    return { ok: true, info };
  };
  const r = await probe(mode);
  if (r.ok) {
    const info = r.info, p = info.permissions || {}, perms = [...(p.ContractTrade || []), ...(p.Derivatives || [])];
    const warn = [];
    if (info.readOnly === 1) warn.push('the key is <b>Read-only</b>, so Nexus can watch but not place orders — edit it in Bybit and choose Read-Write');
    else if (!perms.some((x) => /order/i.test(x)) || !perms.some((x) => /position/i.test(x))) warn.push('the key may be missing <b>Contracts → Orders / Positions</b> permission');
    if ((p.Wallet || []).some((x) => /withdraw/i.test(x))) warn.push('the key has <b>Withdraw</b> permission — Nexus never uses it, but it\'s safer to remove it');
    return { ok: true, text: `Linked to Bybit ${mode.toUpperCase()} ✓${warn.length ? '<br>Note: ' + warn.join('; ') + '.' : ''}` };
  }
  const code = Number(r.err?.code), msg = r.err?.message || 'unknown error';
  if (code === 10003) {
    const r2 = await probe(other);
    await api.link({ unlink: 'bybit' }).catch(() => {});
    if (r2.ok) return { ok: false, short: `This is a ${other.toUpperCase()} key`, text: `This key is from <b>${where(other)}</b>, but you chose <b>${mode.toUpperCase()}</b>. Either pick "${other === 'live' ? 'Live — real money' : 'Demo trading'}" in Account, or create a new key inside ${where(mode)}${mode === 'demo' ? ' (on Bybit: switch to Demo Trading at the top of the page first, then API → Create New Key)' : ''}.` };
    return { ok: false, short: 'Key not recognised', text: `Bybit doesn't recognise this API key on Demo or Live. Check you copied the whole key (no spaces), or create a new one. <span class="dim">(Bybit: ${esc(msg)})</span>` };
  }
  await api.link({ unlink: 'bybit' }).catch(() => {});
  if (r.err?.code === 'RegionBlocked') return { ok: false, short: 'Region blocked', text: 'Bybit refused the Netlify location Nexus is running from. Tell Claude — this needs a server-side change.' };
  return { ok: false, short: 'Bybit rejected the key', text: `${BYBIT_HINTS[code] || 'Bybit rejected the key.'} <span class="dim">(Bybit ${code || r.err?.status || ''}: ${esc(msg)})</span>` };
}

// ---------------- interaction
function setView(v) {
  if (!v || v === view) return; view = v;
  $('#desk').hidden = v !== 'trading'; $('#page').hidden = v === 'trading'; $('#page').__view = null;
  glide(v === 'trading' ? 'desk' : 'page'); scrollTo({ top: 0, behavior: 'smooth' }); dirty = true;
}
// ---------------- engine controls (phone centre button, Engine sheet, cockpit) — same as Nexus Binary
let stoppedByYou = false;
const OCLS = { 'nexus+jev': 'nj', 'nexus+groq': 'ng', 'nexus+gemini': 'ngem', 'nexus+jev+groq': 'njg', jev: 'jev', groq: 'groq', gemini: 'gemini', 'jev+groq': 'duo', manual: 'manual' };
function pilotModel() {
  const dayPl = E.equity != null && E.dayStart ? E.equity - E.dayStart.eq : 0, start = new Date().setHours(0, 0, 0, 0);
  const today = E.trades.filter((t) => t.status === 'closed' && t.closedAt >= start), w = today.filter((t) => t.pl > 0).length, l = today.filter((t) => t.pl < 0).length;
  const st = !E.status.bybitConfigured ? 'off' : E.halted ? 'stop' : E.s.automation === 'auto' ? 'run' : E.s.automation === 'confirm' ? 'confirm' : stoppedByYou ? 'stop' : 'pause';
  const now = Date.now(), lanes = [];
  if (E.uses('jev')) { const since = now - (E._lastJev || 0), ev = E.s.jevPaceS * 1000; lanes.push({ who: 'Jev', cls: 'jev', tone: !E.jevOk ? 'bad' : now < E.jevBackoff ? 'warn' : E.jevBusy ? 'work' : 'ok', progress: E.jevBusy ? 0.6 : Math.min(1, since / ev), label: !E.jevOk ? 'Off' : now < E.jevBackoff ? 'Paused' : E.jevBusy ? 'Calling' : 'Ready', text: `Jev: a fast call every ${E.s.jevPaceS} s` }); }
  if (E.uses('gemini') || E.uses('groq')) { const gm = E.uses('gemini'), name = gm ? 'Gemini AI' : 'Groq', since = now - (E._lastGroq || 0), ev = E.s.groqEveryS * 1000; lanes.push({ who: name, cls: gm ? 'gemini' : 'groq', tone: !(gm ? E.geminiOk : E.groqOk) ? 'bad' : now < E.groqBackoff ? 'warn' : E.groqBusy ? 'work' : 'ok', progress: E.groqBusy ? 0.6 : Math.min(1, since / ev), label: !(gm ? E.geminiOk : E.groqOk) ? 'Off' : now < E.groqBackoff ? 'Paused' : E.groqBusy ? 'Deciding' : 'Ready', text: E.groqErr || `${name}: a considered call every ${E.s.groqEveryS} s` }); }
  const who = (o) => ORIGIN_T[o] || 'Nexus + Jev', p = E.position;
  const rows = [];
  if (p.size) rows.push({ sym: tk(E.coin), type: `${p.size > 0 ? 'LONG' : 'SHORT'} ${Math.abs(p.size)}`, by: who(E.open?.origin), byCls: OCLS[E.open?.origin] || 'nj', pl: p.upl, open: true });
  for (const t of E.trades.filter((x) => x.status === 'closed').slice(-6).reverse()) rows.push({ sym: tk(t.coin), type: `${t.side === 'buy' ? 'LONG' : 'SHORT'} ${t.qty}`, by: who(t.origin), byCls: OCLS[t.origin] || 'nj', pl: t.pl });
  const brains = { jev: E.jevOk, groq: E.groqOk, gemini: E.geminiOk };
  return {
    logo: '/assets/nexus-n-128.webp', brand: 'CRYPTO', title: 'Nexus Crypto engine', env: SIM ? 'SIMULATOR' : E.status.bybitConfigured ? `BYBIT ${E.mode.toUpperCase()}${E.coin ? ` · ${tk(E.coin)}` : ''}` : 'Bybit not linked', real: E.mode === 'live',
    state: st, stateText: E.halted ? 'Halted' : null, pl: dayPl, plLabel: "Today's P/L", stop: E.s.dailyLossUsd, target: null, stopHint: 'Stop: cancel orders, close the position and switch to Signals',
    ctlNote: st === 'off' ? 'Link Bybit in Settings first.' : E.halted ? `Halted for today — ${E.halted}.` : st === 'run' ? 'Trading automatically. Pause keeps the position (with its stop and target) but opens nothing new; Stop also closes it.' : st === 'confirm' ? 'Nexus asks you before each trade. Start = fully automatic.' : 'Paused — the AI keeps making calls (shown as signals), but nothing is placed.',
    tel: [['Equity', money(E.equity)], ['W / L', `<em class="up">${w}</em><i>/</i><em class="down">${l}</em>`], ['Win rate', w + l ? `${Math.round((100 * w) / (w + l))}%` : '—'], ['Position', p.size ? `<em class="${p.size > 0 ? 'up' : 'down'}">${p.size > 0 ? 'LONG' : 'SHORT'}</em>` : 'Flat']],
    lanes, rows,
    auto: E.s.automation, autoOpts: [['signals', 'Signals only'], ['confirm', 'Ask me'], ['auto', 'Automatic']],
    ai: E.s.turbo ? 'free' : 'help', aiOpts: [['help', 'AI helps Nexus'], ['free', 'AI trades on its own']],
    brain: E.s.brain, brainOpts: [['both', 'Jev + Groq', !(brains.jev && brains.groq)], ['jev', 'Jev', !brains.jev], ['groq', 'Groq', !brains.groq], ['gemini', 'Gemini AI', !brains.gemini], ['split', 'Separately', !(brains.jev && brains.groq)]],
    aiNote: E.s.turbo ? 'The AI trades any side it is sure of, without waiting for Nexus\'s trend — your stop-loss, take-profit and daily loss limit still apply.' : 'An AI call only trades when it goes with Nexus\'s 5-minute trend.',
    fields: [{ k: 'minConf', label: 'Jev conviction (0–1)', value: E.s.minConf, step: '0.01' }, { k: 'groqMinConf', label: 'Groq conviction (0–1)', value: E.s.groqMinConf, step: '0.01' }, { k: 'dailyLossUsd', label: 'Daily loss limit (USD)', value: E.s.dailyLossUsd, step: '0.5' }, { k: 'stopPct', label: 'Stop-loss (%)', value: E.s.stopPct, step: '0.1' }],
    links: [['AI Analysis', 'ai'], ['Strategy', 'strategy'], ['Portfolio', 'portfolio'], ['All settings', 'settings']],
  };
}
const pilot = mountPilot({ theme: 'crypto', fabId: 'pfab', model: pilotModel, act: async (name, v) => {
  if (name === 'play' || (name === 'auto' && v === 'auto')) {
    if (E.mode === 'live' && !SIM && E.s.automation !== 'auto' && prompt('Start automatic trading on Bybit LIVE? Type LIVE') !== 'LIVE') return;
    stoppedByYou = false; E.save({ automation: 'auto' }); toast('Nexus is trading automatically', 'win');
  } else if (name === 'pause') { E.save({ automation: 'signals' }); toast('Paused — signals only'); }
  else if (name === 'stop') { if (!confirm('Stop: cancel orders, close the position and switch to Signals?')) return; stoppedByYou = true; await E.killSwitch(); toast('Stopped — orders cancelled, position closed', 'warn'); }
  else if (name === 'auto') { stoppedByYou = false; E.save({ automation: v }); }
  else if (name === 'ai') E.save({ turbo: v === 'free' });
  else if (name === 'brain') E.save({ brain: v });
  else if (name === 'field') E.save({ [v.k]: v.v });
  else if (name === 'link') { pilot.show(false); setView(v || 'settings'); }
  dirty = true;
} });
E.on('change', () => pilot.update());
addEventListener('nexus:ccy', () => { dirty = true; const pg = document.getElementById('page'); if (pg) pg.__view = null; });

const closePops = (except) => { for (const id of ['bellpop', 'acctpop', 'inddd', 'findres']) if (id !== except) { const el = document.getElementById(id); if (el) el.hidden = true; } };
document.addEventListener('click', async (e) => {
  const row = e.target.closest('[data-coin]'); const t = e.target.closest('button');
  if (!e.target.closest('.x-pop, .x-dd, .x-find, #bell, #acct, [data-do="indmenu"]')) closePops();
  try {
    if (e.target.closest('[data-fav]')) { const s = e.target.closest('[data-fav]').dataset.fav; if (favs.has(s)) favs.delete(s); else favs.add(s); LS.set('nexus.crypto.fav', [...favs]); dirty = true; return; }
    if (row && !e.target.closest('input')) { if (row.dataset.coin !== viewSym) { viewSym = row.dataset.coin; picked = row.dataset.coin !== E.coin; NX.key = ''; glide('mhead'); } closePops(); if ($('#coinq') && row.closest('#findres')) $('#coinq').value = ''; }
    if (!t) { dirty = true; return; }
    if (t.dataset.view) setView(t.dataset.view);
    if (t.dataset.tf) { tf = t.dataset.tf; LS.set('nexus.crypto.tf', tf); NX.key = ''; }
    if (t.dataset.wcat) { wcat = t.dataset.wcat; document.querySelectorAll('[data-wcat]').forEach((b) => b.classList.toggle('on', b === t)); }
    if (t.dataset.ai) { aiTab = t.dataset.ai; glide('aipanel'); }
    if (t.dataset.dt) { if (dtab !== t.dataset.dt) glide('dock'); dtab = t.dataset.dt; document.querySelectorAll('[data-dt]').forEach((b) => b.classList.toggle('on', b === t)); document.getElementById('dock').__h = null; }
    if (t.dataset.auto) { if (t.dataset.auto === 'auto' && E.mode === 'live' && prompt('Turn on AUTO on Bybit LIVE? Type LIVE') !== 'LIVE') return; E.save({ automation: t.dataset.auto }); toast(`Automation: ${t.dataset.auto.toUpperCase()}`); const pg = $('#page'); pg.__stale = true; }
    if (t.id === 'bell') { const p = $('#bellpop'), on = p.hidden; closePops('bellpop'); p.hidden = !on; if (on) { LS.set('nexus.crypto.seen', Date.now()); p.innerHTML = scrub(`<h4>Notifications</h4>${notes().slice(0, 14).map((a) => `<div class="it"><span>${new Date(a.t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</span><div>${esc(a.text)}</div></div>`).join('') || '<div class="it">Nothing yet.</div>'}`); } }
    if (t.id === 'acct') { const p = $('#acctpop'), on = p.hidden; closePops('acctpop'); p.hidden = !on; if (on) { const a = window.nexusAccount || {}; p.innerHTML = scrub(`<h4>Account</h4><div class="it"><span>PIN</span><div>${esc(a.name || (a.demo ? 'Demo' : '—'))}</div></div><div class="it"><span>Bybit</span><div>${SIM ? 'Simulator' : E.status.bybitConfigured ? `${E.mode.toUpperCase()} · key ${esc(E.status.keyHint || '')}` : 'Not linked'}</div></div><div class="it"><span>Jev</span><div>${E.jevOk ? 'Connected' : 'Not connected'}</div></div><div class="it"><span></span><div><button class="btn sm" data-view="settings" type="button">Settings & keys</button> <a class="btn sm ghost" href="/">All platforms</a></div></div>`); } }
    if (t.dataset.do === 'indmenu') { const d = $('#inddd'), on = d.hidden; closePops('inddd'); d.hidden = !on; if (on) d.innerHTML = [['e20', 'EMA 20', CH.e20], ['e50', 'EMA 50', CH.e50], ['e200', 'EMA 200', CH.e200], ['vol', 'Volume + SMA 9', '#ffb86b']].map(([k, l, c]) => `<label><input type="checkbox" data-ind="${k}" ${ind[k] ? 'checked' : ''}><i style="background:${c}"></i>${l}</label>`).join(''); }
    if (t.dataset.do === 'snap') { const cv = $('#chart'); const a = document.createElement('a'); a.download = `nexus-${viewSym}-${tf}_${stamp()}.png`; a.href = cv.toDataURL('image/png'); a.click(); }
    if (t.dataset.do === 'exec') {
      const v = verdict(viewSym); if (!v.side || !E.book) return;
      const msg = `Place a ${v.side.toUpperCase()} post-only limit order on ${tk(E.coin)} at Bybit's minimum size (≈${money(E.minOrder(E.coin)?.usd)}), with stop-loss ${E.s.stopPct}% and take-profit ${E.s.tpPct}%?`;
      if (E.mode === 'live' && !SIM ? prompt(`${msg}\n\nReal money — type LIVE to confirm.`) !== 'LIVE' : !confirm(msg)) return;
      const snap = E.snapshot(); const call = { id: `M${Date.now()}`, t: Date.now(), coin: E.coin, side: v.side, conf: (v.conf ?? 0) / 100, ms: 0, mid: snap.mid, bias: E.bias.dir, manual: true, src: 'manual', origin: 'manual' };
      const r = await E.enter(call, snap); toast(r || 'Sent', /^hold/.test(r) ? 'warn' : 'win');
    }
    if (t.dataset.do === 'link-bybit') {
      const bybitKey = $('#k-bk').value.trim(), bybitSecret = $('#k-bs').value.trim(), mode = $('#k-mode').value;
      if (!bybitKey || !bybitSecret) return toast('Enter both the API key and the secret', 'warn');
      if (mode === 'live' && prompt('Link a LIVE (real money) Bybit key? Type LIVE') !== 'LIVE') return;
      t.disabled = true; t.textContent = 'Testing…'; keyMsg = null;
      try {
        const res = await testBybitKey(bybitKey, bybitSecret, mode);
        if (!res.ok) { keyMsg = { bad: true, text: res.text }; throw new Error(res.short); }
        keyMsg = { bad: false, text: res.text }; try { sessionStorage.setItem('nexus.keymsg', JSON.stringify(keyMsg)); } catch { /* ignore */ }
        toast('Bybit linked ✓ — reloading', 'win'); setTimeout(() => location.reload(), 1500);
      } finally { t.disabled = false; t.textContent = 'Save & test'; $('#page').__stale = true; }
    }
    if (t.dataset.do === 'link-jev') { const jevKey = $('#k-jev').value.trim(); if (!jevKey) return toast('Paste the AI Gateway key', 'warn'); await api.link({ jevKey }); toast('Jev key saved ✓ — reloading', 'win'); setTimeout(() => location.reload(), 700); }
    if (t.dataset.do === 'unlink-bybit' || t.dataset.do === 'unlink-jev') { if (E.position.size && t.dataset.do === 'unlink-bybit' && !confirm('A position is open. Unlinking stops Nexus from managing it (the stop-loss on Bybit stays). Unlink anyway?')) return; await api.link({ unlink: t.dataset.do === 'unlink-jev' ? 'jev' : 'bybit' }); toast('Removed — reloading'); setTimeout(() => location.reload(), 600); }
    if (t.dataset.nxlines != null) { linesOn = !linesOn; LS.set('nexus.crypto.lines', linesOn); }
    if (t.dataset.cmode) { chartMode = t.dataset.cmode; LS.set('nexus.crypto.chartMode', chartMode); }
    if (t.dataset.do === 'chartfull') { const w = document.querySelector('.x-chart'); if (document.fullscreenElement) await document.exitFullscreen?.(); else await w.requestFullscreen?.(); }
    if (t.id === 'kill') { if (!confirm('Kill switch: cancel orders, close the position and switch to Signals?')) return; await E.killSwitch(); toast('Kill switch: orders cancelled, position closed', 'warn'); }
    if (t.dataset.do === 'approve') toast(await E.approve() || 'Sent');
    if (t.dataset.do === 'dismiss') E.pending = null;
    if (t.dataset.do === 'close') { const symbol = t.dataset.symbol || E.coin; if (!confirm(`Close the ${tk(symbol)} position at market?`)) return; try { await E.closeSymbol(symbol); toast(`Close requested for ${tk(symbol)}`); } catch (e) { toast(e.message, 'warn'); } }
    if (t.dataset.do === 'csv') { const rows2 = E.trades; if (!rows2.length) return toast('No trades yet', 'warn'); const cols = [...new Set(rows2.flatMap(Object.keys))]; const q = (v) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }; download(`nexus-crypto-trades_${stamp()}.csv`, [cols.join(','), ...rows2.map((r) => cols.map((c) => q(r[c])).join(','))].join('\n')); }
    if (t.id === 'ver') alert(`Nexus Crypto Trader v${VERSION} (this page)\nDeployed: v${serverVer?.crypto ?? '?'} · build ${serverVer?.build ?? '?'}`);
  } catch (err) { toast(err.message, 'loss'); }
  dirty = true; moveInk();
});
document.addEventListener('change', (e) => {
  const t = e.target;
  if (t.dataset.set) E.save({ [t.dataset.set]: Number(t.value) });
  if (t.dataset.sets) E.save({ [t.dataset.sets]: t.value === 'true' ? true : t.value === 'false' ? false : t.value });
  if (t.dataset.ind) { ind[t.dataset.ind] = t.checked; LS.set('nexus.crypto.ind', ind); }
  if (t.id === 'autotog') { if (t.checked && E.mode === 'live' && !SIM && prompt('Turn on AUTO on Bybit LIVE? Type LIVE') !== 'LIVE') { t.checked = false; return; } E.save({ automation: t.checked ? 'auto' : 'signals' }); toast(t.checked ? 'Auto Trade on — Nexus places trades itself' : 'Auto Trade off — signals only'); }
  dirty = true;
});
document.addEventListener('input', (e) => {
  if (e.target.id !== 'coinq') return;
  const q = e.target.value.trim().toUpperCase(), box = $('#findres');
  const hits = q ? rows().filter((x) => x.coin.includes(q) || (NAME[x.coin] || '').toUpperCase().includes(q)) : [];
  box.hidden = !hits.length; box.innerHTML = scrub(hits.map((x) => `<button type="button" data-coin="${x.sym}">${coinIcon(x.sym, 'sm')}<b>${x.coin}</b><span class="dim">${NAME[x.coin] || ''}</span><span class="p">${x.px ? fmt(x.px, pdp(x.px)) : ''}</span></button>`).join(''));
  dirty = true;
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closePops(); if (e.key === 'Enter' && e.target.id === 'coinq') $('#findres button')?.click(); });
addEventListener('resize', () => { dirty = true; }); document.addEventListener('fullscreenchange', () => { dirty = true; setTimeout(frame, 30); });
for (const ev of ['change', 'call', 'opened', 'closed', 'pending', 'tick']) E.on(ev, () => { dirty = true; });
E.on('opened', () => sounds.play('place')); E.on('closed', (t) => sounds.play(t.pl > 0 ? 'win' : 'loss'));
E.on('opened', (t) => toast(`Filled ${t.side.toUpperCase()} ${t.qty} ${tk(t.coin)}`, 'win'));
E.on('closed', (t) => toast(`Closed ${tk(t.coin)}: ${t.pl == null ? '' : money(t.pl)}`, t.pl > 0 ? 'win' : 'loss'));
setInterval(frame, 400); setInterval(() => { dirty = true; }, 1500);
// The chart animates on its own (easing price, drawing lines, scan sweep) ~24 times a second while it is on screen.
let chartVis = true, lastAnim = 0;
if ('IntersectionObserver' in window && document.getElementById('chart')) new IntersectionObserver((es) => { chartVis = es.some((x) => x.isIntersecting); }).observe(document.getElementById('chart'));
(function anim(t) { requestAnimationFrame(anim); if (document.hidden || !chartVis || t - lastAnim < 40) return; lastAnim = t; try { chart(); } catch (e) { console.error(e); } })(0);
(async () => {
  try { serverVer = await (await fetch('/api/version', { cache: 'no-store' })).json(); } catch { /* */ }
  $('#ver').textContent = `v${VERSION}${serverVer?.build ? ' · ' + serverVer.build : ''}`; $('#ver').classList.toggle('stale', !!serverVer?.crypto && serverVer.crypto !== VERSION);
  await E.boot(); dirty = true;
  if (keyMsg) setView('settings');
})();
scrubDom(document.body); // user PINs: the static labels too
void isAdmin;
