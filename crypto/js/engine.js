// Nexus Crypto engine (Bybit USDT perps): Nexus ranks coins → Jev picks one → Nexus sets the trend
// bias → Jev makes fast calls (every few seconds) and Groq makes slower, considered calls → only calls that clear the
// conviction bar trade, at the minimum order size, post-only, with exchange-side stop-loss / take-profit.
// Who trades (settings): Jev + Groq together (they must not disagree), Jev only, Groq only, or each on its own.
// AI helps Nexus (default): a call must agree with Nexus's trend. AI trades on its own (Turbo): no trend needed.
import { Emitter, uid } from '/js/util.js';
import { log } from '/js/log.js';
import { db } from '/js/db.js';
import { ema, efficiency, atr } from '/capital/js/ind.js';
import * as api from './api.js';
import { lessons } from '/js/lessons.js';
import { shared } from '/js/shared.js';
import { turboStatus, askCryptoGroq, askCryptoGemini, pickEngine, groqPace } from '/js/turbo.js';
import { UNIVERSE, FEES, DEFAULTS, VERSION } from './config.js';

const SKEY = 'nexus.crypto.settings.v1';
const WS = 'wss://stream.bybit.com/v5/public/linear';
const SIDE_Q = { side: { type: 'choice', instructions: 'Which side should this bot hold for the next few seconds: buy (be long) or sell (be short)?', criteria: { buy: null, sell: null } } };
const dp = (step) => (step >= 1 ? 0 : Math.max(0, Math.ceil(-Math.log10(step) - 1e-9)));
const roundStep = (x, step, up = false) => { const k = x / step; const n = up ? Math.ceil(k - 1e-9) : Math.floor(k + 1e-9); return +(n * step).toFixed(dp(step)); };

export class CryptoEngine extends Emitter {
  constructor() {
    super();
    let saved = {}; try { saved = JSON.parse(localStorage.getItem(SKEY) || '{}'); } catch { /* */ }
    this.s = { ...DEFAULTS, ...saved };
    this.status = {}; this.mode = 'demo';
    this.tick = new Map(); this.instr = new Map(); this.klines = new Map(); this.ranking = []; this.coin = null; this.coinBy = null; this.coinReason = '';
    this.book = null; this.trades5 = []; this.mids = []; this.bias = { dir: 0, reason: 'waiting for data' };
    this.calls = []; this.shadow = { n: 0, right: 0, hiN: 0, hiRight: 0, netBps: 0 }; this.pending = null;
    this.position = { size: 0, side: null, avg: 0, upl: 0 }; this.positions = []; this.order = null; this.equity = null; this.dayStart = null; this.halted = null;
    this.trades = []; this.timers = []; this.lastTrade = 0; this.jevBusy = false; this.jevOk = false; this.jevBackoff = 0; this.lastPick = 0;
    this.groqOk = false; this.geminiOk = false; this.groqBusy = false; this.groqBackoff = 0; this._lastGroq = 0; this.groqLast = null; this.groqErr = null;
  }
  save(p) { this.s = { ...this.s, ...p }; localStorage.setItem(SKEY, JSON.stringify(this.s)); log.info('crypto', 'Settings saved', p); this.emit('change'); }

  async boot() {
    this.status = await api.status().catch(() => ({}));
    this.mode = this.status.mode || 'demo'; this.jevOk = !!this.status.jev;
    if (this.status.bybitConfigured) {
      const key = await api.bybit('GET', '/v5/user/query-api').catch(() => null);
      const account = String(key?.result?.userID || key?.result?.uid || '');
      if (account) await shared.bind('crypto', account, this.mode);
      else log.warn('crypto', 'Bybit account identity unavailable — automatic orders paused until it can be verified');
    }
    turboStatus().then((t) => { this.groqOk = !!t.groq; this.geminiOk = !!t.gemini; if (!this.jevOk && t.jev && window.__jevApi) this.jevOk = true; this.emit('change'); }).catch(() => {});
    this.trades = ((await db.allTrades()) || []).filter(t => t.env === this.mode).sort((a, b) => a.openedAt - b.openedAt);
    this.emit('change');
    await this.start(); // no login step: this panel works as soon as Bybit/Jev keys are configured on the server
  }

  async start() {
    this.connect();
    await this.loadInstruments();
    await this.refreshKlines();
    await this.pickCoin(true);
    const every = (ms, fn) => { this.timers.push(setInterval(() => fn().catch((e) => log.debug('crypto', e.message)), ms)); };
    every(300e3, () => this.refreshKlines());
    every(60e3, () => this.refreshCoinKlines());
    every(60e3, () => this.pickCoin(false));
    every(1000, () => this.fastLoop());
    every(3000, () => this.nexusTick());
    if (this.status.bybitConfigured) { every(3000, () => this.pollPosition()); every(15000, () => this.pollEquity()); this.pollEquity().catch(() => {}); }
    log.ok('crypto', `Nexus Crypto Trader v${VERSION} running on Bybit ${this.mode.toUpperCase()} · ${this.s.automation.toUpperCase()} mode`);
    this.emit('change');
  }

  // ---------------- market data
  connect() {
    const make = window.__bybitWS || ((u) => new WebSocket(u));
    const ws = make(WS); this.ws = ws;
    ws.onopen = () => {
      ws.send(JSON.stringify({ op: 'subscribe', args: UNIVERSE.map((s) => `tickers.${s}`) }));
      if (this.coin) this.subscribeCoin(this.coin);
      clearInterval(this._ping); this._ping = setInterval(() => ws.readyState === 1 && ws.send(JSON.stringify({ op: 'ping' })), 18000);
    };
    ws.onmessage = (ev) => this.onMsg(JSON.parse(ev.data));
    ws.onclose = () => { log.warn('crypto', 'Price feed dropped — reconnecting'); setTimeout(() => this.connect(), 2000); };
  }
  subscribeCoin(sym, prev) {
    if (this.ws?.readyState !== 1) return;
    if (prev) this.ws.send(JSON.stringify({ op: 'unsubscribe', args: [`orderbook.1.${prev}`, `publicTrade.${prev}`] }));
    this.ws.send(JSON.stringify({ op: 'subscribe', args: [`orderbook.1.${sym}`, `publicTrade.${sym}`] }));
    this.book = null; this.trades5 = []; this.mids = [];
  }
  onMsg(m) {
    const topic = m.topic || '', d = m.data, now = Date.now();
    if (topic.startsWith('tickers.') && d) { const sym = topic.slice(8); this.tick.set(sym, { ...(this.tick.get(sym) || {}), ...d, t: now }); if (d.lastPrice) this._liveK(sym, +d.lastPrice, now); if (sym === this.coin) this.emit('tick'); }
    else if (topic === `orderbook.1.${this.coin}` && d?.b?.length && d?.a?.length) {
      const [bid, bs] = d.b[0].map(Number), [ask, as] = d.a[0].map(Number);
      this.book = { bid, ask, bs, as, t: now }; this.mids.push([now, (bid + ask) / 2]); this._liveK(this.coin, (bid + ask) / 2, now);
      while (this.mids.length && now - this.mids[0][0] > 90e3) this.mids.shift();
      this.emit('tick');
    } else if (topic === `publicTrade.${this.coin}` && Array.isArray(d)) {
      for (const tr of d) this.trades5.push([Number(tr.T), tr.S === 'Buy', Number(tr.p) * Number(tr.v)]);
      while (this.trades5.length && now - this.trades5[0][0] > 60e3) this.trades5.shift();
    }
  }
  async loadInstruments() {
    for (const sym of UNIVERSE) {
      try {
        const r = await api.bybit('GET', '/v5/market/instruments-info', { category: 'linear', symbol: sym });
        const i = r.result?.list?.[0]; if (!i) continue;
        this.instr.set(sym, { minQty: +i.lotSizeFilter.minOrderQty, step: +i.lotSizeFilter.qtyStep, minNotional: +(i.lotSizeFilter.minNotionalValue || 5), tick: +i.priceFilter.tickSize });
      } catch (e) { log.debug('crypto', `instrument ${sym}: ${e.message}`); }
    }
  }
  // Live 5-minute candles: the newest candle follows the live price and a new one starts every 5 minutes, so the chart
  // (and Nexus's trend check) never sit still between downloads. The next download replaces them with Bybit's figures.
  _liveK(sym, px, now = Date.now()) {
    const c = this.klines.get(sym); if (!c?.length || !(px > 0)) return;
    const P = 300e3, last = c.at(-1);
    if (now < last.t + P) { last.h = Math.max(last.h, px); last.l = Math.min(last.l, px); last.c = px; return; }
    if (now - last.t > 3 * P) return; // feed gap: wait for the download
    c.push({ t: last.t + Math.floor((now - last.t) / P) * P, o: last.c, h: Math.max(last.c, px), l: Math.min(last.c, px), c: px, v: 0, live: true });
    if (c.length > 300) c.shift();
  }
  async refreshCoinKlines() { // the traded coin: every minute (all coins: every 5 minutes)
    const sym = this.coin; if (!sym) return;
    const r = await api.bybit('GET', '/v5/market/kline', { category: 'linear', symbol: sym, interval: 5, limit: 200 });
    const c = (r.result?.list || []).map((k) => ({ t: +k[0], o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[6] })).reverse();
    if (c.length > 60) { const live = this.klines.get(sym)?.at(-1); if (live && live.t > c.at(-1).t) c.push(live); this.klines.set(sym, c); this.updateBias(); this.emit('tick'); }
  }
  async refreshKlines() {
    for (const sym of UNIVERSE) {
      try {
        const r = await api.bybit('GET', '/v5/market/kline', { category: 'linear', symbol: sym, interval: 5, limit: 200 });
        const c = (r.result?.list || []).map((k) => ({ t: +k[0], o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[6] })).reverse();
        if (c.length > 60) this.klines.set(sym, c);
      } catch (e) { log.debug('crypto', `kline ${sym}: ${e.message}`); }
    }
    this.rank(); this.updateBias();
  }

  // ---------------- Nexus: coin ranking + trend bias
  minOrder(sym) {
    const i = this.instr.get(sym), t = this.tick.get(sym); const px = +(t?.lastPrice || this.klines.get(sym)?.at(-1)?.c || 0);
    if (!i || !px) return null;
    const qty = roundStep(Math.max(i.minQty, i.minNotional / px), i.step, true);
    return { qty, usd: qty * px, px };
  }
  rank() {
    const rows = [];
    for (const sym of UNIVERSE) {
      const c = this.klines.get(sym), t = this.tick.get(sym), mo = this.minOrder(sym); if (!c || !t || !mo) continue;
      const bid = +t.bid1Price, ask = +t.ask1Price, mid = (bid + ask) / 2; if (!bid || !ask) continue;
      const spreadBps = ((ask - bid) / mid) * 1e4;
      const closes = c.map((x) => x.c), a = atr(c).at(-1), atrPct = (a / closes.at(-1)) * 100;
      const er = efficiency(closes, 24), feePct = FEES.maker * 2 * 100, cover = atrPct / feePct;
      const e20 = ema(closes, 20).at(-1), e50 = ema(closes, 50).at(-1), trend = e20 > e50 ? 1 : -1;
      const liq = Math.log10(Math.max(1, +t.turnover24h || 1));
      const ok = spreadBps <= this.s.maxSpreadBps && mo.usd <= this.s.maxMinNotional;
      const score = Math.round(30 * Math.min(1, er / 0.5) + 25 * Math.min(1, Math.max(0, (liq - 6) / 3.5)) + 20 * Math.min(1, cover / 6) + 15 * Math.max(0, 1 - spreadBps / this.s.maxSpreadBps) + 10 * (mo.usd <= 10 ? 1 : 0.5));
      rows.push({ sym, coin: sym.replace('USDT', ''), score, ok, spreadBps, atrPct, er, cover, trend, minUsd: mo.usd, minQty: mo.qty, chg24: +(t.price24hPcnt || 0) * 100, funding: +(t.fundingRate || 0) * 100, turnover: +t.turnover24h });
    }
    this.ranking = rows.sort((x, y) => (y.ok - x.ok) || y.score - x.score);
    this.emit('change');
  }
  async pickCoin(force) {
    if (!force && (this.position.size || this.order || Date.now() - this.lastPick < this.s.reselectMin * 60e3)) return;
    this.rank();
    const top = this.ranking.filter((r) => r.ok).slice(0, 5); if (!top.length) return;
    let pick = top[0], by = 'nexus', reason = `Nexus score ${top[0].score}`;
    if (this.jevOk && this.uses('jev')) {
      try {
        const state = Object.fromEntries(top.map((r) => [r.coin, { trend_efficiency: +r.er.toFixed(2), typical_5m_move_vs_fees: +r.cover.toFixed(1), spread_bps: +r.spreadBps.toFixed(2), change_24h_pct: +r.chg24.toFixed(2), funding_pct: +r.funding.toFixed(4), trend: r.trend > 0 ? 'up' : 'down' }]));
        const L = lessons.forAI('crypto'); if (L) state.lessons_from_closed_trades = L;
        const q = { coin: { type: 'choice', instructions: `Which coin offers the cleanest short-term trading conditions right now: steady trend, moves large relative to fees, tight spread?${L && L.mode !== 'normal' ? ' Recent trades have been losing: prefer the steadiest, most liquid coin and avoid coins listed under avoid.' : ''}`, criteria: Object.fromEntries(top.map((r) => [r.coin, null])) } };
        const a = await api.jev(state, q, 'coin');
        const c = top.find((r) => r.coin === a.answers.coin.choice);
        if (c) { pick = c; by = 'jev'; reason = `Jev ${Math.round(a.answers.coin.probs[c.coin] * 100)}% (${a.ms} ms) from Nexus top ${top.length}`; }
      } catch (e) { log.warn('crypto', `Jev coin choice unavailable (${e.message}) — Nexus picks`); }
    }
    this.lastPick = Date.now();
    if (pick.sym !== this.coin) { const prev = this.coin; this.coin = pick.sym; this.subscribeCoin(pick.sym, prev); log.info('crypto', `Trading ${pick.coin} — chosen by ${by === 'jev' ? 'Jev' : 'Nexus'} (${reason}); minimum order ≈ $${pick.minUsd.toFixed(2)}`); }
    this.coinBy = by; this.coinReason = reason; this.updateBias(); this.emit('change');
  }
  updateBias() {
    const c = this.klines.get(this.coin); if (!c) return;
    const closes = c.map((x) => x.c), e20 = ema(closes, 20), e50 = ema(closes, 50), n = closes.length - 1;
    const slope = (e50[n] - e50[n - 6]) / (atr(c).at(-1) || 1), er = efficiency(closes, 24);
    let dir = 0, reason;
    if (er < 0.2) reason = `choppy (efficiency ${er.toFixed(2)}) — stay out`;
    else if (e20[n] > e50[n] && slope > 0.05) { dir = 1; reason = `5m uptrend (EMA20 > EMA50, efficiency ${er.toFixed(2)})`; }
    else if (e20[n] < e50[n] && slope < -0.05) { dir = -1; reason = `5m downtrend (EMA20 < EMA50, efficiency ${er.toFixed(2)})`; }
    else reason = 'no clear 5m trend — stay out';
    this.bias = { dir, reason, t: Date.now() };
  }

  // ---------------- which AI works: 'both' | 'jev' | 'groq' | 'split' (whatever is available)
  brain() { return pickEngine(this.s.brain, { jev: this.jevOk, groq: this.groqOk, gemini: this.geminiOk }); }
  uses(who) { const b = this.brain(); return b === who || b === 'both' || b === 'split'; }
  latest(src, maxAgeMs = 60e3) { for (let i = this.calls.length - 1; i >= 0; i--) { const c = this.calls[i]; if (Date.now() - c.t > maxAgeMs) return null; if (c.src === src && c.coin === this.coin) return c; } return null; }

  // ---------------- Groq: a considered call every groqEveryS seconds (paced to last its free daily budget)
  groqCtx(snap) {
    const r = this.ranking.find((x) => x.sym === this.coin), k = this.klines.get(this.coin) || [], last = k.at(-1)?.c;
    const ret = (n) => (k.length > n && last ? +((last / k.at(-1 - n).c - 1) * 100).toFixed(3) : null);
    const L = lessons.forAI('crypto');
    return { coin: this.coin?.replace('USDT', ''), trend: this.bias.dir > 0 ? 'up' : this.bias.dir < 0 ? 'down' : 'none', why: this.bias.reason, eff: r ? +r.er.toFixed(2) : null, atr_pct: r ? +r.atrPct.toFixed(3) : null,
      fee_rt_pct: +(FEES.maker * 2 * 100).toFixed(3), ret_5m_pct: ret(1), ret_1h_pct: ret(12), book: snap.state, funding_pct: r ? +r.funding.toFixed(4) : null,
      pos: this.position.size > 0 ? 'long' : this.position.size < 0 ? 'short' : 'none', free: !!this.s.turbo, ...(L ? { lessons: L } : {}) };
  }
  async groqLoop() {
    const gemini = this.brain() === 'gemini', provider = gemini ? 'gemini' : 'groq';
    if (!this.coin || this.groqBusy || !(gemini ? this.geminiOk : this.groqOk) || !this.uses(provider) || Date.now() < this.groqBackoff) return;
    if (Date.now() - this._lastGroq < Math.max(10, this.s.groqEveryS) * 1000 || (!gemini && !groqPace.hasBudget())) return;
    const snap = this.snapshot(); if (!snap) return;
    this.groqBusy = true; this._lastGroq = Date.now(); this.emit('change');
    try {
      const g = await (gemini ? askCryptoGemini : askCryptoGroq)(this.groqCtx(snap));
      this.groqErr = null; this.groqLast = { ...g, t: Date.now() };
      if (!g.side) { log.info('crypto', `${gemini ? 'Gemini AI' : 'Groq'}: no clear side on ${this.coin}${g.why ? ` — ${g.why}` : ''}`); this.emit('change'); return; }
      const call = { id: uid('G'), t: Date.now(), coin: this.coin, side: g.side, conf: +g.conf.toFixed(3), ms: g.ms, mid: snap.mid, bias: this.bias.dir, src: provider, why: g.why };
      call.action = await this.decide(call, this.snapshot() || snap);
      this.calls.push(call); if (this.calls.length > 400) this.calls.shift();
      log.info('crypto', `${gemini ? 'Gemini AI' : 'Groq'} ${g.side.toUpperCase()} ${Math.round(g.conf * 100)}% on ${this.coin} (${g.ms} ms) — ${call.action}${g.why ? ` · ${g.why}` : ''}`);
      this.emit('call', call);
    } catch (e) {
      this.groqErr = e.message;
      if (e.status === 429) { this.groqBackoff = Date.now() + Math.min(600, e.retryAfterSec || 60) * 1000; log.warn('crypto', `Groq: ${e.message}`); }
      else if (e.status === 401 || e.status === 503) { this.groqBackoff = Date.now() + 300e3; log.warn('crypto', `Groq unavailable: ${e.message}`); }
      else log.debug('crypto', `Groq: ${e.message}`);
    } finally { this.groqBusy = false; this.emit('change'); }
  }

  // ---------------- Jev fast loop
  snapshot() {
    const b = this.book; if (!b) return null;
    const now = Date.now(), mid = (b.bid + b.ask) / 2, micro = (b.bid * b.as + b.ask * b.bs) / (b.bs + b.as);
    const ret = (s) => { const p = this.mids.find((x) => x[0] >= now - s * 1000)?.[1] ?? mid; return +(1e4 * (mid / p - 1)).toFixed(2); };
    const flow = (s) => { const tr = this.trades5.filter((x) => x[0] >= now - s * 1000); const v = tr.reduce((a, x) => a + x[2], 0); return [v ? +(tr.filter((x) => x[1]).reduce((a, x) => a + x[2], 0) / v).toFixed(3) : 0.5, tr.length]; };
    const [b5, n5] = flow(5), [b30] = flow(30);
    return { mid, bid: b.bid, ask: b.ask, state: { spread_bps: +((b.ask - b.bid) / mid * 1e4).toFixed(3), microprice_vs_mid_bps: +((micro / mid - 1) * 1e4).toFixed(3), top_of_book_imbalance: +((b.bs - b.as) / (b.bs + b.as)).toFixed(3), aggressor_buy_share_5s: b5, aggressor_buy_share_30s: b30, trades_last_5s: n5, return_5s_bps: ret(5), return_30s_bps: ret(30) } };
  }
  async nexusTick() {
    if (!this.s.nexusEnabled || !this.coin || this.halted || !shared.controller || this.position.size || this.order || this.entryBusy || this.pending) return;
    if (Date.now() - this.lastTrade < this.s.minHoldS * 1000 || Date.now() - (this.lastNexusSignal || 0) < 45000) return;
    const snap = this.snapshot(), rank = this.ranking.find(x => x.sym === this.coin), candles = this.klines.get(this.coin);
    if (!snap || !rank?.ok || !candles || candles.length < 60 || Date.now() - this.book.t > 3000 || Date.now() - this.bias.t > 120000) return;
    const dir = this.bias.dir, s = snap.state, side = dir > 0 ? 'buy' : 'sell';
    if (!dir || rank.er < 0.32 || rank.cover < 3 || s.spread_bps > Math.min(this.s.maxSpreadBps, 4) || s.trades_last_5s < 3) return;
    if (dir * s.return_5s_bps < 0.8 || dir * s.microprice_vs_mid_bps < 0.12 || dir * s.top_of_book_imbalance < 0.12 || dir * (s.aggressor_buy_share_5s - 0.5) < 0.08) return;
    const closes = candles.map(c => c.c), avg = ema(closes, 20).at(-1);
    if (dir * (snap.mid - avg) <= 0) return;
    const call = { id: uid('N'), t: Date.now(), coin: this.coin, side, conf: null, ms: 0, mid: snap.mid, bias: dir, src: 'nexus', origin: 'nexus', why: `5m trend · efficiency ${rank.er.toFixed(2)} · order flow ${Math.round(s.aggressor_buy_share_5s * 100)}% · spread ${s.spread_bps} bps` };
    this.lastNexusSignal = Date.now();
    if (this.s.automation === 'signals') call.action = `signal · ${side.toUpperCase()} (Nexus)`;
    else if (this.s.automation === 'confirm') { this.pending = { call, snap, at: Date.now() }; call.action = 'awaiting your approval'; this.emit('pending', call); }
    else call.action = await this.enter(call, snap);
    this.calls.push(call); if (this.calls.length > 400) this.calls.shift();
    log.info('crypto', `Nexus ${side.toUpperCase()} ${this.coin} — ${call.action} · ${call.why}`);
    this.emit('call', call);
  }
  async fastLoop() {
    this.scoreShadow();
    lessons.summary('crypto').catch(() => {});
    this.groqLoop().catch(() => {});
    if (!this.coin || this.jevBusy || !this.jevOk || !this.uses('jev') || Date.now() < this.jevBackoff) return;
    if (this._lastJev && Date.now() - this._lastJev < this.s.jevPaceS * 1000) return;
    const snap = this.snapshot(); if (!snap) return;
    this.jevBusy = true; this._lastJev = Date.now();
    try {
      const a = await api.jev(snap.state, SIDE_Q);
      const side = a.answers.side.choice, conf = a.answers.side.probs[side];
      const call = { id: uid('J'), t: Date.now(), coin: this.coin, side, conf: +conf.toFixed(3), ms: a.ms, mid: snap.mid, bias: this.bias.dir, src: 'jev' };
      call.action = await this.decide(call, snap);
      this.calls.push(call); if (this.calls.length > 400) this.calls.shift();
      this.emit('call', call);
    } catch (e) { if (e.status === 429) { this.jevBackoff = Date.now() + 15000; log.warn('crypto', 'Jev rate-limited — pausing 15s (the free tier is slow; AI Gateway credits remove the limit)'); } else log.debug('crypto', `Jev: ${e.message}`); }
    finally { this.jevBusy = false; }
  }
  // Every Jev call is scored 30s later: was the direction right, and would it have beaten a round-trip fee?
  scoreShadow() {
    const now = Date.now(), mid = this.book ? (this.book.bid + this.book.ask) / 2 : null; if (!mid) return;
    for (const c of this.calls) {
      if (c.scored || now - c.t < 30000 || c.coin !== this.coin) continue;
      if (c.src === 'groq' || c.src === 'gemini') { c.scored = true; const b = (mid / c.mid - 1) * 1e4 * (c.side === 'buy' ? 1 : -1); const key = c.src === 'gemini' ? 'mshadow' : 'gshadow'; (this[key] ||= { n: 0, right: 0 }).n++; if (b > 0) this[key].right++; continue; }
      c.scored = true; const bps = (mid / c.mid - 1) * 1e4 * (c.side === 'buy' ? 1 : -1);
      this.shadow.n++; if (bps > 0) this.shadow.right++; this.shadow.netBps += bps - FEES.maker * 2 * 1e4;
      if (c.conf >= this.s.minConf) { this.shadow.hiN++; if (bps > 0) this.shadow.hiRight++; }
    }
  }
  async decide(call, snap) {
    if (this.halted) return `hold · halted (${this.halted})`;
    const who = call.src === 'gemini' ? 'Gemini AI' : call.src === 'groq' ? 'Groq' : 'Jev', free = !!this.s.turbo, brain = this.brain();
    const want = call.side === 'buy' ? 1 : -1, pos = Math.sign(this.position.size || 0), bias = this.bias.dir;
    const ls = lessons.now('crypto'), base = call.src === 'groq' || call.src === 'gemini' ? this.s.groqMinConf : this.s.minConf, need = Math.min(0.97, base + lessons.strict('crypto').cryptoConf);
    if (!free) { // AI helps Nexus: calls must go with Nexus's 5m trend
      if (!bias) return pos ? this.exit('Nexus trend says stay out') : `hold · ${this.bias.reason}`;
      if (pos && pos !== bias) return this.exit('Nexus trend flipped');
      if (want !== bias) return `hold · ${who} ${call.side} is against Nexus's ${bias > 0 ? 'up' : 'down'}trend`;
    } else if (pos && pos !== want && call.conf >= need) return this.exit(`${who} turned ${call.side === 'buy' ? 'long' : 'short'} (${Math.round(call.conf * 100)}%)`);
    if (call.conf < need) return `hold · ${who} only ${Math.round(call.conf * 100)}% sure${need > base ? ` (needs ${Math.round(need * 100)}% — ${ls.mode}: ${ls.why})` : ''}`;
    // Jev + Groq together: the other AI's latest call (last 60 s) must not point the other way.
    if (brain === 'both') {
      const other = this.latest(call.src === 'groq' ? 'jev' : 'groq', call.src === 'groq' ? 20e3 : 90e3);
      if (other && other.side !== call.side && other.conf >= 0.5) return `hold · ${who} says ${call.side} but ${call.src === 'groq' ? 'Jev' : 'Groq'} says ${other.side}`;
      call.agree = !!(other && other.side === call.side);
    }
    const ai = call.agree ? 'jev+groq' : call.src || 'jev';
    call.origin = free ? ai : `nexus+${ai}`;
    if ((ls?.avoid || []).some((a) => a.k === `${this.coin?.replace('USDT', '')} ${call.side}`)) return `hold · ${call.side} on this coin keeps losing (lessons)`;
    if (pos === want) return 'hold · already in position';
    if (this.order) return 'hold · order working';
    if (Date.now() - this.lastTrade < this.s.minHoldS * 1000) return 'hold · cooling down';
    if ((snap.ask - snap.bid) / snap.mid * 1e4 > this.s.maxSpreadBps) return 'hold · spread too wide';
    if (this.s.automation === 'signals') return `signal · ${call.side.toUpperCase()} (Signals mode — no order)`;
    if (this.s.automation === 'confirm') { this.pending = { call, snap, at: Date.now() }; this.emit('pending', call); return 'awaiting your approval'; }
    return this.enter(call, snap);
  }
  async enter(call, snap) {
    if (!this.status.bybitConfigured) return 'hold · Bybit keys not set';
    if (this.entryBusy || this.order || this.position.size) return 'hold · an order or position is already open';
    this.entryBusy = true;
    try { await shared.assert(); } catch (e) { this.entryBusy = false; return `hold · ${e.message}`; }
    if (call.coin !== this.coin) { this.entryBusy = false; return 'hold · market changed'; }
    const i = this.instr.get(this.coin), mo = this.minOrder(this.coin); if (!i || !mo) { this.entryBusy = false; return 'hold · instrument data missing'; }
    const buying = call.side === 'buy', px = buying ? snap.bid : snap.ask;
    const body = { category: 'linear', symbol: this.coin, side: buying ? 'Buy' : 'Sell', orderType: 'Limit', qty: String(mo.qty), price: px.toFixed(dp(i.tick)), timeInForce: 'PostOnly', orderLinkId: `nexus-${Date.now()}` };
    try {
      const r = await api.bybit('POST', '/v5/order/create', body);
      const pxs = px.toFixed(dp(i.tick));
      this.order = { id: r.result.orderId, side: call.side, qty: mo.qty, px: +pxs, t: Date.now(), call, seen: 0 };
      log.trade('crypto', `Limit ${call.side.toUpperCase()} ${mo.qty} ${this.coin} @ ${pxs} (≈$${mo.usd.toFixed(2)}) · ${call.src === 'nexus' ? 'Nexus Engine' : `${call.agree ? 'Jev + Groq' : call.src === 'gemini' ? 'Gemini AI' : call.src === 'groq' ? 'Groq' : 'Jev'} ${Math.round(call.conf * 100)}%`}`);
      return `limit ${call.side} ${mo.qty} @ ${pxs}`;
    } catch (e) { log.error('crypto', `Order rejected: ${e.message}`); return `hold · order rejected (${e.message.slice(0, 60)})`; }
    finally { this.entryBusy = false; }
  }
  async approve() { const p = this.pending; this.pending = null; if (!p) return; const snap = this.snapshot() || p.snap; return this.enter(p.call, snap); }
  async exit(why) {
    if (!this.status.bybitConfigured || !this.position.size || this._exiting) return `hold · ${why}`;
    if (why !== 'closed by you') { try { await shared.assert(); } catch (e) { return `hold · ${e.message}`; } }
    this._exiting = true;
    try {
      await api.bybit('POST', '/v5/order/create', { category: 'linear', symbol: this.coin, side: this.position.size > 0 ? 'Sell' : 'Buy', orderType: 'Market', qty: String(Math.abs(this.position.size)), reduceOnly: true });
      log.trade('crypto', `Closed ${this.coin} position — ${why}`); this.lastExitWhy = why; return `close · ${why}`;
    } catch (e) { log.error('crypto', `Close failed: ${e.message}`); return `hold · close failed`; } finally { this._exiting = false; }
  }
  async closeSymbol(symbol) {
    const p = (this.positions || []).find(x => x.symbol === symbol && +x.size > 0);
    if (!p) throw new Error('This position is already closed');
    await api.bybit('POST', '/v5/order/create', { category: 'linear', symbol, side: p.side === 'Buy' ? 'Sell' : 'Buy', orderType: 'Market', qty: String(p.size), reduceOnly: true });
    this.lastExitWhy = 'closed by you';
    await this.pollPosition();
  }

  // ---------------- account state
  async pollPosition() {
    if (!this.coin) return;
    if (!this._lastShared || Date.now() - this._lastShared > 12000) {
      this._lastShared = Date.now();
      const rows = await db.allTrades().catch(() => []);
      const byId = new Map(this.trades.map(t => [t.id, t]));
      for (const t of rows.filter(t => t.env === this.mode && (!shared.scope || t.accountId === shared.scope.account))) byId.set(t.id, t);
      this.trades = [...byId.values()].sort((a, b) => a.openedAt - b.openedAt);
    }
    if (this.order) {
      const r = await api.bybit('GET', '/v5/order/realtime', { category: 'linear', symbol: this.coin, orderId: this.order.id }).catch(() => null);
      const o = r?.result?.list?.[0];
      if (o && ['Filled', 'PartiallyFilled'].includes(o.orderStatus) && +o.cumExecQty > this.order.seen) await this.onFill(o);
      if (!o || ['Filled', 'Cancelled', 'Rejected', 'Deactivated'].includes(o.orderStatus)) this.order = o?.orderStatus === 'Filled' ? null : (o ? null : this.order);
      else if (Date.now() - this.order.t > this.s.makerWaitS * 1000) { await api.bybit('POST', '/v5/order/cancel', { category: 'linear', symbol: this.coin, orderId: this.order.id }).catch(() => {}); log.info('crypto', 'Limit order not filled in time — cancelled'); this.order = null; }
    }
    const p = await api.bybit('GET', '/v5/position/list', { category: 'linear', settleCoin: 'USDT' });
    this.positions = (p.result?.list || []).filter(x => +x.size > 0);
    const row = this.positions.find(x => x.symbol === this.coin) || this.positions[0];
    if (row?.symbol && row.symbol !== this.coin) {
      const prev = this.coin; this.coin = row.symbol; this.subscribeCoin(this.coin, prev);
      await this.refreshCoinKlines().catch(() => {});
    }
    if (row && !this.open) this.open = this.trades.find(t => t.status === 'open' && t.coin === row.symbol) || null;
    const size = row ? +row.size * (row.side === 'Buy' ? 1 : -1) : 0;
    if (this.position.size && !size) {
      if (shared.controller) this.onClosed();
      else this.open = null; // the controller writes the broker-confirmed close to the shared ledger
    }
    this.position = { size, side: row?.side || null, avg: +(row?.avgPrice || 0), upl: +(row?.unrealisedPnl || 0), sl: row?.stopLoss, tp: row?.takeProfit, liq: +(row?.liqPrice || 0) || null };
    this.emit('change');
  }
  async onFill(o) {
    const call = this.order.call, px = +o.avgPrice, dir = call.side === 'buy' ? 1 : -1, i = this.instr.get(this.coin);
    this.order.seen = +o.cumExecQty; this.lastTrade = Date.now();
    const sl = +(px * (1 - dir * this.s.stopPct / 100)).toFixed(dp(i.tick)), tp = +(px * (1 + dir * this.s.tpPct / 100)).toFixed(dp(i.tick));
    try { await api.bybit('POST', '/v5/position/trading-stop', { category: 'linear', symbol: this.coin, stopLoss: String(sl), takeProfit: String(tp), tpslMode: 'Full', positionIdx: 0 }); }
    catch (e) { log.error('crypto', `Could not attach stop-loss/take-profit: ${e.message} — closing for safety`); await this.exit('no protective stop'); }
    const t = { id: uid('X'), env: this.mode, accountId: shared.scope?.account, coin: this.coin, side: call.side, qty: +o.cumExecQty, entry: px, sl, tp, openedAt: Date.now(), status: 'open', jevConf: call.conf, jevMs: call.ms, by: call.src || 'jev', aiWhy: call.why || '', coinBy: this.coinBy, coinReason: this.coinReason, bias: this.bias.reason, origin: call.origin || 'nexus+jev', appVersion: VERSION };
    this.trades.push(t); this.open = t; db.putTrade(t);
    log.trade('crypto', `FILLED ${call.side.toUpperCase()} ${t.qty} ${this.coin} @ ${px} · SL ${sl} · TP ${tp}`);
    this.emit('opened', t);
  }
  async onClosed() {
    const t = this.open; if (!t) return;
    t.status = 'closed'; t.closedAt = Date.now(); t.exitReason = this.lastExitWhy || 'stop / take-profit on Bybit';
    try {
      const r = await api.bybit('GET', '/v5/execution/list', { category: 'linear', symbol: t.coin, startTime: t.openedAt - 1000, limit: 50 });
      const ex = (r.result?.list || []), fees = ex.reduce((a, x) => a + +(x.execFee || 0), 0);
      const closeEx = ex.filter((x) => (x.side === 'Buy' ? 1 : -1) !== (t.side === 'buy' ? 1 : -1));
      const exitPx = closeEx.length ? closeEx.reduce((a, x) => a + +x.execPrice * +x.execQty, 0) / closeEx.reduce((a, x) => a + +x.execQty, 0) : null;
      if (exitPx) { t.exit = exitPx; t.pl = +(((exitPx - t.entry) * (t.side === 'buy' ? 1 : -1) * t.qty) - fees).toFixed(4); t.fees = +fees.toFixed(4); }
    } catch { /* keep partial record */ }
    this.lastExitWhy = null; this.open = null; db.putTrade(t);
    // Every closed trade is a lesson for the AIs on all three traders.
    lessons.record('crypto', { m: t.coin, k: `${t.coin} ${t.side}`, by: t.origin || 'nexus+jev', c: t.jevConf != null ? Math.round(t.jevConf * 100) : null, w: (t.pl ?? 0) > 0 ? 1 : 0, pl: t.pl ?? 0, be: 0.5 });
    log.trade('crypto', `CLOSED ${t.coin} · ${t.exitReason} · P/L ${t.pl ?? '?'} after fees`);
    this.emit('closed', t);
  }
  async pollEquity() {
    const r = await api.bybit('GET', '/v5/account/wallet-balance', { accountType: 'UNIFIED' });
    const eq = +(r.result?.list?.[0]?.totalEquity || 0); if (!eq) return;
    const day = new Date().toDateString();
    if (!this.dayStart || this.dayStart.day !== day) { this.dayStart = { day, eq }; this.halted = null; }
    this.equity = eq;
    if (!this.halted && this.dayStart.eq - eq >= this.s.dailyLossUsd) { this.halted = `daily loss limit $${this.s.dailyLossUsd}`; log.warn('crypto', `HALTED — ${this.halted}. Closing and stopping for today.`); await this.exit('daily loss limit'); await api.bybit('POST', '/v5/order/cancel-all', { category: 'linear', symbol: this.coin }).catch(() => {}); }
    this.emit('change');
  }
  async killSwitch() { this.save({ automation: 'signals' }); if (this.order) await api.bybit('POST', '/v5/order/cancel-all', { category: 'linear', symbol: this.coin }).catch(() => {}); this.order = null; await this.exit('kill switch'); log.warn('crypto', 'Kill switch: orders cancelled, position closed, automation → Signals'); }
}
