// Scanner v1.1 — signal → shadow proof → expected-profit ranking.
//
// Every tick, every market × setup is scored. A setup that is signalling (its recent
// ticks lean in its favour) is shadow-traded at Deriv's real payout. Only setups whose
// shadow record beats break-even with confidence, that pay well enough, and whose
// conservative expected profit is positive are READY for real money.
import { Emitter } from './util.js';
import { log } from './log.js';
import { db } from './db.js';
import { PAYOUT_TTL_MS, STAKE_PROBE, FAMILY_LABEL, BUFFER_MAX } from './config.js';
import { lastDigit } from './stats.js';
import { buildSpecs, evaluateSymbol, scoreCandidate, provisionalRatio, resolveOutcome } from './analysis.js';
import { ProofBook, zCorrected } from './proof.js';
import { evaluateStrategies, STRATEGY_NAME } from './strategies.js';
import { strategyGate } from './strategy-gate.js';
import { sleep } from './util.js';
import { parseQuote, choosePooled } from './quote-health.js';

const SHADOW_MAX = 6000;
const SHADOW_EVERY_TICKS = 3; // at most one shadow per setup every few ticks (independent-ish samples)

export class Scanner extends Emitter {
  constructor(market, settingsStore) {
    super();
    this.market = market;
    this.settings = settingsStore;
    this.specs = buildSpecs(settingsStore.get());
    this.cands = new Map();
    this.payouts = new Map();      // `${symbol}|${specKey}` -> { ratio, at }
    this.specPayouts = new Map();  // specKey -> { ratio, at } (payouts are near-identical across markets)
    this.quoteFail = new Map();
    this.quoteEpoch = 0; this.quoteCursor = 0; this.quoteRound = 0;
    this.quoteHealth = { success: 0, failed: 0, lastSuccessAt: null, lastFailureAt: null, failure: null };
    this.tradeSocket = () => null;  // set by the app: the logged-in account's socket (account-specific prices)
    this.priceGap = { n: 0, sum: 0, recent: [] };
    this.seed = { state: 'idle', markets: 0, total: 0, outcomes: 0, ticks: 0 };
    this.accuB = new Map();        // `${symbol}|${growth}` -> { b (fraction of spot), at }
    this.accuFills = new Map();    // accumulator specKey -> { sum, n } of realised win ratios (last 20)
    this.unsupported = new Set();
    this.proof = new ProofBook({ window: settingsStore.get().proofWindow });          // pooled by setup type
    this.proofMkt = new ProofBook({ window: settingsStore.get().proofWindow });   // per market (catches market-specific bias)
    this.proofStrat = new ProofBook({ window: 300 });  // shadow record of every strategy × setup (benches the losers)
    this.stratCands = new Map(); this.stratAt = new Map();
    this.shadowPending = [];
    this.shadow = [];              // resolved shadow log (for calibration / export)
    this.lastShadowAt = new Map();
    this.accountType = 'demo';
    this.currency = 'USD';
    this.quoteTimer = null;
    this.stakeProbe = { at: null, running: false, symbol: null, rows: [] };
    this.evaluations = 0;

    settingsStore.on('change', ({ prev, next }) => {
      if (!prev || JSON.stringify(prev.families) !== JSON.stringify(next.families) || String(prev.riseFallDurations) !== String(next.riseFallDurations) || prev.digitDuration !== next.digitDuration || String(prev.digitDurations) !== String(next.digitDurations) || String(prev.accuGrowths) !== String(next.accuGrowths) || String(prev.accuTps) !== String(next.accuTps)) {
        this.specs = buildSpecs(next);
        this.cands.clear();
        this.stratCands.clear();
        this.shadowPending = this.shadowPending.filter((p) => next.families[p.spec?.family] !== false);
        log.info('scanner', `Scanning ${this.specs.length} contract setups per market`);
      }
      if (prev && prev.stake !== next.stake) { this.quoteEpoch++; this.payouts.clear(); this.specPayouts.clear(); log.info('scanner', 'Stake changed — refreshing live payouts'); }
      if (prev && prev.proofWindow !== next.proofWindow) { this.proof.setWindow(next.proofWindow); this.proofMkt.setWindow(next.proofWindow); }
    });
    market.on('tick', ({ symbol, buf }) => this.onTick(symbol, buf));
    market.on('history', (buf) => this.onTick(buf.symbol, buf, true));
    market.on('reset', ({ symbol }) => { this.shadowPending = this.shadowPending.filter((s) => s.symbol !== symbol); });
    // Markets switched off (Jump / Step indices): forget their setups so nothing waits on a market that no longer ticks.
    market.on('symbols', (list) => { const keep = new Set(list.map((x) => x.symbol)); for (const m of [this.cands, this.stratCands]) for (const k of [...m.keys()]) if (!keep.has(k.split('|')[0])) m.delete(k); });
    market.on('state', (st) => {
      if (st !== 'live') return;
      if (!this.stakeProbe.at && !this.stakeProbe.running) setTimeout(() => this.runStakeProbe(), 20000);
      if (this.seed.state === 'idle') setTimeout(() => this.runSeed(), 8000);
    });
  }

  async load() {
    this.shadow = (await db.get('shadow2', [])) || [];
    this.proof.load(await db.get('proofbook', []));
    this.proofMkt.load(await db.get('proofbookMkt', []));
    this.proofStrat.load(await db.get('proofbookStrat', []));
    this.stakeProbe = { ...(await db.get('stakeProbe', this.stakeProbe)), running: false };
    try { for (const [k, f] of (await db.get('accuFills', [])) || []) if (f?.recent?.length) this.accuFills.set(k, f); } catch { /* */ }
    this.seedMeta = await db.get('seedMeta', null);
    setInterval(() => { db.set('shadow2', this.shadow.slice(-SHADOW_MAX)); db.set('proofbook', this.proof.toJSON()); db.set('proofbookMkt', this.proofMkt.toJSON()); db.set('proofbookStrat', this.proofStrat.toJSON()); }, 60000);
    log.info('scanner', `Shadow proof book loaded: ${this.proof.book.size} setups with history`);
  }

  start() {
    clearInterval(this.quoteTimer);
    this.quoteTimer = setInterval(() => this._quoteNext(), 600);
  }

  // Quote through the logged-in account when connected, so prices include everything you actually pay.
  quoteSocket() { const t = this.tradeSocket(); return t?.isOpen ? t : this.market.socket; }
  get quoteSource() { const t = this.tradeSocket(); return t?.isOpen ? 'account' : 'public'; }

  setAccount(type, currency) {
    if (this.stakeProbe.src !== 'account') setTimeout(() => this.runStakeProbe(), 15000); // re-measure at your account's prices
    this.quoteEpoch++; this.payouts.clear(); this.specPayouts.clear(); this.accuB.clear(); this.quoteFail.clear(); this.unsupported.clear();
    log.info('scanner', 'Refreshing all payouts with your account\'s own prices');
    this.accountType = type;
    this.currency = currency || 'USD';
  }

  // Real money demands more confidence.
  confidence() { return this.settings.get().proofConfidence; } // same on demo and real (demo is the benchmark)

  // Accumulator band half-width as a fraction of the previous spot, read from a live Deriv quote.
  accuBarrier(symbol, growth) {
    const e = this.accuB.get(`${symbol}|${growth}`);
    return e && Date.now() - e.at < PAYOUT_TTL_MS ? e.b : null;
  }

  // Accumulators pay by design in small steps: the payout filter does not apply to them.
  payoutOkFor(spec, ratio) {
    if (spec.family === 'accu') return true;
    return ratio - 1 >= this.settings.get().minProfitPct / 100 - 1e-9;
  }

  ratioFor(symbol, spec) {
    if (spec.family === 'accu') {
      const known = symbol ? !!this.accuBarrier(symbol, spec.growth) : [...this.accuB.entries()].some(([k,v]) => k.endsWith(`|${spec.growth}`) && Date.now()-v.at<PAYOUT_TTL_MS);
      const f = this.accuFills.get(spec.key); // what winning accumulators actually paid
      return { ratio: f && f.n >= 3 ? f.sum / f.n : spec.ratio, provisional: !known, learned: !!(f && f.n >= 3) };
    }
    const now = Date.now();
    const p = this.payouts.get(`${symbol}|${spec.key}`);
    if (p && now - p.at < PAYOUT_TTL_MS) return { ratio: p.ratio, provisional: false, quotedAt: p.at };
    const sp = this.specPayouts.get(spec.key);
    if (sp && now - sp.at < PAYOUT_TTL_MS) return { ratio: sp.ratio, provisional: false, pooled: true, quotedAt: sp.at };
    return { ratio: provisionalRatio(spec), provisional: true };
  }

  // Number of setups competing for real money (those that pay enough) — the correction factor.
  testsInPlay() {
    const minProfit = this.settings.get().minProfitPct / 100;
    let k = 0;
    for (const spec of this.specs) if (spec.family === 'accu' || this.ratioFor(null, spec).ratio - 1 >= minProfit - 1e-9) k++;
    return Math.max(1, k);
  }

  proofFor(spec, ratio, symbol = null) {
    const s = this.settings.get();
    if (!this._zAt || Date.now() - this._zAt > 5000) {
      const k = this.testsInPlay();
      this._z = zCorrected(this.confidence(), k);
      this._zMkt = zCorrected(this.confidence(), k * Math.max(1, this.market.symbols.length));
      this._zAt = Date.now();
    }
    const pooled = this.proof.stats(spec.key, { conf: this.confidence(), minN: s.proofMinTrades, liveRatio: ratio, z: this._z, confirmN: s.confirmTrades });
    pooled.level = 'type';
    if (!symbol) return pooled;
    const mkt = this.proofMkt.stats(`${symbol}|${spec.key}`, { conf: this.confidence(), minN: s.proofMinTrades * 2, liveRatio: ratio, z: this._zMkt, confirmN: s.confirmTrades });
    mkt.level = 'market';
    // This market's own record rejecting the setup wins over a good pooled record from other markets.
    if (mkt.n && mkt.status === 'REJECTED') return mkt;
    if (pooled.proven) return pooled;
    if (mkt.proven) return mkt;
    return pooled;
  }

  onTick(symbol, buf, isHistory = false) {
    const s = this.settings.get();
    this._resolveShadows(symbol, buf);
    if (buf.quotes.length < 50) return;
    this.evaluations++;
    const stats = evaluateSymbol(buf, this.specs, (g) => this.accuBarrier(symbol, g));
    const abs = buf.base + buf.quotes.length - 1;
    const minProfit = s.minProfitPct / 100;
    for (const st of stats) {
      const key = `${symbol}|${st.spec.key}`;
      if (!this.market.supports(symbol, st.spec.type) || this.unsupported.has(key)) { this.cands.delete(key); continue; }
      const { ratio, provisional } = this.ratioFor(symbol, st.spec);
      const sc = scoreCandidate(st, ratio);
      sc.edgeQuality = sc.quality;
      sc.quality = sc.signal; // displayed "quality" is now payout-free signal strength
      const payoutOk = this.payoutOkFor(st.spec, ratio);
      const signalling = sc.sample >= sc.minSample && sc.lift > 0 && sc.consistency >= 2 / 3 && sc.quality >= s.signalFloor;
      const pr = this.proofFor(st.spec, ratio, symbol);
      const pSig = pr.level === 'market' ? this.proofMkt.pSignal(st.spec, 50, key) : this.proof.pSignal(st.spec);
      const ev = pSig * ratio - 1;               // expected profit per $1 staked (posterior)
      const evCons = pr.n ? pr.lb * ratio - 1 : -1; // conservative: lower confidence bound
      let state, reason;
      if (!payoutOk) { state = 'BLOCKED'; reason = 'low_payout'; }
      else if (!signalling) { state = 'WAIT'; reason = sc.sample < sc.minSample ? 'insufficient_sample' : 'no_signal'; }
      else if (!pr.proven) {
        const probe = this.probationFor(st.spec, ratio, pr, provisional);
        if (probe.ok) { state = 'PROBATION'; reason = 'probation'; }
        else { state = 'PROVING'; reason = pr.status === 'REJECTED' ? 'shadow_rejected' : 'shadow_proving'; }
      }
      else if (provisional) { state = 'PROVING'; reason = 'awaiting_quote'; }
      else if (evCons * 100 < s.minEdgePct) { state = 'PROVING'; reason = 'edge_below_min'; }
      else { state = 'READY'; reason = 'proven_edge'; }
      const prev = this.cands.get(key);
      const c = {
        key, symbol, spec: st.spec, ...sc, ratio, provisional, payoutOk, signalling,
        pSig, ev, evCons, proofN: pr.n, proofWin: pr.winRate, proofLb: pr.lb, proofNet: pr.netPerStake, proofStatus: pr.status, proofLevel: pr.level,
        breakeven: 1 / ratio, profitPct: (ratio - 1) * 100, state, reason, at: Date.now(), abs,
        readySince: state === 'READY' ? (prev?.state === 'READY' ? prev.readySince : Date.now()) : null,
      };
      this.cands.set(key, c);
      if (!isHistory && signalling && payoutOk) this._recordShadow(c, abs);
    }
    if (!isHistory) this._strategies(symbol, buf, abs);
    this.emit('update', { symbol });
  }

  // Strategies (v1.1.2 walk-forward rules + more): at most every 1.5 s per market. A strategy signal is SIGNAL (tradable)
  // when its rules agree now, its cautious held-out win rate beats the payout's break-even by the minimum edge, and its
  // own shadow record isn't losing (BENCHED otherwise). Every agreeing signal is shadow-traded under its own key.
  _strategies(symbol, buf, abs) {
    const s = this.settings.get(), now = Date.now();
    if (!s.strategiesOn) { for (const k of [...this.stratCands.keys()]) if (k.startsWith(`${symbol}|`)) this.stratCands.delete(k); return; }
    if (now - (this.stratAt.get(symbol) || 0) < 1500) return;
    this.stratAt.set(symbol, now);
    let sigs;
    try { sigs = evaluateStrategies(buf, s.strategies || {}); } catch (e) { log.debug('scanner', `Strategies on ${symbol}: ${e.message}`); return; }
    for (const k of [...this.stratCands.keys()]) if (k.startsWith(`${symbol}|`)) this.stratCands.delete(k);
    for (const g of sigs) {
      const sp = g.spec;
      if (s.families[sp.family] === false) continue;
      if (!this.market.supports(symbol, sp.type) || this.unsupported.has(`${symbol}|${sp.key}`)) continue;
      const { ratio, provisional } = this.ratioFor(symbol, sp);
      const sk = `S:${g.strat}|${sp.key}`;
      // v2.10: strategies need their own PROVEN shadow record (corrected for every strategy setup being tested) before
      // they use real stake — before, they traded unless already losing, which leaked money on fair ticks.
      const stratIds = s.strategies || {};
      let activeStratK = 0;
      for (const b of this.proofStrat.book.values()) {
        const sid = b.key.startsWith('S:') ? b.key.slice(2).split('|')[0] : null;
        if (sid && stratIds[sid] === false) continue;
        if (b.family && s.families[b.family] === false) continue;
        activeStratK++;
      }
      const zS = zCorrected(this.confidence(), Math.max(1, activeStratK));
      const rec = this.proofStrat.stats(sk, { minN: s.strategyProof === false ? 30 : s.proofMinTrades, liveRatio: provisional ? null : ratio, z: s.strategyProof === false ? 1.2816 : zS, confirmN: s.confirmTrades });
      const be = 1 / ratio;
      const evCons = g.pCons * ratio - 1, payoutOk = ratio - 1 >= 0.05 - 1e-9;
      const gate = strategyGate({ rec: { ...rec, breakeven: be }, evCons, edgePct: s.strategyEdgePct, requireProof: s.strategyProof !== false });
      const benched = gate.state === 'BENCHED';
      const state = !g.agree ? 'IDLE' : !payoutOk ? 'LOW_PAY' : provisional && gate.trade ? 'WATCH' : gate.state;
      const c = {
        key: `${symbol}|${sk}`, symbol, spec: sp, strat: g.strat, stratName: STRATEGY_NAME[g.strat] || g.strat, state, reason: g.reason, ratio, provisional, payoutOk,
        pCons: g.pCons, pSig: g.pCons, proofLb: rec.proven ? rec.lb : g.pCons, proofWin: rec.n ? rec.winRate : null, proofN: rec.n, proofNet: rec.netPerStake, proofStatus: benched ? 'BENCHED' : rec.status, proofLevel: 'strategy',
        ev: evCons, evCons, breakeven: be, profitPct: (ratio - 1) * 100, trainRate: g.trainRate, valRate: g.valRate, valN: g.valN,
        quality: Math.round(Math.min(100, Math.max(0, 50 + (g.valRate - sp.p0) * 400))), lift: (g.valRate - sp.p0) * 100, sample: g.valN, at: now, abs,
      };
      this.stratCands.set(c.key, c);
      if (g.agree && payoutOk) {
        const last = this.lastShadowAt.get(c.key) ?? -Infinity;
        if (abs - last >= Math.max(SHADOW_EVERY_TICKS, sp.duration + 1)) {
          this.lastShadowAt.set(c.key, abs);
          this.shadowPending.push({ t: now, symbol, spec: sp, abs, b: null, quality: c.quality, pSig: g.pCons, ratio, provisional, state, sk });
        }
      }
    }
  }
  strategyRanked(filter = () => true) {
    const out = []; for (const c of this.stratCands.values()) if (filter(c)) out.push(c);
    const rank = { SIGNAL: 0, WATCH: 1, BENCHED: 2, LOW_PAY: 3, IDLE: 4 };
    return out.sort((a, b) => rank[a.state] - rank[b.state] || b.evCons - a.evCons);
  }
  // Per strategy: shadow record across all its setups (for the Strategies panel).
  strategyBoard() {
    const by = new Map();
    for (const b of this.proofStrat.book.values()) {
      const id = b.key.slice(2).split('|')[0]; const o = b.outcomes || [];
      const g = by.get(id) || { id, name: STRATEGY_NAME[id] || id, n: 0, wins: 0, net: 0, live: 0 };
      for (const x of [...(b.hist || []), ...o]) { g.n++; g.wins += x.w; g.net += x.w ? x.r - 1 : -1; } g.live += o.length;
      by.set(id, g);
    }
    const live = {}; for (const c of this.stratCands.values()) { const l = (live[c.strat] ||= { signal: 0, watch: 0, benched: 0 }); if (c.state === 'SIGNAL') l.signal++; else if (c.state === 'WATCH') l.watch++; else if (c.state === 'BENCHED') l.benched++; }
    return { by, live };
  }

  _recordShadow(c, abs) {
    const last = this.lastShadowAt.get(c.key) ?? -Infinity;
    if (abs - last < Math.max(SHADOW_EVERY_TICKS, c.spec.duration + 1)) return;
    this.lastShadowAt.set(c.key, abs);
    this.shadowPending.push({ t: Date.now(), symbol: c.symbol, spec: c.spec, abs, b: c.spec.family === 'accu' ? this.accuBarrier(c.symbol, c.spec.growth) : null, quality: c.quality, pSig: c.pSig, ratio: c.ratio, provisional: c.provisional, state: c.state });
    if (this.shadowPending.length > 4000) this.shadowPending.splice(0, 1000);
  }

  _resolveShadows(symbol, buf) {
    if (!this.shadowPending.length) return;
    const keep = [];
    for (const s of this.shadowPending) {
      if (s.symbol !== symbol) { keep.push(s); continue; }
      const won = resolveOutcome(s.spec, buf, s.abs, s.b);
      if (won === null) { keep.push(s); continue; }
      // Estimated payouts are too uncertain to prove anything — only live-priced shadows count.
      if (s.sk) { if (!s.provisional) this.proofStrat.record(s.spec, won, s.ratio, s.t, s.sk); continue; } // strategy shadow: its own book
      if (!s.provisional) { this.proof.record(s.spec, won, s.ratio, s.t); this.proofMkt.record(s.spec, won, s.ratio, s.t, `${s.symbol}|${s.spec.key}`); }
      this.shadow.push({ t: s.t, symbol: s.symbol, type: s.spec.type, barrier: s.spec.barrier, duration: s.spec.duration, family: s.spec.family, label: s.spec.label, quality: s.quality, pHat: s.pSig, breakeven: 1 / s.ratio, ratio: s.ratio, won, live: !s.provisional, state: s.state });
    }
    this.shadowPending = keep;
    if (this.shadow.length > SHADOW_MAX * 1.2) this.shadow.splice(0, this.shadow.length - SHADOW_MAX);
  }

  async _quote(symbol, spec, stake) {
    const sock = this.quoteSocket();
    const req = { proposal: 1, amount: stake, basis: 'stake', contract_type: spec.type, currency: this.currency, duration: spec.duration, duration_unit: 't', underlying_symbol: symbol };
    if (spec.barrier != null) req.barrier = String(spec.barrier);
    const r = await sock.send(req, { timeout: 10000 });
    return parseQuote(r.proposal);
  }

  // Keep live payouts fresh: first every setup type once (pooled), then signalling candidates per market.
  async _quoteNext() {
    if (this._quoting || this.stakeProbe.running) return;
    const sock = this.quoteSocket();
    // Leave most of the trade budget for real orders: Deriv allows only 80 trade calls/min.
    if (!sock?.isOpen || sock.limiter.used('trade') > 30) return;
    const now = Date.now();
    let target = null;
    const epoch = this.quoteEpoch, source = this.quoteSource;
    const pool = () => choosePooled(this.specs, this.market.symbols.map(x=>x.symbol), (sym,type,spec)=>this.market.supports(sym,type) && !this.unsupported.has(sym+'|'+spec.key), this.specPayouts,this.quoteFail,now,PAYOUT_TTL_MS,this.quoteCursor);
    if (++this.quoteRound % 3 === 0) target = pool();
    // Accumulator bands: one quote per market × growth rate.
    const growths = [...new Set(this.specs.filter((x) => x.family === 'accu').map((x) => x.growth))];
    this._accuTurn = !this._accuTurn; // alternate band lookups with option payout quotes
    for (const { symbol } of this.market.symbols) {
      if (target || !growths.length || !this._accuTurn) break;
      if (!this.market.supports(symbol, 'ACCU')) continue;
      const g = growths.find((gr) => !this.accuBarrier(symbol, gr) && (this.quoteFail.get(`accu|${symbol}|${gr}`) || 0) < now);
      if (g != null) { this._quoting = true; try { await this._accuQuote(symbol, g); } finally { this._quoting = false; } return; }
    }
    // Prioritise active tradable setups first (strategy signals, READY, PROBATION), then fill missing pooled specs.
    if (!target) {
      for (const c of this.stratCands.values()) {
        if (!['SIGNAL', 'WATCH'].includes(c.state) || !c.provisional || c.spec.family === 'accu') continue;
        if ((this.quoteFail.get(`${c.symbol}|${c.spec.key}`) || 0) > now) continue;
        if (!target || c.evCons > target.c.evCons) target = { symbol: c.symbol, spec: c.spec, c };
      }
    }
    if (!target) {
      for (const c of this.cands.values()) {
        if (!['READY', 'PROBATION'].includes(c.state) || !c.provisional || c.spec.family === 'accu') continue;
        if ((this.quoteFail.get(c.key) || 0) > now) continue;
        if (!target || c.ev > target.c.ev) target = { symbol: c.symbol, spec: c.spec, c };
      }
    }
    if (!target) {
      target = pool();
    }
    if (!target) {
      for (const c of this.cands.values()) {
        if (!c.signalling || !c.payoutOk || c.spec.family === 'accu') continue;
        const p = this.payouts.get(c.key);
        if (p && now - p.at < PAYOUT_TTL_MS) continue;
        if ((this.quoteFail.get(c.key) || 0) > now) continue;
        if (!target || c.ev > target.c.ev) target = { symbol: c.symbol, spec: c.spec, c };
      }
    }
    if (!target?.symbol) return;
    if (target.pooled) this.quoteCursor = target.next;
    this._quoting = true;
    const k = `${target.symbol}|${target.spec.key}`;
    try {
      const q = await this._quote(target.symbol, target.spec, this.settings.get().stake);
      if (epoch !== this.quoteEpoch || sock !== this.quoteSocket() || source !== this.quoteSource) return;
      const at = Date.now();
      this.payouts.set(k, { ratio: q.ratio, at, src: source });
      this.specPayouts.set(target.spec.key, { ratio: q.ratio, at, src: source });
      this.quoteHealth.success++; this.quoteHealth.lastSuccessAt = at;
      log.count('payout.quotes');
    } catch (e) {
      if (epoch !== this.quoteEpoch || sock !== this.quoteSocket()) return;
      this.quoteHealth.failed++; this.quoteHealth.lastFailureAt=Date.now(); this.quoteHealth.failure=String(e.code||e.name||'quote_error').slice(0,80);
      if (e.code === 'TradingDurationNotAllowed' || /not offered/i.test(e.message)) {
        this.rejectSpec(target.symbol,target.spec);
        log.info('scanner', `${target.symbol} ${target.spec.label} is not offered — skipped`, { code: e.code });
      } else log.debug('scanner', `Quote ${k} failed: ${e.message}`);
      this.quoteFail.set(k, Date.now() + 30000);
    } finally { this._quoting = false; }
  }

  rejectSpec(symbol,spec) {
    const key = symbol+'|'+spec.key;
    this.unsupported.add(key);
    this.cands.delete(key);
    for (const [id,c] of this.stratCands) if (c.symbol===symbol && c.spec.key===spec.key) this.stratCands.delete(id);
  }

  // Read the accumulator band from a live quote (no trade is placed).
  async _accuQuote(symbol, growth) {
    const sock = this.quoteSocket(), epoch = this.quoteEpoch;
    try {
      const r = await sock.send({ proposal: 1, amount: this.settings.get().accuStake, basis: 'stake', contract_type: 'ACCU', currency: this.currency, growth_rate: growth, underlying_symbol: symbol }, { timeout: 10000 });
      const p = r.proposal || {};
      const d = p.contract_details || {};
      let b = null;
      if (d.tick_size_barrier_percentage != null) b = parseFloat(String(d.tick_size_barrier_percentage)) / 100;
      if (!(b > 0) && Number(d.tick_size_barrier) > 0 && Number(d.tick_size_barrier) < 0.05) b = Number(d.tick_size_barrier);
      if (!(b > 0) && d.high_barrier != null && Number(p.spot) > 0) b = Math.abs(Number(d.high_barrier) - Number(p.spot)) / Number(p.spot);
      if (!(b > 0) || b > 0.05) throw new Error(`Unreadable accumulator band ${JSON.stringify({ pct: d.tick_size_barrier_percentage, tsb: d.tick_size_barrier, hb: d.high_barrier, spot: p.spot })}`);
      if (epoch !== this.quoteEpoch || sock !== this.quoteSocket()) return;
      this.accuB.set(`${symbol}|${growth}`, { b, at: Date.now(), maxTicks: d.maximum_ticks, maxPayout: d.maximum_payout });
      log.count('accu.quotes');
    } catch (e) {
      if (epoch !== this.quoteEpoch || sock !== this.quoteSocket()) return;
      log.debug('scanner', `Accumulator quote ${symbol} ${growth * 100}% failed: ${e.message}`, { code: e.code });
      this.quoteFail.set(`accu|${symbol}|${growth}`, Date.now() + (e.code === 'OfferingsValidationError' ? 600000 : 30000));
      if (/Unreadable/.test(e.message)) log.warn('scanner', e.message);
    }
  }

  // Quote representative setups at several stakes to show where Deriv's cut is smallest.
  async runStakeProbe() {
    if (this.stakeProbe.running) return;
    const sock = this.quoteSocket();
    if (!sock?.isOpen) { log.warn('scanner', 'Stake probe needs the market connection'); return; }
    const syms = this.market.symbols.map((x) => x.symbol);
    const symbol = ['1HZ100V', 'R_100', '1HZ50V'].find((x) => syms.includes(x)) || syms[0];
    const reps = this.specs.filter((sp) => ['CALL|-|1', 'CALL|-|5', 'DIGITEVEN|-|' + sp.duration, 'DIGITOVER|4|' + sp.duration, 'DIGITUNDER|5|' + sp.duration, 'DIGITOVER|6|' + sp.duration, 'DIGITUNDER|3|' + sp.duration, 'DIGITMATCH|5|' + sp.duration, 'DIGITDIFF|5|' + sp.duration, 'DIGITOVER|1|' + sp.duration].includes(sp.key));
    this.stakeProbe = { at: null, running: true, symbol, rows: [], src: this.quoteSource };
    this.emit('update', {});
    log.info('scanner', `Stake probe started on ${symbol}: ${reps.length} setups × ${STAKE_PROBE.length} stakes`);
    for (const spec of reps) {
      // Never let the probe eat the budget real orders need (Deriv: 80 trade calls/min).
      if (sock.limiter.used('trade') > 40) { log.info('scanner', 'Stake probe paused — saving the trade budget for orders'); break; }
      const row = { key: spec.key, label: spec.label, family: FAMILY_LABEL[spec.family], p0: spec.p0, stakes: {} };
      for (const st of STAKE_PROBE) {
        try {
          const q = await this._quote(symbol, spec, st);
          row.stakes[st] = { payout: q.payout, ratio: q.ratio, profitPct: (q.ratio - 1) * 100, breakeven: 1 / q.ratio, houseEdge: 1 - spec.p0 * q.ratio };
        } catch (e) { row.stakes[st] = { error: e.message }; }
        await sleep(350);
      }
      this.stakeProbe.rows.push(row);
      this.emit('update', {});
    }
    this.stakeProbe.running = false;
    this.stakeProbe.at = new Date().toISOString();
    db.set('stakeProbe', this.stakeProbe);
    log.ok('scanner', 'Stake probe finished', { rows: this.stakeProbe.rows.map((r) => ({ setup: r.label, edgeByStake: Object.fromEntries(Object.entries(r.stakes).map(([k, v]) => [k, v.houseEdge != null ? +(v.houseEdge * 100).toFixed(1) : null])) })) });
  }

  // Profitable in shadow but not yet proven: eligible for minimum-stake probation trades.
  probationFor(spec, ratio, pr, provisional) {
    const s = this.settings.get();
    if (!(s.probation || s.probationOnReal) || provisional) return { ok: false }; // on for either account
    const be = 1 / ratio;
    // Trial (probation) trades — the rule Nexus used when it traded on its own (v1.2): the shadow record is currently
    // profitable (wins above break-even, more won than lost) and its recent results hold up, on 40+ shadow trades.
    // Minimum stake only, within the session's trial budget; 3 losses in a row bar a setup for the session.
    if (pr.status === 'REJECTED' || !(pr.n >= s.probationMinTrades)) return { ok: false };
    const recentOk = !Number.isFinite(pr.recentWinRate) || pr.recentWinRate > be;
    return { ok: pr.netPerStake > 0 && pr.winRate > be && recentOk };
  }

  // How close the best well-paying setup is to being proven (for the dashboard).
  closest() {
    let best = null;
    for (const r of this.proofBoard()) {
      if (!r.payoutOk || !r.n || r.status === 'PROVEN') continue;
      const gap = r.lb - r.breakeven;
      if (!best || gap > best.gap) best = { ...r, gap };
    }
    return best;
  }

  // Average share of each stake Deriv keeps (at fair odds) per stake level, and the cheapest sensible stake.
  stakeAdvice() {
    const pr = this.stakeProbe;
    if (!pr.rows?.length || pr.running) return null;
    const s = this.settings.get();
    const levels = Object.keys(pr.rows[0].stakes).map(Number).sort((a, b) => a - b).map((st) => {
      const cuts = pr.rows.map((r) => r.stakes[st]?.houseEdge).filter((v) => Number.isFinite(v));
      return { stake: st, cut: cuts.length ? cuts.reduce((a, b) => a + b, 0) / cuts.length : NaN, room: Math.floor(s.stopLoss / st) };
    }).filter((l) => Number.isFinite(l.cut));
    if (!levels.length) return null;
    const fits = levels.filter((l) => l.room >= 10);
    const pool = fits.length ? fits : levels.slice(0, 1);
    const best = Math.min(...pool.map((l) => l.cut));
    const pick = pool.find((l) => l.cut <= best + 0.005); // cheapest stake within 0.5 pt of the lowest cut
    const current = levels.find((l) => Math.abs(l.stake - s.stake) < 1e-9) || null;
    return { levels, pick, current, src: pr.src || 'public' };
  }

  proofBoard() {
    const rows = [];
    for (const spec of this.specs) {
      const { ratio, provisional, pooled, learned, quotedAt } = this.ratioFor(this.market.symbols[0]?.symbol, spec);
      const st = this.proofFor(spec, provisional ? null : ratio);
      rows.push({ key: spec.key, label: spec.label, family: FAMILY_LABEL[spec.family], ratio, provisional, quotedAt, payoutSource: provisional ? 'estimated' : spec.family === 'accu' ? (learned ? 'learned_accumulator' : 'accumulator_model') : pooled ? 'pooled_quote' : 'market_quote', profitPct: (ratio - 1) * 100, payoutOk: this.payoutOkFor(spec, ratio), ...st });
    }
    const rank = { PROVEN: 0, PROVING: 1, NO_DATA: 2, REJECTED: 3 };
    return rows.sort((a, b) => (b.payoutOk - a.payoutOk) || rank[a.status] - rank[b.status] || b.netPerStake - a.netPerStake);
  }

  // Market-specific setups with meaningful history, best first.
  marketBoard(limit = 12) {
    if (this._mbAt && Date.now() - this._mbAt < 2000) return this._mb.slice(0, limit);
    const out = [];
    for (const b of this.proofMkt.book.values()) {
      const [symbol, ...rest] = b.key.split('|'); const specKey = rest.join('|');
      const spec = this.specs.find((x) => x.key === specKey); if (!spec) continue;
      const { ratio, provisional, pooled, learned, quotedAt } = this.ratioFor(symbol, spec);
      const st = this.proofFor(spec, provisional ? null : ratio, symbol);
      const own = this.proofMkt.stats(b.key, { minN: this.settings.get().proofMinTrades * 2, liveRatio: provisional ? null : ratio, z: this._zMkt, confirmN: this.settings.get().confirmTrades });
      if (own.n < 20) continue;
      out.push({ key: b.key, symbol, label: spec.label, family: FAMILY_LABEL[spec.family], ratio, provisional, quotedAt, payoutSource: provisional ? 'estimated' : spec.family === 'accu' ? (learned ? 'learned_accumulator' : 'accumulator_model') : pooled ? 'pooled_quote' : 'market_quote', profitPct: (ratio - 1) * 100, payoutOk: this.payoutOkFor(spec, ratio), ...own, provenAny: st.proven });
    }
    this._mb = out.sort((a, b) => (b.status === 'PROVEN') - (a.status === 'PROVEN') || b.netPerStake - a.netPerStake);
    this._mbAt = Date.now();
    return this._mb.slice(0, limit);
  }

  // A winning accumulator's real payout (it can close past the take-profit): learn it instead of assuming growth^k.
  recordAccuFill(specKey, ratio) {
    if (!(ratio > 1)) return;
    const spec = this.specs.find((x) => x.key === specKey);
    const f = this.accuFills.get(specKey) || { sum: 0, n: 0, recent: [] };
    f.recent.push(ratio); if (f.recent.length > 20) f.recent.shift();
    f.n = f.recent.length; f.sum = f.recent.reduce((a, x) => a + x, 0);
    this.accuFills.set(specKey, f);
    db.set('accuFills', [...this.accuFills.entries()]);
    if (spec && Math.abs(ratio - spec.ratio) / spec.ratio > 0.01) log.info('scanner', `${spec.label} paid ×${ratio.toFixed(3)} (assumed ×${spec.ratio.toFixed(3)}) — accumulator payout learned from real settlements`);
  }

  // A real purchase tells us the true price: learn it, and track how far the assumption was off.
  recordFill(symbol, spec, ratio, assumed) {
    if (!(ratio > 0)) return;
    const now = Date.now();
    this.payouts.set(`${symbol}|${spec.key}`, { ratio, at: now, src: 'fill' });
    this.specPayouts.set(spec.key, { ratio, at: now, src: 'fill' });
    if (assumed > 0 && spec.family !== 'accu') {
      const gap = (assumed - ratio) / assumed;
      this.priceGap.n++; this.priceGap.sum += gap;
      this.priceGap.recent.push({ t: now, symbol, setup: spec.label, assumed: +assumed.toFixed(4), actual: +ratio.toFixed(4), gapPct: +(gap * 100).toFixed(2) });
      if (this.priceGap.recent.length > 50) this.priceGap.recent.shift();
      if (Math.abs(gap) > 0.01) log.warn('scanner', `Price gap on ${symbol} ${spec.label}: assumed ×${assumed.toFixed(3)}, actual ×${ratio.toFixed(3)} (${(gap * 100).toFixed(1)}%) — price book corrected`);
    }
  }

  // Replay Deriv tick history through the live signal rules to build 'discovery' evidence at startup.
  async runSeed() {
    const s = this.settings.get();
    if (!s.seedHistory || this.seed.state === 'running') return;
    const sock = this.market.socket;
    if (!sock?.isOpen) return;
    // A replay from the last 12 h (same markets, at least as deep) is already saved in the proof book: reuse it, so a
    // refresh or restart trades straight away instead of replaying everything again. Live shadow results keep adding.
    const syms = this.market.symbols.map((x) => x.symbol).sort().join(','), m = this.seedMeta;
    if (m && Date.now() - m.at < 12 * 3600e3 && m.pages >= s.seedPages && m.syms === syms && m.specs === this.specs.map((x) => x.key).join(',') && [...this.proof.book.values()].some((b) => b.hist?.length)) {
      this.seed = { state: 'done', restored: true, markets: m.markets, total: m.markets, outcomes: m.outcomes, ticks: m.ticks, doneAt: m.at };
      log.info('scanner', `History replay reused from ${new Date(m.at).toLocaleTimeString('en-GB', { hour12: false })} (${m.outcomes.toLocaleString()} outcomes) — refreshed every 12 hours`);
      this.emit('update', {});
      return;
    }
    this.seed = { state: 'running', markets: 0, total: this.market.symbols.length, outcomes: 0, ticks: 0, startedAt: Date.now() };
    this.proof.clearHist(); this.proofMkt.clearHist(); this.proofStrat.clearHist();
    log.info('scanner', `History replay started: ${this.market.symbols.length} markets × up to ${s.seedPages * 5000 + BUFFER_MAX} ticks`);
    for (const { symbol } of this.market.symbols) {
      const buf = this.market.buffers.get(symbol);
      if (!buf?.epochs.length) { this.seed.markets++; continue; }
      let quotes = buf.quotes.slice(), epochs = buf.epochs.slice();
      // Cloud tick archive first (older ticks this market has already seen), then Deriv's history pages for the rest.
      const arch = this.archive ? await this.archive.get(symbol) : null;
      if (arch && arch.dec === buf.decimals) {
        const cut = arch.times.findIndex((t) => t >= epochs[0]); const n0 = cut < 0 ? arch.times.length : cut;
        if (n0) { quotes = arch.quotes.slice(0, n0).concat(quotes); epochs = arch.times.slice(0, n0).concat(epochs); }
      }
      const pages = quotes.length >= s.seedPages * 5000 + BUFFER_MAX ? 0 : s.seedPages; // enough from the archive: skip Deriv paging
      for (let pg = 0; pg < pages; pg++) {
        try {
          const r = await sock.send({ ticks_history: symbol, end: epochs[0] - 1, count: 5000, style: 'ticks' }, { timeout: 20000 });
          const h = r.history;
          if (!h?.prices?.length) break;
          quotes = h.prices.map(Number).concat(quotes); epochs = h.times.concat(epochs);
        } catch (e) { log.warn('scanner', `History page for ${symbol} failed: ${e.message}`); break; }
        await sleep(250);
      }
      const digits = quotes.map((q) => lastDigit(q, buf.decimals));
      if (this.archive) this.archive.push(symbol, epochs, quotes, buf.decimals).catch(() => {}); // grow the shared archive
      const n = await this._replay(symbol, quotes, digits);
      if (s.strategiesOn) this.seed.stratOutcomes = (this.seed.stratOutcomes || 0) + await this._backtestStrategies(symbol, quotes.slice(-20000), digits.slice(-20000)); // last ~20k ticks
      this.seed.outcomes += n; this.seed.ticks += quotes.length; this.seed.markets++;
      this.emit('update', {});
    }
    this.seed.state = 'done'; this.seed.doneAt = Date.now();
    db.set('proofbook', this.proof.toJSON()); db.set('proofbookMkt', this.proofMkt.toJSON()); db.set('proofbookStrat', this.proofStrat.toJSON());
    if (this.seed.stratOutcomes) log.ok('scanner', `Strategy backtest: ${this.seed.stratOutcomes.toLocaleString()} past signals replayed — strategies that lose on history start benched`);
    this.seedMeta = { at: this.seed.doneAt, pages: s.seedPages, syms: this.market.symbols.map((x) => x.symbol).sort().join(','), specs: this.specs.map((x) => x.key).join(','), markets: this.seed.markets, outcomes: this.seed.outcomes, ticks: this.seed.ticks };
    db.set('seedMeta', this.seedMeta);
    log.ok('scanner', `History replay done: ${this.seed.outcomes.toLocaleString()} shadow outcomes from ${this.seed.ticks.toLocaleString()} past ticks`);
  }

  // Backtest every strategy on this market's past ticks: slide the 1,000-tick window every 10 ticks, and score each
  // agreeing signal against what happened next. Results go into the strategy book as history (so losers start benched).
  async _backtestStrategies(symbol, quotes, digits) {
    const s = this.settings.get(); let count = 0;
    for (let t = 1000; t < quotes.length - 11; t += 10) {
      const view = { quotes: quotes.slice(t - 999, t + 1), digits: digits.slice(t - 999, t + 1) };
      let sigs; try { sigs = evaluateStrategies(view, s.strategies || {}); } catch { continue; }
      for (const g of sigs) {
        if (!g.agree || s.families[g.spec.family] === false) continue;
        const sp = g.spec, e = t + 1, x = e + sp.duration; if (x >= quotes.length) continue; // Deriv: entry = next tick
        const { ratio } = this.ratioFor(symbol, sp); if (ratio - 1 < 0.05) continue;
        const won = sp.family === 'risefall' ? (sp.type === 'CALL' ? quotes[x] > quotes[e] : quotes[x] < quotes[e]) : (() => { const d = digits[x], b = Number(sp.barrier); return sp.type === 'DIGITEVEN' ? d % 2 === 0 : sp.type === 'DIGITODD' ? d % 2 === 1 : sp.type === 'DIGITOVER' ? d > b : sp.type === 'DIGITUNDER' ? d < b : sp.type === 'DIGITMATCH' ? d === b : d !== b; })();
        this.proofStrat.record(sp, won, ratio, 0, `S:${g.strat}|${sp.key}`, 'hist'); count++;
      }
      if (t % 200 === 0) await sleep(0);
    }
    return count;
  }

  async _replay(symbol, quotes, digits) {
    const s = this.settings.get();
    const full = { base: 0, quotes, digits };
    const specs = this.specs.filter((sp) => sp.family !== 'accu' && this.market.supports(symbol, sp.type));
    const maxDur = Math.max(1, ...specs.map((sp) => sp.duration));
    const last = new Map();
    let count = 0;
    for (let t = 300; t < quotes.length - maxDur - 1; t++) {
      const from = Math.max(0, t - BUFFER_MAX + 1);
      const view = { base: from, quotes: quotes.slice(from, t + 1), digits: digits.slice(from, t + 1) };
      for (const st of evaluateSymbol(view, specs)) {
        const { ratio } = this.ratioFor(symbol, st.spec);
        if (!this.payoutOkFor(st.spec, ratio)) continue;
        const sc = scoreCandidate(st, ratio);
        if (!(sc.sample >= sc.minSample && sc.lift > 0 && sc.consistency >= 2 / 3 && sc.signal >= s.signalFloor)) continue;
        const k = st.spec.key;
        if (t - (last.get(k) ?? -Infinity) < Math.max(SHADOW_EVERY_TICKS, st.spec.duration + 1)) continue;
        last.set(k, t);
        const won = resolveOutcome(st.spec, full, t);
        if (won === null) continue;
        this.proof.record(st.spec, won, ratio, 0, k, 'hist');
        this.proofMkt.record(st.spec, won, ratio, 0, `${symbol}|${k}`, 'hist');
        count++;
      }
      if (t % 150 === 0) await sleep(0); // keep the page responsive
    }
    return count;
  }

  resetProof() { this.proofMkt.clear(); db.set('proofbookMkt', []); this.proof.clear(); this.proofStrat.clear(); db.set('proofbookStrat', []); this.shadow = []; this.seedMeta = null; db.set('seedMeta', null); db.set('proofbook', []); db.set('shadow2', []); log.warn('scanner', 'Shadow proof book reset'); }

  ranked(filter = () => true) {
    const out = [];
    for (const c of this.cands.values()) if (filter(c)) out.push(c);
    const rank = { READY: 0, PROBATION: 1, PROVING: 2, WAIT: 3, BLOCKED: 4 };
    return out.sort((a, b) => rank[a.state] - rank[b.state] || b.evCons - a.evCons || b.ev - a.ev || b.quality - a.quality);
  }

  get(key) { return this.cands.get(key); }

  summary() {
    const perMarket = new Map();
    let ready = 0, proving = 0, blocked = 0, probation = 0;
    for (const c of this.cands.values()) {
      if (c.state === 'READY') ready++; else if (c.state === 'PROBATION') probation++; else if (c.state === 'PROVING') proving++; else if (c.state === 'BLOCKED') blocked++;
      const m = perMarket.get(c.symbol);
      if (!m || (c.payoutOk && c.quality > m.quality)) perMarket.set(c.symbol, c);
    }
    const bests = [...perMarket.values()];
    const avg = bests.length ? bests.reduce((a, c) => a + c.quality, 0) / bests.length : NaN;
    const top = this.ranked((c) => c.payoutOk)[0] || null;
    const board = this.proofBoard();
    return {
      candidates: this.cands.size, ready, proving, blocked, probation, closest: this.closest(), watch: proving, markets: perMarket.size, avgQuality: avg, top,
      mode: 'shadow-proof', seed: this.seed, quoteSource: this.quoteSource, priceGapAvgPct: this.priceGap.n ? +(this.priceGap.sum / this.priceGap.n * 100).toFixed(2) : null, confidence: this.confidence(), tests: this.testsInPlay(), zUsed: this._z,
      proven: board.filter((r) => r.status === 'PROVEN' && r.payoutOk).length + this.marketBoard(50).filter((r) => r.status === 'PROVEN').length, provable: board.filter((r) => r.payoutOk).length,
      liveQuotes: this.specPayouts.size, shadowResolved: this.shadow.length, shadowPending: this.shadowPending.length, specs: this.specs.length,
    };
  }
}
