import { failure, pauseLane } from '/js/runtime-health.js';
import {earlyExit,recoveryFor} from './exits.js';
// Nexus Capital engine: Market Data Hub → Candles/Features → Nexus Shots → Validator → Portfolio/Risk
// Arbiter → Execution → Broker Confirmation → Position Manager → Exit → Telemetry.
import { Emitter, uid } from '/js/util.js';
import { log } from '/js/log.js';
import { db } from '/js/db.js';
import { CapApi, capAuth } from './capi.js';
import { evaluateShot, MODES, STRATEGY_VERSION, TF_MS } from './shots.js';
import { features } from './ind.js';
import * as K from './risk.js';
import { manage, excursion } from './manager.js';
import * as T from './timing.js';
import { DEFAULTS, RES_REFRESH, VERSION } from './config.js';
import { askCapital, pickEngine, groqPace, reviewTrade } from '/js/turbo.js';
import { lessons } from '/js/lessons.js';
import { shared } from '/js/shared.js';

const SKEY = 'nexus.cap.settings.v1';
const num = (x) => (x == null ? null : Number(x));
const LABEL = { jev: 'Jev AI', groq: 'Groq AI', gemini: 'Gemini AI', 'jev+groq': 'Jev + Groq', 'jev+groq+gemini': 'Jev + Groq + Gemini AI', nexus: 'Nexus Engine', turbo: 'Turbo AI', 'nexus+jev': 'Nexus + Jev', 'nexus+groq': 'Nexus + Groq', 'nexus+gemini': 'Nexus + Gemini AI', 'nexus+jev+groq': 'Nexus + Jev + Groq', 'nexus+jev+groq+gemini': 'Nexus + Jev + Groq + Gemini AI' };
const REVIEWER = { jev: 'Jev', groq: 'Groq', gemini: 'Gemini AI', 'jev+groq': 'Jev + Groq', 'jev+groq+gemini': 'Jev + Groq + Gemini AI' };
const assetClass = (t) => ({ CURRENCIES: 'FOREX', COMMODITIES: 'COMMODITIES', INDICES: 'INDICES', CRYPTOCURRENCIES: 'CRYPTO', SHARES: 'SHARES' }[t] || t || 'OTHER');

export class CapEngine extends Emitter {
  constructor() {
    super();
    this.api = new CapApi(5);
    this.s = this.loadSettings();
    this.signedIn = false; this.env = null; this.session = null; this.account = null; this.accounts = []; this.hedgingMode = false;
    this.markets = new Map(); this.candles = new Map(); this.shots = new Map();
    this.positions = []; this.plans = new Map(); this.trades = []; this.candidates = []; this.thesis = [];
    this.pending = new Map(); this.acted = new Map(); this.perPoint = {};
    this.timers = []; this.lastFetch = {}; this.chartEpic = null; this.chartRes = 'MINUTE_15'; this.refreshingCandles = false; this.busyExec = false; this.startedAt = Date.now();
    this.ai = null; this.aiVerdict = new Map(); this.analysisEvents = []; this.lanes = {}; this.claimed = new Set(); this.turboCfg = {}; // set by the page from turboStatus()
  }

  loadSettings() {
    let s = {}; try { s = JSON.parse(localStorage.getItem(SKEY) || '{}'); } catch { /* */ }
    if (s.turboEveryS === 30) s.turboEveryS = DEFAULTS.turboEveryS; // old default → Groq reviews the book more often
    return { ...DEFAULTS, ...s, modes: { ...DEFAULTS.modes, ...s.modes }, riskPct: { ...DEFAULTS.riskPct, ...s.riskPct }, manager: { ...DEFAULTS.manager, ...s.manager }, scalpManager: { ...DEFAULTS.scalpManager, ...s.scalpManager }, pyramid: { ...DEFAULTS.pyramid, ...s.pyramid } };
  }
  saveSettings(patch) {
    this.s = { ...this.s, ...patch };
    this.s.maxOpen = Math.max(1, Math.min(20, Math.round(Number(this.s.maxOpen) || 5))); // authoritative slot count
    localStorage.setItem(SKEY, JSON.stringify(this.s));
    log.info('capital', 'Settings saved', patch);
    this.emit('change');
  }

  async restore() {
    try {
      const st = await capAuth('status');
      if (!st.signedIn) return false;
      this.env = st.env; await this._afterLogin(); return true;
    } catch (e) { log.warn('capital', `Session check failed: ${e.message}`); return false; }
  }
  async login(form) {
    const r = await capAuth('login', form);
    this.env = r.env; log.ok('capital', `Signed in to Capital.com (${r.env.toUpperCase()})`);
    await this._afterLogin(r.session);
  }
  async logout() { this.stop(); try { await capAuth('logout', {}); } catch { /* */ } this.signedIn = false; this.emit('change'); }

  async _afterLogin(sess) {
    this.signedIn = true;
    const [acc, pref] = await Promise.all([this.api.get('/api/v1/accounts', 1), this.api.get('/api/v1/accounts/preferences', 1).catch(() => ({}))]);
    this.accounts = acc.accounts || [];
    const cur = (await this.api.get('/api/v1/session', 1).catch(() => ({}))).accountId || sess?.currentAccountId;
    this.account = this.accounts.find((a) => a.accountId === cur) || this.accounts.find((a) => a.preferred) || this.accounts[0] || null;
    await shared.bind('capital', this.account?.accountId, this.env);
    this.hedgingMode = !!pref.hedgingMode;
    this.trades = (await db.allTrades()).filter((t) => t.env === this.env && t.accountId === this.account?.accountId).sort((a, b) => a.openedAt - b.openedAt);
    this.candidates = (await db.get(`candidates.${this.env}`, [])) || [];
    this.thesis = this.trades.filter((t) => t.status === 'closed').map((t) => ({ epic: t.epic, dir: t.dir, mode: t.mode, outcome: t.pl < 0 ? 'loss' : 'win', closedAt: t.closedAt, fingerprint: t.fingerprint }));
    this.perPoint = (await db.get('perPoint', {})) || {};
    for (const t of this.trades.filter((x) => x.status === 'open')) this.plans.set(t.dealId, t);
    // A failed first market load must never leave the desk dead: start anyway, pollQuotes keeps retrying.
    await this.loadMarkets().catch((e) => log.warn('capital', `Markets not loaded yet (${e.message}) — retrying`));
    this.start();
    this.emit('change');
  }

  async switchAccount(accountId) {
    await this.api.call('PUT', '/api/v1/session', { accountId }, 1);
    this.account = this.accounts.find((a) => a.accountId === accountId) || this.account;
    await shared.bind('capital', this.account?.accountId, this.env);
    this.trades = (await db.allTrades()).filter(t => t.env === this.env && t.accountId === this.account?.accountId);
    this.plans = new Map(this.trades.filter(t => t.status === 'open').map(t => [t.dealId, t]));
    log.info('capital', `Switched to account ${this.account?.accountName || accountId}`);
    await this.pollAccount(); await this.pollPositions(); this.emit('change');
  }

  async loadMarkets() {
    this._marketsTry = Date.now();
    const epics = [...new Set(this.s.watchlist.map((e) => String(e).trim().toUpperCase()).filter(Boolean))].slice(0, 50);
    const found = new Set();
    const put = (m) => { if (!m?.epic) return; found.add(m.epic); this.markets.set(m.epic, { ...(this.markets.get(m.epic) || {}), ...this._quote(m) }); };
    let batch = null;
    for (let i = 0; i < 2 && !batch; i++) {
      try { batch = await this.api.get(`/api/v1/markets?epics=${encodeURIComponent(epics.join(','))}`, 2); }
      catch (e) { if (i === 0) await new Promise((r) => setTimeout(r, 1500)); else log.warn('capital', `Watchlist request failed (${e.message}) — loading markets one by one`); }
    }
    if (batch) for (const m of batch.markets || []) put(m);
    // One unknown epic (or a hiccup) can sink the whole batch: fall back to one market at a time.
    const unchecked = [];
    if (!found.size) {
      for (const e of epics) {
        try { const d = await this.api.get(`/api/v1/markets/${encodeURIComponent(e)}`, 3); put({ ...(d.snapshot || {}), epic: d.instrument?.epic || e, instrumentName: d.instrument?.name, instrumentType: d.instrument?.type, marketStatus: d.snapshot?.marketStatus }); }
        catch (err) {
          // A dropped connection is not the same as "this account can't trade it" — say which it was.
          if (err.status === 404) continue; // genuinely not on this account
          unchecked.push(`${e} (${err.message})`);
        }
      }
    }
    if (!found.size) throw new Error(unchecked.length ? `markets unreachable: ${unchecked.join(', ')}` : 'no markets returned');
    const missing = epics.filter((e) => !found.has(e));
    if (missing.length) log.warn('capital', `Not available on this account: ${missing.join(', ')}`);
    if (unchecked.length) log.warn('capital', `Couldn't check (connection): ${unchecked.join(', ')}`);
    log.info('capital', `${found.size} markets in the watchlist`);
  }
  _quote(m) {
    return { epic: m.epic, name: m.instrumentName || m.epic, type: m.instrumentType, assetClass: assetClass(m.instrumentType), bid: num(m.bid), ask: num(m.offer), status: m.marketStatus, change: num(m.percentageChange), high: num(m.high), low: num(m.low), at: Date.now() };
  }

  start() {
    this.stop();
    const every = (ms, fn) => { const h = setInterval(() => fn().catch((e) => log.debug('capital', e.message)), ms); this.timers.push(h); fn().catch(() => {}); };
    every(5000, () => this.pollQuotes());
    every(1000, async () => {
      const fast=this.s.quickScalp&&this.s.modes.SCALP;
      if(this.pollBusy||Date.now()-(this.polledAt||0)<(fast?900:2850))return;
      this.polledAt=Date.now();this.pollBusy=true;
      try{await this.pollPositions()}finally{this.pollBusy=false}
    });
    every(20000, () => this.pollAccount());
    every(1000, () => this.refreshCandles());
    every(3000, () => this.turboTick());
    every(30 * 60e3, () => this.loadCalendar());
    log.ok('capital', `Engine running · ${this.s.automation.toUpperCase()} mode · Nexus Shots ${STRATEGY_VERSION}`);
  }
  stop() { this.timers.forEach(clearInterval); this.timers = []; }
  // High-impact news calendar (v2.5). If it can't be loaded, the news filter says so and trading carries on.
  async loadCalendar() {
    try {
      const r = await fetch('/api/calendar', { credentials: 'same-origin' });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
      this.events = T.normaliseEvents(j.events); this.calendarAt = Date.now(); this.calendarErr = null;
      log.info('capital', `News calendar: ${this.events.length} high-impact events this week`);
    } catch (e) { this.calendarErr = e.message; log.warn('capital', `News calendar unavailable (${e.message}) — the news filter is paused`); }
  }

  async pollQuotes() {
    if (!this.markets.size) { if (Date.now() - (this._marketsTry || 0) > 15000) { await this.loadMarkets(); this.emit('change'); } return; }
    const epics = [...this.markets.keys()];
    const updated = new Set();
    try {
      const r = await this.api.get(`/api/v1/markets?epics=${encodeURIComponent(epics.join(','))}`, 3);
      if (!r.markets?.length) throw new Error('No market quotes returned');
      for (const m of r.markets || []) { updated.add(m.epic); this.markets.set(m.epic, { ...this.markets.get(m.epic), ...this._quote(m) }); }
    } catch (e) {
      // A bad watchlist member or failed batch must not freeze the market being watched.
      this.fallbackIndex = ((this.fallbackIndex ?? -1) + 1) % epics.length;
      const epic = epics[this.fallbackIndex];
      updated.add(epic);
      if (!epic) throw e;
      const r = await this.api.get(`/api/v1/markets/${encodeURIComponent(epic)}`, 3);
      const m = { ...r.snapshot, epic, instrumentName: r.instrument?.name, instrumentType: r.instrument?.type };
      this.markets.set(epic, { ...this.markets.get(epic), ...this._quote(m) });
    }
    for (const e of updated) this._liveCandles(e);
    for (const e of epics) this.evaluate(e);
    this.emit('quotes');
  }
  async pollAccount() {
    const r = await this.api.get('/api/v1/accounts', 4);
    this.accounts = r.accounts || this.accounts;
    this.account = this.accounts.find((a) => a.accountId === this.account?.accountId) || this.account;
    this.emit('change');
  }
  neededRes() {
    const s = new Set();
    for (const [m, on] of Object.entries(this.s.modes)) if (on) { const M = MODES[m]; s.add(M.ctx); s.add(M.setup); s.add(M.entry); }
    if (this.chartRes) s.add(this.chartRes);
    return [...s];
  }
  async refreshCandles() {
    if (this.refreshingCandles || (!this.markets.size && !this.positions.length)) return;
    this.refreshingCandles = true;
    try {
    const now = Date.now();
    const due = [];
    const intervals = new Map();
    for (const epic of new Set([...this.markets.keys(), ...this.positions.map((p) => p.epic)])) for (const res of this.neededRes()) {
      const k = `${epic}|${res}`;
      const have = this.candles.get(k);
      const stale = this.markets.get(epic)?.status === 'TRADEABLE' && have?.length && now - have.at(-1).t > 2 * TF_MS[res];
      const interval = stale || (have?.length || 0) < 60 ? 15000 : RES_REFRESH[res];
      if (this.lastFetch[k] && now - this.lastFetch[k] < interval / (window.__capTimeScale || 1)) continue;
      intervals.set(k,interval);
      due.push(k);
    }
    const visible = `${this.chartEpic}|${this.chartRes}`;
    due.sort((a, b) => (a === visible ? -1 : b === visible ? 1 : 0) || (this.lastFetch[a] || 0) - (this.lastFetch[b] || 0));
    for (const k of due.slice(0, 2)) {
      this.lastFetch[k] = now;
      const [epic, res] = k.split('|');
      const have = this.candles.get(k);
      try {
        const r = await this.api.get(`/api/v1/prices/${encodeURIComponent(epic)}?resolution=${res}&max=${have?.length >= 60 ? 30 : 250}`, 6);
        const fresh = (r.prices || []).map((p) => {
          const mid = (x) => (num(x?.bid) + num(x?.ask ?? x?.bid)) / 2;
          const raw = p.snapshotTimeUTC || p.snapshotTime || '';
          const t = Date.parse(/[zZ]$|[+-]\d\d:?\d\d$/.test(raw) ? raw : `${raw}Z`);
          return { t, o: mid(p.openPrice), h: mid(p.highPrice), l: mid(p.lowPrice), c: mid(p.closePrice), bid: num(p.closePrice?.bid), ask: num(p.closePrice?.ask) };
        }).filter((c) => Number.isFinite(c.t) && Number.isFinite(c.c));
        const merged = new Map((have || []).map((c) => [c.t, c]));
        for (const c of fresh) merged.set(c.t, c);
        this.candles.set(k, [...merged.values()].sort((a, b) => a.t - b.t).slice(-300));
        this.evaluate(epic);
      } catch {
        this.lastFetch[k] = now - intervals.get(k) + 10000;
      }
    }
    this.emit('change');
    } finally { this.refreshingCandles = false; }
  }
  // Live candles: the current candle of every loaded timeframe follows the live mid price between downloads (a new one
  // starts when its period rolls over). The next download replaces them with Capital.com's own figures.
  _liveCandles(epic, now = Date.now(), quote = null) {
    const m = quote || this.markets.get(epic);
    if (!m || m.status !== 'TRADEABLE' || !Number.isFinite(m.bid) || !Number.isFinite(m.ask)) return;
    const mid = (m.bid + m.ask) / 2;
    for (const res of this.neededRes()) {
      const k = `${epic}|${res}`, arr = this.candles.get(k), P = TF_MS[res];
      if (!arr?.length || !P) continue;
      const last = arr.at(-1);
      if (now < last.t + P) { last.h = Math.max(last.h, mid); last.l = Math.min(last.l, mid); last.c = mid; last.bid = m.bid; last.ask = m.ask; continue; }
      if (now - last.t > 3 * P) continue; // a gap (market was closed): wait for the download
      const t = last.t + Math.floor((now - last.t) / P) * P;
      arr.push({ t, o: last.c, h: Math.max(last.c, mid), l: Math.min(last.c, mid), c: mid, bid: m.bid, ask: m.ask, live: true });
      if (arr.length > 300) arr.shift();
    }
  }
  frames(epic) { const o = {}; for (const res of this.neededRes()) o[res] = this.candles.get(`${epic}|${res}`); return o; }

  // Shots → validation → arbitration. Analysis always runs, even with automation off.
  evaluate(epic) {
    const m = this.markets.get(epic); if (!m) return;
    const fr = this.frames(epic);
    for (const [mode, on] of Object.entries(this.s.modes)) {
      if (!on) { this.shots.delete(`${epic}|${mode}`); continue; }
      const shot = evaluateShot(epic, mode, fr, m, { maxSpreadRisk: this.s.maxSpreadRisk, minScore: this.s.minScore, chaseATR: this.s.chaseATR });
      const prev = this.shots.get(shot.id);
      shot.name = m.name; shot.assetClass = m.assetClass;
      this.shots.set(shot.id, shot);
      if (shot.state !== prev?.state) this._telemetry(shot);
      if (shot.state === 'PRIME') this.arbitrate(shot);
      // A validated opposite shot is an exit signal for an open position.
      for (const p of this.plans.values()) if (p.epic === epic && p.mode === mode && shot.state === 'PRIME' && shot.dir === -p.dir) p.opposingPrime = true;
    }
    this.emit('shots', epic);
  }

  _telemetry(shot, decision = null, extra = {}) {
    if (!['PRIME', 'REJECT', 'WAIT', 'WAIT_FOR_RETEST', 'ENTRY_ZONE'].includes(shot.state) && !decision) return;
    this.candidates.push({ t: Date.now(), epic: shot.epic, mode: shot.mode, dir: shot.dir, state: shot.state, decision, reasons: [...(shot.reasons || []), ...(extra.reasons || [])], score: shot.score, rr: shot.rr, spreadRisk: shot.spreadRisk, ext: shot.ext, regime: shot.regime, version: shot.version });
    if (this.candidates.length > 4000) this.candidates.splice(0, 1000);
    clearTimeout(this._candSave); this._candSave = setTimeout(() => db.set(`candidates.${this.env}`, this.candidates.slice(-3000)), 5000);
  }
  markAnalysis(event) {
    this.analysisEvents.push({ ...event, at: Date.now() });
    if (this.analysisEvents.length > 200) this.analysisEvents.splice(0, this.analysisEvents.length - 200);
    this.emit('analysis');
  }

  turboAllowed() { return true; } // identical on demo and live — demo is the benchmark for live
  positionLimit(mode) { return mode === 'SCALP' && this.s.modes.SCALP ? Math.max(6, this.s.maxOpen) : this.s.maxOpen; }
  hasSlotFor(mode) {
    if(mode==='SCALP'&&this.s.quickScalp){
      const active=[...this.plans.values()].filter(t=>t.status==='open');
      if(Math.max(this.positions.length,active.length)>=this.s.maxOpen||active.filter(t=>t.mode==='SCALP').length>=2)return false;
    }
    return K.hasStrategySlot({ open: this.positions.length, mode, normalLimit: this.s.maxOpen, scalpEnabled: this.s.modes.SCALP, scalpOpen: this.positions.filter(p => this.plans.get(p.dealId)?.mode === 'SCALP').length }); }

  // ---- Turbo AI takeover. With Turbo on, the AI runs the book: it opens the shots it likes and closes positions
  // whose idea has broken — whatever the automation mode — and every order still passes the full risk engine.
  // "Separately" runs each available AI on its own clock, opening trades into any
  // free slot without waiting for the other, and each managing the positions it opened.
  brain() { return this.s.turboEngine === 'both' && this.turboCfg.jev && this.turboCfg.groq && this.turboCfg.gemini ? 'trio' : pickEngine(this.s.turboEngine, this.turboCfg); }
  activeLanes() { const b = this.brain(); return ['split', 'trio'].includes(b) ? ['jev', 'groq', 'gemini'].filter(k => this.turboCfg[k]).map(k => [k, k]) : b === 'both' ? ['jev', 'groq'].filter(k => this.turboCfg[k]).map(k => [k, k]) : b ? [[b, b]] : []; }
  lane(k) { return (this.lanes[k] ||= { k, busy: false, last: 0, stage: null, ai: null, backoff: 0, backoffFrom: 0 }); }
  laneStatus(k, brain, now = Date.now()) {
    const L = this.lane(k);
    if (!this.s.turbo) return { tone: 'off', progress: 0, text: 'Turbo AI is off — Nexus trades by its own rules' };
    if (!this.signedIn) return { tone: 'idle', progress: 0, text: 'Standing by — sign in to Capital.com' };
    if (!brain) return { tone: 'bad', progress: 0, text: 'No AI available' };
    if (L.busy && L.stage) { const el = now - L.stage.at; const exp = L.stage.s === 'trio' ? 9000 : L.stage.s === 'gemini' ? 6000 : L.stage.s === 'groq' ? 5000 : L.stage.s === 'trade' ? 3000 : 1500;
      return { tone: 'work', progress: Math.min(0.95, el / exp), text: `${({ jev: 'Jev is reviewing the book', groq: 'Groq is deciding', gemini: 'Gemini AI is deciding', trio: 'Groq and Gemini AI are deciding', trade: 'Placing / closing', scan: 'Gathering shots' })[L.stage.s] || 'Working'} · ${(el / 1000).toFixed(1)} s` }; }
    if (now < L.backoff) return { tone: 'warn', progress: 1 - (L.backoff - now) / Math.max(1, L.backoff - L.backoffFrom), text: `Paused — ${L.pauseReason || "rate-limited"}, back in ${Math.ceil((L.backoff - now) / 1000)} s` };
    if (brain === 'groq' && !groqPace.ready()) return { tone: 'ok', progress: 1 - Math.min(1, groqPace.waitS() / Math.max(60, groqPace.gapS())), text: `Pacing the free daily budget — next call in ${groqPace.waitS()} s${L.ai?.summary ? ` · last: ${L.ai.summary}` : ''}` };
    const every = this.s.turboEveryS * 1000, since = now - L.last;
    return { tone: L.ai?.error ? 'bad' : 'ok', progress: L.last ? Math.min(1, since / every) : 0, text: L.ai?.error ? `Last round failed: ${L.ai.error}` : `Next review in ${Math.max(0, Math.ceil((every - since) / 1000))} s${L.ai?.summary ? ` · last: ${L.ai.summary}` : ''}` };
  }
  async turboTick(force = false) {
    if (!this.s.turbo || !this.turboAllowed() || !this.signedIn) return;
    for (const [k, brain] of this.activeLanes()) this.runLane(k, brain, force).catch((e) => log.debug('turbo', e.message));
  }
  async runLane(k, brain, force) {
    const L = this.lane(k), now = Date.now();
    if (L.busy || now < L.backoff) return;
    if (!force && now - L.last < this.s.turboEveryS * 1000) return;
    if (brain === 'groq' && !groqPace.ready()) return; // Groq alone: wait for its paced slot (Jev+Groq carries on with Jev)
    const who = k === 'main' ? (brain === 'trio' ? 'jev+groq+gemini' : brain === 'both' ? 'jev+groq' : brain) : k;
    const setStage = (st) => { L.stage = { s: st, at: Date.now() }; this.emit('change'); };
    L.busy = true; L.last = now; setStage('scan');
    try {
      const openEpics = new Set(this.positions.map((p) => p.epic));
      const slots = Math.max(0, this.positionLimit('SCALP') - this.positions.length);
      const shots = slots ? [...this.shots.values()].filter((s) => s.state === 'PRIME' && s.entry && s.risk && this.hasSlotFor(s.mode) && !openEpics.has(s.epic) && !this.claimed.has(s.id) && this.validate(s).ok).sort((a, b) => b.score - a.score).slice(0, 6) : [];
      // Positions this lane looks after: in "separately" mode each AI manages its own; Jev also watches Nexus's.
      const mine = (plan) => k === 'main' || (plan.origin || 'nexus') === k || (k === 'jev' && !['groq', 'gemini'].includes(plan.origin));
      const pos = this.positions.filter((p) => this.plans.has(p.dealId) && mine(this.plans.get(p.dealId))).map((p) => { const pl = this.plans.get(p.dealId); const cur = p.dir > 0 ? p.bid : p.ask;
        return { id: p.dealId, market: p.name || p.epic, dir: p.dir > 0 ? 'LONG' : 'SHORT', mode: pl.mode, r: +(((cur - pl.entry) * p.dir) / pl.risk).toFixed(2), mfe: +(pl.mfeR ?? 0).toFixed(2), age: Math.round((Date.now() - pl.openedAt) / 60000) }; });
      if (!shots.length && !pos.length) { L.ai = { at: Date.now(), summary: slots ? 'No executable PRIME shots to review' : 'All slots in use', brain: who }; return; }
      // Learn from results: skip markets that keep losing; after losses only strong PRIME setups (Capital's own record).
      const ls = await lessons.summary('cfds'), st = lessons.strict('cfds', { platformOnly: true }), pMode = ls?.platformMode || ls?.mode || 'normal';
      const avoid = new Set((ls?.avoid || []).map((a) => a.k));
      let pool = shots.filter((s) => !avoid.has(s.epic));
      if (pMode !== 'normal') pool = pool.filter((s) => s.state === 'PRIME' && s.score >= this.s.minScore + st.scoreUp && s.rr >= st.minRR);
      shots.length = 0; shots.push(...pool);
      if (!shots.length && !pos.length) { L.ai = { at: Date.now(), summary: pMode !== 'normal' ? `Learning (${pMode}: ${ls.platformWhy || ls.why}) — waiting for a stronger setup` : 'Nothing worth reviewing', brain: who }; return; }
      const cand = shots.map((s) => ({ id: s.id, market: s.name || s.epic, mode: s.mode, dir: s.dirTxt, state: s.state, score: s.score, rr: +s.rr.toFixed(2), spreadRiskPct: +(s.spreadRisk * 100).toFixed(1), regime: s.regime, extATR: +s.ext.toFixed(2) }));
      const r = await askCapital(brain, cand, pos, { slots, onStage: setStage, lessons: lessons.forAI('cfds') });
      if (r.error) throw Object.assign(new Error(r.error),{status:r.status,retryAfterSec:r.retryAfterSec});
      L.failures=0;
      for (const v of r.votes || []) {
        if (v.take) this.markAnalysis({ epic: String(v.take.id).split('|')[0], by: v.by, action: 'PICK', price: this.markets.get(String(v.take.id).split('|')[0])?.bid, reason: v.take.reason });
        for (const close of v.closes || []) { const plan = this.plans.get(close.id); if (plan) this.markAnalysis({ epic: plan.epic, by: v.by, action: 'CLOSE VOTE', price: this.markets.get(plan.epic)?.bid, reason: close.reason }); }
      }
      if (!r.votes && r.take) this.markAnalysis({ epic: String(r.take.id).split('|')[0], by: r.brain, action: 'PICK', price: this.markets.get(String(r.take.id).split('|')[0])?.bid, reason: r.take.reason });
      if (!r.votes) for (const close of r.closes || []) { const plan = this.plans.get(close.id); if (plan) this.markAnalysis({ epic: plan.epic, by: r.brain, action: 'CLOSE VOTE', price: this.markets.get(plan.epic)?.bid, reason: close.reason }); }
      L.ai = { at: Date.now(), model: r.model, latencyMs: r.latencyMs, summary: r.summary, brain: who };
      this.ai = L.ai;
      if (r.take) this.aiVerdict.set(r.take.id, { id: r.take.id, action: 'TAKE', confidence: r.take.confidence, reason: r.take.reason, by: who, at: Date.now() });
      for (const c of cand) if (c.id !== r.take?.id) this.aiVerdict.set(c.id, { id: c.id, action: 'NOT_SELECTED', confidence: 0, reason: '', by: who, at: Date.now() });
      log.info('turbo', `${LABEL[who]} reviewed ${cand.length} shot(s) and ${pos.length} position(s) in ${r.latencyMs ?? '—'}ms — ${r.summary}`);
      setStage('trade');
      // Close first (frees slots and margin), then open.
      for (const c of r.closes || []) {
        const plan = this.plans.get(c.id);
        const minHoldMs = plan?.mode === 'SCALP' ? 5 * 60e3 : 15 * 60e3;
        if (!plan || plan._closing || Date.now() - plan.openedAt < minHoldMs) continue; // avoid closing on early pullback noise
        await this.aiClose(c.id, who, c.reason).catch((e) => log.warn('turbo', `AI close failed: ${e.message}`));
      }
      if (r.take) {
        const shot = this.shots.get(r.take.id);
        if (shot && this.claimed.has(shot.id)) log.info('turbo', `${LABEL[who]} also liked ${shot.epic} — the other AI is already taking it`);
        else if (shot) {
          this.claimed.add(shot.id);
          try {
            this._telemetry(shot, `AI_TAKE_${shot.state}`, { reasons: [`${LABEL[who]}: ${r.take.reason || ''}`] });
            const v = this.validate(shot);
            if (!v.ok) log.info('turbo', `${LABEL[who]} pick ${shot.epic} blocked by the risk engine: ${v.reasons.join(', ')}`);
            else {
              for (let i = 0; i < 40 && this.busyExec; i++) await new Promise((res) => setTimeout(res, 100)); // the other lane is placing an order
              await this.execute(shot, { origin: who, ai: r.take }).catch((e) => log.error('turbo', `${LABEL[who]} trade failed: ${e.message}`));
            }
          } finally { setTimeout(() => this.claimed.delete(shot.id), 60e3); }
        }
      }
    } catch (e) {
      L.ai = { at: Date.now(), error: e.message, brain: who }; this.ai = L.ai;
      pauseLane(L,failure(e.status,e.message),e.retryAfterSec);
      log.warn('turbo', `${LABEL[who] || 'Turbo AI'} unavailable: ${e.message}`);
    } finally { L.busy = false; L.stage = null; this.emit('change'); }
  }
  async aiClose(dealId, who, why) {
    const plan = this.plans.get(dealId); if (!plan) return;
    await shared.assert();
    await this.api.call('DELETE', `/api/v1/positions/${dealId}`, null, 0);
    plan.exitReason = 'AI_CLOSE'; plan.closedBy = who; plan.aiCloseWhy = why || null; db.putTrade(plan);
    log.trade('turbo', `${plan.epic}: closed by ${LABEL[who] || who}${why ? ` — ${why}` : ''}`);
    this.pollPositions();
  }
  verdictFor(id) { const v = this.aiVerdict.get(id); return v && Date.now() - v.at < 10 * 60e3 ? v : null; }

  // Portfolio/risk arbiter: returns { ok, reasons, size, riskAmount }.
  validate(shot) {
    const reasons = [];
    if (!this.s.modes[shot.mode]) reasons.push('MODE_DISABLED');
    const open = this.positions.map((p) => ({ epic: p.epic, dir: p.dir }));
    const bal = this.account?.balance?.balance ?? 0, avail = this.account?.balance?.available ?? 0;
    if (!this.hasSlotFor(shot.mode)) reasons.push('MAX_OPEN_POSITIONS');
    // Deterministic economics are final authority — manual shot trades included.
    if (shot.spreadRisk > this.s.maxSpreadRisk) reasons.push('SPREAD_COST_TOO_HIGH');
    if (!(shot.rr >= MODES[shot.mode].minRR)) reasons.push('RR_TOO_LOW');
    const net = K.nettingCheck(open, shot.epic, shot.dir, this.hedgingMode); if (!net.ok) reasons.push(net.reason);
    const exp = K.exposureCheck(open, shot.epic, shot.dir, this.s.exposureCap); if (!exp.ok) reasons.push(exp.reason);
    const ft = K.failedThesis(this.thesis, shot); if (!ft.ok) reasons.push(ft.reason);
    const br = K.dailyBreaker(this.trades, bal, this.s.dailyLossPct); if (br.tripped) reasons.push('DAILY_LOSS_LIMIT');
    // v2.5 — timing: news, rollover, weekend gap, thin FX hours, and overnight funding for SWING trades.
    if (this.s.newsFilter) { const nb = T.newsBlock(shot.epic, this.events, Date.now(), { beforeMin: this.s.newsBeforeMin, afterMin: this.s.newsAfterMin }); if (!nb.ok) reasons.push(nb.reason); }
    if (this.s.sessionFilter) { const w = T.entryWindow(shot.epic, shot.assetClass, shot.mode); if (!w.ok) reasons.push(w.reason); }
    const mk0 = this.markets.get(shot.epic) || {};
    if (shot.mode === 'SWING' && mk0.overnight) {
      const f = T.fundingR({ rate: shot.dir > 0 ? mk0.overnight.long : mk0.overnight.short, price: shot.entry, risk: shot.risk });
      if (f > this.s.maxFundingR) reasons.push('FUNDING_EATS_EDGE');
    }
    const h = K.health(this.trades).find((x) => x.assetClass === shot.assetClass && x.mode === shot.mode && x.version === shot.version);
    if (h?.state === 'QUARANTINED') reasons.push('STRATEGY_QUARANTINED');
    const m = this.markets.get(shot.epic) || {};
    const riskAmount = bal * (this.s.riskPct[shot.mode] / 100);
    const sz = K.sizeFor({ riskAmount, stopDistance: shot.risk, perPoint: this.perPoint[shot.epic] || 1, rules: m.rules || {} });
    if (!sz.ok) reasons.push(sz.reason);
    else { const mg = K.marginCheck({ size: sz.size, price: shot.entry, marginPct: m.marginPct || 5, perPoint: this.perPoint[shot.epic] || 1, available: avail }); if (!mg.ok) reasons.push(mg.reason); }
    return { ok: !reasons.length, reasons, size: sz.size, riskAmount: sz.risk ?? riskAmount };
  }

  arbitrate(shot) {
    const key = shot.fingerprint || shot.id;
    const last = this.acted.get(key);
    const cdMs = last?.hard ? 15 * 60e3 : 45e3; // short retry after transient blocks; 15m lock only after placing/rejecting
    if (last && Date.now() - last.at < cdMs) return;
    const v = this.validate(shot);
    this._telemetry(shot, v.ok ? 'QUALIFIED' : 'REJECTED', { reasons: v.reasons });
    if (!v.ok) { this.acted.set(key, { at: Date.now(), hard: false }); log.info('capital', `${shot.epic} ${shot.mode} ${shot.dirTxt} PRIME not executable: ${v.reasons.join(', ')}`); return; }
    if (this.s.automation === 'signals') { this.acted.set(key, { at: Date.now(), hard: false }); log.info('capital', `Signal: ${shot.epic} ${shot.mode} ${shot.dirTxt} · ${shot.rr.toFixed(1)}R · score ${shot.score}`); this.emit('signal', shot); return; }
    if (this.reviewOn()) { this.acted.set(key, { at: Date.now(), hard: false }); this.reviewThenAct(shot).catch((e) => log.error('capital', `Execution failed: ${e.message}`)); return; }
    this.acted.set(key, { at: Date.now(), hard: true });
    this.act(shot, null);
  }
  act(shot, origin) {
    if (this.s.automation === 'confirm') { this.pending.set(shot.id, { shot, at: Date.now(), origin }); log.info('capital', `Awaiting your approval: ${shot.epic} ${shot.dirTxt}`); this.emit('pending', shot); return; }
    this.execute(shot, { origin }).catch((e) => log.error('capital', `Execution failed: ${e.message}`));
  }
  // ---- AI reviewer. AI on (or Turbo on): every trade Nexus wants to open is checked by the AI first — quickly, since
  // Nexus is chasing an entry. Accepted → placed as "Nexus + Jev" (or Groq); rejected → not placed. If no AI can
  // answer and aiFailOpen is on, Nexus trades on its own so automation never stalls.
  reviewOn() { return !!(this.s.aiReview || this.s.turbo); }
  async reviewThenAct(shot) {
    const eng = this.brain();
    if (!eng) {
      if (this.s.aiFailOpen !== false) { log.warn('review', `${shot.epic}: no AI available — Nexus executes on its own`); this.act(shot, null); }
      else log.warn('review', `${shot.epic}: no AI available — Nexus holds the trade`);
      return;
    }
    await lessons.summary('cfds');
    const st = lessons.strict('cfds', { platformOnly: true }), avoid = new Set((lessons.now('cfds')?.avoid || []).map((a) => a.k));
    if (avoid.has(shot.epic)) { log.info('review', `${shot.epic}: skipped — this market keeps losing (lessons)`); return; }
    const brains = ['trio', 'split'].includes(eng) ? ['jev', 'groq', 'gemini'].filter(b => this.turboCfg[b])
      : eng === 'both' ? ['jev', 'groq'].filter(b => this.turboCfg[b]) : [eng];
    let accepted = false, answered = false;
    await Promise.all(brains.map(async brain => {
      try {
        const r = await reviewTrade('capital', { market: shot.name || shot.epic, mode: shot.mode, direction: shot.dirTxt, setup_state: 'all Nexus gates passed', score: shot.score, reward_to_risk: +shot.rr.toFixed(2), spread_pct_of_risk: +(shot.spreadRisk * 100).toFixed(1), regime: shot.regime, atr_from_zone: +shot.ext.toFixed(2) }, brain,
          { groqCand: { id: shot.id, mkt: shot.name || shot.epic, mode: shot.mode, dir: shot.dirTxt, st: 'PRIME', sc: shot.score, rr: +shot.rr.toFixed(2), spr: +(shot.spreadRisk * 100).toFixed(1), reg: shot.regime, ext: +shot.ext.toFixed(2) }, minConf: st.conf, lessons: lessons.forAI('cfds') });
        answered = true;
        this.markAnalysis({ epic: shot.epic, by: brain, action: r.accept ? 'ACCEPT' : 'VETO', price: shot.entry, reason: r.reason });
        if (r.accept && !accepted) {
          accepted = true;
          this.lastReview = { ...r, by: brain, at: Date.now(), label: `${shot.name || shot.epic} ${shot.mode} ${shot.dirTxt}` };
          this.aiVerdict.set(shot.id, { id: shot.id, action: 'TAKE', confidence: r.confidence, reason: r.reason, by: brain, at: Date.now() });
          this._telemetry(shot, `AI_ACCEPTED_${brain.toUpperCase()}`, { reasons: [r.reason] });
          this.act(shot, `nexus+${brain}`);
        }
        log.info('review', `${REVIEWER[brain]} ${r.accept ? 'accepted' : 'rejected'} ${shot.epic} ${shot.mode} ${shot.dirTxt} (${r.confidence}%, ${r.ms} ms)`);
      } catch (e) { log.warn('review', `${brain} unavailable: ${e.message}`); }
    }));
    if (!accepted && !answered) {
      if (this.s.aiFailOpen !== false) {
        this.lastReview = { error: 'AI unavailable — Nexus executed on its own', at: Date.now(), label: `${shot.epic} ${shot.dirTxt}` };
        log.warn('review', `${shot.epic}: AI unavailable — Nexus executes on its own`);
        this.act(shot, null);
      } else {
        this.lastReview = { error: 'AI unavailable — trade held', at: Date.now(), label: `${shot.epic} ${shot.dirTxt}` };
      }
    } else if (!accepted) {
      this.aiVerdict.set(shot.id, { id: shot.id, action: 'SKIP', at: Date.now() });
    }
    this.emit('change');
  }

  // Execution: refresh the real executable price, re-validate, size, place, confirm with the broker.
  async execute(shot, { manual = false, origin = null, ai = null } = {}) {
    if (this.busyExec) throw new Error('Another order is in progress');
    this.busyExec = true;
    const t0 = performance.now();
    try {
      const md = await this.api.get(`/api/v1/markets/${encodeURIComponent(shot.epic)}`, 0);
      const m = this.markets.get(shot.epic);
      const rules = { minDealSize: md.dealingRules?.minDealSize?.value, minSizeIncrement: md.dealingRules?.minSizeIncrement?.value, maxDealSize: md.dealingRules?.maxDealSize?.value };
      const dec = md.snapshot?.decimalPlacesFactor ?? 5;
      Object.assign(m, { rules, marginPct: md.instrument?.marginFactorUnit === 'PERCENTAGE' ? md.instrument.marginFactor : 5, currency: md.instrument?.currency, decimals: dec, overnight: md.instrument?.overnightFee ? { long: num(md.instrument.overnightFee.longRate), short: num(md.instrument.overnightFee.shortRate) } : m.overnight, bid: num(md.snapshot?.bid), ask: num(md.snapshot?.offer), status: md.snapshot?.marketStatus });
      const fresh = evaluateShot(shot.epic, shot.mode, this.frames(shot.epic), m, { maxSpreadRisk: this.s.maxSpreadRisk, minScore: this.s.minScore, chaseATR: this.s.chaseATR });
      const stillValid = (fresh.state === 'PRIME' && fresh.dir === shot.dir) || (fresh.state === 'ENTRY_ZONE' && fresh.dir === shot.dir && fresh.rr >= MODES[shot.mode].minRR && fresh.spreadRisk <= (shot.mode === 'SCALP' ? Math.min(this.s.maxSpreadRisk, 0.14) : this.s.maxSpreadRisk));
      if (!manual && !stillValid) { this._telemetry(fresh, 'EXPIRED_AT_EXECUTION'); log.info('capital', `${shot.epic}: setup changed at the live price (${fresh.state} ${fresh.reasons?.join(',')}) — not executed`); return null; }
      const plan = stillValid ? fresh : shot;
      const v = this.validate(plan);
      if (!v.ok) { log.warn('capital', `${shot.epic}: blocked at execution — ${v.reasons.join(', ')}`); return null; }
      const r = (x) => +Number(x).toFixed(dec);
      const body = { epic: plan.epic, direction: plan.dir > 0 ? 'BUY' : 'SELL', size: v.size, stopLevel: r(plan.stop), profitLevel: r(!manual && this.s.firstExit && plan.tp1 && Math.abs(plan.tp1-plan.entry)<Math.abs(plan.tp2-plan.entry) ? plan.tp1 : plan.tp2) };
      if (!manual || origin) await shared.assert();
      const placed = await this.api.call('POST', '/api/v1/positions', body, 0);
      const conf = await this.confirm(placed.dealReference);
      if (conf.dealStatus !== 'ACCEPTED') { this.acted.set(plan.fingerprint || shot.id, { at: Date.now(), hard: true }); log.error('capital', `${plan.epic} order ${conf.dealStatus || 'unconfirmed'}: ${conf.reason || conf.status || ''}`); this._telemetry(plan, 'BROKER_REJECTED', { reasons: [conf.reason || 'REJECTED'] }); return null; }
      this.acted.set(plan.fingerprint || shot.id, { at: Date.now(), hard: true });
      const dealId = conf.affectedDeals?.find((d) => d.status === 'OPENED')?.dealId || conf.dealId;
      const fill = num(conf.level) ?? plan.entry;
      const trade = {
        id: uid('C'), env: this.env, accountId: this.account?.accountId, dealId, dealReference: placed.dealReference, epic: plan.epic, name: m.name, assetClass: m.assetClass,
        mode: plan.mode, dir: plan.dir, size: num(conf.size) ?? v.size, entry: fill, plannedEntry: plan.entry, slippage: (fill - plan.entry) * plan.dir, stop: plan.stop, tp1: plan.tp1, tp2: plan.tp2, tp3: plan.tp3,
        risk: Math.abs(fill - plan.stop), riskAmount: v.riskAmount, expectedR: plan.rr, spread: plan.spread, spreadRisk: plan.spreadRisk, score: plan.score, comp: plan.comp, regime: plan.regime,
        fingerprint: plan.fingerprint, version: plan.version, appVersion: VERSION, latencyMs: Math.round(performance.now() - t0), source: manual ? 'manual' : this.s.automation,
        origin: origin || 'nexus',
        aiVerdict: ai ? 'TAKE' : this.verdictFor(shot.id)?.action || null, aiConfidence: ai?.confidence ?? this.verdictFor(shot.id)?.confidence ?? null, aiReason: ai?.reason || this.verdictFor(shot.id)?.reason || null,
        openedAt: Date.now(), status: 'open', exitReason: null, pl: null, realizedR: null, mfeR: 0, maeR: 0, actions: [],
      };
      trade.sessionId=this.runId ||= uid('session');
      if(!manual && this.s.recoverExit)Object.assign(trade,recoveryFor(this.trades,trade));
      this.trades.push(trade); this.plans.set(dealId, trade); db.putTrade(trade);
      log.trade('capital', `OPENED ${trade.epic} ${plan.dirTxt} ${trade.size} @ ${fill} · SL ${body.stopLevel} · TP ${body.profitLevel} · ${plan.rr.toFixed(1)}R · ${trade.latencyMs}ms`);
      this.emit('opened', trade); this.pollPositions();
      return trade;
    } finally { this.busyExec = false; }
  }
  async confirm(ref) {
    for (let i = 0; i < 8; i++) {
      await new Promise((r) => setTimeout(r, i ? 500 : 250));
      try { const c = await this.api.get(`/api/v1/confirms/${encodeURIComponent(ref)}`, 0); if (c.dealStatus) return c; } catch { /* retry */ }
    }
    return { dealStatus: 'UNKNOWN' };
  }

  async pollPositions() {
    if (!this.signedIn) return;
    if (this._lastShared < Date.now() - 10000 || !this._lastShared) {
      this._lastShared = Date.now();
      db.allTrades().then(rows => {
        const byId = new Map(this.trades.map(t => [t.id, t]));
        for (const t of rows.filter(t => t.env === this.env && t.accountId === this.account?.accountId)) {
          const current=byId.get(t.id);
          if(current?.status==='closed'&&t.status==='open')continue;
          byId.set(t.id,this.plans.get(t.dealId)||t);
          if (t.status === 'open' && !this.plans.has(t.dealId)) this.plans.set(t.dealId, t);
        }
        this.trades = [...byId.values()].sort((a, b) => a.openedAt - b.openedAt);
      }).catch(() => {});
    }
    const r = await this.api.get('/api/v1/positions', 1);
    const list = (r.positions || []).map(({ position: p, market: mk }) => ({
      dealId: p.dealId, epic: mk.epic, name: mk.instrumentName, dir: p.direction === 'BUY' ? 1 : -1, size: num(p.size), level: num(p.level), stopLevel: num(p.stopLevel), profitLevel: num(p.profitLevel),
      upl: num(p.upl), currency: p.currency, bid: num(mk.bid), ask: num(mk.offer), at: Date.now(), createdAt: Date.parse(`${p.createdDateUTC}Z`), managed: this.plans.has(p.dealId),
    }));
    const live = new Set(list.map((p) => p.dealId));
    this.positions = list;
    for (const p of list) this._liveCandles(p.epic, Date.now(), { bid: p.bid, ask: p.ask, status: 'TRADEABLE' });
    for (const p of list) {
      const plan = this.plans.get(p.dealId);
      const mk = { bid: p.bid, ask: p.ask };
      // Learn the real account-currency value of a 1-point move (sizing calibration).
      const move = ((p.dir > 0 ? p.bid : p.ask) - p.level) * p.dir;
      if (Math.abs(move) > 0 && p.upl != null && p.size) { const pp = p.upl / (move * p.size); if (pp > 0 && Number.isFinite(pp)) this.perPoint[p.epic] = this.perPoint[p.epic] ? this.perPoint[p.epic] * 0.8 + pp * 0.2 : pp; }
      if (!plan || !shared.controller) continue;
      plan.lastUpl = p.upl; excursion(plan, mk);
      if(plan.exitReason)continue;
      const exit=earlyExit(plan,p.upl,this.s);
      if(exit){
        await this._act(p,plan,{type:'CLOSE',reason:exit,R:p.upl/plan.riskAmount});
        continue;
      }
      const entryRes = MODES[plan.mode].entry;
      const ec = this.candles.get(`${p.epic}|${entryRes}`);
      const feat = ec?.length > 60 ? features(ec) : null;
      const scalp = plan.mode === 'SCALP';
      // v2.5: flat before the rollover / weekend (DAY, SCALP); protect winners ahead of high-impact news.
      const ac = this.markets.get(p.epic)?.assetClass;
      const sx = this.s.flatBeforeRollover ? T.sessionExit(plan, ac) : null;
      if (sx) { await this._act(p, plan, { type: 'CLOSE', reason: sx, R: ((p.dir > 0 ? p.bid : p.ask) - plan.entry) * plan.dir / plan.risk }); continue; }
      if (this.s.newsProtect && T.nextEvent(p.epic, this.events, Date.now(), 10)) {
        const R = ((p.dir > 0 ? p.bid : p.ask) - plan.entry) * plan.dir / plan.risk, be = plan.entry + plan.dir * Math.abs(p.ask - p.bid), cur = p.stopLevel ?? plan.stop;
        if (R >= 1 && (be - cur) * plan.dir > 0) { await this._act(p, plan, { type: 'MOVE_STOP', level: be, reason: 'NEWS_PROTECT', R }); continue; }
      }
      const act = manage(p, plan, mk, feat, scalp
        ? { ...this.s.scalpManager, maxHoldH: Math.max(5, Math.min(120, Number(this.s.scalpMaxHoldM) || 35)) / 60 }
        : { ...this.s.manager, maxHoldH: plan.mode === 'DAY' ? this.s.dayMaxHoldH : null });
      if (act) await this._act(p, plan, act);
      else if (!plan.parentId && !(this.s.quickScalp&&plan.mode==="SCALP") && !plan.recoveryOf) await this._maybeAdd(p, plan).catch((e) => log.warn('capital', `Add to ${p.epic} skipped: ${e.message}`));
    }
    for (const [dealId, plan] of this.plans) if (shared.controller && !live.has(dealId) && plan.status === 'open' && !plan._closing && Date.now() - plan.openedAt > 4000) { plan._closing = true; this._closed(plan).catch((e) => log.warn('capital', `Close bookkeeping: ${e.message}`)); }
    db.set('perPoint', this.perPoint);
    this.emit('positions');
  }
  async _act(p, plan, act) {
    try { await shared.assert(); } catch { return; }
    if (plan._acting) return; plan._acting = true;
    try {
      if (act.type === 'MOVE_STOP') {
        const lvl = +act.level.toFixed(this.markets.get(p.epic)?.decimals ?? 5);
        await this.api.call('PUT', `/api/v1/positions/${p.dealId}`, { stopLevel: lvl, profitLevel: p.profitLevel ?? undefined }, 0);
        plan.actions.push({ t: Date.now(), type: act.reason, level: lvl, R: +act.R.toFixed(2) });
        log.trade('capital', `${p.epic}: stop → ${lvl} (${act.reason.replace(/_/g, ' ').toLowerCase()}, +${act.R.toFixed(1)}R)`);
        if (plan.adds?.length) await this._groupStop(plan, lvl); // the group's adds follow the first position's stop
      } else if (act.type === 'CLOSE') {
        await this.api.call('DELETE', `/api/v1/positions/${p.dealId}`, null, 0);
        plan.exitReason = act.reason;
        log.trade('capital', `${p.epic}: closed by Position Manager — ${act.reason.replace(/_/g, ' ').toLowerCase()} at ${act.R.toFixed(1)}R`);
      }
      db.putTrade(plan);
    } catch (e) { log.error('capital', `Position action on ${p.epic} failed: ${e.message}`); }
    finally { plan._acting = false; }
  }
  async _closed(plan) {
    plan.status = 'closed'; plan.closedAt = Date.now();
    plan.pl = plan.lastUpl ?? null;
    // Ask the broker why it closed, and price the exit at the actual stop/target level.
    try {
      const act = await this.api.get(`/api/v1/history/activity?dealId=${encodeURIComponent(plan.dealId)}&lastPeriod=86400`, 2);
      const src = (act.activities || []).map((a) => a.source).find((x) => ['SL', 'TP', 'USER', 'CLOSE_OUT', 'DEALER', 'SYSTEM'].includes(x) && x !== 'SYSTEM') || null;
      const pp = this.perPoint[plan.epic] || 1;
      const lvl = src === 'SL' ? (plan.actions.at(-1)?.level ?? plan.stop) : src === 'TP' ? plan.tp2 : null;
      if (lvl != null) plan.pl = +((lvl - plan.entry) * plan.dir * plan.size * pp).toFixed(2);
      if (src && !plan.exitReason) plan.exitReason = { SL: plan.actions.length ? 'PROTECTED_STOP' : 'STOP_LOSS', TP: 'TAKE_PROFIT', USER: 'MANUAL_CLOSE', CLOSE_OUT: 'MARGIN_CLOSE_OUT', DEALER: 'DEALER' }[src];
      plan.exitSource = src;
    } catch { /* fall back to the last observed P/L */ }
    plan.realizedR = plan.pl != null && plan.riskAmount ? +(plan.pl / plan.riskAmount).toFixed(2) : null;
    if (!plan.exitReason) plan.exitReason = plan.realizedR != null && plan.realizedR <= -0.8 ? 'STOP_LOSS' : plan.realizedR != null && plan.realizedR >= plan.expectedR * 0.9 ? 'TAKE_PROFIT' : plan.actions.length ? 'PROTECTED_STOP' : 'CLOSED_EXTERNALLY';
    this.plans.delete(plan.dealId); db.putTrade(plan);
    for (const id of plan.adds || []) { const a = this.plans.get(id); if (a && a.status === 'open' && !a._closing) { a.exitReason = 'GROUP_CLOSED'; this.api.call('DELETE', `/api/v1/positions/${id}`, null, 0).catch((e) => log.warn('capital', `Closing add ${id}: ${e.message}`)); } }
    // Every decisive closed position is a lesson (break-even scratches pl === 0 don't inflate loss streaks).
    if ((plan.pl ?? 0) !== 0) lessons.record('cfds', { m: plan.epic, k: plan.epic, by: plan.origin || 'nexus', c: plan.aiConfidence ?? null, w: plan.pl > 0 ? 1 : 0, pl: plan.pl, be: plan.expectedR ? 1 / (1 + plan.expectedR) : 0.5 });
    this.thesis.push({ epic: plan.epic, dir: plan.dir, mode: plan.mode, outcome: (plan.pl ?? 0) < 0 ? 'loss' : 'win', closedAt: plan.closedAt, fingerprint: plan.fingerprint });
    log.trade('capital', `CLOSED ${plan.epic} · ${plan.exitReason.replace(/_/g, ' ').toLowerCase()} · P/L ${plan.pl?.toFixed(2)} (${plan.realizedR}R) · MFE ${plan.mfeR?.toFixed(1)}R`);
    this.emit('closed', plan);
  }

  // ---- Adding to a winner (Auto mode only): see risk.addPlan for the rules. The first position's stop goes to
  // break-even first, then the add is placed with the same stop and the group's take-profit.
  async _maybeAdd(p, plan) {
    const pc = this.s.pyramid || {};
    if (!pc.on || plan.mode === 'SCALP' || this.s.automation !== 'auto' || plan.source === 'manual' || plan._adding || this.busyExec || plan.status !== 'open') return;
    if ((plan.adds?.length || 0) >= pc.maxAdds || this.positions.length >= this.s.maxOpen) return;
    const m = this.markets.get(p.epic); if (!m || m.status !== 'TRADEABLE') return;
    const shot = this.shots.get(`${p.epic}|${plan.mode}`), live = shot && !['IDLE', 'STALE', 'CLOSED', 'NO_DATA'].includes(shot.state);
    const bal = this.account?.balance?.balance ?? 0, br = K.dailyBreaker(this.trades, bal, this.s.dailyLossPct); if (br.tripped) return;
    const others = [...this.plans.values()].filter((x) => x !== plan && x.parentId !== plan.dealId && x.status === 'open').reduce((a, x) => a + (x.riskAmount || 0), 0);
    const dailyRoom = bal * this.s.dailyLossPct / 100 + Math.min(0, br.pl) - others;
    const res = K.addPlan({ plan: { ...plan, stopNow: p.stopLevel }, bid: p.bid, ask: p.ask, adds: plan.adds?.length || 0, s: pc, perPoint: this.perPoint[p.epic] || 1, rules: m.rules || {}, dailyRoom, trendDir: live ? shot.dir : 0 });
    if (!res.ok) return;
    plan._adding = true; this.busyExec = true;
    try {
      const dec = m.decimals ?? 5, r = (x) => +Number(x).toFixed(dec), stop = r(res.stop);
      if (p.stopLevel == null || (stop - p.stopLevel) * plan.dir > 0) { // 1) the first position can no longer lose
        await this.api.call('PUT', `/api/v1/positions/${p.dealId}`, { stopLevel: stop, profitLevel: p.profitLevel ?? undefined }, 0);
        plan.actions.push({ t: Date.now(), type: 'GROUP_BREAK_EVEN', level: stop, R: +res.R.toFixed(2) });
        await this._groupStop(plan, stop);
      }
      const body = { epic: p.epic, direction: plan.dir > 0 ? 'BUY' : 'SELL', size: res.size, stopLevel: stop, profitLevel: p.profitLevel ?? r(plan.tp2) }; // 2) the add
      const placed = await this.api.call('POST', '/api/v1/positions', body, 0);
      const conf = await this.confirm(placed.dealReference);
      if (conf.dealStatus !== 'ACCEPTED') { log.warn('capital', `${p.epic} add ${res.addN} ${conf.dealStatus || 'unconfirmed'}: ${conf.reason || ''}`); plan.lastAddAt = Date.now(); return; }
      const dealId = conf.affectedDeals?.find((d) => d.status === 'OPENED')?.dealId || conf.dealId, fill = num(conf.level) ?? res.entry, risk = Math.abs(fill - stop);
      const add = { ...plan, id: uid('C'), dealId, dealReference: placed.dealReference, parentId: plan.dealId, addN: res.addN, adds: undefined, size: num(conf.size) ?? res.size, entry: fill, plannedEntry: res.entry, slippage: (fill - res.entry) * plan.dir,
        stop, risk, riskAmount: res.risk, expectedR: risk ? Math.abs(body.profitLevel - fill) / risk : null, openedAt: Date.now(), status: 'open', exitReason: null, pl: null, realizedR: null, mfeR: 0, maeR: 0, actions: [], lastAddAt: null, _adding: false, _acting: false, _closing: false };
      add.sessionId=plan.sessionId;
      this.trades.push(add); this.plans.set(dealId, add); db.putTrade(add);
      (plan.adds ||= []).push(dealId); plan.lastAddAt = Date.now(); db.putTrade(plan);
      log.trade('capital', `ADDED to ${p.epic} (#${res.addN}) ${add.size} @ ${fill} at +${res.R.toFixed(1)}R · group stop ${stop} (break-even) · add risks ${res.risk.toFixed(2)}`);
      this.emit('opened', add);
    } finally { plan._adding = false; this.busyExec = false; }
  }
  async _groupStop(plan, lvl) {
    for (const id of plan.adds || []) {
      const a = this.plans.get(id), ap = this.positions.find((x) => x.dealId === id); if (!a || !ap) continue;
      if (ap.stopLevel != null && (lvl - ap.stopLevel) * plan.dir <= 0) continue; // only ever tighter
      try { await this.api.call('PUT', `/api/v1/positions/${id}`, { stopLevel: lvl, profitLevel: ap.profitLevel ?? undefined }, 0); a.actions.push({ t: Date.now(), type: 'GROUP_STOP', level: lvl }); db.putTrade(a); } catch (e) { log.warn('capital', `Group stop on add ${id}: ${e.message}`); }
    }
  }
  async closePosition(dealId, { refresh = true } = {}) { await this.api.call('DELETE', `/api/v1/positions/${dealId}`, null, 0); const p = this.plans.get(dealId); if (p) p.exitReason = 'MANUAL_CLOSE'; log.info('capital', 'Close requested'); if (refresh) await this.pollPositions(); }
  async approve(id) { const p = this.pending.get(id); if (!p) return; this.pending.delete(id); return this.execute(p.shot, { manual: !!p.origin && !p.origin.startsWith('nexus'), origin: p.origin || null }); }
  dismiss(id) { this.pending.delete(id); this.emit('change'); }

  // Manual ticket: validated like everything else, but no Shot required.
  async manualOrder({ epic, dir, size, stop, tp }) {
    const body = { epic, direction: dir > 0 ? 'BUY' : 'SELL', size: Number(size) };
    if (stop) body.stopLevel = Number(stop); if (tp) body.profitLevel = Number(tp);
    const placed = await this.api.call('POST', '/api/v1/positions', body, 0);
    const c = await this.confirm(placed.dealReference);
    if (c.dealStatus !== 'ACCEPTED') throw new Error(`Order ${c.dealStatus}: ${c.reason || ''}`);
    log.trade('capital', `Manual ${body.direction} ${epic} ${size} @ ${c.level}`); this.pollPositions(); return c;
  }

  summary() {
    const shots = [...this.shots.values()];
    const count = (st) => shots.filter((s) => s.state === st).length;
    const bal = this.account?.balance || {};
    const openRisk = [...this.plans.values()].reduce((a, p) => a + (p.riskAmount || 0), 0);
    return { prime: count('PRIME'), zone: count('ENTRY_ZONE'), retest: count('WAIT_FOR_RETEST'), conflict: shots.filter((s) => s.reasons?.includes('TIMEFRAME_CONFLICT')).length, balance: bal.balance, equity: (bal.balance ?? 0) + (bal.profitLoss ?? 0), pl: bal.profitLoss, available: bal.available, openRisk, open: this.positions.length, api: this.api.stats, markets: this.markets.size };
  }
}
