import { failure, pauseLane, settledCopy, eligible, allowedEntry } from './runtime-health.js';
import { brokerSettlement, needsSettlementReview } from './settlement-time.js';
// Trading engine: entry → burst while the window stays open → rotate after a loss.
// Every decision is logged; every contract is recorded in the ledger.
import { Emitter, uid, deviceGuess } from './util.js';
import { log } from './log.js';
import { VERSION, MIN_STAKE } from './config.js';
import { FAMILY_LABEL } from './config.js';
import * as R from './risk.js';
import { round2 } from './stats.js';
import { askTurbo, pickEngine, groqPace, reviewTrade } from './turbo.js';
import { lessons } from './lessons.js';
import { resolveOutcome } from './analysis.js';
import { aiCalls, vetoLog } from './mode-log.js';
import { shared } from './shared.js';
const REVIEWER = { jev: 'Jev', groq: 'Groq', gemini: 'Gemini AI', 'jev+groq': 'Jev + Groq', 'jev+groq+gemini': 'Jev + Groq + Gemini' };
const APPROVAL_MS = 2 * 60e3; // an AI approval stays good this long

export class Engine extends Emitter {
  constructor({ market, scanner, conn, ledger, settings }) {
    super();
    Object.assign(this, { market, scanner, conn, ledger, settingsStore: settings });
    this.running = false;
    this.session = null;
    this.window = null;
    this.cooldowns = new Map(); // key -> until(ms)
    this.open = new Map();      // contract_id -> trade
    ledger.on?.('change', () => {
      if (this.running) return; // Active traders settle through broker callbacks for risk accounting.
      for (const [id,t] of this.open) if (settledCopy(t,ledger.byId?.get(t.id))) this.open.delete(id);
    });
    this.buying = false;
    this.reconciled = false;
    this.resultSync = { at: null, error: null, matched: 0, pending: 0 };
    this.ours = new Set();      // contract ids Nexus bought (recent)
    this.external = new Set();
    this.lastBlock = null;
    this.stats = { decisions: 0, entries: 0, bursts: 0, probation: 0, blocked: {} };
    this.strikes = new Map(); // specKey -> consecutive probation losses this session

    market.on('tick', ({ symbol, buf }) => this.onTick(symbol, buf));
    conn.on('connected', async () => {
      await shared.bind('binary', conn.account?.account_id, conn.type);
      await this.ledger.load();
      await this.reconcile();
    });
    conn.on('disconnected', () => { this.reconciled = false; if (this.running) log.warn('engine', 'Paused: waiting for the trading connection'); this.emit('change'); });
    conn.on('transaction', (tx) => this.onTransaction(tx));
    setInterval(() => this._watchOpen(), 5000);
    setInterval(() => {
      if (!this.conn.connected || !(shared.scope||shared.viewScope)) return;
      this.ledger.load().then(() => {
        const newlyKnown = this.ledger.open().some(t => t.account_id === this.conn.account?.account_id && t.contract_id && this.external.has(String(t.contract_id)));
        if (newlyKnown) this.reconcile();
      }).catch(() => {});
    }, typeof window !== "undefined" && window.document?.body ? 5000 : 12000);
    this.ai = null; this.aiVerdict = new Map(); this.lastTurbo = 0; this.turboBusy = false; this.turboRecent = []; this.lastProbFamily = null; this.turboFamIdx = -1; this.splitTurn = 0; this.brainHealth = { jev: null, groq: null, gemini: null };
    setInterval(() => this.turboTick().catch(() => {}), 3000);
  }

  // Effective settings: with "Adapt to balance" on, the session's stake, target and stop-loss come from the balance at
  // the session's start (kept fixed for the session); off, your own inputs are used as they are.
  get s() {
    const b = this.settingsStore.get(), m = this.session?.smart, cap = this.session?.capStop;
    if ((!b.smartStake || !m) && !(cap >= 0)) return b;
    if (this._sEff?.b === b && this._sEff.m === m && this._sEff.cap === cap) return this._sEff.v;
    const v = { ...b, ...(b.smartStake && m ? m : {}) };
    if (cap >= 0 && cap < v.stopLoss) v.stopLoss = cap; // never risk more today than the daily loss limit has left
    this._sEff = { b, m, cap, v }; return v;
  }
  smartFor(balance) {
    const b = this.settingsStore.get(); if (!b.smartStake || !(balance > 0)) return null;
    const r2 = (x) => Math.round(x * 100) / 100;
    const takeProfit = Math.max(0.5, r2((balance * b.smartTargetPct) / 100));
    // the profit lock starts protecting at the same share of the target as your own settings do (default 2 of 10 = 20%)
    const trailStart = Math.max(0.1, r2(takeProfit * Math.min(1, b.trailStart / Math.max(0.01, b.takeProfit))));
    return { stake: Math.max(MIN_STAKE, r2((balance * b.smartStakePct) / 100)), takeProfit, stopLoss: Math.max(0.5, r2((balance * b.smartStopPct) / 100)), trailStart, from: r2(balance) };
  }
  get rs() { return this.session?.rs || null; }

  // Daily guard-rails (v2.10): one record per account type per day, kept on this device.
  get daily() { try { return R.freshDay(JSON.parse(localStorage.getItem(`nexus.daily.${this.conn.type}`) || 'null')); } catch { return R.freshDay(null); } }
  set daily(v) { try { localStorage.setItem(`nexus.daily.${this.conn.type}`, JSON.stringify(v)); } catch { /* */ } }

  newSession() {
    const type = this.conn.type;
    this.session = { id: uid('S'), startedAt: new Date().toISOString(), accountType: type, rs: R.createRiskState(), settingsHash: this.settingsStore.hash(), smart: this.smartFor(this.conn.balance) };
    const room = R.dailyRoom(this.settingsStore.get(), this.daily);
    if (Number.isFinite(room)) { this.session.capStop = room; if (room < (this.session.smart?.stopLoss ?? this.settingsStore.get().stopLoss)) log.info('risk', `Daily guard: this session's stop-loss is capped at −$${room.toFixed(2)} (what today's loss limit has left)`); }
    if (this.session.smart) log.info('risk', `Adapt to balance: stake $${this.session.smart.stake}, target +$${this.session.smart.takeProfit}, stop −$${this.session.smart.stopLoss} (from a $${this.session.smart.from} balance)`);
    this.window = null;
    this.cooldowns.clear();
    this.strikes.clear();
    log.info('engine', `New ${type} session ${this.session.id}`, { settings: this.settingsStore.tradingSnapshot() });
    this.emit('change');
    return this.session;
  }

  start() {
    if (!this.conn.connected) { log.warn('engine', 'Connect a Deriv account before starting'); return false; }
    const fresh = !this.session || this.session.rs.stopped || this.session.accountType !== this.conn.type;
    if (fresh) {
      const g = R.dailyCheck(this.s, this.daily);
      if (!g.ok) {
        const msg = R.DAILY_LABEL[g.reason];
        log.warn('engine', `Not starting: ${msg}`, g); this.lastGuard = msg; this.emit('change'); return false;
      }
      this.newSession();
    }
    this.lastGuard = null;
    this.running = true;
    this.lastBlock = null;
    const sum = this.scanner.summary();
    log.ok('engine', `Automation started on ${this.conn.type.toUpperCase()} — target ${this.s.takeProfit}, stop −${this.s.stopLoss}. ${sum.proven} setup(s) proven so far; others keep shadow-trading.`, { confidence: sum.confidence, tests: sum.tests });
    this.emit('change');
    this.emit('started');
    if (this.s.turbo) { for (const L of Object.values(this.lanes || {})) L.last = 0; setTimeout(() => this.turboTick(true).catch(() => {}), 1500); } // AI joins straight away
    return true;
  }

  stop(reason = 'manual') {
    const was = this.running;
    this.running = false;
    this.window = null;
    if (this.session && !this.session.rs.stopped && reason !== 'manual') this.session.rs.stopped = reason;
    if (was) {
      const label = R.STOP_LABEL[reason] || reason;
      (reason === 'target' ? log.ok : reason === 'manual' ? log.info : log.warn).call(log, 'engine', `Automation stopped — ${label}`, { sessionPL: this.rs?.sessionPL, open: this.open.size });
      this.emit('stopped', { reason, label });
    }
    this.emit('change');
  }

  _block(reason, detail) {
    this.stats.blocked[reason] = (this.stats.blocked[reason] || 0) + 1;
    const key = `${reason}|${detail?.key || ''}`;
    if (this.lastBlock !== key) { log.debug('engine', `Skipped: ${reason}`, detail); this.lastBlock = key; }
    this.emit('blocked', { reason, detail });
  }

  cooldownKeys(c) { return [`k:${c.key}`, `m:${c.symbol}`, `f:${c.spec.family}`]; }

  isCooling(c, now = Date.now()) {
    if ((this.cooldowns.get(`k:${c.key}`) || 0) > now) return true;
    const mode = this.s.rotateAfterLoss ? this.s.rotateMode : 'none';
    if ((mode === 'both' || mode === 'market') && (this.cooldowns.get(`m:${c.symbol}`) || 0) > now) return true;
    if ((mode === 'both' || mode === 'type') && (this.cooldowns.get(`f:${c.spec.family}`) || 0) > now) return true;
    return false;
  }

  // ---------------- Turbo AI co-pilot (identical on demo and real)
  // Three modes: 'engine' (Nexus alone, no AI calls), 'review' (Nexus + AI reviewer), 'turbo' (Nexus + AI pickers).
  mode() { return this.s.turbo ? 'turbo' : this.s.aiReview ? 'review' : 'engine'; }
  // A review answer is tied to the evidence it saw: the same setup state, proof status, shadow count (in steps of 10)
  // and payout. While that holds, an approval is reused and a rejection is not re-asked; when it moves, ask again.
  evidenceSig(c) { return `${c.state}|${c.proofStatus}|${Math.floor((c.proofN || 0) / 10)}|${Math.round((c.ratio || 0) * 100)}`; }
  verdictFor(key) { const v = this.aiVerdict.get(key); return v && Date.now() - v.at < 3 * 60e3 ? v : null; }
  // Turbo on = the AI trades (its own picks) — and switching Turbo on also switches the AI reviewer on.
  takeover() { return !!this.s.turbo; }
  // AI on (Turbo off) = reviewer: every trade Nexus wants to place is checked by the AI first; Nexus + <AI> if accepted.
  reviewOn() { return !!(this.s.aiReview || this.s.turbo); }
  reviewEngine() { return pickEngine(this.s.turboEngine, this.turboCfg?.() || {}); }
  aiRejected(c) { const r = this.reviews?.get(c.key); return !!(r && !r.error && !r.accept && r.sig === this.evidenceSig(c)); }
  // 'accept' | 'reject' | 'wait'. Reviewer requires an AI approval.
  reviewGate(c, role) {
    const r = this.reviews?.get(c.key), sig = this.evidenceSig(c), age = r ? Date.now() - r.at : Infinity;
    if (r && r.sig === sig && !r.error && r.accept && age < APPROVAL_MS) return 'accept';
    if (this.reviewPending?.has(c.key)) return 'wait';
    if (r && r.sig === sig) {
      if (r.error && age < 60e3) return 'reject';
      if (!r.error && !r.accept) return 'reject';
    }
    this.requestReview(c, role, sig);
    return 'wait';
  }
  // The review runs in the background — it never holds the purchase lock, so other trades aren't blocked meanwhile.
  requestReview(c, role, sig = this.evidenceSig(c)) {
    this.reviewPending ||= new Set(); this.reviews ||= new Map();
    if (this.reviewPending.has(c.key)) return;
    const eng = this.reviewEngine();
    if (!eng) { this.reviews.set(c.key, { error: 'no AI reachable', at: Date.now(), sig }); return; }
    const cfg = this.turboCfg?.() || {};
    const brains = ['trio', 'split'].includes(eng) ? ['jev', 'groq', 'gemini'].filter(b => cfg[b])
      : eng === 'both' ? ['jev', 'groq'].filter(b => cfg[b]) : [eng];
    this.reviewPending.add(c.key); this.emit('change');
    (async () => {
      await lessons.summary('binary');
      const votes = await Promise.all(brains.map(async (brain) => {
        try {
          const r = await reviewTrade('deriv', { market: c.symbol, trade: c.spec.label, trade_type: c.spec.family, nexus_role: role, signal_strength: Math.round(c.quality), shadow_trades: c.proofN, shadow_win_rate: c.proofWin != null ? +(c.proofWin * 100).toFixed(1) : null, breakeven_win_rate: +(c.breakeven * 100).toFixed(1), payout_pct: +c.profitPct.toFixed(1), expected_value_pct: +(c.ev * 100).toFixed(2) }, brain,
            { groqCand: { id: c.key, market: c.symbol, setup: c.spec.label, family: c.spec.family, signal: c.quality, shadowN: c.proofN, shadowWin: c.proofWin, breakeven: c.breakeven, paysPct: c.profitPct, evPct: +(c.ev * 100).toFixed(2) }, minConf: lessons.strict('binary', { platformOnly: true }).conf, lessons: lessons.forAI('binary') });
          this.brainHealth[brain] = { ok: true, at: Date.now(), err: null };
          aiCalls.add('review', brain, this.mode());
          const current = this.reviews.get(c.key);
          if (r.accept && (current?.sig !== sig || !current.accept)) {
            const review = { ...r, by: brain, at: Date.now(), sig };
            this.reviews.set(c.key, review);
            this.lastReview = { ...review, key: c.key, label: `${c.spec.label} on ${c.symbol}` };
            this.emit('change');
          }
          return { ...r, by: brain };
        } catch (e) {
          this.brainHealth[brain] = { ok: false, at: Date.now(), err: e.message };
          return { by: brain, error: e.message };
        }
      }));
      if (!(this.reviews.get(c.key)?.sig === sig && this.reviews.get(c.key)?.accept)) {
        const rejected = votes.find(v => !v.error);
        const review = rejected ? { ...rejected, accept: false, at: Date.now(), sig }
          : { error: votes.map(v => v.error).join('; '), at: Date.now(), sig };
        this.reviews.set(c.key, review);
        this.lastReview = { ...review, key: c.key, label: `${c.spec.label} on ${c.symbol}` };
        if (rejected) this.recordVeto(c);
      }
      log.info('review', `${c.spec.label} on ${c.symbol}: ${votes.map(v => `${REVIEWER[v.by]} ${v.error ? 'unavailable' : v.accept ? 'approved' : 'vetoed'}`).join(', ')}`);
    })().catch((e) => {
      this.reviews.set(c.key, { error: e.message, at: Date.now(), sig });
      log.warn('review', `AI review unavailable for ${c.spec.label}: ${e.message}`);
    }).finally(() => { this.reviewPending.delete(c.key); this.emit('change'); });
  }
  // What a vetoed trade would have done: resolved on the next ticks exactly like a shadow trade (no money involved).
  recordVeto(c) {
    const buf = this.market.buffers?.get(c.symbol); if (!buf) return;
    (this.vetoPending ||= []).push({ t: Date.now(), symbol: c.symbol, spec: c.spec, abs: buf.base + buf.quotes.length - 1, ratio: c.ratio, stake: this.s.stake, acct: this.conn.type,
      b: c.spec.family === 'accu' ? this.scanner.accuBarrier(c.symbol, c.spec.growth) : null, label: `${c.spec.label} on ${c.symbol}` });
  }
  resolveVetoes(symbol, buf) {
    if (!this.vetoPending?.length) return;
    const keep = [];
    for (const v of this.vetoPending) {
      if (v.symbol !== symbol) { keep.push(v); continue; }
      if (v.spec.family === 'accu' && !v.b) continue;
      const won = resolveOutcome(v.spec, buf, v.abs, v.b);
      if (won === null) { if (Date.now() - v.t < 10 * 60e3) keep.push(v); continue; }
      vetoLog.add({ t: v.t, label: v.label, won: won ? 1 : 0, pl: Math.round((won ? v.stake * (v.ratio - 1) : -v.stake) * 100) / 100, acct: v.acct });
    }
    this.vetoPending = keep;
  }
  // Why Nexus isn't trading right now — one plain line for the dashboard.
  waitReason() {
    if (this.s.entryFilter === 'ai' && !this.s.turbo) return {tone:'warn',text:'AI picks only requires Turbo. No automatic entries.'};
    const s = this.s, sc = this.scanner, pc = (x) => `${(x * 100).toFixed(1)}%`;
    if (!this.conn.connected) return { tone: 'bad', text: 'Link your Deriv account to start' };
    if (!this.running && this.lastGuard) return { tone: 'warn', text: this.lastGuard };
    if (!this.running) return { tone: 'idle', text: this.rs?.stopped ? `Stopped — ${R.STOP_LABEL[this.rs.stopped] || this.rs.stopped}` : 'Automation is stopped' };
    if (!this.reconciled) return { tone: 'warn', text: 'Checking open contracts before trading' };
    if (this.buying) return { tone: 'ok', text: 'Placing a trade' };
    if (this.open.size >= s.maxConcurrent) return { tone: 'ok', text: `All ${s.maxConcurrent} slots busy — waiting for a contract to settle` };
    if (this.reviewPending?.size) return { tone: 'ok', text: 'The AI is reviewing Nexus\'s next trade' };
    const ready = sc.ranked((c) => c.state === 'READY' && this.typeOk(c) && !this.accuBusy(c));
    if (ready.length) {
      const free = ready.find((c) => !this.isCooling(c) && !this.aiRejected(c));
      if (free) return { tone: 'ok', text: `${free.spec.label} on ${free.symbol} is proven — entering on its next tick` };
      if (ready.some((c) => this.isCooling(c))) return { tone: 'warn', text: `${ready.length} proven setup${ready.length > 1 ? 's are' : ' is'} resting after a recent loss` };
      return { tone: 'warn', text: 'The AI turned down the proven setups on current evidence — asking again when it changes' };
    }
    if (s.strategiesOn) {
      const sig = sc.strategyRanked((c) => c.state === 'SIGNAL' && this.typeOk(c) && Date.now() - c.at < 5000 && !this.isCooling(c) && !this.accuBusy(c) && !this.aiRejected(c))[0];
      if (sig) return { tone: 'ok', text: `${sig.stratName}: ${sig.spec.label} on ${sig.symbol} (${(sig.pCons * 100).toFixed(1)}% vs ${(sig.breakeven * 100).toFixed(1)}% needed) — entering on its next tick` };
    }
    const prob = (s.probation || s.probationOnReal) ? sc.ranked((c) => c.state === 'PROBATION' && !this.isCooling(c)) : [];
    if (prob.length && this.probationOpen()) return { tone: 'ok', text: `${prob[0].spec.label} on ${prob[0].symbol} is on probation — a minimum-stake trade on its next tick` };
    if (prob.length) {
      const why = !(this.conn.type === 'real' ? s.probationOnReal : s.probation) ? `trial trades are off on the ${this.conn.type === 'real' ? 'real' : 'demo'} account (Settings → Probation)`
        : (this.probTimes || []).filter((t) => t > Date.now() - 3600e3).length >= s.probationPerHour ? `the ${s.probationPerHour}-per-hour trial limit is reached` : 'the trial budget for this session is used';
      return { tone: 'warn', text: `${prob.length} near-miss setup${prob.length > 1 ? 's' : ''} found, but ${why} — waiting for a fully proven setup` };
    }
    const watch = s.strategiesOn ? sc.strategyRanked((c) => c.state === 'WATCH').length : 0;
    const cl = sc.closest();
    if (watch && !cl) return { tone: 'idle', text: `${watch} strategy signal${watch > 1 ? 's' : ''} forming — waiting for one to beat its payout's break-even` };
    if (!cl) return { tone: 'idle', text: 'No setup has shadow results yet — collecting evidence' };
    const p = cl.winRate, be = cl.breakeven, z = sc._z || 2.5;
    let need;
    if (!(p > be)) need = `winning ${pc(p || 0)} in shadow, needs over ${pc(be)}`;
    else { const more = Math.max(Math.ceil((z * z * p * (1 - p)) / ((p - be) ** 2)), s.proofMinTrades) - (cl.n || 0); need = more > 5000 ? `winning ${pc(p)} vs ${pc(be)} needed — too slim a lead to prove soon` : more > 0 ? `about ${more.toLocaleString()} more shadow trades if it keeps winning ${pc(p)} (needs ${pc(be)})` : 'nearly there — waiting for fresh results to confirm it'; }
    return { tone: 'idle', text: `No setup is proven yet — closest: ${cl.label}, ${need}` };
  }
  // Reviewer mode keeps to the trade types with the smallest house cut (shadow results ≈ −5 to −13¢ per $1): Rise/Fall,
  // Even/Odd, Over 3 / Over 4 and their mirrors Under 6 / Under 5 (same odds). Matches/Differs (≈ −30¢), accumulators and
  // the Over/Under long shots are left out. Other modes and manual trades are not affected.
  lowCut(c) {
    const sp = c.spec, b = Number(sp.barrier);
    if (sp.family === 'risefall' || sp.family === 'evenodd') return true;
    return sp.family === 'overunder' && ((sp.type === 'DIGITOVER' && (b === 3 || b === 4)) || (sp.type === 'DIGITUNDER' && (b === 5 || b === 6)));
  }
  familyOn(c) { return !!(c?.spec?.family && this.s.families[c.spec.family] === true); }
  typeOk(c) { return eligible(this.s.entryFilter,c) && this.familyOn(c) && (this.mode() !== 'review' || !this.s.reviewLowCut || this.lowCut(c)); }
  aiInCharge() { return this.s.entryFilter === 'ai'; }
  turboRoom(stake) {
    if (this.takeover()) return true; // takeover: the normal session stop-loss / limits govern AI trades
    const rs = this.rs; if (!rs) return false;
    const spent = -Math.min(0, rs.turboNet || 0);
    const atRisk = [...this.open.values()].filter((t) => t.role === 'turbo').reduce((a, t) => a + t.stake, 0);
    return spent + atRisk + stake <= this.s.turboBudget + 1e-9;
  }
  // Takeover shortlist, taking turns by trade type: each round is one trade type (rise/fall → even/odd → over/under →
  // matches/differs → accumulators → …), skipping any with no live signal, so the AI goes round all of them instead
  // of always picking the type with the best numbers. Within the type it sees the best setups across markets.
  // Free rein (experiment, off by default): the AI chooses from every setup that is signalling with a positive lift and
  // pays 5 %+, not held back by Nexus's proof checks — how Groq traded when it placed lots of trades. Its picks lost
  // ~40¢ per $1 staked in testing. Off: proven / probation setups only. Works on Demo and Real.
  freeRein() { return !!(this.s.turbo && this.s.entryFilter === 'free'); }
  turboCandidates(L = this.lane('main'), avoid = new Set()) {
    const recentM = this.turboRecent.map((r) => r.symbol);
    const keepAvoid = (c) => this.freeRein() || !avoid.has(c.spec.label);
    if (this.freeRein()) return this._byFamily(L, this.scanner.ranked((c) => this.typeOk(c) && !c.provisional && c.sample >= c.minSample && c.lift > 0 && !this.isCooling(c) && !this.accuBusy(c)
      && (c.spec.family === 'accu' || (c.profitPct ?? 0) >= 5)), recentM);
    // Same qualification as Nexus's own trades: proven (READY), proven walk-forward strategy (SIGNAL),
    // or on probation (minimum stake, while the probation budget lasts).
    const s = this.s, probOk = this.probationOpen(), now = Date.now(), busy = new Set([...this.open.values()].map((t) => t.cand_key));
    const pool = this.scanner.ranked((c) => this.typeOk(c) && !c.provisional && c.payoutOk && c.signalling && !this.isCooling(c) && !this.accuBusy(c) && keepAvoid(c)
      && ((c.state === 'READY' && c.evCons * 100 >= s.minEdgePct) || (c.state === 'PROBATION' && probOk && (this.strikes.get(c.spec.key) || 0) < s.probationStrikes)));
    if (s.strategiesOn && s.entryFilter !== 'ai') {
      const stratPool = this.scanner.strategyRanked((c) => c.state === 'SIGNAL' && !c.provisional && this.typeOk(c) && now - c.at < 5000 && !busy.has(c.key) && !this.isCooling(c) && !this.accuBusy(c) && keepAvoid(c));
      pool.push(...stratPool);
    }
    return this._byFamily(L, pool, recentM);
  }
  _byFamily(L, pool, recentM) {
    const byFam = new Map();
    for (const c of pool.sort((a, b) => b.quality - a.quality || b.ev - a.ev)) {
      const arr = byFam.get(c.spec.family) || []; if (arr.length >= 6 || arr.some((x) => x.symbol === c.symbol)) continue;
      arr.push(c); byFam.set(c.spec.family, arr);
    }
    const ORDER = ['risefall', 'evenodd', 'overunder', 'matchdiff', 'accu'];
    const available = ORDER.filter((f) => byFam.has(f));
    if (!available.length) return { list: [], family: null, available };
    let family = null;
    for (let i = 1; i <= ORDER.length; i++) { const f = ORDER[(L.famIdx + i) % ORDER.length]; if (byFam.has(f)) { family = f; L.famIdx = ORDER.indexOf(f); break; } }
    const list = byFam.get(family).sort((a, b) => (recentM.includes(a.symbol) ? 1 : 0) - (recentM.includes(b.symbol) ? 1 : 0));
    return { list, family, available };
  }
  // ---- AI lanes. "Separately" runs Jev and Groq as two independent lanes, each on its own clock, each placing
  // trades into any free slot — neither waits for the other. Other modes use one lane ("main").
  lane(k) {
    this.lanes = this.lanes || {};
    return (this.lanes[k] ||= { k, busy: false, last: 0, famIdx: k === 'groq' ? 1 : -1, ai: null, stage: null, result: null, backoff: 0, backoffFrom: 0, everyMs: 0, wait: 0 });
  }
  activeLanes() {
    const brain = pickEngine(this.s.turboEngine, this.turboCfg?.() || {});
    const cfg = this.turboCfg?.() || {};
    return ['trio', 'split'].includes(brain) ? ['jev', 'groq', 'gemini'].filter(b => cfg[b]).map(b => [b, b])
      : brain === 'both' ? ['jev', 'groq'].filter(b => cfg[b]).map(b => [b, b]) : brain ? [[brain, brain]] : [];
  }
  // ---- live AI progress (what the Turbo panel shows), per lane
  _aiStage(L, stage, detail = '') { L.stage = { stage, detail, at: Date.now(), brain: L.stage?.brain }; this.emit('change'); }
  aiStatus(now = Date.now(), k = null) {
    const s = this.s;
    const lanes = this.activeLanes();
    const [lk, brain] = (k ? lanes.find(([x]) => x === k) : lanes[0]) || ['main', null];
    const L = this.lane(lk);
    const stepsFor = (b) => ['wait', 'shortlist', ...(b === 'trio' ? ['jev', 'groq', 'gemini'] : b === 'both' ? ['jev', 'groq'] : b === 'jev' ? ['jev'] : b === 'gemini' ? ['gemini'] : ['groq']), 'trade'];
    const LABEL = { wait: 'Waiting', shortlist: 'Shortlist', jev: 'Jev', groq: 'Groq', gemini: 'Gemini AI', trade: 'Trade' };
    const base = { steps: stepsFor(L.stage?.brain || brain).map((x) => ({ k: x, label: LABEL[x] })), brain, lane: lk };
    if (!s.turbo) return { ...base, tone: 'off', current: -1, progress: 0, text: 'Turbo AI is off' };
    if (!this.running) return { ...base, tone: 'idle', current: -1, progress: 0, text: 'Standing by — the AI starts with automation. No AI calls or credits used while stopped.' };
    if (!this.conn.connected) return { ...base, tone: 'bad', current: -1, progress: 0, text: 'Not running — link your Deriv account' };
    if (!brain) return { ...base, tone: 'bad', current: -1, progress: 0, text: 'Not running — no AI key' };
    const st = L.stage || {};
    const idx = (x) => base.steps.findIndex((y) => y.k === x);
    if (L.busy && st.stage && st.stage !== 'wait') {
      const expect = { shortlist: 300, jev: 1500, groq: 5000, gemini: 6000, trade: 3000 }[st.stage] || 2000;
      const el = now - st.at;
      return { ...base, tone: 'work', current: idx(st.stage), progress: Math.min(0.95, el / expect), text: `${({ shortlist: 'Building the shortlist', jev: 'Jev is voting', groq: 'Groq is deciding', gemini: 'Gemini AI is deciding', trade: 'Placing the trade' })[st.stage] || 'Working'}${st.detail ? ` — ${st.detail}` : ''} · ${(el / 1000).toFixed(1)} s`, slow: el > expect * 3 };
    }
    const fmt = (sec) => (sec >= 60 ? `${Math.floor(sec / 60)}m ${sec % 60}s` : `${sec} s`);
    if (now < L.backoff) { const left = Math.ceil((L.backoff - now) / 1000); return { ...base, tone: 'warn', current: 0, progress: 1 - (L.backoff - now) / Math.max(1, L.backoff - (L.backoffFrom || now - 1)), text: `Paused — ${L.pauseReason || "rate-limited"}, back in ${fmt(left)}` }; }
    if (brain === 'groq' && !groqPace.ready()) { const w = groqPace.waitS(); return { ...base, tone: 'ok', current: 0, progress: 1 - Math.min(1, w / Math.max(60, groqPace.gapS())), text: `Pacing the free daily budget — next call in ${fmt(w)}${L.result ? ` · last: ${L.result.text}` : ''}` }; }
    const every = L.everyMs || s.turboEveryS * 1000;
    const since = now - (L.last || 0);
    const left = Math.max(0, every - since);
    if (L.last && since > every * 3 + 20000) return { ...base, tone: 'bad', current: 0, progress: 1, text: `Stalled — no round for ${Math.round(since / 1000)} s` };
    return { ...base, tone: L.ai?.error ? 'bad' : 'ok', current: 0, progress: L.last ? Math.min(1, since / every) : 0, text: L.ai?.error ? `Last round failed: ${L.ai.error}` : `Next round in ${Math.ceil(left / 1000)} s${L.result ? ` · last: ${L.result.text}` : ''}`, lastTone: L.result?.tone };
  }

  async turboTick(force = false) {
    const s = this.s;
    // The AI only works while automation is running — no AI calls (or credits) while Nexus is stopped.
    if (s.entryFilter === 'nexus' || !s.turbo || !this.running || !this.conn.connected) return;
    groqPace.budget = s.groqDailyTokens || 540000;
    for (const [k, brain] of this.activeLanes()) this.runLane(k, brain, force).catch(() => {}); // lanes run independently
  }

  async runLane(k, brain, force) {
    const s = this.s, L = this.lane(k);
    if (L.busy) return;
    groqPace.fast = this.freeRein(); // free rein: Groq is asked every round (the server switches models when one runs dry)
    if (brain === 'groq' && !groqPace.ready()) return; // Groq paces itself to last the day
    const every = brain === 'jev' ? Math.min(s.turboEveryS, 10) : brain === 'both' ? Math.min(s.turboEveryS, 15) : s.turboEveryS;
    L.everyMs = every * 1000;
    if (!force && Date.now() - L.last < L.everyMs) return;
    if (Date.now() < L.backoff) return;
    L.last = Date.now(); L.busy = true;
    L.stage = { stage: 'shortlist', at: Date.now(), brain };
    const takeover = this.takeover();
    const FAM = { risefall: 'Rise/Fall', evenodd: 'Even/Odd', overunder: 'Over/Under', matchdiff: 'Matches/Differs', accu: 'Accumulators' };
    this.claimed = this.claimed || new Set();
    try {
      // Learn from results: drop setups that keep losing, and after losses only keep clearly better-than-break-even ones (Deriv's own record).
      const ls = await lessons.summary('binary'), st = lessons.strict('binary', { platformOnly: true }), pMode = ls?.platformMode || ls?.mode || 'normal';
      const avoid = new Set((ls?.avoid || []).map((a) => a.k));
      let list, round = null;
      if (takeover) { const tc = this.turboCandidates(L, avoid); list = tc.list; round = tc.family && { family: FAM[tc.family], available: tc.available.map((f) => FAM[f]) }; }
      else list = this.scanner.ranked((c) => this.typeOk(c) && c.payoutOk && c.signalling && ['READY', 'PROBATION'].includes(c.state) && !c.provisional && !avoid.has(c.spec.label)).slice(0, 12);
      list = list.filter((c) => !this.claimed.has(c.key)); // the other lane is already buying this one
      if (pMode !== 'normal' && !this.freeRein()) {
        const floor = (s.signalFloor || 0) + st.signal;
        const strong = list.filter((c) => (c.proofWin ?? 0) - c.breakeven >= st.edge && c.quality >= floor);
        if (!strong.length) { L.ai = { at: Date.now(), brain, summary: `Learning (${pMode}: ${ls.platformWhy || ls.why}) — waiting for a higher-probability setup`, decisions: [] }; L.result = { text: `${pMode} — waiting for a stronger setup`, tone: 'warn' }; return; }
        list = strong;
      }
      if (!list.length) { L.ai = { at: Date.now(), brain, summary: 'No qualified setups right now — no AI call made', decisions: [] }; L.result = { text: 'waiting for a qualified setup', tone: 'warn' }; return; }
      const cand = list.map((c) => ({ id: c.key, market: c.symbol, setup: c.spec.label, family: c.spec.family, ticks: c.spec.duration, state: c.state, signal: c.quality, shadowN: c.proofN, shadowWin: c.proofWin != null ? +c.proofWin.toFixed(4) : null, breakeven: +c.breakeven.toFixed(4), paysPct: +c.profitPct.toFixed(1), evPct: +(c.ev * 100).toFixed(2) }));
      const ctxt = { lessons: lessons.forAI('binary'), mode: takeover ? 'takeover' : 'assist', free: this.freeRein(), sessionPL: this.rs?.sessionPL ?? 0, open: this.open.size, slots: s.maxConcurrent, stake: s.stake, account: this.conn.type, recentPicks: this.turboRecent.slice(-6).map((r) => `${r.family}@${r.symbol}`) };
      const r = await askTurbo('deriv', cand, ctxt, brain, (stg) => this._aiStage(L, stg, stg === 'jev' ? `${cand.length} ${round ? round.family : ''} setups` : ''));
      if (!r.cached) aiCalls.add('turbo', r.brain || brain, 'turbo');
      const mark = (who, ok, err, status) => { this.brainHealth[who] = { ok, at: Date.now(), err: err || null, reason: ok ? null : failure(status,err), keyProblem: status === 401 || /401|rejected|NoKey|not linked/i.test(err || '') }; };
      if (brain === 'jev' || brain === 'both') { if (r.jevError) mark('jev', false, r.jevError, r.jevStatus); else mark('jev', true); }
      if (brain === 'groq' && r.error) mark('groq', false, r.error, r.status);
      else if (brain === 'groq' || (brain === 'both' && r.brain === 'both') || (brain === 'both' && r.brain === 'groq')) mark('groq', true);
      if (brain === 'gemini' || brain === 'trio') mark('gemini', !r.error, r.error, r.status);
      if (brain === 'trio') for (const k of ['jev', 'groq', 'gemini']) mark(k, r.availableBrains?.includes(k), r.availableBrains?.includes(k) ? null : 'Unavailable this round');
      if (r.groqError) mark('groq', false, r.groqError,r.groqStatus);
      const health = this.brainHealth[brain];
      if (health?.ok === false && ['jev','groq','gemini'].includes(brain)) {
        pauseLane(L,health.reason,r.retryAfterSec);
        L.result = {text:health.reason,tone:'warn'};
        return;
      }
      L.failures = 0;
      const who = r.brain || brain;
      L.ai = { at: Date.now(), brain: who, agree: r.agree, round, model: r.model, latencyMs: r.latencyMs, summary: r.summary, decisions: r.decisions, mode: ctxt.mode };
      this.ai = L.ai; // latest round overall
      for (const d of r.decisions) this.aiVerdict.set(d.id, { ...d, at: Date.now() });
      const take = r.decisions.find((d) => d.action === 'TAKE');
      const NAME = { both: 'Jev + Groq', trio: 'Jev + Groq + Gemini', jev: 'Jev', groq: 'Groq', gemini: 'Gemini AI' };
      log.info('turbo', `${NAME[who]} reviewed ${cand.length} ${round ? `${round.family} setup(s)` : 'setup(s)'} in ${r.latencyMs}ms: ${take ? `TAKE ${take.id} (${take.confidence}%)` : 'all SKIP'}${r.summary ? ` — ${r.summary}` : ''}`);
      const c = take && (this.scanner.get(take.id) || this.scanner.stratCands?.get(take.id));
      const pickName = c ? `${c.spec.label} on ${c.symbol}` : take?.id || '';
      L.result = take ? { text: `picked ${pickName}`, tone: 'ok' } : { text: 'skipped all', tone: 'warn' };
      if (!take || !c || s.entryFilter !== this.s.entryFilter || !this.running || !(takeover || c.state !== 'READY')) return;
      if (!this.turboRoom(s.stake)) { L.result = { text: `picked ${pickName} — loss budget used`, tone: 'warn' }; return; }
      if (this.open.size >= s.maxConcurrent) { L.result = { text: `picked ${pickName} — all slots busy`, tone: 'warn' }; return; }
      this.claimed.add(c.key);
      try {
        this._aiStage(L, 'trade', pickName);
        for (let i = 0; i < 40 && this.buying; i++) await new Promise((res) => setTimeout(res, 100)); // another lane is mid-purchase: wait a moment
        if (this.buying || this.open.size >= s.maxConcurrent) { L.result = { text: `picked ${pickName} — no free slot`, tone: 'warn' }; return; }
        const placed = await this._trade(c, c.state === 'SIGNAL' ? 'strategy' : 'turbo', null, { brain: who, agree: r.agree, confidence: take.confidence, reason: take.reason || r.summary || '' });
        if (placed) {
          this.turboRecent.push({ family: c.spec.family, symbol: c.symbol }); this.turboRecent = this.turboRecent.slice(-8); L.result = { text: `placed ${pickName} ✓`, tone: 'ok' };
          const buf = this.market.buffers?.get(c.symbol); // the AI's pick bursts like Nexus's own entries while its setup keeps signalling
          if ((!this.window || this.window.closed) && buf) this.window = { id: uid('W'), key: c.key, symbol: c.symbol, family: c.spec.family, count: 1, lastAbs: buf.base + buf.quotes.length - 1, openedAt: Date.now(), closed: false, turbo: true, meta: { brain: who, agree: r.agree, confidence: take.confidence, reason: take.reason || r.summary || '' } };
        }
        else L.result = { text: `picked ${pickName} — blocked by ${String(this.lastBlock || 'a risk rule').split('|')[0].replace(/_/g, ' ')}`, tone: 'warn' };
      } finally { this.claimed.delete(c.key); }
    } catch (e) {
      const who = brain === 'both' ? 'groq' : brain;
      this.brainHealth[who] = { ok: false, at: Date.now(), err: e.message, keyProblem: e.status === 401 || /401|rejected|NoKey|not linked/i.test(e.message || '') };
      this.brainHealth[who].reason = failure(e.status,e.message); pauseLane(L,this.brainHealth[who].reason,e.retryAfterSec); // only this lane pauses
      L.ai = { at: Date.now(), brain, error: e.status === 429 ? `${brain === 'groq' ? 'Groq' : 'Jev'} is rate-limited` : e.message, decisions: [] };
      L.result = { text: 'failed', tone: 'bad' };
      log.warn('turbo', `${brain} lane: ${e.message}${this.takeover() ? ' — other lanes / Nexus keep trading' : ''}`);
    } finally { L.busy = false; L.stage = null; this.emit('change'); }
  }

  reviewFor(c) { const r = this.reviews?.get(c.key); return r && r.sig === this.evidenceSig(c) && !r.error && r.accept && Date.now() - r.at < APPROVAL_MS ? r : null; }
  // Setups the AI has approved and that are still live: these go first, so an approval isn't lost to a newer pick.
  approvedNext(symbol) {
    if (!this.reviewOn() || !this.reviews?.size) return null;
    const now = Date.now(), busy = new Set([...this.open.values()].map((t) => t.cand_key)), s = this.s;
    let best = null;
    for (const [key, r] of this.reviews) {
      if (r.error || !r.accept || now - r.at > APPROVAL_MS || busy.has(key)) continue;
      const c = this.scanner.get(key) || this.scanner.stratCands?.get(key);
      if (!c || r.sig !== this.evidenceSig(c) || c.symbol !== symbol || !this.typeOk(c) || this.isCooling(c) || this.accuBusy(c)) continue;
      const role = c.state === 'READY' ? (this.rs.recoveryLoss > 0 && s.recoveryEnabled ? 'recovery' : 'entry') : c.state === 'SIGNAL' ? 'strategy' : c.state === 'PROBATION' ? 'probation' : null;
      if (!role || (role === 'strategy' && now - (this.stratFired?.get(key) || 0) <= 15000)) continue;
      if (!best || r.at > best.r.at) best = { c, role, r };
    }
    return best;
  }

  // Deriv allows one open accumulator per market.
  accuBusy(c) {
    if (c.spec.family !== 'accu') return false;
    for (const t of this.open.values()) if (t.symbol === c.symbol && t.contract_type === 'ACCU') return true;
    return false;
  }

  probationOpen() {
    const s = this.s, rs = this.rs;
    if (!rs) return false;
    if (!(this.conn.type === 'real' ? s.probationOnReal : s.probation)) return false; // each account has its own switch
    const hr = Date.now() - 3600e3; this.probTimes = (this.probTimes || []).filter((t) => t > hr);
    if (this.probTimes.length >= s.probationPerHour) return false; // trial trades are capped per hour
    const spent = -Math.min(0, rs.probationNet || 0);
    // Count open probation trades as if they lose, so the budget can never be overshot.
    const atRisk = [...this.open.values()].filter((t) => t.role === 'probation' || t.mode === 'probation').reduce((x, t) => x + t.stake, 0);
    if (spent + atRisk + MIN_STAKE > s.probationBudget + 1e-9) {
      if (!rs.probationSpentLogged) { rs.probationSpentLogged = true; log.info('engine', `Probation budget used (−${spent.toFixed(2)}) — only proven setups trade for the rest of this session`); }
      return false;
    }
    return true;
  }

  onTick(symbol, buf) {
    this.resolveVetoes(symbol, buf);
    if (!this.running || this.buying || (!shared.controller && !new URLSearchParams(location.search).has('sim'))) return;
    if (!this.conn.connected || !this.reconciled) return;
    const rs = this.rs;
    if (rs.stopped) { this.stop(rs.stopped); return; }
    this.stats.decisions++;
    const s = this.s;
    const openCount = this.open.size;
    if (openCount >= s.maxConcurrent) return;
    if (this.aiInCharge()) return; // Turbo AI takeover: the AI picks every trade (Nexus still scans, prices and enforces risk)
    const abs = buf.base + buf.quotes.length - 1;

    // 1) Burst: keep firing on the same setup while it stays live — a proven setup while READY, a strategy signal while
    // it is still signalling, an AI pick (Turbo) while its setup still signals — up to "Burst trades per window".
    const w = this.window;
    if (w && !w.closed) {
      const c = w.strat ? this.scanner.stratCands?.get(w.key) : this.scanner.get(w.key);
      const live = this.typeOk(c) && (w.strat ? c.state === 'SIGNAL' && Date.now() - c.at < 5000 : w.turbo ? c.signalling && c.payoutOk : c.state === 'READY');
      if (w.probation) { w.closed = true; w.closeReason = 'probation_single'; } // no bursts on minimum-stake trial trades
      else if (!s.burstOn || !(s.burstMax > 0)) { w.closed = true; w.closeReason = 'bursts_off'; }
      else if (w.family === 'accu') { w.closed = true; w.closeReason = 'accu_single'; } // Deriv allows one accumulator per market
      else if (!live) { w.closed = true; w.closeReason = 'signal_faded'; }
      else if (w.count >= 1 + s.burstMax) { w.closed = true; w.closeReason = 'burst_limit'; }
      else if (Date.now() - w.openedAt > 12000 && w.symbol !== symbol) { w.closed = true; w.closeReason = 'window_timeout'; } // don't stall other markets
      else if (symbol === w.symbol && abs > w.lastAbs) return void this._trade(c, w.strat ? 'strategy' : w.turbo ? 'turbo' : 'burst', abs, { burst: true, ...(w.meta || {}) });
      if (!w.closed) return; // wait for the next tick of this market
      log.debug('engine', `Window ${w.id} closed (${w.closeReason}) after ${w.count} trade(s)`);
    }

    // 2) New entry: prefer a qualified candidate on THIS ticking symbol so a waiting market or pending AI review
    // never starves the other open slots.
    const appr = this.approvedNext(symbol); // 1b) an AI-approved setup goes through first
    const notPending = (c) => !this.reviewPending?.has(c.key);
    let best = appr?.c || this.scanner.ranked((c) => c.symbol === symbol && c.state === 'READY' && this.typeOk(c) && !this.isCooling(c) && !this.accuBusy(c) && !this.aiRejected(c) && notPending(c))[0];
    let role = appr ? appr.role : best ? (this.rs.recoveryLoss > 0 && s.recoveryEnabled ? 'recovery' : 'entry') : null;
    // 3) Strategy signals (walk-forward rules): cautious win rate beats the live break-even — traded at your stake.
    if (!best && s.strategiesOn) {
      // A strategy signal fires once: not again on the same setup within 15 s or while its contract is open, and only
      // from a fresh evaluation (strategies re-check every 1.5 s).
      const now = Date.now(), busy = new Set([...this.open.values()].map((t) => t.cand_key));
      const ok = (c) => c.symbol === symbol && c.state === 'SIGNAL' && this.typeOk(c) && now - c.at < 5000 && now - (this.stratFired?.get(c.key) || 0) > 15000 && !busy.has(c.key) && !this.isCooling(c) && !this.accuBusy(c) && !this.aiRejected(c) && notPending(c);
      best = this.scanner.strategyRanked(ok)[0];
      role = best ? 'strategy' : null;
    }
    // 4) Otherwise, opportunistic probation at minimum stake while the budget lasts.
    if (!best && this.probationOpen()) {
      const pool = this.scanner.ranked((c) => c.symbol === symbol && c.state === 'PROBATION' && this.typeOk(c) && !this.isCooling(c) && !this.accuBusy(c) && !this.aiRejected(c) && notPending(c) && (this.strikes.get(c.spec.key) || 0) < s.probationStrikes);
      best = pool.find((c) => c.spec.family !== this.lastProbFamily) || pool[0]; // rotate trade types between probation trades
      role = best ? 'probation' : null;
    }
    if (!best) return;
    if (this.reviewOn()) { const g = this.reviewGate(best, role); if (g === 'wait' || g === 'reject') return; } // review runs in the background
    if (role === 'probation') this.lastProbFamily = best.spec.family;
    if (role === 'strategy') (this.stratFired ||= new Map()).set(best.key, Date.now());
    this.window = { id: uid('W'), key: best.key, symbol: best.symbol, family: best.spec.family, count: 0, lastAbs: -1, openedAt: Date.now(), closed: false, probation: role === 'probation', strat: role === 'strategy' };
    this._trade(best, role, abs);
  }

  async manualTrade(key) {
    const c = this.scanner.get(key);
    if (!c) throw new Error('That setup is no longer in the scanner');
    if (!this.conn.connected) throw new Error('Connect a Deriv account first');
    if (!this.session || this.session.rs.stopped || this.session.accountType !== this.conn.type) this.newSession();
    if (this.buying) throw new Error('Another purchase is in progress');
    return this._trade(c, 'manual', null);
  }

  async _trade(c, role, abs, meta = null) {
    const s = this.s;
    const rs = this.rs;
    const sock = this.conn.socket;
    const openCount = this.open.size;
    this.buying = true;
    const wnd = role === 'manual' || (role === 'turbo' && !meta?.burst) ? null : this.window; // an AI pick opens its own window after it fills
    const isAccu = c.spec.family === 'accu';
    try {
      if (!allowedEntry(s,c,role)) {
        this._block('entry_filter',{key:c.key});
        return null;
      }
      if (!this.familyOn(c)) {
        this._block('type_disabled', { key: c.key, family: c.spec.family });
        if (role === 'manual') throw new Error('This trade type is switched off in Automation & Risk');
        return null;
      }
      if (isAccu && [...this.open.values()].some((t) => t.symbol === c.symbol && t.contract_type === 'ACCU')) {
        this._block('accu_open', { key: c.key }); if (wnd) wnd.closed = true;
        if (role === 'manual') throw new Error('An accumulator is already open on this market');
        return null;
      }
      // AI review (Reviewer and Turbo modes): only an approval given on the setup's CURRENT evidence counts — reviews run
      // in the background (see reviewGate), so nothing here waits on the AI while holding the purchase lock.
      let review = null;
      if (this.reviewOn() && !['manual', 'turbo'].includes(role)) {
        review = this.reviewFor(c);
        if (!review) {
          const r = this.reviews?.get(c.key), sig = this.evidenceSig(c);
          this._block(r && r.sig === sig && r.error ? 'ai_unavailable' : r && r.sig === sig && !r.accept ? 'ai_rejected' : 'ai_pending', { key: c.key }); if (wnd) wnd.closed = true;
          if (!r || r.sig !== sig || r.error && Date.now() - r.at > 60e3) this.requestReview(c, role, sig);
          return null;
        }
      }
      const free = role === 'turbo' && this.freeRein();
      const onProbation = role === 'probation' || (role === 'turbo' && c.state === 'PROBATION' && !free);
      let ns = onProbation ? { stake: MIN_STAKE, step: 0 } : R.nextStake(s, rs, { profitRatio: c.ratio - 1, isBurst: role === 'burst' || role === 'manual' || role === 'turbo' || role === 'strategy', openCount }); // strategies: your stake, no recovery steps
      if (isAccu) ns = { stake: Math.max(s.accuStake, onProbation ? s.accuStake : ns.stake), step: 0 }; // accumulators: own stake, no martingale
      if (ns.resetRecovery) { rs.recoveryLoss = 0; rs.recoveryStep = 0; log.warn('risk', 'Recovery step cap reached — back to base stake'); }
      const stake = ns.stake;
      const chk = R.checkEntry(s, rs, stake, openCount);
      if (!chk.ok) {
        if (chk.reason === 'stop_loss_room' && openCount === 0 && role !== 'manual') { rs.stopped = 'room'; this.stop('room'); }
        if (chk.reason === 'max_trades' && role !== 'manual') { rs.stopped = 'max_trades'; this.stop('max_trades'); }
        this._block(chk.reason, { key: c.key, stake });
        if (role === 'manual') throw new Error(R.STOP_LABEL[chk.reason] || chk.reason.replace(/_/g, ' '));
        if (wnd) wnd.closed = true;
        return null;
      }

      // Fresh quote on the trading connection; the buy uses this exact price.
      const t0 = performance.now();
      const req = isAccu
        ? { proposal: 1, amount: stake, basis: 'stake', contract_type: 'ACCU', currency: this.conn.currency, growth_rate: c.spec.growth, underlying_symbol: c.symbol, limit_order: { take_profit: round2(stake * c.spec.tpPct / 100) } }
        : { proposal: 1, amount: stake, basis: 'stake', contract_type: c.spec.type, currency: this.conn.currency, duration: c.spec.duration, duration_unit: 't', underlying_symbol: c.symbol };
      if (!isAccu && c.spec.barrier != null) req.barrier = String(c.spec.barrier);
      const pr = await sock.send(req, { timeout: 8000 });
      const p = pr.proposal;
      // Accumulators close at the take-profit: the win pays stake × growth^k, not the quoted maximum payout.
      const ratio = isAccu ? this.scanner.ratioFor(c.symbol, c.spec).ratio : Number(p.payout) / Number(p.ask_price);
      // Always update the live payout cache with this exact symbol's quote, even if the gate rejects the trade.
      if (!isAccu && ratio > 0) this.scanner.payouts.set(`${c.symbol}|${c.spec.key}`, { ratio, at: Date.now(), src: 'proposal' });
      // Final gate on the fresh quote: payout still pays enough and the proven record still beats it.
      const liveEvCons = c.proofLb * ratio - 1;
      if (role !== 'manual' && s.entryFilter === 'proven' &&
          (!Number.isFinite(liveEvCons) || liveEvCons <= 0 || liveEvCons * 100 < s.minEdgePct)) {
        this._block('fresh_proof_gate',{key:c.key});
        return null;
      }
      if (free) { // Turbo on free rein is an explicit experimental setting
        if (!isAccu && (ratio - 1) * 100 < 5) { this._block('low_payout', { key: c.key, profitPct: round2((ratio - 1) * 100) }); if (wnd) wnd.closed = true; return null; }
      } else if (role !== 'manual') {
        const payFloor = role === 'strategy' ? 5 : s.minProfitPct; // strategies judge payout by their own expected value
        if (!isAccu && (ratio - 1) * 100 < payFloor) { this._block('low_payout', { key: c.key, profitPct: round2((ratio - 1) * 100) }); if (wnd) wnd.closed = true; return null; }
        // AI picks pass exactly the same checks as Nexus's own trades (proof on the fresh price, or the probation rule).
        if (role === 'strategy') {
          const ev = c.pCons * ratio - 1;
          if (ev * 100 < s.strategyEdgePct) { this._block('fresh_payout_gate', { key: c.key, ratio: round2(ratio), evPct: round2(ev * 100) }); if (wnd) wnd.closed = true; return null; }
        } else if (onProbation) {
          if ((c.proofWin || 0) * ratio - 1 <= 0) { this._block('fresh_payout_gate', { key: c.key, ratio: round2(ratio), shadowWin: c.proofWin }); if (wnd) wnd.closed = true; return null; }
        } else if (liveEvCons * 100 < s.minEdgePct) { this._block('fresh_payout_gate', { key: c.key, ratio: round2(ratio), evPct: round2(liveEvCons * 100) }); if (wnd) wnd.closed = true; return null; }
      }
      if (role !== 'manual' && (!this.running || this.rs !== rs)) return null; // stopped while quoting
      if (role !== 'manual') await shared.assert(); // recheck immediately before the broker purchase

      const trade = {
        id: uid('T'), session_id: this.session.id, account_type: this.conn.type, account_id: this.conn.account?.account_id, currency: this.conn.currency,
        placed_at: new Date().toISOString(), settled_at: null, symbol: c.symbol, contract_type: c.spec.type, family: c.spec.family,
        family_label: FAMILY_LABEL[c.spec.family], label: c.spec.label, barrier: c.spec.barrier ?? '', duration_ticks: c.spec.duration,
        stake, payout: isAccu ? round2(stake * ratio) : Number(p.payout), profit: 0, status: 'open',
        growth_rate: isAccu ? c.spec.growth : '', take_profit: isAccu ? round2(stake * c.spec.tpPct / 100) : '', source: role === 'manual' ? 'manual' : 'auto', role,
        window_id: wnd?.id || '', recovery_step: ns.step || 0, mode: role === 'manual' ? 'manual' : onProbation ? 'probation' : role === 'strategy' ? `strategy:${c.strat}` : `proven@${this.scanner.confidence()}%`,
        strategy: c.strat ? c.stratName : '', strategy_reason: c.strat ? String(c.reason || '') : '',
        quality: c.quality, est_win_pct: round2(c.pSig * 100), breakeven_pct: round2((1 / ratio) * 100), est_edge_pct: round2((c.pSig * ratio - 1) * 100),
        ev_cons_pct: round2(liveEvCons * 100), payout_profit_pct: round2((ratio - 1) * 100),
        origin: role === 'turbo' ? ({ both: 'jev+groq', trio: 'jev+groq+gemini', jev: 'jev', groq: 'groq', gemini: 'gemini' })[meta?.brain || this.ai?.brain] || 'turbo' : review ? `nexus+${review.by}` : 'nexus',
        ai_brain: role === 'turbo' ? ((meta?.brain || this.ai?.brain) === 'both' ? (meta?.agree ? 'jev+groq agree' : 'groq over jev') : (meta?.brain || this.ai?.brain || '')) : review ? `${review.by} review` : '',
        ai_verdict: review ? 'TAKE' : role === 'turbo' ? 'TAKE' : '', ai_confidence: review ? review.confidence : role === 'turbo' ? (meta?.confidence ?? '') : '', ai_reason: review ? review.reason : role === 'turbo' ? String(meta?.reason || '').slice(0, 200) : '',
        state_at_entry: c.state, proof_level: c.proofLevel || '', spec_key: c.spec.key, cand_key: c.key, ai_mode: role === 'manual' ? 'manual' : this.mode(),
        proof_n: c.proofN, proof_win_pct: round2((c.proofWin || 0) * 100), proof_lb_pct: round2((c.proofLb || 0) * 100), proof_status: c.proofStatus,
        lift_pts: round2(c.lift), sample_n: c.sample, session_pl_after: null, balance_after: null,
        contract_id: null, transaction_id: null, entry_spot: null, exit_spot: null, quote_to_buy_ms: null,
        device: this.s.deviceLabel || deviceGuess(), nexus_version: VERSION, settings_hash: this.session.settingsHash, settings: this.settingsStore.tradingSnapshot(),
      };

      if (role !== 'manual') {
        const latest = this.scanner.get(c.key) || this.scanner.stratCands?.get(c.key);
        if (!this.running || this.rs !== rs || s.entryFilter !== this.s.entryFilter ||
            !allowedEntry(this.s, latest, role)) {
          this._block('entry_filter_changed',{key:c.key});
          return null;
        }
      }
      this.lastBuyAttempt = { t: Date.now(), symbol: c.symbol, trade, rs };
      const buy = await sock.send({ buy: p.id, price: Number(p.ask_price) }, { timeout: 15000 });
      const b = buy.buy;
      this.lastBuyAttempt = null;
      trade.contract_id = b.contract_id;
      trade.transaction_id = b.transaction_id;
      trade.stake = Number(b.buy_price);
      if (!isAccu) {
        trade.payout = Number(b.payout);
        this.scanner.recordFill(c.symbol, c.spec, trade.payout / trade.stake, c.ratio); // learn the true price
      }
      trade.balance_after = b.balance_after;
      trade.quote_to_buy_ms = Math.round(performance.now() - t0);
      this.ours.add(String(b.contract_id));
      R.applyEntry(rs, trade.stake);
      this.open.set(String(b.contract_id), trade);
      this.ledger.add(trade);
      this._streamContract(trade);
      if (wnd) { wnd.count++; wnd.lastAbs = abs ?? wnd.lastAbs; }
      if (role === 'burst' || meta?.burst) this.stats.bursts++; else if (role === 'probation') this.stats.probation++; else this.stats.entries++;
      if (onProbation) (this.probTimes ||= []).push(Date.now());
      log.trade('engine', `Bought ${c.symbol} ${c.spec.label} · ${role} · stake ${trade.stake.toFixed(2)} · pays +${trade.payout_profit_pct}% · shadow ${trade.proof_win_pct}% of ${c.proofN}`, { contract_id: b.contract_id, evCons: trade.ev_cons_pct, be: trade.breakeven_pct, ms: trade.quote_to_buy_ms });
      this.emit('bought', trade);
      this.emit('change');
      if (trade._pendingPoc) { const pp = trade._pendingPoc; delete trade._pendingPoc; this.onPoc(trade, pp); }
      return trade;
    } catch (e) {
      if (e.code === 'LocalRateLimit') { this._block('local_request_limit',{key:c.key}); // our own budget held the quote back — not a broker refusal
        if (wnd) wnd.closed = true;
        if (role === 'manual') throw e;
        return null;
      }
      if (e.code && !['Timeout', 'Disconnected'].includes(e.code)) this.lastBuyAttempt = null; // Deriv refused: nothing was bought
      log.error('engine', `Trade failed on ${c.symbol} ${c.spec.label}: ${e.message}`, { code: e.code, role });
      if (e.code === 'TradingDurationNotAllowed') this.scanner.rejectSpec(c.symbol,c.spec);
      this._block(e.code === 'TradingDurationNotAllowed' ? 'unsupported_duration' :
        e.code === 'RateLimit' ? 'broker_rate_limit' : ['Timeout','Disconnected'].includes(e.code) ? 'connection_interrupted' :
        'broker_request_' + (/^[a-zA-Z]{1,48}$/.test(e.code || '') ? e.code : 'failed'), { key: c.key, code: e.code });
      if (wnd) wnd.closed = true;
      if (e.code === 'InsufficientBalance') this.stop('room');
      if (role === 'manual') throw e;
      return null;
    } finally {
      this.buying = false;
    }
  }

  onPoc(trade, poc) {
    if (trade.status !== 'open') return;
    if (!trade.contract_id) { trade._pendingPoc = poc; return; } // stream beat the buy reply
    if (poc.contract_id != null && String(poc.contract_id) !== String(trade.contract_id)) return;
    if (poc.entry_spot != null) trade.entry_spot = poc.entry_spot;
    const done = poc.is_sold === 1 || poc.is_sold === true || poc.is_sold === '1'
      || ['won', 'lost', 'sold'].includes(String(poc.status || '').toLowerCase())
      || (poc.exit_spot_time != null && Number.isFinite(Number(poc.profit)));
    if (done) this._settle(trade, poc);
  }

  _streamContract(trade) {
    const sock = this.conn.socket;
    sock.subscribe({ proposal_open_contract: 1, contract_id: Number(trade.contract_id) },
      (m) => { if (m.proposal_open_contract) this.onPoc(trade, m.proposal_open_contract); })
      .then(({ first, forget }) => {
        if (first.proposal_open_contract) this.onPoc(trade, first.proposal_open_contract);
        trade._forgetContract = forget;
        if (trade.status !== 'open') forget();
      })
      .catch((e) => log.warn('engine', `Result stream for ${trade.contract_id} failed: ${e.message} — polling broker`));
  }

  _settle(trade, poc) {
    if (trade.status !== 'open') return;
    const profit = round2(Number(poc.profit ?? (Number(poc.sell_price || 0) - trade.stake)));
    trade.profit = profit;
    trade.status = profit > 0 ? 'won' : profit < 0 ? 'lost' : 'even';
    trade.exit_spot = poc.exit_spot ?? trade.exit_spot;
    trade.entry_spot = poc.entry_spot ?? trade.entry_spot;
    const settlement = brokerSettlement(poc, trade);
    trade.settled_at = settlement?.at || new Date().toISOString();
    trade.settlement_source = settlement?.source || 'observed'; // distinguish observation from confirmed broker time
    this.open.delete(String(trade.contract_id));
    trade._forgetContract?.();
    delete trade._forgetContract;
    // Every decisive closed contract is a lesson (break-even ties profit === 0 don't inflate loss streaks).
    if (trade.role !== 'manual' && profit !== 0) lessons.record('binary', { m: trade.symbol, k: trade.label || trade.contract_type, by: trade.origin || 'nexus', c: trade.ai_confidence === '' ? null : trade.ai_confidence, w: profit > 0 ? 1 : 0, pl: profit, be: (Number(trade.breakeven_pct) || 50) / 100 });

    const sameSession = this.session && trade.session_id === this.session.id;
    let stop = null;
    if (sameSession) {
      stop = R.applySettlement(this.s, this.rs, { profit, stake: trade.stake, recoveryStep: trade.recovery_step });
      trade.session_pl_after = this.rs.sessionPL;
    }
    if (trade.role !== 'manual') {
      this.daily = R.dailyAdd(this.daily, profit);
      if (!stop && sameSession && this.s.dailyLossLimit > 0 && -this.daily.net >= this.s.dailyLossLimit - 1e-9) { stop = 'daily_loss'; this.rs.stopped = this.rs.stopped || 'daily_loss'; }
    }
    if (trade.role === 'turbo' && sameSession) this.rs.turboNet = round2((this.rs.turboNet || 0) + profit);
    if (trade.family === 'accu' && profit > 0 && trade.stake > 0) this.scanner.recordAccuFill(trade.spec_key || `ACCU|g${Math.round(Number(trade.growth_rate) * 100)}|tp${Math.round((Number(trade.take_profit) / trade.stake) * 100)}`, (trade.stake + profit) / trade.stake);
    if ((trade.role === 'probation' || trade.mode === 'probation') && sameSession && profit !== 0) {
      this.rs.probationNet = round2((this.rs.probationNet || 0) + profit);
      const k = `${trade.contract_type}|${trade.barrier === '' ? '-' : trade.barrier}|${trade.duration_ticks}`;
      const st = profit > 0 ? 0 : (this.strikes.get(k) || 0) + 1;
      this.strikes.set(k, st);
      if (st >= this.s.probationStrikes) log.warn('engine', `${trade.label} lost ${st} probation trades in a row — barred from probation this session`);
    }
    this.ledger.update(trade);
    log.trade('engine', `${profit > 0 ? 'WON' : profit < 0 ? 'LOST' : 'EVEN'} ${trade.symbol} ${trade.label} ${profit > 0 ? '+' : ''}${profit.toFixed(2)} · session ${sameSession ? this.rs.sessionPL.toFixed(2) : '—'}`, { contract_id: trade.contract_id });

    if (profit < 0 && sameSession) {
      const until = Date.now() + this.s.cooldownSec * 1000;
      const c = { key: trade.cand_key || `${trade.symbol}|${trade.contract_type}|${trade.barrier === '' ? '-' : trade.barrier}|${trade.duration_ticks}`, symbol: trade.symbol, spec: { family: trade.family } };
      for (const k of this.cooldownKeys(c)) this.cooldowns.set(k, until);
      if (this.window && this.window.id === trade.window_id) { this.window.closed = true; this.window.closeReason = 'loss'; }
      if (this.running && this.s.rotateAfterLoss) log.info('engine', `Loss → rotating away from ${trade.symbol} / ${trade.family_label} for ${this.s.cooldownSec}s`);
    }
    this.emit('settled', trade);
    this.emit('change');
    if (stop && this.running) this.stop(stop);
    else if (stop) this.emit('stopped', { reason: stop, label: R.STOP_LABEL[stop] });
  }

  // Safety net: poll contracts whose stream went quiet.
  async _watchOpen() {
    if (!this.conn.connected) return;
    const now = Date.now();
    for (const t of this.open.values()) {
      const age = now - Date.parse(t.placed_at);
      const interval = age > 5 * 60e3 ? 120000 : 30000;
      if (age < 30000 || t._polling || now - (t._lastPollAt || 0) < interval) continue;
      t._lastPollAt = now;
      t._polling = true;
      try {
        const r = await this.conn.socket.send({ proposal_open_contract: 1, contract_id: Number(t.contract_id) });
        if (r.proposal_open_contract) this.onPoc(t, r.proposal_open_contract);
      } catch (e) { log.debug('engine', `Poll ${t.contract_id} failed: ${e.message}`); }
      finally { t._polling = false; }
    }
    // The contract stream may disappear after expiry. Match broker history by contract ID,
    // never by symbol or time, so a stale open row can be closed without guessing its result.
    if (now - (this.lastHistoryCheck || 0) > 120000 && [...this.open.values()].some(t => now - Date.parse(t.placed_at) > 60000)) {
      this.lastHistoryCheck = now;
      await this._reconcileHistory().catch(e => log.warn('engine', `History check failed: ${e.message}`));
    }
  }

  async _reconcileHistory() {
    const pending = this.ledger.open().filter(t => String(t.account_id) === String(this.conn.account?.account_id) && t.account_type === this.conn.type && t.contract_id);
    if (!pending.length) return;
    let matched = 0, error = null;
    try {
      const r = await this.conn.socket.send({ profit_table: 1, limit: 500, sort: 'DESC' });
      const byId = new Map((r.profit_table?.transactions || []).filter(x => x.contract_id != null).map(x => [String(x.contract_id), x]));
      for (const t of pending) {
        const x = byId.get(String(t.contract_id));
        if (!x || !Number.isFinite(Number(x.sell_price)) || !Number.isFinite(Number(x.buy_price))) continue;
        this._settle(t, { profit: Number(x.sell_price) - Number(x.buy_price), sell_time: x.sell_time, exit_spot_time: x.exit_spot_time, date_settlement: x.date_settlement,
          entry_spot: x.entry_spot, exit_spot: x.exit_spot });
        matched++;
      }
    } catch (e) { error = e.message; }
    // Profit history may omit the contract ID or contain only the latest page.
    // The contract endpoint is the authoritative lookup for each remaining ID.
    for (const t of pending.filter(x => x.status === 'open')) {
      try {
        const r = await this.conn.socket.send({ proposal_open_contract: 1, contract_id: Number(t.contract_id) });
        if (r.proposal_open_contract) { this.onPoc(t, r.proposal_open_contract); if (t.status !== 'open') matched++; }
      } catch (e) { error = e.message; }
    }
    this.resultSync = { at: Date.now(), error, matched, pending: pending.length };
    if (error) log.warn('engine', `Broker result lookup: ${error}`);
    this.emit('change');
  }

  async refreshResults() {
    if (!this.conn.connected) throw new Error('Connect the Deriv account first');
    await this.ledger.load();
    await this._reconcileHistory();
    // Read-only broker lookup, limited to the connected account and at most 15 rows per request.
    // Do not replay settlements or alter P/L, risk counters, or learning records.
    const account = String(this.conn.account?.account_id), type = this.conn.type, sock = this.conn.socket;
    const rows = this.ledger.trades.filter(t => t.account_type === type && String(t.account_id) === account && t.contract_id && needsSettlementReview(t));
    let repaired = 0, checked = 0;
    for (const t of rows.slice(0,15)) {
      if (!this.conn.connected || this.conn.socket !== sock || String(this.conn.account?.account_id) !== account || this.conn.type !== type) break;
      if (sock.limiter && sock.limiter.used('trade') >= 30) break;
      try {
        const r=await sock.send({proposal_open_contract:1,contract_id:Number(t.contract_id)},{timeout:5000});
        if(this.conn.socket!==sock || String(this.conn.account?.account_id)!==account || this.conn.type!==type) break;
        checked++;
        const p=r.proposal_open_contract;
        if(!p || String(p.contract_id)!==String(t.contract_id) || !(p.is_sold===1||p.is_sold==='1'||p.is_sold===true||['won','lost','sold'].includes(String(p.status).toLowerCase())))continue;
        const time=brokerSettlement(p,t);
        const live=this.ledger.byId.get(t.id);
        if(time && live && needsSettlementReview(live)) {
          this.ledger.update({...live,settled_at:time.at,settlement_source:time.source}); repaired++;
        }
      } catch { checked++; }
    }
    this.resultSync={...this.resultSync,at:Date.now(),timestampChecked:checked,timestampRepaired:repaired,timestampPending:rows.length-repaired};
    this.emit('change');
    return this.resultSync;
  }

  // After (re)connecting: settle anything that finished while offline before trading again.
  async reconcile() {
    this.reconciled = false;
    this.emit('change');
    const sock = this.conn.socket;
    const pending = this.ledger.open().filter((t) => t.account_type === this.conn.type && t.account_id === this.conn.account?.account_id && t.contract_id);
    try {
      const pf = await sock.send({ portfolio: 1 });
      if (sock !== this.conn.socket || !Array.isArray(pf.portfolio?.contracts)) throw new Error('Portfolio unavailable');
      const live = new Set(pf.portfolio.contracts.map((c) => String(c.contract_id)));
      for (const t of pending) {
        if (sock !== this.conn.socket) return;
        if (t.status !== 'open' || (!live.has(String(t.contract_id)) && settledCopy(t,this.ledger.byId.get(t.id)))) continue;
        this.open.set(String(t.contract_id), t);
        this.ours.add(String(t.contract_id));
        if (live.has(String(t.contract_id))) {
          this._streamContract(t);
        } else {
          try {
            const r = await sock.send({ proposal_open_contract: 1, contract_id: Number(t.contract_id) });
            if (r.proposal_open_contract) this.onPoc(t, r.proposal_open_contract);
          } catch (e) { log.warn('engine', `Contract ${t.contract_id} lookup failed: ${e.message}; checking history`); }
        }
      }
      if (pending.some(t => t.status === 'open' && !live.has(String(t.contract_id)))) await this._reconcileHistory().catch(e => log.warn('engine', `History reconciliation failed: ${e.message}`));
      const known = new Set(pending.map((t) => String(t.contract_id)));
      for (const id of known) this.external.delete(id);
      const ext = [...live].filter((id) => !known.has(id) && !this.ours.has(id));
      ext.forEach((id) => this.external.add(id));
      if (ext.length) log.warn('engine', `${ext.length} external broker contract(s) are also open on this account`, { contracts: ext });
      this.reconciled = true;
      log.ok('engine', `Reconciled: ${pending.length} saved open trade(s) checked`);
    } catch (e) {
      log.error('engine', `Reconciliation failed: ${e.message} — trading stays paused`);
      setTimeout(() => this.conn.connected && this.reconcile(), 10000);
    }
    this.emit('change');
  }

  // A buy on this account that Nexus did not make → another device or bot is trading.
  onTransaction(tx) {
    if (tx.action !== 'buy' || !tx.contract_id) return;
    const id = String(tx.contract_id);
    setTimeout(() => {
      if (this.ours.has(id) || this.external.has(id)) return;
      // A purchase whose reply got lost: adopt it instead of treating it as someone else's.
      const a = this.lastBuyAttempt;
      if (a && Date.now() - a.t < 20000 && (!tx.underlying_symbol || tx.underlying_symbol === a.symbol)) {
        this.lastBuyAttempt = null;
        this.adopt(id, a);
        return;
      }
      this.external.add(id);
      log.warn('engine', `Detected a trade Nexus did not place (${tx.underlying_symbol || 'unknown market'}, ${Math.abs(tx.amount || 0).toFixed(2)})`, { contract_id: id });
      this.emit('foreign', tx);
      // The controller lease prevents a second Nexus device from buying the same signal.
    }, 4000);
  }

  async adopt(id, a) {
    const t = a.trade;
    t.contract_id = Number(id);
    t.adopted = true;
    this.ours.add(id);
    if (a.rs === this.rs) R.applyEntry(a.rs, t.stake);
    this.open.set(id, t);
    this.ledger.add(t);
    log.warn('engine', `Adopted contract ${id} after its purchase reply was lost`, { symbol: t.symbol, label: t.label });
    try {
      await this.conn.socket.subscribe({ proposal_open_contract: 1, contract_id: Number(id) }, (m) => { if (m.proposal_open_contract) this.onPoc(t, m.proposal_open_contract); });
    } catch (e) { log.warn('engine', `Could not stream adopted contract ${id}: ${e.message} — polling instead`); }
    this.emit('change');
  }

  snapshot() {
    return {
      running: this.running, reconciled: this.reconciled, buying: this.buying, open: [...this.open.values()].map((t) => ({ id: t.contract_id, symbol: t.symbol, label: t.label, stake: t.stake, role: t.role })),
      window: this.window, session: this.session && { id: this.session.id, accountType: this.session.accountType, startedAt: this.session.startedAt, rs: this.session.rs },
      cooldowns: [...this.cooldowns.entries()].filter(([, u]) => u > Date.now()).map(([k, u]) => ({ k, secondsLeft: Math.round((u - Date.now()) / 1000) })),
      stats: this.stats, external: [...this.external],
    };
  }
}
